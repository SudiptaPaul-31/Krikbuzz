// Prediction races and settlement (TESTING §6.5, DATABASE §5.3, ARCHITECTURE §9): the over lock
// under real parallelism, concurrent duplicates, scoring for chosen over totals, voids on an
// all-out, and the leaderboard projection applied concurrently.
import { bucketOf, pointsFor, type Bucket, type Delivery } from '@krikbuzz/shared';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { pino } from 'pino';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { composeApi } from '../../src/compose.js';
import * as schema from '../../src/db/schema.js';
import { createPredictionsRepo } from '../../src/modules/predictions/repo.js';
import { createRedis, waitForRedis, type Redis } from '../../src/redis/client.js';
import { keys } from '../../src/redis/keys.js';
import { createLeaderboardStore } from '../../src/redis/leaderboard.js';
import { createMemoryRateLimiter } from '../../src/redis/rate-limit.js';
import { release } from '../../src/release.js';
import { resetGame, writeBall, type Decide } from '../../src/sim/ball-writer.js';
import { nextDelivery, Rng } from '../../src/sim/outcome-model.js';
import { createSimRepo } from '../../src/sim/repo.js';
import type { Roster } from '../../src/sim/roster.js';
import {
  createTestDatabase,
  hasTestDatabase,
  requireInCi,
  SKIP_REASON,
  teardownSafe,
  type TestDatabase,
} from '../db/harness.js';

const logger = pino({ level: 'silent' });
const REDIS_URL = process.env.TEST_REDIS_URL;
requireInCi('TEST_REDIS_URL', REDIS_URL);
const RACE_ROUNDS = 20;
const RACERS = 50;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const range = (n: number) => Array.from({ length: n }, (_, i) => i);

// Scripted deliveries. `dot`/`runs` keep the batter in; `wicket` bowls the striker.
const runs = (n: number): Delivery => ({
  runsBat: n,
  extra: { type: 'none', runs: 0 },
  wicket: null,
});
const wide: Delivery = { runsBat: 0, extra: { type: 'wide', runs: 1 }, wicket: null };

describe.skipIf(!hasTestDatabase)(`prediction concurrency (${SKIP_REASON})`, () => {
  let t: TestDatabase;
  let pool: pg.Pool;
  let db: ReturnType<typeof drizzle<typeof schema>>;
  let api: ReturnType<typeof composeApi>;
  let roster: Roster;
  let epoch: number;
  let repo: ReturnType<typeof createPredictionsRepo>;
  /** Deliveries to bowl next, in order; random ones once it is empty. */
  const script: Array<Delivery | 'wicket'> = [];
  const users: Array<{ id: string; token: string }> = [];

  const decide: Decide = (state, rngState) => {
    const next = script.shift();
    if (next === 'wicket') {
      return {
        delivery: {
          runsBat: 0,
          extra: { type: 'none', runs: 0 },
          wicket: { kind: 'bowled', playerOutId: state.strikerId, fielderId: null },
        },
        rngState,
      };
    }
    if (next) return { delivery: next, rngState };
    const rng = new Rng(rngState);
    return { delivery: nextDelivery(state, rng, roster), rngState: rng.state };
  };
  const bowl = () => writeBall(db, { matchId: 'demo', epoch, roster, decide });
  const position = async () =>
    (
      await t.migrate.query<{
        game_no: number;
        innings: number;
        legal_balls: number;
        last_ball_over: number;
      }>(
        `SELECT game_no, innings, legal_balls, last_ball_over FROM match_state WHERE match_id = 'demo'`,
      )
    ).rows[0]!;
  /** Bowls until the next delivery starts a new over; returns it. */
  const toOverStart = async () => {
    for (;;) {
      const s = await position();
      if (s.legal_balls % 6 === 0 && s.last_ball_over < s.legal_balls / 6) {
        return { game: s.game_no, innings: s.innings, over: s.legal_balls / 6 };
      }
      await bowl();
    }
  };
  /** A fresh game at over 0 of innings 1 (the admin reset path). */
  const freshGame = async () => {
    await resetGame(db, { matchId: 'demo', epoch, roster });
    return { ...(await toOverStart()) };
  };
  const insert = (userId: string, at: { innings: number; over: number }, bucket: Bucket) =>
    repo.insertIfOpen({
      id: crypto.randomUUID(),
      userId,
      matchId: 'demo',
      innings: at.innings,
      over: at.over,
      bucket,
    });
  const rowsFor = async (at: { game: number; innings: number; over: number }) =>
    (
      await t.migrate.query<{
        user_id: string;
        bucket: Bucket;
        status: string;
        points: number | null;
        actual_runs: number | null;
      }>(
        `SELECT user_id, bucket, status, points, actual_runs FROM predictions
          WHERE match_id = 'demo' AND game_no = $1 AND innings = $2 AND over = $3`,
        [at.game, at.innings, at.over],
      )
    ).rows;

  beforeAll(async () => {
    t = await createTestDatabase();
    await release({ DATABASE_MIGRATE_URL: t.urlFor('krikbuzz_migrate') });
    // One connection per racer, so the inserts really run at once.
    pool = teardownSafe(
      new pg.Pool({ connectionString: t.urlFor('krikbuzz_app'), max: RACERS + 5 }),
    );
    db = drizzle(pool, { schema });
    // Open every connection now, so round 0 races like the others.
    await Promise.all(range(RACERS + 5).map(() => pool.query('SELECT 1')));
    repo = createPredictionsRepo(db);
    const simRepo = createSimRepo(db);
    roster = await simRepo.loadRoster('demo');
    epoch = await simRepo.takeEpoch('demo');
    api = composeApi({
      logger,
      db,
      redis: undefined,
      trustProxyHops: 1,
      jwt: { secret: 'concurrency-test-secret-at-least-thirty-two', ttlSeconds: 3600 },
      adminEmails: new Set(),
      signupPerMinute: 10_000,
      limiter: createMemoryRateLimiter(),
    });
    // Users straight into the table: 50 bcrypt signups would dominate the run.
    for (const n of range(RACERS)) {
      const id = `00000000-0000-7000-8000-${String(n + 1).padStart(12, '0')}`;
      await t.migrate.query(
        `INSERT INTO users (id, email, password_hash, name) VALUES ($1, $2, $3, $4)`,
        [id, `racer${n}@example.com`, `$2b$12$${'a'.repeat(53)}`, `Racer ${n}`],
      );
      users.push({ id, token: api.tokens.sign({ id, role: 'fan', tokenVersion: 0 }) });
    }
  }, 60_000);

  afterAll(async () => {
    await pool?.end();
    await t?.drop();
  });

  describe('the over lock', () => {
    /** Accepted inserts per round: proof the rounds raced rather than all landing one side. */
    const acceptedPerRound: number[] = [];
    /**
     * The window the late inserts are spread over. How long a ball takes to reach the lock while
     * 50 inserts compete differs by machine (a laptop vs a CI runner), so each round adjusts it
     * from the last: everyone got in → the late inserts were early, widen it; no one did → narrow.
     */
    let spreadMs = 12;

    it.each(range(RACE_ROUNDS))(
      'round %i: 50 inserts racing the first ball → each accepted or locked, exactly the accepted stored',
      async () => {
        const target = await toOverStart();
        // Half the inserts go out with the ball; the rest are spread over `spreadMs`, the time
        // the ball takes to reach and hold the match_state lock, so inserts land before, during
        // and after its commit.
        const half = RACERS / 2;
        const first = users.slice(0, half).map((u) => insert(u.id, target, '6-10'));
        const ball = bowl();
        const second = users
          .slice(half)
          .map((u, i) => sleep((i / half) * spreadMs).then(() => insert(u.id, target, '6-10')));
        const results = await Promise.all([...first, ...second]);
        const written = await ball;
        expect(written.ball.over).toBe(target.over);

        expect(results.every((r) => r.kind === 'created' || r.kind === 'locked')).toBe(true);
        const accepted = new Set(
          results.flatMap((r) => (r.kind === 'created' ? [r.row.userId] : [])),
        );
        acceptedPerRound.push(accepted.size);
        if (accepted.size === RACERS) spreadMs = Math.min(spreadMs * 1.6, 500);
        else if (accepted.size === 0) spreadMs = Math.max(spreadMs / 1.6, 2);
        const stored = await rowsFor(target);
        expect(new Set(stored.map((r) => r.user_id))).toEqual(accepted);
        // Once the over has a ball, no one gets in.
        expect((await insert(users[0]!.id, target, '0-5')).kind).not.toBe('created');
      },
    );

    it('the rounds really raced: some had inserts on both sides of the ball', () => {
      expect(acceptedPerRound).toHaveLength(RACE_ROUNDS);
      expect(acceptedPerRound.filter((n) => n > 0 && n < RACERS).length).toBeGreaterThan(0);
    });

    it('inserts that queue behind an in-flight ball see its over and are all rejected', async () => {
      const target = await toOverStart();
      const client = await t.migrate.connect();
      try {
        await client.query('BEGIN');
        await client.query(`SELECT 1 FROM match_state WHERE match_id = 'demo' FOR UPDATE`);
        await client.query(`UPDATE match_state SET last_ball_over = $1 WHERE match_id = 'demo'`, [
          target.over,
        ]);
        let settled = 0;
        const pending = users.map((u) =>
          insert(u.id, target, '0-5').then((r) => {
            settled++;
            return r;
          }),
        );
        await new Promise((r) => setTimeout(r, 300));
        expect(settled).toBe(0); // all waiting on the row lock
        await client.query('COMMIT');
        expect((await Promise.all(pending)).map((r) => r.kind)).toEqual(users.map(() => 'locked'));
      } finally {
        await client.query(`UPDATE match_state SET last_ball_over = $1 WHERE match_id = 'demo'`, [
          target.over - 1,
        ]);
        client.release();
      }
    });

    it('a ball queues behind an insert that holds the row first', async () => {
      await toOverStart();
      const client = await t.migrate.connect();
      try {
        await client.query('BEGIN');
        await client.query(`SELECT 1 FROM match_state WHERE match_id = 'demo' FOR SHARE`);
        let done = false;
        const ball = bowl().then(() => {
          done = true;
        });
        await new Promise((r) => setTimeout(r, 300));
        expect(done).toBe(false);
        await client.query('COMMIT');
        await ball;
        expect(done).toBe(true);
      } finally {
        client.release();
      }
    });
  });

  describe('duplicates', () => {
    it.each(range(5))(
      'round %i: 20 parallel requests for one over from one fan → one 201, the rest PREDICTION_EXISTS',
      async (round) => {
        // A new over each round: start one, so the next is open and nobody has predicted it.
        let start = await toOverStart();
        if (start.over + 1 >= 20) start = await freshGame();
        await bowl();
        const at = { innings: start.innings, over: start.over + 1 };
        // A different fan each round: 20 requests each stays inside the 30/min limit.
        const fan = users[10 + round]!;
        const res = await Promise.all(
          range(20).map(() =>
            request(api.app)
              .post('/api/matches/demo/predictions')
              .set('Authorization', `Bearer ${fan.token}`)
              .send({ ...at, bucket: '11+' }),
          ),
        );
        const codes = res.map((r) => (r.status === 201 ? 'created' : r.body.error.code));
        expect(codes.filter((c) => c === 'created')).toHaveLength(1);
        expect(codes.filter((c) => c === 'PREDICTION_EXISTS')).toHaveLength(19);
        const winner = res.find((r) => r.status === 201)!.body.prediction;
        for (const r of res.filter((x) => x.status === 409)) {
          expect(r.body.error.details.prediction.id).toBe(winner.id);
        }
        const game = (await position()).game_no;
        const stored = (await rowsFor({ game, ...at })).filter((r) => r.user_id === fan.id);
        expect(stored).toHaveLength(1);
      },
    );
  });

  describe('scoring at the over end', () => {
    it.each([
      [0, [runs(0), runs(0), runs(0), runs(0), runs(0), runs(0)]],
      [5, [runs(1), runs(1), runs(1), runs(1), runs(1), runs(0)]],
      [6, [wide, runs(1), runs(1), runs(1), runs(1), runs(1), runs(0)]], // extras count
      [10, [runs(4), runs(4), runs(1), runs(1), runs(0), runs(0)]],
      [11, [runs(6), runs(4), runs(1), runs(0), runs(0), runs(0)]],
      [24, [runs(4), runs(4), runs(4), runs(4), runs(4), runs(4)]],
    ] as const)('an over of %i runs: exact 10, adjacent 3, otherwise 0', async (total, balls) => {
      const at = await freshGame();
      const buckets: Bucket[] = ['0-5', '6-10', '11+'];
      for (const [i, bucket] of buckets.entries()) {
        expect((await insert(users[i]!.id, at, bucket)).kind).toBe('created');
      }
      script.push(...balls);
      let scored: Awaited<ReturnType<typeof bowl>>['scored'] = [];
      for (const _ of balls) scored = (await bowl()).scored;
      expect(script).toHaveLength(0);

      const actual = bucketOf(total);
      const expected = buckets.map((b, i) => ({
        user_id: users[i]!.id,
        bucket: b,
        status: 'scored',
        points: pointsFor(b, actual),
        actual_runs: total,
      }));
      const byUser = (a: { user_id: string }, b: { user_id: string }) =>
        a.user_id.localeCompare(b.user_id);
      expect((await rowsFor(at)).sort(byUser)).toEqual(expected.sort(byUser));
      // The writer returned the same settlements, for the results and the leaderboard.
      expect(scored.map((s) => [s.userId, s.bucket, s.points, s.actualRuns]).sort()).toEqual(
        expected.map((e) => [e.user_id, e.bucket, e.points, e.actual_runs]).sort(),
      );
    });
  });

  it('all out mid-over: that over and later ones are void; over 0 of the next innings stays open', async () => {
    const at = await freshGame(); // innings 1, over 0
    const u = users[3]!;
    await insert(u.id, at, '0-5'); // over 0: completes, so it is scored
    await insert(u.id, { innings: 1, over: 1 }, '0-5'); // over 1: all out on its 4th ball
    await insert(u.id, { innings: 1, over: 5 }, '6-10'); // never bowled
    await insert(u.id, { innings: 2, over: 0 }, '11+'); // next innings: unaffected
    script.push(...range(10).map(() => 'wicket' as const));
    const voided = [];
    for (const _ of range(10)) voided.push(...(await bowl()).voided);
    expect(script).toHaveLength(0);
    expect((await position()).innings).toBe(2);

    const status = async (innings: number, over: number) =>
      (await rowsFor({ game: at.game, innings, over })).find((r) => r.user_id === u.id);
    expect(await status(1, 0)).toMatchObject({ status: 'scored', points: 10, actual_runs: 0 });
    expect(await status(1, 1)).toMatchObject({ status: 'void', points: null, actual_runs: null });
    expect(await status(1, 5)).toMatchObject({ status: 'void', points: null });
    expect(await status(2, 0)).toMatchObject({ status: 'open', points: null });
    expect(voided.map((v) => [v.innings, v.over]).sort()).toEqual([
      [1, 1],
      [1, 5],
    ]);
  });

  describe.skipIf(!REDIS_URL)('leaderboard projection', () => {
    let redis: Redis;
    beforeAll(async () => {
      redis = createRedis({ url: REDIS_URL!, logger, keyPrefix: `t:${t.name}:` });
      expect(await waitForRedis(redis)).toBe(true);
    });
    afterAll(() => redis?.disconnect());

    it('the same over applied 10 times at once counts once', async () => {
      const store = createLeaderboardStore(redis);
      const scored = users
        .slice(0, 5)
        .map((u, i) => ({ userId: u.id, points: [10, 3, 0][i % 3]! }));
      await store.rebuild('demo', 1, [], [], []);
      await redis.zadd(keys.leaderboard('demo', 'all'), 0, 'seed'); // the board exists
      const over = { game: 1, innings: 1, over: 7 };
      const results = await Promise.all(range(10).map(() => store.applyOver('demo', over, scored)));
      expect(results.filter((r) => r === 'applied')).toHaveLength(1);
      expect(results.filter((r) => r === 'duplicate')).toHaveLength(9);
      for (const s of scored) {
        expect(Number(await redis.zscore(keys.leaderboard('demo', 'all'), s.userId))).toBe(
          s.points,
        );
        expect(Number(await redis.zscore(keys.leaderboard('demo', { game: 1 }), s.userId))).toBe(
          s.points,
        );
      }
    });
  });
});
