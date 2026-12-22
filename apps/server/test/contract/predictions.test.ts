// POST /api/matches/:id/predictions and GET …/predictions/me (API §4.4) on a real database, with
// balls from the real ball writer, plus the over lock under concurrency (DATABASE §5.3).
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { pino } from 'pino';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { composeApi } from '../../src/compose.js';
import * as schema from '../../src/db/schema.js';
import { createMemoryRateLimiter } from '../../src/redis/rate-limit.js';
import { release } from '../../src/release.js';
import { writeBall, type Decide } from '../../src/sim/ball-writer.js';
import { nextDelivery, Rng } from '../../src/sim/outcome-model.js';
import { createSimRepo } from '../../src/sim/repo.js';
import {
  createTestDatabase,
  hasTestDatabase,
  SKIP_REASON,
  teardownSafe,
  type TestDatabase,
} from '../db/harness.js';

const logger = pino({ level: 'silent' });
const keysOf = (o: object) => Object.keys(o).sort();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe.skipIf(!hasTestDatabase)(`predictions routes (${SKIP_REASON})`, () => {
  let t: TestDatabase;
  let pool: pg.Pool;
  let app: ReturnType<typeof composeApi>['app'];
  let bowl: (n?: number) => Promise<void>;
  let users = 0;
  const userIds = new Map<string, string>();

  const signup = async (): Promise<string> => {
    const n = ++users;
    const res = await request(app)
      .post('/api/auth/signup')
      .send({ email: `fan${n}@example.com`, password: 'correct horse battery', name: `Fan ${n}` });
    expect(res.status).toBe(201);
    userIds.set(res.body.token, res.body.user.id);
    return res.body.token as string;
  };
  const predict = (token: string | null, body: object, match = 'demo') => {
    const req = request(app).post(`/api/matches/${match}/predictions`);
    return (token ? req.set('Authorization', `Bearer ${token}`) : req).send(body);
  };
  const mine = (token: string, query = '') =>
    request(app)
      .get(`/api/matches/demo/predictions/me${query}`)
      .set('Authorization', `Bearer ${token}`);
  const position = async () =>
    (
      await t.migrate.query<{ innings: number; legal_balls: number; last_ball_over: number }>(
        `SELECT innings, legal_balls, last_ball_over FROM match_state WHERE match_id = 'demo'`,
      )
    ).rows[0]!;
  /** Bowls until the next delivery is the first of a new over; returns that over. */
  const toOverStart = async () => {
    for (;;) {
      const s = await position();
      if (s.legal_balls % 6 === 0 && s.last_ball_over < s.legal_balls / 6) {
        return { innings: s.innings, over: s.legal_balls / 6 };
      }
      await bowl();
    }
  };

  beforeAll(async () => {
    t = await createTestDatabase();
    await release({ DATABASE_MIGRATE_URL: t.urlFor('krikbuzz_migrate') });
    // Enough connections for the concurrent inserts to really run at once.
    pool = teardownSafe(new pg.Pool({ connectionString: t.urlFor('krikbuzz_app'), max: 30 }));
    const db = drizzle(pool, { schema });
    const simRepo = createSimRepo(db);
    const roster = await simRepo.loadRoster('demo');
    const epoch = await simRepo.takeEpoch('demo');
    const decide: Decide = (state, rngState) => {
      const rng = new Rng(rngState);
      return { delivery: nextDelivery(state, rng, roster), rngState: rng.state };
    };
    bowl = async (n = 1) => {
      for (let i = 0; i < n; i++) await writeBall(db, { matchId: 'demo', epoch, roster, decide });
    };
    app = composeApi({
      logger,
      db,
      redis: undefined,
      trustProxyHops: 1,
      jwt: { secret: 'predictions-test-secret-at-least-thirty-two', ttlSeconds: 3600 },
      adminEmails: new Set(),
      signupPerMinute: 10_000,
      limiter: createMemoryRateLimiter(),
    }).app;
  }, 60_000);

  afterAll(async () => {
    await pool?.end();
    await t?.drop();
  });

  describe('before the first ball', () => {
    let token: string;
    beforeAll(async () => {
      token = await signup();
    });

    it('201 with the Prediction object, status open', async () => {
      const res = await predict(token, { innings: 1, over: 0, bucket: '6-10' });
      expect(res.status).toBe(201);
      expect(res.headers['cache-control']).toBe('no-store');
      expect(keysOf(res.body)).toEqual(['prediction']);
      const p = res.body.prediction;
      expect(keysOf(p)).toEqual(
        [
          'actualRuns',
          'bucket',
          'createdAt',
          'game',
          'id',
          'innings',
          'matchId',
          'over',
          'points',
          'status',
        ].sort(),
      );
      expect(p).toMatchObject({
        matchId: 'demo',
        game: 1,
        innings: 1,
        over: 0,
        bucket: '6-10',
        status: 'open',
        points: null,
        actualRuns: null,
      });
      expect(new Date(p.createdAt).toISOString()).toBe(p.createdAt);
    });

    it('a second prediction for the same over: 409 PREDICTION_EXISTS with the first one', async () => {
      const first = (await mine(token)).body.predictions[0];
      const res = await predict(token, { innings: 1, over: 0, bucket: '0-5' });
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('PREDICTION_EXISTS');
      expect(res.body.error.details.prediction).toEqual(first);
      expect(res.body.error.details.prediction.bucket).toBe('6-10');
    });

    it('over 0 of the next innings is open during innings 1; over 1 of it is not', async () => {
      expect((await predict(token, { innings: 2, over: 0, bucket: '11+' })).status).toBe(201);
      const res = await predict(token, { innings: 2, over: 1, bucket: '11+' });
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('OVER_LOCKED');
    });

    it.each([
      [{ innings: 1, over: 20, bucket: '0-5' }, 'over'],
      [{ innings: 1, over: -1, bucket: '0-5' }, 'over'],
      [{ innings: 1, over: 1.5, bucket: '0-5' }, 'over'],
      [{ innings: 3, over: 1, bucket: '0-5' }, 'innings'],
      [{ innings: 1, over: 1, bucket: '5-10' }, 'bucket'],
      [{ innings: 1, over: 1 }, 'bucket'],
    ])('400 VALIDATION_FAILED for %j', async (body, field) => {
      const res = await predict(token, body);
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_FAILED');
      expect(Object.keys(res.body.error.details.fields)).toContain(field);
    });

    it('401 without a token; 404 for an unknown match', async () => {
      const anon = await predict(null, { innings: 1, over: 1, bucket: '0-5' });
      expect(anon.status).toBe(401);
      expect(anon.body.error.code).toBe('UNAUTHORIZED');
      const missing = await predict(token, { innings: 1, over: 1, bucket: '0-5' }, 'nope');
      expect(missing.status).toBe(404);
      expect(missing.body.error.code).toBe('MATCH_NOT_FOUND');
      expect((await request(app).get('/api/matches/demo/predictions/me')).status).toBe(401);
      const me404 = await request(app)
        .get('/api/matches/nope/predictions/me')
        .set('Authorization', `Bearer ${token}`);
      expect(me404.status).toBe(404);
    });
  });

  describe('once the over has started', () => {
    it('409 OVER_LOCKED for a new prediction; /me shows the earlier one as locked', async () => {
      const token = await signup();
      const target = await toOverStart();
      expect((await predict(token, { ...target, bucket: '0-5' })).status).toBe(201);
      await bowl();
      const late = await predict(await signup(), { ...target, bucket: '0-5' });
      expect(late.status).toBe(409);
      expect(late.body.error.code).toBe('OVER_LOCKED');
      const res = await mine(token);
      expect(res.status).toBe(200);
      expect(res.headers['cache-control']).toBe('no-store');
      expect(keysOf(res.body)).toEqual(['predictions']);
      const row = res.body.predictions.find(
        (p: { over: number; innings: number }) =>
          p.over === target.over && p.innings === target.innings,
      );
      expect(row.status).toBe('locked');
    });

    it('/me: newest first, scope=game equals all within one game, bad scope is a 400', async () => {
      const token = await signup();
      const s = await position();
      const overs = [s.last_ball_over + 2, s.last_ball_over + 3].filter((o) => o < 20);
      for (const over of overs) {
        expect((await predict(token, { innings: s.innings, over, bucket: '6-10' })).status).toBe(
          201,
        );
      }
      const all = (await mine(token)).body.predictions;
      expect(all.map((p: { over: number }) => p.over)).toEqual([...overs].reverse());
      expect(all.every((p: { status: string }) => p.status === 'open')).toBe(true);
      expect((await mine(token, '?scope=game')).body.predictions).toEqual(all);
      const bad = await mine(token, '?scope=week');
      expect(bad.status).toBe(400);
      expect(bad.body.error.code).toBe('VALIDATION_FAILED');
    });
  });

  describe('the over lock under concurrency (DATABASE §5.3)', () => {
    it('inserts that arrive while a ball holds the row wait, then see the new over and fail', async () => {
      const target = await toOverStart();
      const tokens = await Promise.all(Array.from({ length: 20 }, signup));
      const client = await t.migrate.connect();
      try {
        await client.query('BEGIN');
        await client.query(`SELECT 1 FROM match_state WHERE match_id = 'demo' FOR UPDATE`);
        await client.query(`UPDATE match_state SET last_ball_over = $1 WHERE match_id = 'demo'`, [
          target.over,
        ]);
        let settled = 0;
        const pending = tokens.map((tok) =>
          predict(tok, { ...target, bucket: '6-10' }).then((r) => {
            settled++;
            return r;
          }),
        );
        await sleep(300);
        expect(settled).toBe(0); // blocked behind the "ball"
        await client.query('COMMIT');
        const results = await Promise.all(pending);
        expect(results.map((r) => r.body.error?.code)).toEqual(tokens.map(() => 'OVER_LOCKED'));
      } finally {
        // Put the over back so the real ball writer stays consistent.
        await client.query(`UPDATE match_state SET last_ball_over = $1 WHERE match_id = 'demo'`, [
          target.over - 1,
        ]);
        client.release();
      }
    });

    it('a ball waits for an insert that holds the row first', async () => {
      await toOverStart();
      const client = await t.migrate.connect();
      try {
        await client.query('BEGIN');
        await client.query(`SELECT 1 FROM match_state WHERE match_id = 'demo' FOR SHARE`);
        let done = false;
        const ball = bowl().then(() => {
          done = true;
        });
        await sleep(300);
        expect(done).toBe(false);
        await client.query('COMMIT');
        await ball;
        expect(done).toBe(true);
      } finally {
        client.release();
      }
    });

    it('50 inserts racing the over’s first ball: each is accepted or locked, never both or neither', async () => {
      for (let round = 0; round < 3; round++) {
        const target = await toOverStart();
        const tokens = await Promise.all(Array.from({ length: 50 }, signup));
        const requests = tokens.map(async (tok, i) => {
          await sleep(i % 10); // spread across the commit instant
          return predict(tok, { ...target, bucket: '0-5' });
        });
        const ball = sleep(4).then(() => bowl());
        const results = await Promise.all(requests);
        await ball;
        for (const r of results) {
          expect([201, 409]).toContain(r.status);
          if (r.status === 409) expect(r.body.error.code).toBe('OVER_LOCKED');
        }
        const accepted = results.filter((r) => r.status === 201).length;
        const stored = await t.migrate.query<{ n: number }>(
          `SELECT count(*)::int AS n FROM predictions p JOIN match_state s USING (match_id)
            WHERE p.match_id = 'demo' AND p.game_no = s.game_no
              AND p.innings = $1 AND p.over = $2 AND p.user_id = ANY($3::uuid[])`,
          [target.innings, target.over, tokens.map((tok) => userIds.get(tok))],
        );
        expect(stored.rows[0]!.n).toBe(accepted);
        // The over has started: nobody else gets in.
        const after = await predict(await signup(), { ...target, bucket: '0-5' });
        expect(after.body.error.code).toBe('OVER_LOCKED');
      }
    }, 60_000);
  });
});
