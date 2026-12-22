// Daily call budgets per agent group (AGENTS §4 step 2, §10, §11): an INCR on
// `llm:budget:{budget}:{IST date}` in Redis, so every instance spends from one allowance, which
// resets at midnight IST. Without Redis (or while it fails) each instance counts in memory.
import type { Logger } from '../observability/logger.js';
import type { Redis } from '../redis/client.js';
import { keys } from '../redis/keys.js';

export const BUDGETS = ['commentator', 'moderator', 'ask', 'summary'] as const;
export type BudgetName = (typeof BUDGETS)[number];
export type BudgetLimits = Record<BudgetName, number>;

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const TWO_DAYS_S = 2 * 24 * 60 * 60;

/** `2026-12-22` in India: budgets reset at midnight IST. */
export const istDate = (ms: number): string =>
  new Date(ms + IST_OFFSET_MS).toISOString().slice(0, 10);

export interface Budget {
  /** Counts one call; false when today's allowance is already spent. */
  take(name: BudgetName): Promise<boolean>;
  remaining(): Promise<Record<BudgetName, number>>;
}

export function createBudget(deps: {
  limits: BudgetLimits;
  redis: Redis | undefined;
  logger: Logger;
  now?: () => number;
}): Budget {
  const now = deps.now ?? Date.now;
  const log = deps.logger.child({ component: 'llm-budget' });
  const local = new Map<string, number>();

  const localUsed = (key: string) => local.get(key) ?? 0;

  async function used(key: string): Promise<number> {
    if (!deps.redis) return localUsed(key);
    try {
      return Number((await deps.redis.get(key)) ?? 0);
    } catch {
      return localUsed(key);
    }
  }

  return {
    async take(name) {
      const key = keys.llmBudget(name, istDate(now()));
      const limit = deps.limits[name];
      if (limit <= 0) return false;
      if (deps.redis) {
        try {
          const n = await deps.redis.incr(key);
          if (n === 1) await deps.redis.expire(key, TWO_DAYS_S);
          return n <= limit;
        } catch (err) {
          log.warn({ err, budget: name }, 'budget counter unavailable; counting locally');
        }
      }
      const n = localUsed(key) + 1;
      local.set(key, n);
      return n <= limit;
    },

    async remaining() {
      const date = istDate(now());
      const out = {} as Record<BudgetName, number>;
      for (const name of BUDGETS) {
        out[name] = Math.max(0, deps.limits[name] - (await used(keys.llmBudget(name, date))));
      }
      return out;
    },
  };
}
