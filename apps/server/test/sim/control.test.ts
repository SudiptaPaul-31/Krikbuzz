// Admin commands across instances over real Redis (ARCHITECTURE §8.3).
import type { SimulateBody, SimulatorView } from '@krikbuzz/shared';
import { pino } from 'pino';
import { afterAll, describe, expect, it } from 'vitest';
import { SimulatorUnavailableError } from '../../src/modules/admin/port.js';
import { createRedis, waitForRedis, type Redis } from '../../src/redis/client.js';
import { createSimControl, type SimControl } from '../../src/sim/control.js';
import type { Simulator } from '../../src/sim/simulator.js';
import { requireInCi } from '../db/harness.js';

const logger = pino({ level: 'silent' });
const REDIS_URL = process.env.TEST_REDIS_URL;
requireInCi('TEST_REDIS_URL', REDIS_URL);

/** Just enough of a simulator: whether it leads, and the commands it applied. */
function fakeSimulator(instanceId: string, leading: boolean, behaviour?: () => void) {
  const applied: SimulateBody[] = [];
  const sim = {
    isLeading: leading,
    async apply(command: SimulateBody): Promise<SimulatorView> {
      behaviour?.();
      applied.push(command);
      return {
        status: 'paused',
        intervalMs: 2500,
        autoResumeAt: null,
        lastSeq: 9,
        leader: instanceId,
      };
    },
  };
  return { sim: sim as unknown as Simulator & { isLeading: boolean }, applied };
}

describe.skipIf(!REDIS_URL)('simulator control over Redis', () => {
  const connections: Redis[] = [];
  const controls: SimControl[] = [];
  // A per-run match id keeps parallel test runs on one Redis apart.
  const matchId = `t${Date.now().toString(36)}`;

  async function control(instanceId: string, sim: Simulator, match = matchId) {
    const publisher = createRedis({ url: REDIS_URL!, logger });
    expect(await waitForRedis(publisher)).toBe(true);
    const subscriber = publisher.duplicate();
    connections.push(publisher);
    const c = createSimControl({
      matchId: match,
      instanceId,
      logger,
      simulator: sim,
      publisher,
      subscriber,
    });
    await c.start();
    controls.push(c);
    return c;
  }

  afterAll(async () => {
    await Promise.all(controls.map((c) => c.close()));
    await Promise.all(connections.map((r) => r.quit()));
  });

  it('the leader applies its own commands directly', async () => {
    const leader = fakeSimulator('app-1', true);
    const c = await control('app-1', leader.sim);
    expect(await c.apply({ action: 'pause' })).toMatchObject({ leader: 'app-1' });
    expect(leader.applied).toEqual([{ action: 'pause' }]);
  });

  it('a follower forwards to the leader and returns its answer', async () => {
    const follower = fakeSimulator('app-2', false);
    const c = await control('app-2', follower.sim);
    const view = await c.apply({ action: 'force', runs: 6 });
    expect(view).toMatchObject({ leader: 'app-1', status: 'paused' });
    expect(follower.applied).toHaveLength(0);
  });

  it('a command that fails on the leader fails the caller (not a timeout)', async () => {
    const other = `${matchId}-b`;
    const broken = fakeSimulator('app-3', true, () => {
      throw new Error('disk full');
    });
    await control('app-3', broken.sim, other);
    const c = await control('app-4', fakeSimulator('app-4', false).sim, other);
    const started = Date.now();
    await expect(c.apply({ action: 'step' })).rejects.toThrow(/failed on the leader/);
    expect(Date.now() - started).toBeLessThan(1_000);
  });
});

describe.skipIf(!REDIS_URL)('simulator control with no leader', () => {
  it('times out with SimulatorUnavailableError', async () => {
    const publisher = createRedis({ url: REDIS_URL!, logger });
    expect(await waitForRedis(publisher)).toBe(true);
    const { sim } = fakeSimulator('lonely', false);
    const c = createSimControl({
      matchId: `none${Date.now().toString(36)}`,
      instanceId: 'lonely',
      logger,
      simulator: sim,
      publisher,
      subscriber: publisher.duplicate(),
      timeoutMs: 200,
    });
    await c.start();
    const started = Date.now();
    await expect(c.apply({ action: 'pause' })).rejects.toBeInstanceOf(SimulatorUnavailableError);
    expect(Date.now() - started).toBeGreaterThanOrEqual(190);
    await c.close();
    await publisher.quit();
  });

  it('without Redis a follower is unavailable at once', async () => {
    const { sim } = fakeSimulator('solo', false);
    const c = createSimControl({ matchId: 'demo', instanceId: 'solo', logger, simulator: sim });
    await c.start();
    await expect(c.apply({ action: 'pause' })).rejects.toBeInstanceOf(SimulatorUnavailableError);
    await c.close();
  });
});
