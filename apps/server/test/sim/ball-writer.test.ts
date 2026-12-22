// The ball writer against real Postgres (PLAN 1.3): 3 full games through the one transaction,
// with the snapshot checked against a replay of the ledger, predictions scored and voided in the
// same commit, and the leader fence rejecting a stale epoch without writing anything.
import {
  applyBall,
  bucketOf,
  pointsFor,
  type Bucket,
  type Delivery,
  type InningsState,
} from '@krikbuzz/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDatabase, type Database } from '../../src/db/client.js';
import { DEMO_MATCH, KOLKATA, MUMBAI } from '../../src/db/seed-data.js';
import { toWireBall, type BallRow } from '../../src/modules/balls/mapper.js';
import { release } from '../../src/release.js';
import {
  NotLeaderError,
  writeBall,
  type Decide,
  type VoidedPrediction,
} from '../../src/sim/ball-writer.js';
import { nextDelivery, Rng } from '../../src/sim/outcome-model.js';
import { createRoster } from '../../src/sim/roster.js';
import {
  createTestDatabase,
  hasTestDatabase,
  SKIP_REASON,
  type TestDatabase,
} from '../db/harness.js';

const MATCH = DEMO_MATCH.id;
const roster = createRoster([KOLKATA, MUMBAI]);
const decide: Decide = (state, rngState) => {
  const rng = new Rng(rngState);
  const delivery = nextDelivery(state, rng, roster);
  return { delivery, rngState: rng.state };
};
const player = (id: string) => ({ id, name: roster.player(id).name });
const USER = '01940f6e-0000-7000-8000-000000000001';

describe.skipIf(!hasTestDatabase)(`ball writer (${SKIP_REASON})`, () => {
  let t: TestDatabase;
  let database: Database;
  let epoch = 0;

  const one = async <T>(text: string, params: unknown[] = []): Promise<T> =>
    (await t.migrate.query(text, params)).rows[0] as T;

  /** Replays the current innings from the ledger and compares it with match_state. */
  async function expectSnapshotMatchesLedger(): Promise<void> {
    const st = await one<Record<string, unknown>>('SELECT * FROM match_state WHERE match_id = $1', [
      MATCH,
    ]);
    const rows = (
      await t.migrate.query(
        `SELECT * FROM balls WHERE match_id = $1 AND game_no = $2 AND innings = $3 ORDER BY seq`,
        [MATCH, st.game_no, st.innings],
      )
    ).rows;
    let target: number | null = null;
    if (st.innings === 2) {
      const first = await one<{ runs: number }>(
        `SELECT (score->>'runs')::int AS runs FROM balls
          WHERE match_id = $1 AND game_no = $2 AND innings = 1 ORDER BY seq DESC LIMIT 1`,
        [MATCH, st.game_no],
      );
      target = first.runs + 1;
    }
    let s: InningsState = roster.startInnings({
      game: st.game_no as number,
      innings: st.innings as 1 | 2,
      battingTeam: st.batting_team_id as string,
      oversPerInnings: 20,
      target,
    });
    for (const r of rows) {
      const delivery: Delivery = {
        runsBat: r.runs_bat,
        extra: { type: r.extra_type, runs: r.extra_runs },
        wicket: r.wicket_kind
          ? { kind: r.wicket_kind, playerOutId: r.player_out_id, fielderId: r.fielder_id }
          : null,
      };
      s = applyBall(s, delivery, r.bowler_id).state;
    }
    expect({
      bowling: st.bowling_team_id,
      target: st.target,
      runs: st.runs,
      wickets: st.wickets,
      legal: st.legal_balls,
      lastOver: st.last_ball_over,
      striker: st.striker_id,
      nonStriker: st.non_striker_id,
      bowler: st.bowler_id,
      lastOverBowler: st.last_over_bowler_id,
      nextBatter: st.next_batter_order,
    }).toEqual({
      bowling: s.bowlingTeam,
      target: s.target,
      runs: s.runs,
      wickets: s.wickets,
      legal: s.legalBalls,
      lastOver: s.lastBallOver,
      striker: s.strikerId,
      nonStriker: s.nonStrikerId,
      bowler: s.bowlerId,
      lastOverBowler: s.lastOverBowlerId,
      nextBatter: s.nextBatterOrder,
    });
  }

  beforeAll(async () => {
    t = await createTestDatabase();
    await release({ DATABASE_MIGRATE_URL: t.urlFor('krikbuzz_migrate') });
    database = createDatabase({ url: t.urlFor('krikbuzz_app'), max: 2, applicationName: 'test' });
    await t.migrate.query(
      `INSERT INTO users (id, email, password_hash, name) VALUES ($1, 'fan@test.dev', $2, 'Fan')`,
      [USER, `$2b$${'x'.repeat(56)}`],
    );
    // Game 1, innings 1: the first over, the last over, and an over that will never be bowled.
    for (const [over, bucket] of [
      [0, '0-5'],
      [19, '11+'],
      [25, '6-10'],
    ] as const) {
      await t.migrate.query(
        `INSERT INTO predictions (id, user_id, match_id, game_no, innings, over, bucket)
         VALUES (gen_random_uuid(), $1, $2, 1, 1, $3, $4)`,
        [USER, MATCH, over, bucket],
      );
    }
  }, 60_000);

  afterAll(async () => {
    await database?.close();
    await t?.drop();
  });

  it('rejects a stale epoch: nothing is written and the snapshot is untouched', async () => {
    const first = await writeBall(database.db, { matchId: MATCH, epoch, roster, decide });
    expect(first.ball.seq).toBe(1);

    const before = await one<Record<string, unknown>>(
      'SELECT * FROM match_state WHERE match_id = $1',
      [MATCH],
    );
    await t.migrate.query('UPDATE matches SET leader_epoch = leader_epoch + 1 WHERE id = $1', [
      MATCH,
    ]);
    await expect(
      writeBall(database.db, { matchId: MATCH, epoch, roster, decide }),
    ).rejects.toBeInstanceOf(NotLeaderError);

    expect(await one('SELECT last_seq FROM matches WHERE id = $1', [MATCH])).toEqual({
      last_seq: '1',
    });
    expect(await one('SELECT count(*)::int AS n FROM balls')).toEqual({ n: 1 });
    expect(await one('SELECT * FROM match_state WHERE match_id = $1', [MATCH])).toEqual(before);

    epoch += 1;
    const second = await writeBall(database.db, { matchId: MATCH, epoch, roster, decide });
    expect(second.ball.seq).toBe(2);
  });

  const voidedReturned: VoidedPrediction[] = [];

  it('bowls 3 full games: contiguous seqs, snapshot equals the ledger, games roll over', async () => {
    const gameEnds: number[] = [];
    let expectedSeq = 3;
    let overZeroScored = false;
    for (let n = 0; ; n++) {
      const r = await writeBall(database.db, { matchId: MATCH, epoch, roster, decide });
      expect(r.ball.seq).toBe(expectedSeq++);
      voidedReturned.push(...r.voided);
      if (r.ball.gameNo === 1 && r.ball.innings === 1 && r.ball.over === 0 && r.scored.length) {
        overZeroScored = true;
        const runs = await one<{ runs: number }>(
          `SELECT sum(total_runs)::int AS runs FROM balls
            WHERE game_no = 1 AND innings = 1 AND over = 0`,
        );
        expect(r.scored).toEqual([
          {
            userId: USER,
            bucket: '0-5',
            points: pointsFor('0-5', bucketOf(runs.runs)),
            actualRuns: runs.runs,
          },
        ]);
      }
      if (r.events.some((e) => e.type === 'game_end')) {
        gameEnds.push(r.ball.gameNo);
        expect(r.next).toMatchObject({ game: r.ball.gameNo + 1, innings: 1, runs: 0 });
      }
      if (n % 40 === 0 || r.events.length > 0) await expectSnapshotMatchesLedger();
      if (gameEnds.length === 3) break;
      expect(n).toBeLessThan(2_000);
    }
    expect(overZeroScored).toBe(true);
    expect(gameEnds).toEqual([1, 2, 3]);
    // The side that batted second bats first next game.
    const openers = await t.migrate.query(
      `SELECT DISTINCT ON (game_no) game_no, batting_team_id FROM balls ORDER BY game_no, seq`,
    );
    expect(openers.rows.map((r) => r.batting_team_id)).toEqual(['KOL', 'MUM', 'KOL']);

    const last = expectedSeq - 1;
    expect(
      await one(`SELECT count(*)::int AS n, min(seq)::int AS lo, max(seq)::int AS hi FROM balls`),
    ).toEqual({ n: last, lo: 1, hi: last });
    expect(await one('SELECT last_seq::int, game_no FROM matches WHERE id = $1', [MATCH])).toEqual({
      last_seq: last,
      game_no: 4,
    });
    expect(
      await one('SELECT last_seq::int, game_no, innings FROM match_state WHERE match_id = $1', [
        MATCH,
      ]),
    ).toEqual({ last_seq: last, game_no: 4, innings: 1 });

    // Every completed game has two innings, and the second chased the right target.
    const innings = (
      await t.migrate.query(
        `SELECT DISTINCT ON (game_no, innings) game_no, innings, score
           FROM balls ORDER BY game_no, innings, seq DESC`,
      )
    ).rows;
    expect(innings.map((r) => [r.game_no, r.innings])).toEqual([
      [1, 1],
      [1, 2],
      [2, 1],
      [2, 2],
      [3, 1],
      [3, 2],
    ]);
    for (const g of [0, 2, 4]) {
      expect(innings[g + 1].score.target).toBe(innings[g].score.runs + 1);
    }
  }, 120_000);

  it('scored the predictions of completed overs and voided the rest of the innings', async () => {
    const rows = (
      await t.migrate.query(
        `SELECT over, bucket, status, points, actual_runs FROM predictions ORDER BY over`,
      )
    ).rows;
    const overRuns = async (over: number) =>
      await one<{ runs: number | null; legal: number }>(
        `SELECT sum(total_runs)::int AS runs, count(*) FILTER (WHERE is_legal)::int AS legal
             FROM balls WHERE game_no = 1 AND innings = 1 AND over = $1`,
        [over],
      );
    for (const row of rows) {
      const { runs, legal } = await overRuns(row.over);
      if (legal === 6) {
        expect(row).toMatchObject({
          status: 'scored',
          actual_runs: runs,
          points: pointsFor(row.bucket as Bucket, bucketOf(runs!)),
        });
      } else {
        expect(row).toMatchObject({ status: 'void', points: null, actual_runs: null });
      }
    }
    expect(rows.find((r) => r.over === 25)?.status).toBe('void');
    // The writer returned exactly the rows it voided, for the personal results.
    expect(voidedReturned.map((v) => [v.over, v.bucket]).sort()).toEqual(
      rows
        .filter((r) => r.status === 'void')
        .map((r) => [r.over, r.bucket])
        .sort(),
    );
    expect(voidedReturned.every((v) => v.userId === USER && v.game === 1 && v.innings === 1)).toBe(
      true,
    );
  });

  it('maps stored rows to the API ball shape', async () => {
    const wide = (
      await t.migrate.query(`SELECT * FROM balls WHERE extra_type = 'wide' ORDER BY seq LIMIT 1`)
    ).rows[0];
    const caught = (
      await t.migrate.query(`SELECT * FROM balls WHERE wicket_kind = 'caught' ORDER BY seq LIMIT 1`)
    ).rows[0];
    const toRow = (r: Record<string, unknown>): BallRow => ({
      matchId: r.match_id as string,
      seq: Number(r.seq),
      gameNo: r.game_no as number,
      innings: r.innings as number,
      over: r.over as number,
      legalInOver: r.legal_in_over as number,
      deliveryInOver: r.delivery_in_over as number,
      battingTeamId: r.batting_team_id as string,
      strikerId: r.striker_id as string,
      nonStrikerId: r.non_striker_id as string,
      bowlerId: r.bowler_id as string,
      runsBat: r.runs_bat as number,
      extraType: r.extra_type as string,
      extraRuns: r.extra_runs as number,
      isLegal: r.is_legal as boolean,
      totalRuns: r.total_runs as number,
      wicketKind: r.wicket_kind as string | null,
      playerOutId: r.player_out_id as string | null,
      fielderId: r.fielder_id as string | null,
      score: r.score,
      commentary: null,
      commentarySource: null,
      createdAt: r.created_at as Date,
    });

    const w = toWireBall(toRow(wide), player);
    expect(w).toMatchObject({
      type: 'ball',
      matchId: MATCH,
      isLegal: false,
      ball: wide.legal_in_over + 1,
      display: `${wide.over}.${wide.legal_in_over + 1}`,
      extras: { type: 'wide', runs: wide.extra_runs },
      wicket: null,
      commentary: null,
    });
    expect(w.batter).toEqual(player(wide.striker_id));

    const c = toWireBall(toRow(caught), player);
    expect(c).toMatchObject({ isLegal: true, ball: caught.legal_in_over });
    expect(c.wicket).toEqual({
      kind: 'caught',
      playerOut: player(caught.player_out_id),
      fielder: player(caught.fielder_id),
    });
    expect(
      toWireBall({ ...toRow(caught), wicketKind: 'bowled', fielderId: null }, player).wicket,
    ).toEqual({ kind: 'bowled', playerOut: player(caught.player_out_id), fielder: null });
  });
});
