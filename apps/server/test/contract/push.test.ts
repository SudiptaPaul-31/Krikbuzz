// GET /api/push/public-key, POST and DELETE /api/push/subscribe (API §4.10) on a real database.
import { drizzle } from 'drizzle-orm/node-postgres';
import { pino } from 'pino';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { composeApi } from '../../src/compose.js';
import * as schema from '../../src/db/schema.js';
import { createMemoryRateLimiter } from '../../src/redis/rate-limit.js';
import { release } from '../../src/release.js';
import {
  createTestDatabase,
  hasTestDatabase,
  SKIP_REASON,
  type TestDatabase,
} from '../db/harness.js';

const logger = pino({ level: 'silent' });
const KEY =
  'BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U';
const sub = (endpoint = 'https://fcm.googleapis.com/fcm/send/abc') => ({
  endpoint,
  expirationTime: null,
  keys: { p256dh: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA', auth: 'tBHItJI5svbpez7KI4CCXg' },
});

describe.skipIf(!hasTestDatabase)(`push (${SKIP_REASON})`, () => {
  let t: TestDatabase;
  let on: ReturnType<typeof composeApi>;
  let off: ReturnType<typeof composeApi>;
  let n = 0;

  async function fan() {
    const res = await request(on.app)
      .post('/api/auth/signup')
      .send({ email: `push${++n}@example.com`, password: 'correct horse battery', name: 'Asha' });
    return { token: res.body.token as string, id: res.body.user.id as string };
  }
  const rows = async () =>
    (
      await t.migrate.query<{ user_id: string; endpoint: string; p256dh: string }>(
        'SELECT user_id, endpoint, p256dh FROM push_subscriptions ORDER BY endpoint',
      )
    ).rows;

  beforeAll(async () => {
    t = await createTestDatabase();
    await release({ DATABASE_MIGRATE_URL: t.urlFor('krikbuzz_migrate') });
    const db = drizzle(t.app, { schema });
    const make = (pushPublicKey: string | null) =>
      composeApi({
        logger,
        db,
        redis: undefined,
        limiter: createMemoryRateLimiter(),
        trustProxyHops: 1,
        jwt: { secret: 'push-test-secret-at-least-thirty-two-chars', ttlSeconds: 3600 },
        adminEmails: new Set(),
        signupPerMinute: 10_000,
        pushPublicKey,
      });
    on = make(KEY);
    off = make(null);
  }, 60_000);

  afterAll(async () => {
    await t?.drop();
  });

  it('serves the public key', async () => {
    const res = await request(on.app).get('/api/push/public-key');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ publicKey: KEY });
  });

  it('answers 404 PUSH_DISABLED on every route without VAPID keys', async () => {
    const { token } = await fan();
    const key = await request(off.app).get('/api/push/public-key');
    expect(key.status).toBe(404);
    expect(key.body.error.code).toBe('PUSH_DISABLED');
    const post = await request(off.app)
      .post('/api/push/subscribe')
      .set('Authorization', `Bearer ${token}`)
      .send(sub());
    expect(post.status).toBe(404);
    expect(post.body.error.code).toBe('PUSH_DISABLED');
    const del = await request(off.app)
      .delete('/api/push/subscribe')
      .set('Authorization', `Bearer ${token}`)
      .send({ endpoint: sub().endpoint });
    expect(del.status).toBe(404);
  });

  it('needs a signed-in fan', async () => {
    expect((await request(on.app).post('/api/push/subscribe').send(sub())).status).toBe(401);
    expect(
      (await request(on.app).delete('/api/push/subscribe').send({ endpoint: sub().endpoint }))
        .status,
    ).toBe(401);
  });

  it('rejects endpoints that are not https or too long, and missing keys', async () => {
    const { token } = await fan();
    const post = (body: object) =>
      request(on.app)
        .post('/api/push/subscribe')
        .set('Authorization', `Bearer ${token}`)
        .send(body);
    for (const body of [
      sub('http://push.example.com/x'),
      sub(`https://push.example.com/${'x'.repeat(1024)}`),
      { endpoint: 'https://push.example.com/x' },
    ]) {
      const res = await post(body);
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_FAILED');
    }
  });

  it('201 for a new endpoint, 200 when it is registered again, re-bound to the latest fan', async () => {
    const a = await fan();
    const b = await fan();
    const endpoint = 'https://push.example.com/rebind';
    const first = await request(on.app)
      .post('/api/push/subscribe')
      .set('Authorization', `Bearer ${a.token}`)
      .send(sub(endpoint));
    expect(first.status).toBe(201);
    expect(first.body.subscription).toEqual({
      id: expect.any(String),
      createdAt: expect.any(String),
    });

    const again = await request(on.app)
      .post('/api/push/subscribe')
      .set('Authorization', `Bearer ${b.token}`)
      .send({ ...sub(endpoint), keys: { p256dh: 'newkey', auth: 'newauth' } });
    expect(again.status).toBe(200);
    expect(again.body.subscription.id).toBe(first.body.subscription.id);
    const row = (await rows()).find((r) => r.endpoint === endpoint)!;
    expect(row.user_id).toBe(b.id);
    expect(row.p256dh).toBe('newkey');
  });

  it('DELETE removes only the caller’s own subscription and is idempotent', async () => {
    const a = await fan();
    const b = await fan();
    const endpoint = 'https://push.example.com/delete';
    await request(on.app)
      .post('/api/push/subscribe')
      .set('Authorization', `Bearer ${a.token}`)
      .send(sub(endpoint));
    const del = (token: string) =>
      request(on.app)
        .delete('/api/push/subscribe')
        .set('Authorization', `Bearer ${token}`)
        .send({ endpoint });

    expect((await del(b.token)).status).toBe(204);
    expect((await rows()).some((r) => r.endpoint === endpoint)).toBe(true);
    expect((await del(a.token)).status).toBe(204);
    expect((await rows()).some((r) => r.endpoint === endpoint)).toBe(false);
    expect((await del(a.token)).status).toBe(204);
  });
});
