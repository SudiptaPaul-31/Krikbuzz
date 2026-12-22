// POST /api/matches/:id/chat and GET …/chat (API §4.6, PRD M5, FEATURES F9) on a real database,
// with the Redis rate limiter shared by two app instances.
import { ChatMessage, errorEnvelope, type ChatEventMessage } from '@krikbuzz/shared';
import { drizzle } from 'drizzle-orm/node-postgres';
import { pino } from 'pino';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { composeApi } from '../../src/compose.js';
import * as schema from '../../src/db/schema.js';
import { createRedis, waitForRedis, type Redis } from '../../src/redis/client.js';
import { createRedisRateLimiter } from '../../src/redis/rate-limit.js';
import { release } from '../../src/release.js';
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

describe.skipIf(!hasTestDatabase || !REDIS_URL)(`chat (${SKIP_REASON})`, () => {
  let t: TestDatabase;
  let redis: Redis;
  /** Two instances: same database, same Redis, separate processes as far as limits go. */
  let a: ReturnType<typeof composeApi>;
  let b: ReturnType<typeof composeApi>;
  const published: ChatEventMessage[] = [];
  let n = 0;

  /** A brand-new fan each time, so tests never share a rate-limit window. */
  async function fan(name = 'Asha') {
    const res = await request(a.app)
      .post('/api/auth/signup')
      .send({ email: `chat${++n}@example.com`, password: 'correct horse battery', name });
    return res.body.token as string;
  }
  const post = (api: ReturnType<typeof composeApi>, token: string, text: unknown, match = 'demo') =>
    request(api.app)
      .post(`/api/matches/${match}/chat`)
      .set('Authorization', `Bearer ${token}`)
      .send({ text });
  const rows = async () =>
    (
      await t.migrate.query<{
        text: string;
        status: string;
        moderation_category: string | null;
        moderation_source: string;
        author_name: string;
      }>(
        `SELECT text, status, moderation_category, moderation_source, author_name
           FROM chat_messages ORDER BY id`,
      )
    ).rows;

  beforeAll(async () => {
    t = await createTestDatabase();
    await release({ DATABASE_MIGRATE_URL: t.urlFor('krikbuzz_migrate') });
    const db = drizzle(t.app, { schema });
    redis = createRedis({ url: REDIS_URL!, logger, keyPrefix: `t:${t.name}:` });
    expect(await waitForRedis(redis)).toBe(true);
    const make = () =>
      composeApi({
        logger,
        db,
        redis,
        limiter: createRedisRateLimiter({ redis, logger }),
        trustProxyHops: 1,
        jwt: { secret: 'chat-test-secret-at-least-thirty-two-chars', ttlSeconds: 3600 },
        adminEmails: new Set(),
        signupPerMinute: 10_000,
        publishChat: (_m, msg) => void published.push(msg),
      });
    a = make();
    b = make();
  }, 60_000);

  afterAll(async () => {
    redis?.disconnect();
    await t?.drop();
  });

  beforeEach(() => {
    published.length = 0;
  });

  it('201 with the message, stored with the author name, and published on the bus', async () => {
    const token = await fan('Asha');
    const res = await post(a, token, 'That was a filthy cover drive');
    expect(res.status).toBe(201);
    expect(res.headers['cache-control']).toBe('no-store');
    const message = ChatMessage.parse(res.body.message);
    expect(Object.keys(res.body)).toEqual(['message']);
    expect(message).toMatchObject({
      user: { name: 'Asha' },
      text: 'That was a filthy cover drive',
    });
    expect(Math.abs(message.ts - Date.now())).toBeLessThan(5000);
    expect(published).toEqual([{ type: 'chat', matchId: 'demo', ...message }]);
    expect((await rows()).at(-1)).toEqual({
      text: 'That was a filthy cover drive',
      status: 'visible',
      moderation_category: 'ok',
      moderation_source: 'local',
      author_name: 'Asha',
    });
  });

  it('7 messages in under a second across two instances → 5 × 201 then 429 with Retry-After', async () => {
    const token = await fan();
    const started = Date.now();
    const codes: number[] = [];
    let last: request.Response | undefined;
    for (let i = 0; i < 7; i++) {
      last = await post(i % 2 ? b : a, token, `message ${i}`);
      codes.push(last.status);
    }
    expect(Date.now() - started).toBeLessThan(1000);
    expect(codes).toEqual([201, 201, 201, 201, 201, 429, 429]);
    expect(last!.body).toEqual(
      errorEnvelope('RATE_LIMITED', last!.body.error.message, {
        retryAfter: Number(last!.headers['retry-after']),
      }),
    );
    const retryAfter = Number(last!.headers['retry-after']);
    expect(retryAfter).toBeGreaterThanOrEqual(1);
    expect(retryAfter).toBeLessThanOrEqual(10);
    expect(last!.headers['ratelimit-limit']).toBe('5');
    expect(published).toHaveLength(5);
  });

  it('blocked messages count toward the limit', async () => {
    const token = await fan();
    const codes: number[] = [];
    for (const text of ['fuck off', 'call 9876543210', 'www.tips.in', 'ok', 'fine']) {
      codes.push((await post(a, token, text)).status);
    }
    codes.push((await post(b, token, 'one more')).status);
    expect(codes).toEqual([422, 422, 422, 201, 201, 429]);
  });

  it('422 MESSAGE_BLOCKED with the category; stored as blocked, never published or listed', async () => {
    const token = await fan();
    for (const [text, category] of [
      ['madar chod umpire', 'abuse'],
      ['join t.me/freetips', 'link'],
      ['whatsapp +91 98765 43210', 'pii'],
    ] as const) {
      const res = await post(a, token, text);
      expect(res.status).toBe(422);
      expect(res.body).toEqual(
        errorEnvelope('MESSAGE_BLOCKED', res.body.error.message, { category }),
      );
      expect((await rows()).at(-1)).toMatchObject({
        text,
        status: 'blocked',
        moderation_category: category,
        moderation_source: 'local',
      });
    }
    expect(published).toHaveLength(0);
    const page = await request(a.app).get('/api/matches/demo/chat?limit=100');
    expect(page.body.messages.some((m: { text: string }) => m.text.includes('t.me'))).toBe(false);
  });

  it('HTML comes back exactly as typed, as JSON text', async () => {
    const token = await fan();
    const text = '<script>alert("x")</script> <b>bold</b> &amp;';
    const res = await post(a, token, text);
    expect(res.status).toBe(201);
    expect(res.headers['content-type']).toMatch(/^application\/json/);
    expect(res.body.message.text).toBe(text);
    const page = await request(a.app).get('/api/matches/demo/chat?limit=1');
    expect(page.body.messages[0].text).toBe(text);
  });

  it('text is trimmed and control characters removed; 280 characters counted as Postgres does', async () => {
    const token = await fan();
    const res = await post(a, token, '  hi\u0000 there\nfriend\u200b  ');
    expect(res.status).toBe(201);
    expect(res.body.message.text).toBe('hi there friend');
    // 280 emoji are 560 UTF-16 units but 280 characters: allowed, and the database agrees.
    expect((await post(a, token, '🏏'.repeat(280))).status).toBe(201);
    const fresh = await fan();
    for (const bad of ['', '   ', '\u0000\u0001', 'x'.repeat(281), '🏏'.repeat(281), 42, null]) {
      const r = await post(a, fresh, bad);
      expect(r.status).toBe(400);
      expect(r.body.error.code).toBe('VALIDATION_FAILED');
    }
    // Invalid bodies are refused before the limiter, so they cost nothing.
    expect((await post(a, fresh, 'still allowed')).status).toBe(201);
  });

  it('401 without a token, 404 for an unknown match', async () => {
    const res = await request(a.app).post('/api/matches/demo/chat').send({ text: 'hi' });
    expect(res.status).toBe(401);
    const token = await fan();
    const missing = await post(a, token, 'hi', 'nope');
    expect(missing.status).toBe(404);
    expect(missing.body.error.code).toBe('MATCH_NOT_FOUND');
    expect((await request(a.app).get('/api/matches/nope/chat')).status).toBe(404);
  });

  it('GET pages newest first with nextBefore, visible messages only', async () => {
    const token = await fan('Pager');
    const sent: string[] = [];
    for (let i = 0; i < 5; i++) {
      const res = await post(i < 3 ? a : b, token, `page ${i}`);
      sent.push(res.body.message.id);
    }
    // Another fan's later messages are on top; read the pages down to ours.
    const all = await request(a.app).get('/api/matches/demo/chat?limit=100');
    expect(all.status).toBe(200);
    const ids: string[] = all.body.messages.map((m: { id: string }) => m.id);
    expect([...ids].sort().reverse()).toEqual(ids); // newest first
    expect(all.body.nextBefore).toBeUndefined();
    for (const m of all.body.messages) ChatMessage.parse(m);

    const walked: string[] = [];
    let before: string | undefined;
    for (;;) {
      const page = await request(a.app).get(
        `/api/matches/demo/chat?limit=2${before ? `&before=${before}` : ''}`,
      );
      expect(page.status).toBe(200);
      expect(page.body.messages.length).toBeLessThanOrEqual(2);
      walked.push(...page.body.messages.map((m: { id: string }) => m.id));
      if (!page.body.nextBefore) break;
      expect(page.body.nextBefore).toBe(page.body.messages.at(-1).id);
      before = page.body.nextBefore;
    }
    expect(walked).toEqual(ids);
    expect(ids.slice(0, 5)).toEqual([...sent].reverse());

    const def = await request(a.app).get('/api/matches/demo/chat');
    expect(def.body.messages.length).toBeLessThanOrEqual(50);
    for (const q of ['limit=0', 'limit=101', 'limit=x', 'before=not-a-uuid']) {
      const r = await request(a.app).get(`/api/matches/demo/chat?${q}`);
      expect(r.status).toBe(400);
    }
  });
});
