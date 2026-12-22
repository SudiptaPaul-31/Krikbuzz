// The breaker and budgets in Redis (AGENTS §4 steps 2–3): two instances share one breaker, one
// probe and one daily allowance.
import { pino } from 'pino';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BREAKER, createBreaker } from '../../src/ai/breaker.js';
import { createBudget, istDate } from '../../src/ai/budget.js';
import { createRedis, waitForRedis, type Redis } from '../../src/redis/client.js';
import { keys } from '../../src/redis/keys.js';
import { requireInCi } from '../db/harness.js';

const logger = pino({ level: 'silent' });
const REDIS_URL = process.env.TEST_REDIS_URL;
requireInCi('TEST_REDIS_URL', REDIS_URL);

describe.skipIf(!REDIS_URL)('Claude breaker and budgets in Redis', () => {
  let a: Redis;
  let b: Redis;
  let clock = 1_766_400_000_000;
  const now = () => clock;

  beforeAll(async () => {
    const prefix = `t:llm-${process.pid}-${Date.now()}:`;
    a = createRedis({ url: REDIS_URL!, logger, keyPrefix: prefix });
    b = createRedis({ url: REDIS_URL!, logger, keyPrefix: prefix });
    expect(await waitForRedis(a)).toBe(true);
    expect(await waitForRedis(b)).toBe(true);
  });
  afterAll(() => {
    a?.disconnect();
    b?.disconnect();
  });

  it('failures on two instances open one breaker; exactly one probe after 30 s', async () => {
    const one = createBreaker({ redis: a, logger, now });
    const two = createBreaker({ redis: b, logger, now });
    for (let i = 0; i < BREAKER.FAILURES_TO_OPEN; i++) await (i % 2 ? one : two).failure();
    expect(await one.admit()).toBe('open');
    expect(await two.admit()).toBe('open');
    expect(await two.state()).toBe('open');

    clock += BREAKER.COOLDOWN_MS;
    expect(await one.state()).toBe('half_open');
    const admissions = await Promise.all([one.admit(), two.admit(), one.admit(), two.admit()]);
    expect(admissions.filter((x) => x === 'probe')).toHaveLength(1);

    await one.failure(); // the probe failed: open again for 30 s
    expect(await two.admit()).toBe('open');
    clock += BREAKER.COOLDOWN_MS;
    expect(await two.admit()).toBe('probe');
    await two.success();
    expect(await one.admit()).toBe('closed');
    expect(await one.state()).toBe('closed');
  });

  it('a success resets the shared count', async () => {
    const one = createBreaker({ redis: a, logger, now });
    for (let i = 0; i < 4; i++) await one.failure();
    await one.success();
    for (let i = 0; i < 4; i++) await one.failure();
    expect(await one.admit()).toBe('closed');
    await one.success();
  });

  it('two instances spend one allowance; the key expires and is dated in IST', async () => {
    const limits = { commentator: 3, moderator: 1, ask: 1, summary: 1 };
    const one = createBudget({ redis: a, logger, now, limits });
    const two = createBudget({ redis: b, logger, now, limits });
    const takes = await Promise.all(
      [1, 2, 3, 4, 5].map((i) => (i % 2 ? one : two).take('commentator')),
    );
    expect(takes.filter(Boolean)).toHaveLength(3);
    expect((await two.remaining()).commentator).toBe(0);
    const ttl = await a.ttl(keys.llmBudget('commentator', istDate(clock)));
    expect(ttl).toBeGreaterThan(0);
    expect(ttl).toBeLessThanOrEqual(2 * 24 * 60 * 60);
  });

  it('Redis down: each instance falls back to its own breaker and counter', async () => {
    const dead = createRedis({ url: 'redis://127.0.0.1:1', logger });
    const breaker = createBreaker({ redis: dead, logger, now });
    const budget = createBudget({
      redis: dead,
      logger,
      now,
      limits: { commentator: 1, moderator: 1, ask: 1, summary: 1 },
    });
    expect(await breaker.admit()).toBe('closed');
    for (let i = 0; i < BREAKER.FAILURES_TO_OPEN; i++) await breaker.failure();
    expect(await breaker.admit()).toBe('open');
    expect(await budget.take('ask')).toBe(true);
    expect(await budget.take('ask')).toBe(false);
    dead.disconnect();
  });
});
