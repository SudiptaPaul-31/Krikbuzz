// Auth contract (API.md §4.2 and §10, AUTHENTICATION.md §15.2) against a real Postgres (app role)
// and, when TEST_REDIS_URL is set, a real Redis shared by two app instances.
import { randomBytes } from 'node:crypto';
import { AuthResponse, ErrorEnvelope, MeResponse } from '@krikbuzz/shared';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Router } from 'express';
import jwt from 'jsonwebtoken';
import { pino } from 'pino';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { composeApi, type ApiDeps } from '../../src/compose.js';
import * as schema from '../../src/db/schema.js';
import { seed } from '../../src/db/seed.js';
import { hashPassword } from '../../src/modules/auth/passwords.js';
import { requireRole } from '../../src/http/middleware/require-role.js';
import { createRedis, waitForRedis, type Redis } from '../../src/redis/client.js';
import { createMemoryRateLimiter } from '../../src/redis/rate-limit.js';
import {
  requireInCi,
  createTestDatabase,
  hasTestDatabase,
  SKIP_REASON,
  type TestDatabase,
} from '../db/harness.js';

const SECRET = 'contract-test-secret-at-least-thirty-two-chars';
const ADMIN_EMAIL = 'boss@example.com';
const REDIS_URL = process.env.TEST_REDIS_URL;
requireInCi('TEST_REDIS_URL', REDIS_URL);
const logger = pino({ level: 'silent' });

let ipCounter = 0;
const uniqueEmail = (tag: string) => `${tag}-${randomBytes(4).toString('hex')}@example.com`;

/** Probe routes for the role guard; the real admin routes arrive with their features. */
const probes = (auth: { requireAuth: import('express').RequestHandler }) => {
  const r = Router();
  r.get('/probe/admin', auth.requireAuth, requireRole('admin'), (_req, res) => {
    res.json({ ok: true });
  });
  return [r];
};

describe.skipIf(!hasTestDatabase)(`auth contract (${SKIP_REASON})`, () => {
  let t: TestDatabase;
  let redis: Redis | undefined;
  let deps: ApiDeps;
  let app: ReturnType<typeof composeApi>['app'];
  /** A different client IP per call, so per-IP limits trip only where a test means them to. */
  const nextIp = () => `203.0.113.${(ipCounter = (ipCounter % 250) + 1)}`;

  const signup = (body: object, from = nextIp()) =>
    request(app).post('/api/auth/signup').set('X-Forwarded-For', from).send(body);
  const login = (body: object, from = nextIp()) =>
    request(app).post('/api/auth/login').set('X-Forwarded-For', from).send(body);
  const me = (token?: string) => {
    const req = request(app).get('/api/auth/me');
    return token === undefined ? req : req.set('Authorization', `Bearer ${token}`);
  };

  beforeAll(async () => {
    t = await createTestDatabase();
    redis = REDIS_URL
      ? createRedis({ url: REDIS_URL, logger, keyPrefix: `t:${t.name}:` })
      : undefined;
    if (redis) expect(await waitForRedis(redis)).toBe(true);
    deps = {
      logger,
      db: drizzle(t.app, { schema }),
      redis,
      trustProxyHops: 1,
      jwt: { secret: SECRET, ttlSeconds: 86_400 },
      adminEmails: new Set([ADMIN_EMAIL]),
      signupPerMinute: 30,
      ...(redis ? {} : { limiter: createMemoryRateLimiter() }),
      extraRouters: probes,
    };
    app = composeApi(deps).app;
  }, 60_000);

  afterAll(async () => {
    await redis?.quit();
    await t?.drop();
  });

  describe('POST /api/auth/signup', () => {
    it('201 with exactly {token, user{id,email,name,role}} and a fan role', async () => {
      const email = uniqueEmail('asha');
      const res = await signup({ email, password: 'correct-horse-9', name: '  Asha  ' });
      expect(res.status).toBe(201);
      const body = AuthResponse.parse(res.body);
      expect(Object.keys(res.body).sort()).toEqual(['token', 'user']);
      expect(Object.keys(res.body.user).sort()).toEqual(['email', 'id', 'name', 'role']);
      expect(body.user).toMatchObject({ email, name: 'Asha', role: 'fan' });
      const claims = jwt.decode(body.token) as Record<string, unknown>;
      expect(claims).toMatchObject({ sub: body.user.id, role: 'fan', ver: 0 });
      expect(claims).toHaveProperty('iat');
      expect(claims).toHaveProperty('exp');
      expect(res.headers['cache-control']).toBe('no-store');
      expect(res.headers['ratelimit-limit']).toBe('30');
    });

    it('POST /api/auth/guest: 201, a fan of its own with a cricket name each time', async () => {
      const from = nextIp();
      const a = await request(app).post('/api/auth/guest').set('X-Forwarded-For', from).send({});
      const b = await request(app).post('/api/auth/guest').set('X-Forwarded-For', from);
      for (const res of [a, b]) {
        expect(res.status).toBe(201);
        const body = AuthResponse.parse(res.body);
        expect(body.user.role).toBe('fan');
        expect(body.user.name).toMatch(/^Guest [A-Z][a-z]+( [A-Z][a-z]+)?$/);
        expect(body.user.email).toMatch(/^guest-[0-9a-f-]{36}@krikbuzz\.invalid$/);
        expect((await me(body.token)).status).toBe(200);
      }
      expect(a.body.user.id).not.toBe(b.body.user.id);
      // A role in the body changes nothing: a guest is always a fan.
      const c = await request(app).post('/api/auth/guest').send({ role: 'admin' });
      expect(c.body.user.role).toBe('fan');
    });

    it('ignores "role":"admin" in the body', async () => {
      const email = uniqueEmail('sneaky');
      const res = await signup({
        email,
        password: 'correct-horse-9',
        name: 'Sneaky',
        role: 'admin',
      });
      expect(res.status).toBe(201);
      expect(res.body.user.role).toBe('fan');
      const row = await t.migrate.query('SELECT role FROM users WHERE email = $1', [email]);
      expect(row.rows[0].role).toBe('fan');
    });

    it('makes an ADMIN_EMAILS address an admin, whatever its case', async () => {
      const res = await signup({
        email: 'Boss@Example.com',
        password: 'correct-horse-9',
        name: 'Boss',
      });
      expect(res.status).toBe(201);
      expect(res.body.user).toMatchObject({ email: ADMIN_EMAIL, role: 'admin' });
    });

    it('409 EMAIL_TAKEN for the same email in another case', async () => {
      const email = uniqueEmail('dup');
      expect((await signup({ email, password: 'correct-horse-9', name: 'A' })).status).toBe(201);
      const res = await signup({ email: email.toUpperCase(), password: 'other-pass-1', name: 'B' });
      expect(res.status).toBe(409);
      expect(ErrorEnvelope.parse(res.body).error.code).toBe('EMAIL_TAKEN');
    });

    it('400 with details.fields for a short password, bad email and 51-char name', async () => {
      const res = await signup({ email: 'not-an-email', password: 'short', name: 'x'.repeat(51) });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_FAILED');
      expect(res.body.error.details.fields).toEqual({
        email: 'Enter a valid email address.',
        password: 'Must be at least 8 characters.',
        name: 'Must be at most 50 characters.',
      });
    });

    it('400 for missing fields and a name that is only control characters', async () => {
      const res = await signup({ name: '\u0000\u0007' });
      expect(res.status).toBe(400);
      expect(Object.keys(res.body.error.details.fields).sort()).toEqual([
        'email',
        'name',
        'password',
      ]);
    });
  });

  describe('POST /api/auth/login', () => {
    const email = uniqueEmail('login');
    beforeAll(async () => {
      await signup({ email, password: 'correct-horse-9', name: 'Login Fan' });
    });

    it('200 {token, user} with the right password, any email case', async () => {
      const res = await login({ email: email.toUpperCase(), password: 'correct-horse-9' });
      expect(res.status).toBe(200);
      expect(AuthResponse.parse(res.body).user.email).toBe(email);
    });

    it('wrong password and unknown email give byte-identical 401 bodies', async () => {
      const wrong = await login({ email, password: 'wrong-password' });
      const unknown = await login({ email: uniqueEmail('nobody'), password: 'wrong-password' });
      expect(wrong.status).toBe(401);
      expect(unknown.status).toBe(401);
      expect(wrong.text).toBe(unknown.text);
      expect(wrong.body.error.code).toBe('INVALID_CREDENTIALS');
      expect(wrong.headers['www-authenticate']).toBe('Bearer realm="krikbuzz"');
    });

    it('takes about as long for an unknown email as for a wrong password', async () => {
      const time = async (body: object) => {
        const t0 = performance.now();
        await login(body);
        return performance.now() - t0;
      };
      const wrong: number[] = [];
      const unknown: number[] = [];
      for (let i = 0; i < 10; i++) {
        wrong.push(await time({ email, password: 'wrong-password' }));
        unknown.push(await time({ email: uniqueEmail('ghost'), password: 'wrong-password' }));
      }
      const median = (xs: number[]) => xs.sort((a, b) => a - b)[Math.floor(xs.length / 2)]!;
      expect(Math.abs(median(wrong) - median(unknown))).toBeLessThan(100);
    }, 60_000);

    it('the seeded demo fan can log in with DEMO_FAN_PASSWORD', async () => {
      const config = {
        DATABASE_MIGRATE_URL: 'unused',
        ADMIN_EMAILS: [],
        DEMO_FAN_EMAIL: 'fan@krikbuzz.demo',
        DEMO_FAN_PASSWORD: 'demo-fan-pass-1',
        OVERS_PER_INNINGS: 20,
      };
      await seed(drizzle(t.migrate, { schema }), config, hashPassword);
      const res = await login({ email: 'fan@krikbuzz.demo', password: 'demo-fan-pass-1' });
      expect(res.status).toBe(200);
      expect(res.body.user).toMatchObject({ email: 'fan@krikbuzz.demo', role: 'fan' });
    });

    it('400 for missing fields', async () => {
      const res = await login({ email });
      expect(res.status).toBe(400);
      expect(res.body.error.details.fields).toHaveProperty('password');
    });
  });

  describe('tokens and roles', () => {
    let fan: { token: string; id: string };
    let admin: { token: string };

    beforeAll(async () => {
      const f = await signup({
        email: uniqueEmail('fan'),
        password: 'correct-horse-9',
        name: 'Fan',
      });
      fan = { token: f.body.token, id: f.body.user.id };
      const a = await login({ email: ADMIN_EMAIL, password: 'correct-horse-9' });
      admin = { token: a.body.token };
    });

    it('GET /me returns {user} for a valid token', async () => {
      const res = await me(fan.token);
      expect(res.status).toBe(200);
      expect(MeResponse.parse(res.body).user.id).toBe(fan.id);
    });

    const bad: Array<[string, () => string | undefined]> = [
      ['no token', () => undefined],
      ['garbage', () => 'garbage'],
      [
        'an expired token',
        () =>
          jwt.sign({ role: 'fan', ver: 0 }, SECRET, {
            subject: fan.id,
            issuer: 'krikbuzz',
            audience: 'krikbuzz-api',
            expiresIn: -120,
          }),
      ],
      [
        'a token signed with another secret',
        () =>
          jwt.sign({ role: 'fan', ver: 0 }, 'x'.repeat(48), {
            subject: fan.id,
            issuer: 'krikbuzz',
            audience: 'krikbuzz-api',
            expiresIn: 60,
          }),
      ],
      [
        'a token for a user that does not exist',
        () =>
          jwt.sign({ role: 'admin', ver: 0 }, SECRET, {
            subject: '0190d6f2-7c3a-7b4e-9f00-00000000dead',
            issuer: 'krikbuzz',
            audience: 'krikbuzz-api',
            expiresIn: 60,
          }),
      ],
    ];
    it.each(bad)('401 UNAUTHORIZED + WWW-Authenticate for %s', async (_label, token) => {
      const res = await me(token());
      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe('UNAUTHORIZED');
      expect(res.headers['www-authenticate']).toBe('Bearer realm="krikbuzz"');
    });

    it('401 for a non-Bearer scheme', async () => {
      const res = await request(app).get('/api/auth/me').set('Authorization', `Basic ${fan.token}`);
      expect(res.status).toBe(401);
    });

    it('403 FORBIDDEN for a fan on an admin-only route; 200 for an admin', async () => {
      const asFan = await request(app)
        .get('/api/probe/admin')
        .set('Authorization', `Bearer ${fan.token}`);
      expect(asFan.status).toBe(403);
      expect(asFan.body.error.code).toBe('FORBIDDEN');
      const asAdmin = await request(app)
        .get('/api/probe/admin')
        .set('Authorization', `Bearer ${admin.token}`);
      expect(asAdmin.status).toBe(200);
      expect((await request(app).get('/api/probe/admin')).status).toBe(401);
    });

    it('uses the database role, not the token claim: a demoted admin gets 403', async () => {
      const email = uniqueEmail('temp-admin');
      const created = await signup({ email, password: 'correct-horse-9', name: 'Temp' });
      await t.migrate.query(`UPDATE users SET role = 'admin' WHERE id = $1`, [
        created.body.user.id,
      ]);
      const token = created.body.token; // claims role "fan"
      const probe = () =>
        request(app).get('/api/probe/admin').set('Authorization', `Bearer ${token}`);
      expect((await probe()).status).toBe(200);
      await t.migrate.query(`UPDATE users SET role = 'fan' WHERE id = $1`, [created.body.user.id]);
      expect((await probe()).status).toBe(403);
    });

    it('a token-version bump revokes earlier tokens', async () => {
      const created = await signup({
        email: uniqueEmail('rev'),
        password: 'correct-horse-9',
        name: 'R',
      });
      await t.migrate.query('UPDATE users SET token_version = token_version + 1 WHERE id = $1', [
        created.body.user.id,
      ]);
      expect((await me(created.body.token)).status).toBe(401);
    });
  });

  describe('rate limits', () => {
    it('11th login in a minute from one IP → 429 with Retry-After and details.retryAfter', async () => {
      const from = '192.0.2.77';
      const statuses: number[] = [];
      let last: request.Response | undefined;
      for (let i = 0; i < 11; i++) {
        last = await login({ email: uniqueEmail('rl'), password: 'wrong-password' }, from);
        statuses.push(last.status);
      }
      expect(statuses.slice(0, 10).every((s) => s === 401)).toBe(true);
      expect(statuses[10]).toBe(429);
      const retryAfter = Number(last!.headers['retry-after']);
      expect(retryAfter).toBeGreaterThanOrEqual(1);
      expect(retryAfter).toBeLessThanOrEqual(60);
      expect(last!.body.error.code).toBe('RATE_LIMITED');
      expect(last!.body.error.details).toEqual({ retryAfter });
      expect(last!.headers['ratelimit-remaining']).toBe('0');
      // Another IP is unaffected.
      expect((await login({ email: uniqueEmail('rl'), password: 'wrong-password' })).status).toBe(
        401,
      );
    }, 60_000);

    it('limits one account across many IPs (20 / 15 min)', async () => {
      const email = uniqueEmail('target');
      const statuses: number[] = [];
      for (let i = 0; i < 21; i++) {
        statuses.push((await login({ email, password: 'wrong-password' })).status);
      }
      expect(statuses.filter((s) => s === 401)).toHaveLength(20);
      expect(statuses[20]).toBe(429);
    }, 60_000);

    it('signup is limited per IP by SIGNUP_RATE_LIMIT', async () => {
      const limited = composeApi({
        ...deps,
        signupPerMinute: 2,
        limiter: createMemoryRateLimiter(),
      }).app;
      const statuses = [];
      for (let i = 0; i < 3; i++) {
        const res = await request(limited)
          .post('/api/auth/signup')
          .set('X-Forwarded-For', '192.0.2.88')
          .send({ email: 'not-valid', password: 'x', name: 'x' });
        statuses.push(res.status);
      }
      // Limits run before validation, so even invalid bodies use up the window.
      expect(statuses).toEqual([400, 400, 429]);
    });

    it.skipIf(!REDIS_URL)(
      'limits hold across two app instances sharing Redis',
      async () => {
        const second = composeApi(deps).app;
        const from = '192.0.2.99';
        const statuses: number[] = [];
        for (let i = 0; i < 11; i++) {
          const target = i % 2 === 0 ? app : second;
          const res = await request(target)
            .post('/api/auth/login')
            .set('X-Forwarded-For', from)
            .send({ email: uniqueEmail('x'), password: 'wrong-password' });
          statuses.push(res.status);
        }
        expect(statuses.filter((s) => s === 401)).toHaveLength(10);
        expect(statuses[10]).toBe(429);
      },
      60_000,
    );
  });

  it('never logs a password, token or email', async () => {
    const lines: string[] = [];
    const capture = pino({ level: 'info' }, { write: (l: string) => lines.push(l) });
    const logged = composeApi({ ...deps, logger: capture, limiter: createMemoryRateLimiter() }).app;
    const email = uniqueEmail('quiet');
    const s = await request(logged)
      .post('/api/auth/signup')
      .send({ email, password: 'very-secret-pw', name: 'Q' });
    await request(logged).post('/api/auth/login').send({ email, password: 'wrong-secret-pw' });
    await request(logged).get('/api/auth/me').set('Authorization', `Bearer ${s.body.token}`);
    const all = lines.join('\n');
    expect(all).toContain('auth_signup');
    expect(all).toContain('auth_login_failed');
    for (const secret of ['very-secret-pw', 'wrong-secret-pw', s.body.token, email]) {
      expect(all).not.toContain(secret);
    }
  });
});
