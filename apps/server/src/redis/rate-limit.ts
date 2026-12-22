// Sliding-window rate limiter shared by every instance (API.md §2.5 and §7, FEATURES.md F9).
// One Lua script per check, so two instances can never both admit the request over the limit.
// If Redis is unavailable, a per-instance in-memory window at half the limit takes over: stricter
// rather than open (AUTHENTICATION.md §10).
import { randomBytes } from 'node:crypto';
import type { RateLimitRule } from '@krikbuzz/shared';
import type { Logger } from '../observability/logger.js';
import type { Redis } from './client.js';

/**
 * KEYS[1] = window key. ARGV: now_ms, window_ms, limit, member, count_blocked (1/0).
 * Returns {allowed (1/0), remaining, ms until the oldest entry leaves the window}.
 */
export const RATE_LIMIT_LUA = `
local key = KEYS[1]
local now = tonumber(ARGV[1])
local window = tonumber(ARGV[2])
local limit = tonumber(ARGV[3])
redis.call('ZREMRANGEBYSCORE', key, 0, now - window)
local count = redis.call('ZCARD', key)
local allowed = 0
if count < limit then
  allowed = 1
end
if allowed == 1 or ARGV[5] == '1' then
  redis.call('ZADD', key, now, ARGV[4])
  redis.call('PEXPIRE', key, window)
  count = count + 1
end
local oldest = tonumber(redis.call('ZRANGE', key, 0, 0, 'WITHSCORES')[2] or now)
local remaining = limit - count
if remaining < 0 then
  remaining = 0
end
return {allowed, remaining, oldest + window - now}
`;

export interface RateLimitDecision {
  allowed: boolean;
  limit: number;
  remaining: number;
  /** Milliseconds until the window frees a slot. */
  resetMs: number;
}

export interface RateLimitCheck extends RateLimitRule {
  key: string;
  /** Blocked attempts also take a slot (chat: hammering keeps you blocked). Default false. */
  countBlocked?: boolean | undefined;
}

export interface RateLimiter {
  consume(check: RateLimitCheck): Promise<RateLimitDecision>;
}

interface RateLimitCommand {
  krikbuzzRateLimit(
    key: string,
    now: number,
    windowMs: number,
    limit: number,
    member: string,
    countBlocked: '1' | '0',
  ): Promise<[number, number, number]>;
}

const uniqueMember = (now: number) => `${now}-${randomBytes(6).toString('hex')}`;

/** Per-instance window with the same semantics; also the fallback when Redis is down. */
export function createMemoryRateLimiter(options: { maxKeys?: number } = {}): RateLimiter {
  const maxKeys = options.maxKeys ?? 50_000;
  const windows = new Map<string, number[]>();

  return {
    async consume({ key, limit, windowMs, countBlocked = false }) {
      const now = Date.now();
      const hits = (windows.get(key) ?? []).filter((t) => t > now - windowMs);
      const allowed = hits.length < limit;
      if (allowed || countBlocked) hits.push(now);
      // Re-insert so Map order tracks recent use; evict the least recently used beyond the cap.
      windows.delete(key);
      windows.set(key, hits);
      if (windows.size > maxKeys) {
        const oldestKey = windows.keys().next().value;
        if (oldestKey !== undefined) windows.delete(oldestKey);
      }
      const oldest = hits[0] ?? now;
      return {
        allowed,
        limit,
        remaining: Math.max(0, limit - hits.length),
        resetMs: Math.max(0, oldest + windowMs - now),
      };
    },
  };
}

export function createRedisRateLimiter(deps: {
  redis: Redis | undefined;
  logger: Logger;
  fallback?: RateLimiter;
}): RateLimiter {
  const fallback = deps.fallback ?? createMemoryRateLimiter();
  const redis = deps.redis;
  if (!redis) {
    deps.logger.warn('REDIS_URL not set: rate limits are per instance only');
    return fallback;
  }
  redis.defineCommand('krikbuzzRateLimit', { numberOfKeys: 1, lua: RATE_LIMIT_LUA });
  const command = redis as unknown as RateLimitCommand;

  return {
    async consume(check) {
      const now = Date.now();
      try {
        const [allowed, remaining, resetMs] = await command.krikbuzzRateLimit(
          check.key,
          now,
          check.windowMs,
          check.limit,
          uniqueMember(now),
          check.countBlocked ? '1' : '0',
        );
        return { allowed: allowed === 1, limit: check.limit, remaining, resetMs };
      } catch (err) {
        deps.logger.warn({ err: (err as Error).message, key: check.key }, 'rate limit fallback');
        const strict = { ...check, limit: Math.max(1, Math.floor(check.limit / 2)) };
        return fallback.consume(strict);
      }
    },
  };
}
