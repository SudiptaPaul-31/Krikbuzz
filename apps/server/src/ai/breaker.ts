// The Claude circuit breaker (AGENTS §4 step 3), shared by every instance through one Redis hash:
// five consecutive provider failures open it; after 30 s exactly one instance may send a probe
// (SET NX on a probe key); the probe's success closes it, its failure re-opens it for 30 s.
// Only provider failures count (timeouts, API and connection errors). A refusal or a malformed
// answer is the model's reply, not an outage.
import type { Logger } from '../observability/logger.js';
import type { Redis } from '../redis/client.js';
import { keys } from '../redis/keys.js';

export const BREAKER = { FAILURES_TO_OPEN: 5, COOLDOWN_MS: 30_000 } as const;

/** What a caller may do now: call normally, send the one probe, or not call at all. */
export type Admission = 'closed' | 'probe' | 'open';
export type BreakerState = 'closed' | 'open' | 'half_open';

export interface Breaker {
  admit(): Promise<Admission>;
  success(): Promise<void>;
  failure(): Promise<void>;
  state(): Promise<BreakerState>;
}

// KEYS: hash, probe. ARGV: now, cooldown.
const ADMIT_LUA = `
local opened = tonumber(redis.call('HGET', KEYS[1], 'openedAt'))
if not opened then return 'closed' end
if tonumber(ARGV[1]) - opened < tonumber(ARGV[2]) then return 'open' end
if redis.call('SET', KEYS[2], ARGV[1], 'NX', 'PX', ARGV[2]) then return 'probe' end
return 'open'
`;
// KEYS: hash, probe. ARGV: now, threshold. A day's expiry keeps a forgotten hash from lingering.
const FAILURE_LUA = `
local f = redis.call('HINCRBY', KEYS[1], 'failures', 1)
if f >= tonumber(ARGV[2]) then redis.call('HSET', KEYS[1], 'openedAt', ARGV[1]) end
redis.call('DEL', KEYS[2])
redis.call('PEXPIRE', KEYS[1], 86400000)
return f
`;

interface BreakerCommands {
  llmBreakerAdmit(hash: string, probe: string, now: number, cooldown: number): Promise<Admission>;
  llmBreakerFailure(hash: string, probe: string, now: number, threshold: number): Promise<number>;
}

/** One instance's breaker, used without Redis and whenever Redis fails. */
function memoryBreaker(now: () => number): Breaker {
  let failures = 0;
  let openedAt: number | null = null;
  let probing = false;
  return {
    async admit() {
      if (openedAt === null) return 'closed';
      if (now() - openedAt < BREAKER.COOLDOWN_MS || probing) return 'open';
      probing = true;
      return 'probe';
    },
    async success() {
      failures = 0;
      openedAt = null;
      probing = false;
    },
    async failure() {
      failures++;
      probing = false;
      if (failures >= BREAKER.FAILURES_TO_OPEN) openedAt = now();
    },
    async state() {
      if (openedAt === null) return 'closed';
      return now() - openedAt < BREAKER.COOLDOWN_MS ? 'open' : 'half_open';
    },
  };
}

export function createBreaker(deps: {
  redis: Redis | undefined;
  logger: Logger;
  now?: () => number;
}): Breaker {
  const now = deps.now ?? Date.now;
  const local = memoryBreaker(now);
  const redis = deps.redis;
  if (!redis) return local;
  const log = deps.logger.child({ component: 'llm-breaker' });
  redis.defineCommand('llmBreakerAdmit', { numberOfKeys: 2, lua: ADMIT_LUA });
  redis.defineCommand('llmBreakerFailure', { numberOfKeys: 2, lua: FAILURE_LUA });
  const cmd = redis as unknown as BreakerCommands;
  const hash = keys.llmBreaker();
  const probe = keys.llmBreakerProbe();

  async function orLocal<T>(op: string, remote: () => Promise<T>, fallback: () => Promise<T>) {
    try {
      return await remote();
    } catch (err) {
      log.warn({ err, op }, 'shared breaker unavailable; using this instance only');
      return fallback();
    }
  }

  return {
    admit: () =>
      orLocal(
        'admit',
        () => cmd.llmBreakerAdmit(hash, probe, now(), BREAKER.COOLDOWN_MS),
        () => local.admit(),
      ),
    success: () =>
      orLocal(
        'success',
        async () => void (await redis.del(hash, probe)),
        () => local.success(),
      ),
    failure: async () => {
      const failures = await orLocal(
        'failure',
        () => cmd.llmBreakerFailure(hash, probe, now(), BREAKER.FAILURES_TO_OPEN),
        async () => (await local.failure(), 0),
      );
      if (failures === BREAKER.FAILURES_TO_OPEN) log.warn('Claude circuit breaker opened');
    },
    state: () =>
      orLocal(
        'state',
        async () => {
          const opened = await redis.hget(hash, 'openedAt');
          if (opened === null) return 'closed';
          return now() - Number(opened) < BREAKER.COOLDOWN_MS ? 'open' : 'half_open';
        },
        () => local.state(),
      ),
  };
}
