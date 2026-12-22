import { pino } from 'pino';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createMemoryRateLimiter, createRedisRateLimiter } from './rate-limit.js';

const rule = { key: 'rl:test:1', limit: 3, windowMs: 1_000 };

describe('memory rate limiter', () => {
  afterEach(() => vi.useRealTimers());

  it('admits up to the limit, then denies with time until a slot frees', async () => {
    vi.useFakeTimers({ now: 1_000_000 });
    const limiter = createMemoryRateLimiter();
    const results = [];
    for (let i = 0; i < 4; i++) {
      results.push(await limiter.consume(rule));
      vi.advanceTimersByTime(100);
    }
    expect(results.map((r) => r.allowed)).toEqual([true, true, true, false]);
    expect(results.map((r) => r.remaining)).toEqual([2, 1, 0, 0]);
    expect(results[3]!.resetMs).toBe(700);
  });

  it('slides: a slot frees once the oldest hit leaves the window', async () => {
    vi.useFakeTimers({ now: 1_000_000 });
    const limiter = createMemoryRateLimiter();
    for (let i = 0; i < 3; i++) await limiter.consume(rule);
    expect((await limiter.consume(rule)).allowed).toBe(false);
    vi.advanceTimersByTime(1_001);
    expect((await limiter.consume(rule)).allowed).toBe(true);
  });

  it('counts blocked attempts only when asked', async () => {
    vi.useFakeTimers({ now: 1_000_000 });
    const limiter = createMemoryRateLimiter();
    const strict = { ...rule, countBlocked: true };
    for (let i = 0; i < 3; i++) await limiter.consume(strict);
    vi.advanceTimersByTime(600);
    await limiter.consume(strict); // blocked, but recorded at t+600
    vi.advanceTimersByTime(500); // the first three have left the window, the blocked one hasn't
    const after = await limiter.consume(strict);
    expect(after.allowed).toBe(true);
    expect(after.remaining).toBe(1);
  });

  it('keeps keys independent and caps memory', async () => {
    const limiter = createMemoryRateLimiter({ maxKeys: 2 });
    for (let i = 0; i < 3; i++) await limiter.consume(rule);
    expect((await limiter.consume({ ...rule, key: 'rl:test:2' })).allowed).toBe(true);
    await limiter.consume({ ...rule, key: 'rl:test:3' }); // evicts rl:test:1
    expect((await limiter.consume(rule)).allowed).toBe(true);
  });
});

describe('redis rate limiter', () => {
  const logger = pino({ level: 'silent' });

  it('falls back to a stricter in-memory window when Redis errors', async () => {
    const broken = {
      defineCommand: () => undefined,
      krikbuzzRateLimit: () => Promise.reject(new Error('Connection is closed.')),
    };
    const limiter = createRedisRateLimiter({ redis: broken as never, logger });
    const limit4 = { key: 'rl:test:fallback', limit: 4, windowMs: 60_000 };
    const allowed = [];
    for (let i = 0; i < 3; i++) allowed.push((await limiter.consume(limit4)).allowed);
    expect(allowed).toEqual([true, true, false]); // half of 4
  });

  it('uses the in-memory limiter when no Redis is configured', async () => {
    const limiter = createRedisRateLimiter({ redis: undefined, logger });
    expect((await limiter.consume(rule)).allowed).toBe(true);
  });
});
