// Leader election against real Redis and Postgres (ARCHITECTURE §3.3): exactly one leader,
// fresh epochs, takeover when the leader goes, the advisory-lock fallback without Redis, and the
// cooldown after a leader gives up.
import pg from 'pg';
import { pino } from 'pino';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createLeaderElector, type LeaderElector } from '../../src/jobs/leader.js';
import { release } from '../../src/release.js';
import { createRedis, waitForRedis, type Redis } from '../../src/redis/client.js';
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

describe.skipIf(!hasTestDatabase)(`leader election (${SKIP_REASON})`, () => {
  let t: TestDatabase;
  const redises: Redis[] = [];
  const electors: LeaderElector[] = [];

  const takeEpoch = async () => {
    const { rows } = await t.app.query(
      `UPDATE matches SET leader_epoch = leader_epoch + 1 WHERE id = 'demo' RETURNING leader_epoch`,
    );
    return Number(rows[0].leader_epoch);
  };

  /** An elector with its own Redis connection (or none), recording what it was told. */
  async function elector(id: string, opts: { redis: boolean; match?: string }) {
    let redis: Redis | undefined;
    if (opts.redis && REDIS_URL) {
      redis = createRedis({ url: REDIS_URL, logger, keyPrefix: `t:${t.name}:` });
      expect(await waitForRedis(redis)).toBe(true);
      redises.push(redis);
    }
    const log: string[] = [];
    const e = createLeaderElector({
      matchId: opts.match ?? 'demo',
      instanceId: id,
      logger,
      redis,
      advisoryClient: () => new pg.Client({ connectionString: t.urlFor('krikbuzz_app') }),
      takeEpoch,
      onElected: (epoch, mode) => {
        log.push(`elected:${epoch}:${mode}`);
      },
      onDemoted: (reason) => {
        log.push(`demoted:${reason}`);
      },
      intervalMs: 50,
      ttlMs: 400,
    });
    electors.push(e);
    return { e, log };
  }

  beforeAll(async () => {
    t = await createTestDatabase();
    await release({ DATABASE_MIGRATE_URL: t.urlFor('krikbuzz_migrate') });
  }, 60_000);

  afterAll(async () => {
    await Promise.all(electors.map((e) => e.stop()));
    await Promise.all(redises.map((r) => r.quit()));
    await t?.drop();
  });

  it.skipIf(!REDIS_URL)('two electors over Redis: exactly one leader, then takeover', async () => {
    const a = await elector('app-1', { redis: true });
    const b = await elector('app-2', { redis: true });
    await Promise.all([a.e.tick(), b.e.tick()]);
    await Promise.all([a.e.tick(), b.e.tick()]);
    expect([a.e.isLeader, b.e.isLeader].filter(Boolean)).toHaveLength(1);
    const [leader, follower] = a.e.isLeader ? [a, b] : [b, a];
    expect(leader.e.mode).toBe('redis');
    const firstEpoch = leader.e.epoch!;
    expect(leader.log).toEqual([`elected:${firstEpoch}:redis`]);

    // Renewals keep the lock; the follower keeps losing.
    for (let i = 0; i < 5; i++) await Promise.all([a.e.tick(), b.e.tick()]);
    expect(leader.e.isLeader && !follower.e.isLeader).toBe(true);

    // The leader shuts down: it releases the lock, the follower takes over with a newer epoch.
    await leader.e.stop();
    expect(leader.log.at(-1)).toBe('demoted:shutdown');
    await follower.e.tick();
    expect(follower.e.isLeader).toBe(true);
    expect(follower.e.epoch).toBeGreaterThan(firstEpoch);
  });

  it.skipIf(!REDIS_URL)(
    'a leader that dies without releasing is replaced once the lock expires',
    async () => {
      const a = await elector('app-3', { redis: true, match: 'm2' });
      const b = await elector('app-4', { redis: true, match: 'm2' });
      await a.e.tick();
      expect(a.e.isLeader).toBe(true);
      // a stops renewing (frozen process): no ticks from a.
      await b.e.tick();
      expect(b.e.isLeader).toBe(false);
      await new Promise((r) => setTimeout(r, 450));
      await b.e.tick();
      expect(b.e.isLeader).toBe(true);
      // a wakes up, tries to renew, finds the lock gone and steps down.
      await a.e.tick();
      expect(a.e.isLeader).toBe(false);
      expect(a.log.at(-1)).toBe('demoted:lock lost');
    },
  );

  it.skipIf(!REDIS_URL)('relinquish steps down and sits out the next elections', async () => {
    const a = await elector('app-5', { redis: true, match: 'm3' });
    await a.e.tick();
    expect(a.e.isLeader).toBe(true);
    await a.e.relinquish('simulator stalled');
    expect(a.log.at(-1)).toBe('demoted:simulator stalled');
    await a.e.tick();
    expect(a.e.isLeader).toBe(false); // cooldown: 2 × ttl
    await new Promise((r) => setTimeout(r, 850));
    await a.e.tick();
    expect(a.e.isLeader).toBe(true);
  });

  it('without Redis, two electors elect exactly one leader through the advisory lock', async () => {
    const a = await elector('app-6', { redis: false, match: 'm4' });
    const b = await elector('app-7', { redis: false, match: 'm4' });
    await Promise.all([a.e.tick(), b.e.tick()]);
    await Promise.all([a.e.tick(), b.e.tick()]);
    expect([a.e.isLeader, b.e.isLeader].filter(Boolean)).toHaveLength(1);
    const [leader, follower] = a.e.isLeader ? [a, b] : [b, a];
    expect(leader.e.mode).toBe('advisory');
    // Ending the leader's session frees the lock for the other.
    await leader.e.stop();
    await follower.e.tick();
    expect(follower.e.isLeader).toBe(true);
    expect(follower.e.mode).toBe('advisory');
  });

  it('start runs elections on a timer', async () => {
    const a = await elector('app-8', { redis: false, match: 'm5' });
    a.e.start();
    await new Promise((r) => setTimeout(r, 200));
    expect(a.e.isLeader).toBe(true);
    await a.e.stop();
    expect(a.e.isLeader).toBe(false);
  });
});
