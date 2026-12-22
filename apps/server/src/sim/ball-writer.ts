// The ball transaction (DATABASE §5.1, ARCHITECTURE §3.3 and §7.1): fence and seq, lock the
// snapshot, score the delivery with the shared engine, append the ball, move the snapshot,
// then score, void and roll over predictions and games, all in one commit. The caller publishes
// only after this returns, so nothing is ever broadcast that is not committed.
import {
  applyBall,
  CRICKET,
  type Bucket,
  type Delivery,
  type EngineEvent,
  type Innings,
  type InningsState,
} from '@krikbuzz/shared';
import { and, eq, sql } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { balls, matchState } from '../db/schema.js';
import type { BallRow } from '../modules/balls/mapper.js';
import type { Roster } from './roster.js';

/** A newer leader has taken over: this instance must stop bowling (ARCHITECTURE §3.3). */
export class NotLeaderError extends Error {
  constructor(matchId: string, epoch: number) {
    super(`Not the leader of ${matchId} at epoch ${epoch}.`);
    this.name = 'NotLeaderError';
  }
}

/** The database and the engine disagree: a bug or a hand edit, never retried blindly. */
export class LedgerError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LedgerError';
  }
}

/**
 * Chooses the delivery from the locked snapshot. Runs inside the transaction, so the delivery is
 * decided from the same state it is applied to, and the PRNG state it returns is saved with it.
 */
export type Decide = (
  state: InningsState,
  rngState: number,
) => { delivery: Delivery; rngState: number };

export interface WriteBallInput {
  matchId: string;
  epoch: number;
  roster: Roster;
  decide: Decide;
}

export interface ScoredPrediction {
  userId: string;
  bucket: Bucket;
  points: number;
  actualRuns: number;
}

/** An open prediction voided because its innings or game ended before its over did. */
export interface VoidedPrediction {
  userId: string;
  game: number;
  innings: Innings;
  over: number;
  bucket: Bucket;
}

type VoidedRow = {
  user_id: string;
  game_no: number;
  innings: number;
  over: number;
  bucket: string;
};

const toVoided = (r: VoidedRow): VoidedPrediction => ({
  userId: r.user_id,
  game: r.game_no,
  innings: r.innings as Innings,
  over: r.over,
  bucket: r.bucket as Bucket,
});

export interface WriteBallResult {
  ball: BallRow;
  events: EngineEvent[];
  /** Predictions settled by an over that ended on this ball (feeds the leaderboard). */
  scored: ScoredPrediction[];
  /** Open predictions voided because the innings ended. */
  voided: VoidedPrediction[];
  /** The snapshot after this ball: the next innings or game if this ball ended one. */
  next: InningsState;
}

type StateRow = {
  game_no: number;
  innings: number;
  batting_team_id: string;
  bowling_team_id: string;
  runs: number;
  wickets: number;
  legal_balls: number;
  last_ball_over: number;
  target: number | null;
  striker_id: string;
  non_striker_id: string;
  bowler_id: string | null;
  last_over_bowler_id: string | null;
  next_batter_order: number;
  rng_state: string | number;
  last_seq: string | number;
};

export async function writeBall(db: Db, input: WriteBallInput): Promise<WriteBallResult> {
  const { matchId, epoch, roster } = input;
  return db.transaction(async (tx) => {
    // 1. Fence + allocate seq. Locks the matches row until COMMIT.
    const fenced = await tx.execute<{ seq: string; game_no: number; overs: number }>(sql`
      UPDATE matches SET last_seq = last_seq + 1, updated_at = now()
       WHERE id = ${matchId} AND leader_epoch = ${epoch}
      RETURNING last_seq AS seq, game_no, overs_per_innings AS overs`);
    const head = fenced.rows[0];
    if (!head) throw new NotLeaderError(matchId, epoch);
    const seq = Number(head.seq);

    // 2. Lock the snapshot. Prediction inserts wait on this lock (DATABASE §5.3).
    const locked = await tx.execute<StateRow>(sql`
      SELECT * FROM match_state WHERE match_id = ${matchId} FOR UPDATE`);
    const row = locked.rows[0];
    if (!row) throw new LedgerError(`No match_state for ${matchId}.`);
    if (row.game_no !== head.game_no) {
      throw new LedgerError(`Game ${row.game_no} in match_state, ${head.game_no} in matches.`);
    }
    const state = await toInningsState(tx, matchId, row, head.overs, roster);

    // 3. Decide and score the delivery with the shared engine.
    const { delivery, rngState } = input.decide(state, Number(row.rng_state));
    const result = applyBall(state, delivery, roster.bowlerFor(state));
    const { ball, events } = result;

    // 4. Append the ball.
    const [stored] = await tx
      .insert(balls)
      .values({
        matchId,
        seq,
        gameNo: ball.game,
        innings: ball.innings,
        over: ball.over,
        legalInOver: ball.legalInOver,
        deliveryInOver: ball.deliveryInOver,
        battingTeamId: ball.battingTeam,
        strikerId: ball.strikerId,
        nonStrikerId: ball.nonStrikerId,
        bowlerId: ball.bowlerId,
        runsBat: ball.runsBat,
        extraType: ball.extras.type,
        extraRuns: ball.extras.runs,
        isLegal: ball.isLegal,
        wicketKind: ball.wicket?.kind ?? null,
        playerOutId: ball.wicket?.playerOutId ?? null,
        fielderId: ball.wicket?.fielderId ?? null,
        score: ball.score,
      })
      .returning();

    // 5. Move the snapshot: to the next innings or game if this ball ended one.
    const inningsEnd = events.find((e) => e.type === 'innings_end');
    let next = result.state;
    if (inningsEnd?.target != null) {
      next = roster.startInnings({
        game: state.game,
        innings: 2,
        battingTeam: state.bowlingTeam,
        oversPerInnings: head.overs,
        target: inningsEnd.target,
      });
    } else if (inningsEnd) {
      // The side that batted second bats first in the next game (PRD §8 loop).
      next = roster.startInnings({
        game: state.game + 1,
        innings: 1,
        battingTeam: state.battingTeam,
        oversPerInnings: head.overs,
      });
    }
    await tx
      .update(matchState)
      .set({
        gameNo: next.game,
        innings: next.innings,
        battingTeamId: next.battingTeam,
        bowlingTeamId: next.bowlingTeam,
        runs: next.runs,
        wickets: next.wickets,
        legalBalls: next.legalBalls,
        lastBallOver: next.lastBallOver,
        target: next.target,
        strikerId: next.strikerId,
        nonStrikerId: next.nonStrikerId,
        bowlerId: next.bowlerId,
        lastOverBowlerId: next.lastOverBowlerId,
        nextBatterOrder: next.nextBatterOrder,
        lastSeq: seq,
        rngState,
        updatedAt: sql`now()`,
      })
      .where(eq(matchState.matchId, matchId));

    // 6a. This ball completed an over: score it (before 6b, so a last over is scored, not voided).
    let scored: ScoredPrediction[] = [];
    if (events.some((e) => e.type === 'over_end')) {
      const settled = await tx.execute<{
        user_id: string;
        bucket: string;
        points: number;
        runs: number;
      }>(sql`
        WITH o AS (
          SELECT COALESCE(sum(total_runs), 0)::int AS runs
            FROM balls
           WHERE match_id = ${matchId} AND game_no = ${ball.game}
             AND innings = ${ball.innings} AND over = ${ball.over}
        )
        UPDATE predictions p
           SET status = 'scored',
               actual_runs = o.runs,
               points = bucket_points(p.bucket, bucket_for(o.runs)),
               resolved_at = now()
          FROM o
         WHERE p.match_id = ${matchId} AND p.game_no = ${ball.game}
           AND p.innings = ${ball.innings} AND p.over = ${ball.over}
           AND p.status = 'open'
        RETURNING p.user_id, p.bucket, p.points, o.runs`);
      scored = settled.rows.map((r) => ({
        userId: r.user_id,
        bucket: r.bucket as Bucket,
        points: Number(r.points),
        actualRuns: Number(r.runs),
      }));
    }

    // 6b. The innings ended: void everything still open in it.
    let voided: VoidedPrediction[] = [];
    if (inningsEnd) {
      const res = await tx.execute<VoidedRow>(sql`
        UPDATE predictions SET status = 'void', resolved_at = now()
         WHERE match_id = ${matchId} AND game_no = ${ball.game}
           AND innings = ${ball.innings} AND status = 'open'
        RETURNING user_id, game_no, innings, over, bucket`);
      voided = res.rows.map(toVoided);
    }

    // 6c. The game ended: start the next loop. `seq` keeps counting.
    if (events.some((e) => e.type === 'game_end')) {
      await tx.execute(sql`UPDATE matches SET game_no = game_no + 1 WHERE id = ${matchId}`);
    }

    return { ball: stored!, events, scored, voided, next };
  });
}

/**
 * Rebuilds the engine state from the snapshot row. The over in progress (its deliveries, runs and
 * wickets) is not stored in match_state; it is read from that over's balls (balls_over_idx).
 */
async function toInningsState(
  tx: Pick<Db, 'execute' | 'select'>,
  matchId: string,
  row: StateRow,
  overs: number,
  roster: Roster,
): Promise<InningsState> {
  const innings = row.innings === 2 ? 2 : 1;
  const base = roster.startInnings({
    game: row.game_no,
    innings,
    battingTeam: row.batting_team_id,
    oversPerInnings: overs,
    target: row.target,
  });
  if (base.bowlingTeam !== row.bowling_team_id) {
    throw new LedgerError(`${row.bowling_team_id} cannot bowl to ${row.batting_team_id}.`);
  }

  let overRuns = 0;
  let overWickets = 0;
  let overDeliveries = 0;
  const currentOver = Math.floor(row.legal_balls / CRICKET.BALLS_PER_OVER);
  if (row.last_ball_over === currentOver) {
    const [o] = await tx
      .select({
        deliveries: sql<number>`count(*)::int`,
        runs: sql<number>`COALESCE(sum(${balls.totalRuns}), 0)::int`,
        wickets: sql<number>`count(${balls.wicketKind})::int`,
      })
      .from(balls)
      .where(
        and(
          eq(balls.matchId, matchId),
          eq(balls.gameNo, row.game_no),
          eq(balls.innings, innings),
          eq(balls.over, currentOver),
        ),
      );
    overDeliveries = o?.deliveries ?? 0;
    overRuns = o?.runs ?? 0;
    overWickets = o?.wickets ?? 0;
  }

  return {
    ...base,
    runs: row.runs,
    wickets: row.wickets,
    legalBalls: row.legal_balls,
    lastBallOver: row.last_ball_over,
    strikerId: row.striker_id,
    nonStrikerId: row.non_striker_id,
    bowlerId: row.bowler_id,
    lastOverBowlerId: row.last_over_bowler_id,
    nextBatterOrder: row.next_batter_order,
    overRuns,
    overWickets,
    overDeliveries,
  };
}

export interface ResetGameResult {
  /** The new game number. */
  game: number;
  battingTeam: string;
  bowlingTeam: string;
  /** Open predictions of the abandoned game that were voided. */
  voided: VoidedPrediction[];
  next: InningsState;
  /** The last ball bowled before the reset, which `game_start` follows (API §5.3). */
  atSeq: number;
}

/**
 * Admin `reset` (API §4.9): abandons the current game and starts the next loop. Same fence and
 * lock order as a ball (matches → match_state → predictions); no seq is used, since no ball is
 * written. The side that bowled first in the abandoned game bats first in the next one.
 */
export async function resetGame(
  db: Db,
  input: Pick<WriteBallInput, 'matchId' | 'epoch' | 'roster'>,
): Promise<ResetGameResult> {
  const { matchId, epoch, roster } = input;
  return db.transaction(async (tx) => {
    const fenced = await tx.execute<{ game_no: number; overs: number }>(sql`
      UPDATE matches SET game_no = game_no + 1, updated_at = now()
       WHERE id = ${matchId} AND leader_epoch = ${epoch}
      RETURNING game_no, overs_per_innings AS overs`);
    const head = fenced.rows[0];
    if (!head) throw new NotLeaderError(matchId, epoch);

    const locked = await tx.execute<StateRow>(sql`
      SELECT * FROM match_state WHERE match_id = ${matchId} FOR UPDATE`);
    const row = locked.rows[0];
    if (!row) throw new LedgerError(`No match_state for ${matchId}.`);
    if (row.game_no !== head.game_no - 1) {
      throw new LedgerError(`Game ${row.game_no} in match_state, ${head.game_no - 1} in matches.`);
    }

    const voidedRes = await tx.execute<VoidedRow>(sql`
      UPDATE predictions SET status = 'void', resolved_at = now()
       WHERE match_id = ${matchId} AND game_no = ${row.game_no} AND status = 'open'
      RETURNING user_id, game_no, innings, over, bucket`);

    const battingFirst = row.innings === 1 ? row.bowling_team_id : row.batting_team_id;
    const next = roster.startInnings({
      game: head.game_no,
      innings: 1,
      battingTeam: battingFirst,
      oversPerInnings: head.overs,
    });
    await tx
      .update(matchState)
      .set({
        gameNo: next.game,
        innings: 1,
        battingTeamId: next.battingTeam,
        bowlingTeamId: next.bowlingTeam,
        runs: 0,
        wickets: 0,
        legalBalls: 0,
        lastBallOver: -1,
        target: null,
        strikerId: next.strikerId,
        nonStrikerId: next.nonStrikerId,
        bowlerId: null,
        lastOverBowlerId: null,
        nextBatterOrder: next.nextBatterOrder,
        updatedAt: sql`now()`,
      })
      .where(eq(matchState.matchId, matchId));

    return {
      game: next.game,
      battingTeam: next.battingTeam,
      bowlingTeam: next.bowlingTeam,
      voided: voidedRes.rows.map(toVoided),
      next,
      atSeq: Number(row.last_seq),
    };
  });
}
