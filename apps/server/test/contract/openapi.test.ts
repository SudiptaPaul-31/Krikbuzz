// GET /api/openapi.json and the cross-cutting contract checks that walk its route table
// (TESTING §6.3): every listed route is mounted; every error body is the envelope; user and admin
// routes are 401 without a token; admin routes are 403 for a fan; every POST rejects text/plain
// (415), an oversized body (413) and broken JSON (400).
import { ErrorEnvelope } from '@krikbuzz/shared';
import { drizzle } from 'drizzle-orm/node-postgres';
import { pino } from 'pino';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { composeApi } from '../../src/compose.js';
import * as schema from '../../src/db/schema.js';
import { ROUTES } from '../../src/modules/openapi/document.js';
import { loadPrompts } from '../../src/ai/prompts.js';
import { createMemoryRateLimiter } from '../../src/redis/rate-limit.js';
import { release } from '../../src/release.js';
import {
  createTestDatabase,
  hasTestDatabase,
  SKIP_REASON,
  type TestDatabase,
} from '../db/harness.js';

const logger = pino({ level: 'silent' });
const path = (p: string) => `/api${p.replace(/:id/g, 'demo')}`;

describe.skipIf(!hasTestDatabase)(`OpenAPI route table (${SKIP_REASON})`, () => {
  let t: TestDatabase;
  let app: ReturnType<typeof composeApi>['app'];
  let fan = '';

  const call = (method: string, url: string) =>
    (request(app) as unknown as Record<string, (u: string) => request.Test>)[method]!(url);

  beforeAll(async () => {
    t = await createTestDatabase();
    await release({ DATABASE_MIGRATE_URL: t.urlFor('krikbuzz_migrate') });
    app = composeApi({
      logger,
      db: drizzle(t.app, { schema }),
      redis: undefined,
      limiter: createMemoryRateLimiter(),
      trustProxyHops: 1,
      jwt: { secret: 'openapi-test-secret-at-least-thirty-two-chars', ttlSeconds: 3600 },
      adminEmails: new Set(),
      signupPerMinute: 10_000,
      healthToken: 'health-token-0123456789abcdef',
      pushPublicKey: 'BKey',
      // Never reached: these tests stop at auth.
      simulator: { port: {} as never, matchId: 'demo' },
      ask: {
        aiDb: drizzle(t.app, { schema }),
        gateway: { complete: async () => ({ ok: false, reason: 'disabled' }) } as never,
        prompts: loadPrompts(),
      },
    }).app;
    const res = await request(app)
      .post('/api/auth/signup')
      .send({ email: 'openapi-fan@test.local', password: 'correct-horse-9', name: 'Fan' });
    fan = res.body.token;
  }, 60_000);

  afterAll(async () => {
    await t?.drop();
  });

  it('serves an OpenAPI 3.1 document listing every route', async () => {
    const res = await request(app).get('/api/openapi.json').expect(200);
    expect(res.headers['content-type']).toMatch(/application\/json/);
    expect(res.body.openapi).toBe('3.1.0');
    const listed = Object.entries(res.body.paths as Record<string, object>).flatMap(([p, ops]) =>
      Object.keys(ops).map((m) => `${m} ${p}`),
    );
    expect(listed.sort()).toEqual(
      ROUTES.map((r) => `${r.method} /api${r.path.replace(/:(\w+)/g, '{$1}')}`).sort(),
    );
    // Bodies come from the zod schemas: signup's needs email, password and name, and no role.
    const signup =
      res.body.paths['/api/auth/signup'].post.requestBody.content['application/json'].schema;
    expect(signup.required).toEqual(expect.arrayContaining(['email', 'password', 'name']));
    expect(signup.properties.role).toBeUndefined();
  });

  it.each(ROUTES.map((r) => [`${r.method.toUpperCase()} ${r.path}`, r] as const))(
    '%s is mounted',
    async (_name, r) => {
      // A JSON body, so the body checks that run before routing let every request reach it.
      const res = await call(r.method, path(r.path))
        .set('Content-Type', 'application/json')
        .send('{}');
      const routeMissing = res.status === 404 && res.body?.error?.message === 'No such route.';
      expect(routeMissing).toBe(false);
      if (res.status >= 400) expect(ErrorEnvelope.safeParse(res.body).success).toBe(true);
    },
  );

  const guarded = ROUTES.filter(
    (r) => r.access === 'user' || r.access === 'admin' || r.access === 'admin-or-health-token',
  );
  it.each(guarded.map((r) => [`${r.method.toUpperCase()} ${r.path}`, r] as const))(
    '%s is 401 without a token',
    async (_name, r) => {
      const res = await call(r.method, path(r.path))
        .set('Content-Type', 'application/json')
        .send('{}');
      expect(res.status).toBe(401);
      expect(ErrorEnvelope.parse(res.body).error.code).toBe('UNAUTHORIZED');
    },
  );

  const admin = ROUTES.filter((r) => r.access === 'admin' || r.access === 'admin-or-health-token');
  it.each(admin.map((r) => [`${r.method.toUpperCase()} ${r.path}`, r] as const))(
    '%s is 403 for a fan',
    async (_name, r) => {
      const res = await call(r.method, path(r.path))
        .set('Authorization', `Bearer ${fan}`)
        .set('Content-Type', 'application/json')
        .send('{}');
      expect(res.status).toBe(403);
      expect(ErrorEnvelope.parse(res.body).error.code).toBe('FORBIDDEN');
    },
  );

  const posts = ROUTES.filter((r) => r.method === 'post');
  it.each(posts.map((r) => [r.path, r] as const))(
    'POST %s: 415, 413 and 400 bodies',
    async (_n, r) => {
      const url = path(r.path);
      const plain = await request(app).post(url).set('Content-Type', 'text/plain').send('hi');
      expect(plain.status).toBe(415);
      const big = await request(app)
        .post(url)
        .set('Content-Type', 'application/json')
        .send(JSON.stringify({ text: 'x'.repeat(11 * 1024) }));
      expect(big.status).toBe(413);
      const broken = await request(app)
        .post(url)
        .set('Content-Type', 'application/json')
        .send('{"a":');
      expect(broken.status).toBe(400);
      for (const res of [plain, big, broken])
        expect(ErrorEnvelope.safeParse(res.body).success).toBe(true);
    },
  );

  it('GET /api/health is byte-equal to {"status":"ok"}', async () => {
    const res = await request(app)
      .get('/api/health')
      .buffer(true)
      .parse((r, cb) => {
        let s = '';
        r.on('data', (c: Buffer) => (s += c));
        r.on('end', () => cb(null, s));
      });
    expect(res.body).toBe('{"status":"ok"}');
  });
});
