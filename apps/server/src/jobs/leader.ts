// Leader election for the simulator (ARCHITECTURE §3.3, FEATURES F3 step 6). One instance holds
// the Redis lock `sim:leader:{match}` (SET NX PX, renewed by a compare-and-extend script) and, on
// winning, takes a new fencing epoch from Postgres. If Redis is missing, or unreachable for longer
// than the lock TTL, instances elect through a Postgres session advisory lock instead. The epoch
// fence in the ball writer is what guarantees one writer; the locks only decide who tries.
import type pg from 'pg';
import type { Logger } from '../observability/logger.js';
import type { Redis } from '../redis/client.js';
import { keys } from '../redis/keys.js';

/** Extends the lock only if we still own it. */
const RENEW = `if redis.call('get', KEYS[1]) == ARGV[1] then
  return redis.call('pexpire', KEYS[1], ARGV[2]) else return 0 end`;
/** Deletes the lock only if we still own it. */
const RELEASE = `if redis.call('get', KEYS[1]) == ARGV[1] then
  return redis.call('del', KEYS[1]) else return 0 end`;

export type LeaderMode = 'redis' | 'advisory';

export interface LeaderElectorDeps {
  matchId: string;
  instanceId: string;
  logger: Logger;
  /** Optional: without it, election goes straight to the advisory lock. */
  redis?: Redis | undefined;
  /** A new client on DATABASE_LEADER_URL (direct, not pooled) for the session advisory lock. */
  advisoryClient: () => pg.Client;
  /** Bumps and returns matches.leader_epoch. */
  takeEpoch: () => Promise<number>;
  onElected: (epoch: number, mode: LeaderMode) => void | Promise<void>;
  onDemoted: (reason: string) => void | Promise<void>;
  /**
   * How often to try or renew. Default 1 s: after a graceful handover (the old leader deletes the
   * lock) a follower takes over within a second, keeping the gap between balls under 3 s.
   */
  intervalMs?: number;
  /** Lock lifetime. Default 10 s; also how long Redis may be unreachable before the fallback. */
  ttlMs?: number;
  now?: () => number;
}

export interface LeaderElector {
  start(): void;
  /** Stops electing; demotes and releases if leader. */
  stop(): Promise<void>;
  /**
   * Gives up leadership (fenced out, or a stuck simulator) and stays out of the next election
   * for two lock lifetimes, so another instance can take over.
   */
  relinquish(reason: string): Promise<void>;
  /** Runs one election round now (tests, and start()). */
  tick(): Promise<void>;
  readonly isLeader: boolean;
  readonly epoch: number | null;
  readonly mode: LeaderMode | null;
}

export function createLeaderElector(deps: LeaderElectorDeps): LeaderElector {
  const intervalMs = deps.intervalMs ?? 1_000;
  // 8 s: renewed every second, so a lapse needs 8 missed renewals; and a crashed leader's lock
  // expires early enough for the next ball to come within 10 s (PLAN Day 5 gate).
  const ttlMs = deps.ttlMs ?? 8_000;
  const now = deps.now ?? Date.now;
  const lockKey = keys.simLeader(deps.matchId);
  const advisoryKey = `sim:${deps.matchId}`;
  const log = deps.logger.child({ component: 'leader', matchId: deps.matchId });

  let mode: LeaderMode | null = null;
  let epoch: number | null = null;
  let timer: NodeJS.Timeout | undefined;
  let running = false;
  let ticking: Promise<void> | null = null;
  let cooldownUntil = 0;
  let lastRedisOk = now();
  let lastRenewOk = 0;
  let advisory: pg.Client | null = null;

  async function closeAdvisory(): Promise<void> {
    const client = advisory;
    advisory = null;
    // Ending the session releases a session-level advisory lock.
    if (client) await client.end().catch(() => undefined);
  }

  async function elected(newMode: LeaderMode): Promise<void> {
    epoch = await deps.takeEpoch();
    mode = newMode;
    lastRenewOk = now();
    log.info({ epoch, mode }, 'became simulator leader');
    await deps.onElected(epoch, newMode);
  }

  async function demote(reason: string): Promise<void> {
    if (!mode) return;
    const was = mode;
    mode = null;
    epoch = null;
    log.warn({ reason }, 'stopped being simulator leader');
    try {
      await deps.onDemoted(reason);
    } finally {
      if (was === 'redis' && deps.redis) {
        await deps.redis.eval(RELEASE, 1, lockKey, deps.instanceId).catch(() => undefined);
      }
      await closeAdvisory();
    }
  }

  async function advisoryRound(): Promise<void> {
    if (mode === 'advisory') {
      try {
        await advisory!.query('SELECT 1');
      } catch {
        await demote('advisory lock connection lost');
      }
      return;
    }
    if (mode === 'redis') return;
    if (now() < cooldownUntil) return;
    try {
      if (!advisory) {
        const client = deps.advisoryClient();
        client.on('error', () => undefined); // surfaced by the next query instead
        await client.connect();
        advisory = client;
      }
      const { rows } = await advisory.query<{ ok: boolean }>(
        'SELECT pg_try_advisory_lock(hashtext($1)) AS ok',
        [advisoryKey],
      );
      if (rows[0]?.ok) await elected('advisory');
    } catch (err) {
      log.warn({ err }, 'advisory lock election failed');
      await closeAdvisory();
    }
  }

  async function redisRound(redis: Redis): Promise<void> {
    if (mode === 'redis') {
      const renewed = await redis.eval(RENEW, 1, lockKey, deps.instanceId, String(ttlMs));
      lastRedisOk = now();
      if (Number(renewed) === 1) lastRenewOk = now();
      else await demote('lock lost');
      return;
    }
    if (now() < cooldownUntil) {
      lastRedisOk = now();
      return;
    }
    const got = await redis.set(lockKey, deps.instanceId, 'PX', ttlMs, 'NX');
    lastRedisOk = now();
    if (got !== 'OK') {
      // Someone else won the Redis lock; an advisory-mode leader must step aside.
      if (mode === 'advisory') await demote('redis lock held by another instance');
      return;
    }
    if (mode === 'advisory') {
      // Redis is back and we hold its lock too: keep leading on the same epoch.
      mode = 'redis';
      lastRenewOk = now();
      await closeAdvisory();
      log.info('redis is back; leader lock moved from Postgres to Redis');
      return;
    }
    await elected('redis');
  }

  async function round(): Promise<void> {
    const redis = deps.redis;
    if (!redis) return advisoryRound();
    try {
      await redisRound(redis);
    } catch (err) {
      // Redis unreachable. A Redis-mode leader can no longer prove it holds the lock: step down
      // once the lock could have expired. After that long without Redis, fall back to Postgres.
      if (mode === 'redis' && now() - lastRenewOk >= ttlMs) await demote('redis unreachable');
      if (now() - lastRedisOk >= ttlMs) await advisoryRound();
      else log.debug({ err }, 'redis election round failed');
    }
  }

  async function tick(): Promise<void> {
    // Never two rounds at once (a slow Postgres must not double-elect).
    ticking ??= round().finally(() => {
      ticking = null;
    });
    return ticking;
  }

  function schedule(): void {
    timer = setTimeout(() => {
      void tick()
        .catch((err: unknown) => log.error({ err }, 'leader election round failed'))
        .finally(() => {
          if (running) schedule();
        });
    }, intervalMs);
  }

  return {
    start() {
      if (running) return;
      running = true;
      void tick()
        .catch((err: unknown) => log.error({ err }, 'leader election round failed'))
        .finally(() => {
          if (running) schedule();
        });
    },
    async stop() {
      running = false;
      clearTimeout(timer);
      await ticking?.catch(() => undefined);
      await demote('shutdown');
      await closeAdvisory();
    },
    async relinquish(reason) {
      cooldownUntil = now() + 2 * ttlMs;
      await demote(reason);
    },
    tick,
    get isLeader() {
      return mode !== null;
    },
    get epoch() {
      return epoch;
    },
    get mode() {
      return mode;
    },
  };
}
