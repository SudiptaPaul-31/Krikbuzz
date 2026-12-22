// GET /api/matches/:id/leaderboard (API §4.5) and the Redis projection (ARCHITECTURE §9, DATABASE
// §7): real balls, real predictions, the leader's projectOver, and the Postgres fallback.
import { drizzle } from 'drizzle-orm/node-postgres';
import { pino } from 'pino';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { composeApi } from '../../src/compose.js';
import * as schema from '../../src/db/schema.js';
import { createLeaderboardRepo, type LeaderboardRepo } from '../../src/modules/leaderboard/repo.js';
import { createRedis, type Redis } from '../../src/redis/client.js';
import { keys } from '../../src/redis/keys.js';
import { createLeaderboardStore } from '../../src/redis/leaderboard.js';
import { createMemoryRateLimiter } from '../../src/redis/rate-limit.js';
import { release } from '../../src/release.js';
import { writeBall, type Decide } from '../../src/sim/ball-writer.js';
import { nextDelivery, Rng } from '../../src/sim/outcome-model.js';
import { createSimRepo } from '../../src/sim/repo.js';
import {
  createTestDatabase,
  hasTestDatabase,
  requireInCi,
  SKIP_REASON,
  type TestDatabase,
} from '../db/harness.js';

const logger = pino({ level: 'silent' });
const REDIS_URL = process.env.TEST_REDIS_URL;
requireInCi('TEST_REDIS_URL', REDIS_URL);
const BUCKETS = ['0-5', '6-10', '11+'] as const;

describe.skipIf(!hasTestDatabase || !REDIS_URL)(`leaderboard (${SKIP_REASON})`, () => {
  let t: TestDatabase;
  let redis: Redis;
  /** With Redis: the projection path. */
  let withRedis: ReturnType<typeof composeApi>;
  /** Without Redis: straight from Postgres. */
  let pgOnly: ReturnType<typeof composeApi>;
  let bowl: () => ReturnType<typeof writeBall>;
  let lbRepo: LeaderboardRepo;
  const tokens: string[] = [];
  const ids: string[] = [];

  const board = (api: ReturnType<typeof composeApi>, query = '', token?: string) => {
    const req = request(api.app).get(`/api/matches/demo/leaderboard${query}`);
    return token ? req.set('Authorization', `Bearer ${token}`) : req;
  };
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
  const zset = async (scope: 'all' | { game: number }) => {
    const flat = await redis.zrange(keys.leaderboard('demo', scope), 0, -1, 'WITHSCORES');
    const out: Record<string, number> = {};
    for (let i = 0; i < flat.length; i += 2) out[flat[i]!] = Number(flat[i + 1]);
    return out;
  };
  const sqlPoints = async (game: number | null) => {
    const out: Record<string, number> = {};
    for (const r of await lbRepo.pointsByUser('demo', game)) out[r.userId] = r.points;
    return out;
  };

  /** Everyone predicts the next over, then it is bowled; scored overs are projected as the leader does. */
  async function playOver(): Promise<void> {
    const s = await position();
    const over = s.last_ball_over + 1;
    if (over < 20) {
      await Promise.all(
        tokens.map((tok, u) =>
          request(withRedis.app)
            .post('/api/matches/demo/predictions')
            .set('Authorization', `Bearer ${tok}`)
            .send({ innings: s.innings, over, bucket: BUCKETS[(u + over) % 3] })
            .expect((res) => expect([201, 409]).toContain(res.status)),
        ),
      );
    }
    for (;;) {
      const r = await bowl();
      if (r.scored.length) {
        await withRedis.leaderboard.projectOver(
          'demo',
          { game: r.ball.gameNo, innings: r.ball.innings, over: r.ball.over },
          r.scored,
        );
      }
      const now = await position();
      if (now.innings !== s.innings || now.game_no !== s.game_no) return;
      if (now.legal_balls >= (over + 1) * 6 && now.last_ball_over >= over) return;
    }
  }

  beforeAll(async () => {
    t = await createTestDatabase();
    await release({ DATABASE_MIGRATE_URL: t.urlFor('krikbuzz_migrate') });
    const db = drizzle(t.app, { schema });
    redis = createRedis({ url: REDIS_URL!, logger, keyPrefix: `t:${t.name}:` });
    const simRepo = createSimRepo(db);
    const roster = await simRepo.loadRoster('demo');
    const epoch = await simRepo.takeEpoch('demo');
    const decide: Decide = (state, rngState) => {
      const rng = new Rng(rngState);
      return { delivery: nextDelivery(state, rng, roster), rngState: rng.state };
    };
    lbRepo = createLeaderboardRepo(db);
    bowl = () => writeBall(db, { matchId: 'demo', epoch, roster, decide });
    const common = {
      logger,
      db,
      trustProxyHops: 1,
      jwt: { secret: 'leaderboard-test-secret-at-least-thirty-two', ttlSeconds: 3600 },
      adminEmails: new Set<string>(),
      signupPerMinute: 1000,
      leaderboardCacheMs: 0,
    };
    withRedis = composeApi({ ...common, redis, limiter: createMemoryRateLimiter() });
    pgOnly = composeApi({ ...common, redis: undefined, limiter: createMemoryRateLimiter() });
    for (let n = 1; n <= 8; n++) {
      const res = await request(withRedis.app)
        .post('/api/auth/signup')
        .send({ email: `lb${n}@example.com`, password: 'correct horse battery', name: `Fan ${n}` });
      tokens.push(res.body.token);
      ids.push(res.body.user.id);
    }
  }, 60_000);

  afterAll(async () => {
    redis?.disconnect();
    await t?.drop();
  });

  it('an empty board: {leaderboard: []}, cacheable when anonymous', async () => {
    const res = await board(withRedis);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ leaderboard: [] });
    expect(res.headers['cache-control']).toBe('public, max-age=2');
  });

  it('after several overs, the Redis projection equals the ledger and both read paths agree', async () => {
    await withRedis.leaderboard.rebuild('demo'); // as on taking the lead
    for (let i = 0; i < 6; i++) await playOver();
    const game = (await position()).game_no;
    expect(await zset('all')).toEqual(await sqlPoints(null));
    expect(await zset({ game })).toEqual(await sqlPoints(game));

    for (const scope of ['', '?scope=all', '?scope=game']) {
      const a = await board(withRedis, scope);
      const b = await board(pgOnly, scope);
      expect(a.status).toBe(200);
      expect(a.body).toEqual(b.body);
    }
    const rows = (await board(withRedis)).body.leaderboard;
    expect(rows.length).toBeGreaterThan(0);
    expect(Object.keys(rows[0]).sort()).toEqual(
      ['exact', 'name', 'near', 'points', 'rank', 'userId'].sort(),
    );
    for (let i = 1; i < rows.length; i++) {
      expect(rows[i].points).toBeLessThanOrEqual(rows[i - 1].points);
      expect(rows[i].rank).toBeGreaterThanOrEqual(rows[i - 1].rank);
    }
  }, 120_000);

  it('re-applying an over changes nothing', async () => {
    const before = await zset('all');
    const store = createLeaderboardStore(redis);
    const game = (await position()).game_no;
    const scoredRow = (
      await t.migrate.query<{ innings: number; over: number }>(
        `SELECT innings, over FROM predictions WHERE status = 'scored' AND game_no = $1 LIMIT 1`,
        [game],
      )
    ).rows[0]!;
    const result = await store.applyOver(
      'demo',
      { game, innings: scoredRow.innings, over: scoredRow.over },
      ids.map((userId) => ({ userId, points: 10 })),
    );
    expect(result).toBe('duplicate');
    expect(await zset('all')).toEqual(before);
  });

  it('lost boards: reads fall back to Postgres, and the next over rebuilds them exactly', async () => {
    const expected = (await board(withRedis)).body;
    const game = (await position()).game_no;
    await redis.del(keys.leaderboard('demo', 'all'), keys.leaderboard('demo', { game }));
    expect((await board(withRedis)).body).toEqual(expected);

    // Play until an over scores; projectOver finds the board missing and rebuilds instead.
    for (let i = 0; i < 4 && Object.keys(await zset('all')).length === 0; i++) await playOver();
    expect(await zset('all')).toEqual(await sqlPoints(null));
    expect((await board(withRedis)).body).toEqual((await board(pgOnly)).body);
  }, 120_000);

  it('me: with a token and a scored prediction; never for anonymous, bad tokens or non-players', async () => {
    const res = await board(withRedis, '', tokens[0]);
    expect(res.headers['cache-control']).toBe('private, no-store');
    expect(res.body.me).toMatchObject({ userId: ids[0], name: 'Fan 1' });
    const fromPg = await board(pgOnly, '', tokens[0]);
    expect(fromPg.body.me).toEqual(res.body.me);
    const listed = res.body.leaderboard.find((e: { userId: string }) => e.userId === ids[0]);
    if (listed) expect(listed).toEqual(res.body.me);

    expect((await board(withRedis)).body.me).toBeUndefined();
    const bad = await board(withRedis, '', 'not.a.jwt');
    expect(bad.status).toBe(200);
    expect(bad.body.me).toBeUndefined();

    const fresh = await request(withRedis.app)
      .post('/api/auth/signup')
      .send({ email: 'lb-new@example.com', password: 'correct horse battery', name: 'New' });
    expect((await board(withRedis, '', fresh.body.token)).body.me).toBeUndefined();
  });

  it('400 for a bad scope, 404 for an unknown match', async () => {
    const bad = await board(withRedis, '?scope=week');
    expect(bad.status).toBe(400);
    expect(bad.body.error.code).toBe('VALIDATION_FAILED');
    const missing = await request(withRedis.app).get('/api/matches/nope/leaderboard');
    expect(missing.status).toBe(404);
    expect(missing.body.error.code).toBe('MATCH_NOT_FOUND');
  });
});
