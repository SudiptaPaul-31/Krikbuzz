// Dependency checks for /api/health/details. Each probe is bounded, so a hung dependency reports
// "down" instead of holding the request.
import type { Redis } from '../../redis/client.js';
import type { HealthRepo } from './repo.js';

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

export function createHealthService(deps: {
  repo: Pick<HealthRepo, 'ping'>;
  redis: Pick<Redis, 'ping'> | undefined;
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
  };
}

export type HealthService = ReturnType<typeof createHealthService>;
