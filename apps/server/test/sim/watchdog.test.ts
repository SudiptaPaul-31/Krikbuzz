import { pino } from 'pino';
import { describe, expect, it, vi } from 'vitest';
import { createWatchdog, stallThresholdMs, type WatchdogTarget } from '../../src/sim/watchdog.js';

const logger = pino({ level: 'silent' });

/** A mutable stand-in for the simulator (the real one exposes these read-only). */
interface FakeTarget extends WatchdogTarget {
  status: WatchdogTarget['status'];
  lastProgressAt: number;
  restarts: number;
}

function target(now: { t: number }) {
  const t: FakeTarget = {
    status: 'running',
    intervalMs: 2_500,
    lastProgressAt: 0,
    restarts: 0,
    restart() {
      t.restarts += 1;
      t.lastProgressAt = now.t; // a restart re-anchors the schedule
    },
  };
  return t;
}

describe('watchdog', () => {
  it('the threshold is 2 × interval + 1 s', () => {
    expect(stallThresholdMs(2_500)).toBe(6_000);
  });

  it('leaves a healthy or paused simulator alone', async () => {
    const clock = { t: 0 };
    const tg = target(clock);
    const giveUp = vi.fn();
    const dog = createWatchdog({ target: tg, giveUp, logger, now: () => clock.t });
    for (clock.t = 0; clock.t < 60_000; clock.t += 1_000) {
      tg.lastProgressAt = clock.t - 2_500;
      await dog.check();
    }
    tg.status = 'paused';
    tg.lastProgressAt = 0;
    clock.t = 120_000;
    await dog.check();
    expect(tg.restarts).toBe(0);
    expect(giveUp).not.toHaveBeenCalled();
  });

  it('restarts a stalled loop, and gives up leadership after two failed restarts', async () => {
    const clock = { t: 0 };
    const tg = target(clock);
    const giveUp = vi.fn();
    const dog = createWatchdog({ target: tg, giveUp, logger, now: () => clock.t });
    clock.t = 6_000;
    await dog.check();
    expect(tg.restarts).toBe(0); // exactly at the threshold is still fine
    clock.t = 6_001;
    await dog.check();
    expect(tg.restarts).toBe(1);
    clock.t += 6_001;
    await dog.check();
    expect(tg.restarts).toBe(2);
    clock.t += 6_001;
    await dog.check();
    expect(giveUp).toHaveBeenCalledOnce();
    expect(tg.restarts).toBe(2);
  });

  it('a ball after a restart clears the strikes', async () => {
    const clock = { t: 0 };
    const tg = target(clock);
    const giveUp = vi.fn();
    const dog = createWatchdog({ target: tg, giveUp, logger, now: () => clock.t });
    clock.t = 7_000;
    await dog.check();
    expect(dog.restarts).toBe(1);
    clock.t = 9_000;
    tg.lastProgressAt = 9_000; // a ball committed
    await dog.check();
    expect(dog.restarts).toBe(0);
    for (let i = 0; i < 2; i++) {
      clock.t += 7_000;
      await dog.check();
    }
    expect(giveUp).not.toHaveBeenCalled();
  });

  it('start checks on a timer and stop ends it', async () => {
    vi.useFakeTimers();
    const tg = target({ t: 0 });
    tg.lastProgressAt = Date.now();
    const dog = createWatchdog({ target: tg, giveUp: vi.fn(), logger, checkEveryMs: 1_000 });
    dog.start();
    await vi.advanceTimersByTimeAsync(7_000);
    expect(tg.restarts).toBe(1);
    dog.stop();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(tg.restarts).toBe(1);
    vi.useRealTimers();
  });
});
