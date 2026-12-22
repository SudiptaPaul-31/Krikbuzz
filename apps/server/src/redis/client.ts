// The Redis connection (ARCHITECTURE.md §6.3). Built once in main.ts and injected. Redis holds
// nothing that can't be rebuilt or safely lost, so callers treat it as optional and degrade.
import { Redis } from 'ioredis';
import type { Logger } from '../observability/logger.js';

export type { Redis };

export interface RedisOptions {
  url: string;
  logger: Logger;
  /** Prepended to every key, scripts included. Tests use it to isolate files. */
  keyPrefix?: string;
}

export function createRedis({ url, logger, keyPrefix }: RedisOptions): Redis {
  const redis = new Redis(url, {
    keyPrefix,
    // Fail fast instead of queueing: every caller has a fallback, and a queued rate-limit check
    // would hold the request until Redis returned.
    enableOfflineQueue: false,
    maxRetriesPerRequest: 1,
    connectTimeout: 2_000,
    commandTimeout: 500,
    retryStrategy: (attempt) => Math.min(attempt * 200, 2_000),
  });
  let down = false;
  redis.on('error', (err: Error) => {
    if (down) return;
    down = true;
    logger.warn({ err: err.message }, 'redis unavailable, using fallbacks');
  });
  redis.on('ready', () => {
    if (down) logger.info('redis reconnected');
    down = false;
  });
  return redis;
}

/**
 * Resolves once Redis is ready, or after `timeoutMs` (it keeps reconnecting in the background).
 * Called at boot so the first requests don't fall back to per-instance limits.
 */
export function waitForRedis(redis: Redis, timeoutMs = 3_000): Promise<boolean> {
  if (redis.status === 'ready') return Promise.resolve(true);
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      redis.off('ready', onReady);
      resolve(false);
    }, timeoutMs);
    const onReady = () => {
      clearTimeout(timer);
      resolve(true);
    };
    redis.once('ready', onReady);
  });
}
