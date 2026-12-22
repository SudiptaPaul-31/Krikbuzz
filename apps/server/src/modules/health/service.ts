// Dependency checks for /api/health/details. Each probe is bounded, so a hung dependency reports
// "down" instead of holding the request.
import type { Redis } from '../../redis/client.js';
import { keys } from '../../redis/keys.js';
import type { HealthRepo, MatchHead } from './repo.js';

const PROBE_TIMEOUT_MS = 1_000;

export type DependencyStatus = 'ok' | 'down' | 'not_configured';

export interface DependencyReport {
  postgres: DependencyStatus;
  redis: DependencyStatus;
}

async function probe(check: () => Promise<unknown>): Promise<DependencyStatus> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('timeout')), PROBE_TIMEOUT_MS);
  });
  try {
    await Promise.race([check(), timeout]);
    return 'ok';
  } catch {
    return 'down';
  } finally {
    clearTimeout(timer);
  }
}

/** Runs a read with the probe timeout; null on timeout or error. */
async function bounded<T>(read: () => Promise<T | null>): Promise<T | null> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), PROBE_TIMEOUT_MS);
  });
  try {
    return await Promise.race([read(), timeout]);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export function createHealthService(deps: {
  repo: Pick<HealthRepo, 'ping'> & Partial<Pick<HealthRepo, 'matchHead'>>;
  redis: (Pick<Redis, 'ping'> & Partial<Pick<Redis, 'get'>>) | undefined;
}) {
  return {
    async dependencies(): Promise<DependencyReport> {
      const { redis } = deps;
      const [postgres, redisStatus] = await Promise.all([
        probe(() => deps.repo.ping()),
        redis ? probe(() => redis.ping()) : Promise.resolve('not_configured' as const),
      ]);
      return { postgres, redis: redisStatus };
    },

    /** The live match head, or null if unknown (no match yet, or Postgres slow or down). */
    async match(matchId: string): Promise<MatchHead | null> {
      const { matchHead } = deps.repo;
      if (!matchHead) return null;
      return bounded(() => matchHead(matchId));
    },

    /** Which instance holds the Redis leader lock (null in advisory mode or without Redis). */
    async leaderInstance(matchId: string): Promise<string | null> {
      const redis = deps.redis;
      if (!redis?.get) return null;
      return bounded(() => redis.get!(keys.simLeader(matchId)));
    },
  };
}

export type HealthService = ReturnType<typeof createHealthService>;
