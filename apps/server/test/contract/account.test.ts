// Account management contract (API.md §4.2 and §4.11 version 1.1, AUTHENTICATION.md §8 and the
// management rows of §15.2) against a real Postgres and, when TEST_REDIS_URL is set, Redis.
import { randomBytes } from 'node:crypto';
import { AdminUsersResponse, AuthResponse, ErrorEnvelope, MeResponse } from '@krikbuzz/shared';
import { drizzle } from 'drizzle-orm/node-postgres';
import { pino } from 'pino';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { composeApi } from '../../src/compose.js';
import * as schema from '../../src/db/schema.js';
import { seed } from '../../src/db/seed.js';
import { hashPassword } from '../../src/modules/auth/passwords.js';
import { createRedis, waitForRedis, type Redis } from '../../src/redis/client.js';
import { createMemoryRateLimiter } from '../../src/redis/rate-limit.js';
import {
  createTestDatabase,
  hasTestDatabase,
  requireInCi,
  SKIP_REASON,
  type TestDatabase,
} from '../db/harness.js';

const SECRET = 'account-test-secret-at-least-thirty-two-chars';
const ADMIN = 'chief@example.com';
const OTHER_ADMIN = 'deputy@example.com';
const PASSWORD = 'correct-horse-9';
const REDIS_URL = process.env.TEST_REDIS_URL;
requireInCi('TEST_REDIS_URL', REDIS_URL);
const logger = pino({ level: 'silent' });
const run = randomBytes(3).toString('hex');
const uniqueEmail = (tag: string) => `${tag}-${run}-${randomBytes(3).toString('hex')}@example.com`;

describe.skipIf(!hasTestDatabase)(`account management contract (${SKIP_REASON})`, () => {
  let t: TestDatabase;
  let redis: Redis | undefined;
  let app: ReturnType<typeof composeApi>['app'];
  let admin: { token: string; id: string };

  const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
  async function signup(email = uniqueEmail('fan'), name = 'Fan') {
    const res = await request(app)
      .post('/api/auth/signup')
      .send({ email, password: PASSWORD, name });
    expect(res.status).toBe(201);
    const body = AuthResponse.parse(res.body);
    return { token: body.token, id: body.user.id, email };
  }
  const login = (email: string, password: string) =>
    request(app).post('/api/auth/login').send({ email, password });
  const me = (token: string) => request(app).get('/api/auth/me').set(bearer(token));

  beforeAll(async () => {
    t = await createTestDatabase();
    await seed(
      drizzle(t.migrate, { schema }),
      {
        DATABASE_MIGRATE_URL: 'unused',
        ADMIN_EMAILS: [],
        DEMO_FAN_EMAIL: 'fan@krikbuzz.demo',
        DEMO_FAN_PASSWORD: 'demo-fan-pass-1',
        OVERS_PER_INNINGS: 20,
      },
      hashPassword,
    );
    redis = REDIS_URL
      ? createRedis({ url: REDIS_URL, logger, keyPrefix: `t:${t.name}:` })
      : undefined;
    if (redis) expect(await waitForRedis(redis)).toBe(true);
    app = composeApi({
      logger,
      db: drizzle(t.app, { schema }),
      redis,
      trustProxyHops: 1,
      jwt: { secret: SECRET, ttlSeconds: 86_400 },
      adminEmails: new Set([ADMIN, OTHER_ADMIN]),
      signupPerMinute: 10_000,
      leaderboardCacheMs: 0,
      // A fresh limiter per app: login limits from other files never leak in.
      limiter: createMemoryRateLimiter(),
    }).app;
    admin = await signup(ADMIN, 'Chief');
  }, 60_000);

  afterAll(async () => {
    await redis?.quit();
    await t?.drop();
  });

  describe('PATCH /api/auth/me', () => {
    it('renames, returning exactly {user}', async () => {
      const fan = await signup();
      const res = await request(app)
        .patch('/api/auth/me')
        .set(bearer(fan.token))
        .send({ name: '  Ravi  ', email: 'evil@example.com', role: 'admin' });
      expect(res.status).toBe(200);
      expect(MeResponse.parse(res.body).user).toMatchObject({
        id: fan.id,
        email: fan.email,
        name: 'Ravi',
        role: 'fan',
      });
      expect(res.headers['cache-control']).toBe('no-store');
      expect((await me(fan.token)).body.user.name).toBe('Ravi');
    });

    it('400 for an empty or 51-character name, 401 without a token', async () => {
      const fan = await signup();
      for (const name of ['   ', 'x'.repeat(51)]) {
        const res = await request(app).patch('/api/auth/me').set(bearer(fan.token)).send({ name });
        expect(res.status).toBe(400);
        expect(res.body.error.details.fields).toHaveProperty('name');
      }
      const anon = await request(app).patch('/api/auth/me').send({ name: 'Nobody' });
      expect(anon.status).toBe(401);
      expect(anon.headers['www-authenticate']).toContain('Bearer');
    });
  });

  describe('POST /api/auth/password', () => {
    it('keeps this device signed in with a new token and signs every other one out', async () => {
      const fan = await signup();
      const otherDevice = AuthResponse.parse((await login(fan.email, PASSWORD)).body).token;
      const res = await request(app)
        .post('/api/auth/password')
        .set(bearer(fan.token))
        .send({ currentPassword: PASSWORD, newPassword: 'new-staple-77' });
      expect(res.status).toBe(200);
      const next = AuthResponse.parse(res.body);
      expect(Object.keys(res.body).sort()).toEqual(['token', 'user']);
      expect((await me(fan.token)).status).toBe(401);
      expect((await me(otherDevice)).status).toBe(401);
      expect((await me(next.token)).status).toBe(200);
      expect((await login(fan.email, PASSWORD)).status).toBe(401);
      expect((await login(fan.email, 'new-staple-77')).status).toBe(200);
    });

    it('401 INVALID_CREDENTIALS for a wrong current password, which changes nothing', async () => {
      const fan = await signup();
      const res = await request(app)
        .post('/api/auth/password')
        .set(bearer(fan.token))
        .send({ currentPassword: 'not-my-password', newPassword: 'new-staple-77' });
      expect(res.status).toBe(401);
      expect(ErrorEnvelope.parse(res.body).error.code).toBe('INVALID_CREDENTIALS');
      expect((await me(fan.token)).status).toBe(200);
      expect((await login(fan.email, PASSWORD)).status).toBe(200);
    });

    it('400 for a 7-character new password', async () => {
      const fan = await signup();
      const res = await request(app)
        .post('/api/auth/password')
        .set(bearer(fan.token))
        .send({ currentPassword: PASSWORD, newPassword: 'short-7' });
      expect(res.status).toBe(400);
      expect(res.body.error.details.fields).toHaveProperty('newPassword');
    });

    it('allows 5 password checks per user per 15 minutes, then 429 with Retry-After', async () => {
      const fan = await signup();
      const attempt = () =>
        request(app)
          .post('/api/auth/password')
          .set(bearer(fan.token))
          .send({ currentPassword: 'guess-guess-1', newPassword: 'new-staple-77' });
      for (let i = 0; i < 5; i++) expect((await attempt()).status).toBe(401);
      const limited = await attempt();
      expect(limited.status).toBe(429);
      expect(Number(limited.headers['retry-after'])).toBeGreaterThan(0);
      // The same budget covers account deletion.
      const del = await request(app)
        .delete('/api/auth/me')
        .set(bearer(fan.token))
        .send({ password: PASSWORD });
      expect(del.status).toBe(429);
    });
  });

  describe('POST /api/auth/logout-all', () => {
    it('204, and every earlier token stops working, this one included', async () => {
      const fan = await signup();
      const second = AuthResponse.parse((await login(fan.email, PASSWORD)).body).token;
      const res = await request(app).post('/api/auth/logout-all').set(bearer(fan.token));
      expect(res.status).toBe(204);
      expect((await me(fan.token)).status).toBe(401);
      expect((await me(second)).status).toBe(401);
      const fresh = AuthResponse.parse((await login(fan.email, PASSWORD)).body).token;
      expect((await me(fresh)).status).toBe(200);
    });

    it('401 without a token', async () => {
      expect((await request(app).post('/api/auth/logout-all')).status).toBe(401);
    });
  });

  describe('DELETE /api/auth/me', () => {
    it('removes the account and its predictions, push rows and board entries; chat stays', async () => {
      const fan = await signup(uniqueEmail('leaving'), 'Leaving Fan');
      await t.migrate.query(
        `INSERT INTO predictions (id, user_id, match_id, game_no, innings, over, bucket, status,
                                  points, actual_runs, resolved_at)
         VALUES (gen_random_uuid(), $1, 'demo', 1, 1, 0, '6-10', 'scored', 3, 7, now())`,
        [fan.id],
      );
      await t.migrate.query(
        `INSERT INTO push_subscriptions (id, user_id, endpoint, p256dh, auth)
         VALUES (gen_random_uuid(), $1, 'https://push.example.com/x', 'k', 'a')`,
        [fan.id],
      );
      await t.migrate.query(
        `INSERT INTO chat_messages (id, match_id, user_id, author_name, text, moderation_source)
         VALUES (gen_random_uuid(), 'demo', $1, 'Leaving Fan', 'What a catch', 'local')`,
        [fan.id],
      );
      const game = (await t.migrate.query(`SELECT game_no FROM matches WHERE id = 'demo'`)).rows[0]
        .game_no as number;
      if (redis) {
        await redis.zadd('lb:demo:all', 3, fan.id);
        await redis.zadd(`lb:demo:game:${game}`, 3, fan.id);
      }

      const res = await request(app)
        .delete('/api/auth/me')
        .set(bearer(fan.token))
        .send({ password: PASSWORD });
      expect(res.status).toBe(204);
      expect((await me(fan.token)).status).toBe(401);
      expect((await login(fan.email, PASSWORD)).status).toBe(401);

      const count = async (sql: string) => Number((await t.migrate.query(sql, [fan.id])).rows[0].n);
      expect(await count('SELECT count(*) AS n FROM users WHERE id = $1')).toBe(0);
      expect(await count('SELECT count(*) AS n FROM predictions WHERE user_id = $1')).toBe(0);
      expect(await count('SELECT count(*) AS n FROM push_subscriptions WHERE user_id = $1')).toBe(
        0,
      );
      const chat = await t.migrate.query(
        `SELECT user_id, author_name FROM chat_messages WHERE text = 'What a catch'`,
      );
      expect(chat.rows).toEqual([{ user_id: null, author_name: 'Deleted fan' }]);
      if (redis) {
        expect(await redis.zscore('lb:demo:all', fan.id)).toBeNull();
        expect(await redis.zscore(`lb:demo:game:${game}`, fan.id)).toBeNull();
      }
    });

    it('401 INVALID_CREDENTIALS for a wrong password, and the account stays', async () => {
      const fan = await signup();
      const res = await request(app)
        .delete('/api/auth/me')
        .set(bearer(fan.token))
        .send({ password: 'not-my-password' });
      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe('INVALID_CREDENTIALS');
      expect((await me(fan.token)).status).toBe(200);
    });

    it('400 without a password', async () => {
      const fan = await signup();
      const res = await request(app).delete('/api/auth/me').set(bearer(fan.token)).send({});
      expect(res.status).toBe(400);
      expect(res.body.error.details.fields).toHaveProperty('password');
    });
  });

  describe('GET /api/admin/users', () => {
    it('403 for a fan, 401 without a token', async () => {
      const fan = await signup();
      expect((await request(app).get('/api/admin/users').set(bearer(fan.token))).status).toBe(403);
      expect((await request(app).get('/api/admin/users')).status).toBe(401);
    });

    it('lists newest first with exactly {users[{id,email,name,role,createdAt}], nextCursor}', async () => {
      const older = await signup(uniqueEmail('listed'), 'Older');
      const newer = await signup(uniqueEmail('listed'), 'Newer');
      const res = await request(app)
        .get('/api/admin/users')
        .query({ query: `listed-${run}` })
        .set(bearer(admin.token));
      expect(res.status).toBe(200);
      expect(res.headers['cache-control']).toBe('no-store');
      const body = AdminUsersResponse.parse(res.body);
      expect(body.users.map((u) => u.id)).toEqual([newer.id, older.id]);
      expect(Object.keys(res.body.users[0]).sort()).toEqual([
        'createdAt',
        'email',
        'id',
        'name',
        'role',
      ]);
      expect(body.nextCursor).toBeNull();
      expect(JSON.stringify(res.body)).not.toMatch(/password|token/i);
    });

    it('pages by cursor and matches a name prefix in any case', async () => {
      const tag = `Pager${run}`;
      const a = await signup(uniqueEmail('p'), `${tag} A`);
      const b = await signup(uniqueEmail('p'), `${tag} B`);
      const first = await request(app)
        .get('/api/admin/users')
        .query({ query: tag.toLowerCase(), limit: 1 })
        .set(bearer(admin.token));
      const page1 = AdminUsersResponse.parse(first.body);
      expect(page1.users.map((u) => u.id)).toEqual([b.id]);
      expect(page1.nextCursor).toBe(b.id);
      const second = await request(app)
        .get('/api/admin/users')
        .query({ query: tag, limit: 1, cursor: page1.nextCursor })
        .set(bearer(admin.token));
      const page2 = AdminUsersResponse.parse(second.body);
      expect(page2.users.map((u) => u.id)).toEqual([a.id]);
    });

    it('treats % and _ in a search as plain characters', async () => {
      const res = await request(app)
        .get('/api/admin/users')
        .query({ query: '%' })
        .set(bearer(admin.token));
      expect(res.status).toBe(200);
      expect(res.body.users).toEqual([]);
    });

    it('400 for limit 101 or a cursor that is not an id', async () => {
      for (const query of [{ limit: 101 }, { limit: 0 }, { cursor: 'abc' }]) {
        const res = await request(app)
          .get('/api/admin/users')
          .query(query)
          .set(bearer(admin.token));
        expect(res.status).toBe(400);
      }
    });
  });

  describe('DELETE /api/admin/users/:id', () => {
    it('deletes a fan: 204, and the fan is signed out', async () => {
      const fan = await signup();
      const res = await request(app).delete(`/api/admin/users/${fan.id}`).set(bearer(admin.token));
      expect(res.status).toBe(204);
      expect((await me(fan.token)).status).toBe(401);
    });

    it('403 for the caller or another admin, 404 for an unknown id, 400 for a bad id', async () => {
      const deputy = await signup(OTHER_ADMIN, 'Deputy');
      const self = await request(app)
        .delete(`/api/admin/users/${admin.id}`)
        .set(bearer(admin.token));
      expect(self.status).toBe(403);
      expect(self.body.error.code).toBe('FORBIDDEN');
      const other = await request(app)
        .delete(`/api/admin/users/${deputy.id}`)
        .set(bearer(admin.token));
      expect(other.status).toBe(403);
      const unknown = await request(app)
        .delete('/api/admin/users/01940f6e-0000-7000-8000-000000000000')
        .set(bearer(admin.token));
      expect(unknown.status).toBe(404);
      expect(unknown.body.error.code).toBe('NOT_FOUND');
      const bad = await request(app).delete('/api/admin/users/nope').set(bearer(admin.token));
      expect(bad.status).toBe(400);
      expect((await me(deputy.token)).status).toBe(200);
    });

    it('403 for a fan', async () => {
      const fan = await signup();
      const victim = await signup();
      const res = await request(app).delete(`/api/admin/users/${victim.id}`).set(bearer(fan.token));
      expect(res.status).toBe(403);
      expect((await me(victim.token)).status).toBe(200);
    });
  });

  it('never logs a password, token or email during account changes', async () => {
    const lines: string[] = [];
    const capture = pino({ level: 'info' }, { write: (l: string) => lines.push(l) });
    const logged = composeApi({
      logger: capture,
      db: drizzle(t.app, { schema }),
      redis,
      trustProxyHops: 1,
      jwt: { secret: SECRET, ttlSeconds: 86_400 },
      adminEmails: new Set([ADMIN]),
      signupPerMinute: 10_000,
      limiter: createMemoryRateLimiter(),
    }).app;
    const email = uniqueEmail('quiet');
    const s = await request(logged)
      .post('/api/auth/signup')
      .send({ email, password: 'very-secret-pw', name: 'Q' });
    const changed = await request(logged)
      .post('/api/auth/password')
      .set(bearer(s.body.token))
      .send({ currentPassword: 'very-secret-pw', newPassword: 'other-secret-pw' });
    await request(logged)
      .delete('/api/auth/me')
      .set(bearer(changed.body.token))
      .send({ password: 'other-secret-pw' });
    const all = lines.join('\n');
    expect(all).toContain('auth_password_changed');
    expect(all).toContain('auth_account_deleted');
    for (const secret of [
      'very-secret-pw',
      'other-secret-pw',
      s.body.token,
      changed.body.token,
      email,
    ]) {
      expect(all).not.toContain(secret);
    }
  });
});
