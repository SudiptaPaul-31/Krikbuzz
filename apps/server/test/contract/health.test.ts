// /api/health and /api/health/details (API.md §4.1). The details route is the first real admin
// route, so it also carries the Day 1 gate's "fan on an admin route → 403".
import { randomBytes } from 'node:crypto';
import { drizzle } from 'drizzle-orm/node-postgres';
import { pino } from 'pino';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { composeApi } from '../../src/compose.js';
import * as schema from '../../src/db/schema.js';
import { createApiApp } from '../../src/http/app.js';
import { unauthorized, type AuthMiddleware } from '../../src/http/middleware/require-auth.js';
import { healthRoutes } from '../../src/modules/health/routes.js';
import { createHealthService } from '../../src/modules/health/service.js';
import { createRedis, waitForRedis, type Redis } from '../../src/redis/client.js';
import { createMemoryRateLimiter } from '../../src/redis/rate-limit.js';
import {
  createTestDatabase,
  hasTestDatabase,
  requireInCi,
  SKIP_REASON,
  type TestDatabase,
} from '../db/harness.js';

const logger = pino({ level: 'silent' });
const HEALTH_TOKEN = 'uptime-monitor-token-0123456789';
const ADMIN_EMAIL = 'ops@example.com';
const REDIS_URL = process.env.TEST_REDIS_URL;
requireInCi('TEST_REDIS_URL', REDIS_URL);

describe.skipIf(!hasTestDatabase)(`health details with a real database (${SKIP_REASON})`, () => {
  let t: TestDatabase;
  let redis: Redis | undefined;
  let app: ReturnType<typeof composeApi>['app'];
  let ip = 0;

  const signup = async (email: string) => {
    const res = await request(app)
      .post('/api/auth/signup')
      .set('X-Forwarded-For', `198.51.100.${++ip}`)
      .send({ email, password: 'correct-horse-9', name: 'Ops' });
    expect(res.status).toBe(201);
    return res.body.token as string;
  };
  const details = () => request(app).get('/api/health/details');

  beforeAll(async () => {
    t = await createTestDatabase();
    redis = REDIS_URL
      ? createRedis({ url: REDIS_URL, logger, keyPrefix: `t:${t.name}:` })
      : undefined;
    if (redis) expect(await waitForRedis(redis)).toBe(true);
    app = composeApi({
      logger,
      db: drizzle(t.app, { schema }),
      redis,
      trustProxyHops: 1,
      jwt: { secret: 'health-test-secret-at-least-thirty-two-chars', ttlSeconds: 3600 },
      adminEmails: new Set([ADMIN_EMAIL]),
      signupPerMinute: 30,
      limiter: createMemoryRateLimiter(),
      healthToken: HEALTH_TOKEN,
      instanceId: 'app-test',
      version: 'abc1234',
    }).app;
  }, 60_000);

  afterAll(async () => {
    await redis?.quit();
    await t?.drop();
  });

  it('/api/health is still exactly {"status":"ok"}', async () => {
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.text).toBe('{"status":"ok"}');
  });

  it('401 without a token, 401 with a wrong health token', async () => {
    expect((await details()).status).toBe(401);
    expect((await details().set('X-Health-Token', 'not-the-token-at-all')).status).toBe(401);
  });

  it('403 FORBIDDEN for a fan', async () => {
    const token = await signup(`fan-${randomBytes(4).toString('hex')}@example.com`);
    const res = await details().set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
  });

  it('200 for an admin, with dependency status and no caching', async () => {
    const token = await signup(ADMIN_EMAIL);
    const res = await details().set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body).toMatchObject({
      status: 'ok',
      instanceId: 'app-test',
      version: 'abc1234',
      dependencies: { postgres: 'ok', redis: redis ? 'ok' : 'not_configured' },
    });
    expect(res.body.uptimeSec).toBeGreaterThanOrEqual(0);
  });

  it('200 with the health token and no user', async () => {
    const res = await details().set('X-Health-Token', HEALTH_TOKEN);
    expect(res.status).toBe(200);
    expect(res.body.dependencies.postgres).toBe('ok');
  });
});

describe('health details without dependencies', () => {
  const noUser: AuthMiddleware = {
    requireAuth: () => {
      throw unauthorized();
    },
    optionalAuth: (_req, _res, next) => next(),
    resolve: async () => null,
  };
  const build = (ping: () => Promise<void>, healthToken?: string) =>
    createApiApp({
      logger,
      trustProxyHops: 0,
      routers: [
        healthRoutes({
          auth: noUser,
          service: createHealthService({ repo: { ping }, redis: undefined }),
          healthToken,
          instanceId: 'i',
          version: 'dev',
        }),
      ],
    });

  it('503 with the same shape when Postgres is down', async () => {
    const app = build(() => Promise.reject(new Error('ECONNREFUSED')), HEALTH_TOKEN);
    const res = await request(app).get('/api/health/details').set('X-Health-Token', HEALTH_TOKEN);
    expect(res.status).toBe(503);
    expect(res.body).toMatchObject({
      status: 'degraded',
      dependencies: { postgres: 'down', redis: 'not_configured' },
    });
  });

  it('a probe that hangs counts as down after its timeout', async () => {
    const app = build(() => new Promise(() => {}), HEALTH_TOKEN);
    const res = await request(app).get('/api/health/details').set('X-Health-Token', HEALTH_TOKEN);
    expect(res.status).toBe(503);
    expect(res.body.dependencies.postgres).toBe('down');
  });

  it('ignores the header when HEALTH_TOKEN is not configured', async () => {
    const app = build(() => Promise.resolve());
    const res = await request(app).get('/api/health/details').set('X-Health-Token', HEALTH_TOKEN);
    expect(res.status).toBe(401);
  });
});
