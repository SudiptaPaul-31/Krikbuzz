// The tick loop with a fake writer: scheduling, drift, pause/auto-resume, step, speed, force,
// reset and fencing, without a database.
import { pino } from 'pino';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { KOLKATA, MUMBAI } from '../../src/db/seed-data.js';
import { SimulatorUnavailableError } from '../../src/modules/admin/port.js';
import {
  NotLeaderError,
  type Decide,
  type ResetGameResult,
  type WriteBallResult,
} from '../../src/sim/ball-writer.js';
import { createRoster } from '../../src/sim/roster.js';
import { createSimulator, forcedDelivery, type SimulatorDeps } from '../../src/sim/simulator.js';

const logger = pino({ level: 'silent' });
const roster = createRoster([KOLKATA, MUMBAI]);
const state = () =>
  roster.startInnings({ game: 1, innings: 1, battingTeam: 'KOL', oversPerInnings: 20 });

/** A writer that records each call's time and the delivery `decide` produced. */
function fakeWriter(now: () => number) {
  const calls: { at: number; epoch: number; delivery: ReturnType<Decide>['delivery'] }[] = [];
  let seq = 0;
  let fail: Error | null = null;
  const write = vi.fn(async (decide: Decide, epoch: number) => {
    if (fail) throw fail;
    const { delivery } = decide(state(), 42);
    calls.push({ at: now(), epoch, delivery });
    seq += 1;
    return {
      ball: { seq },
      events: [],
      scored: [],
      voided: [],
      next: state(),
    } as unknown as WriteBallResult;
  });
  return {
    write,
    calls,
    failWith(err: Error | null) {
      fail = err;
    },
  };
}

const VOIDED = { userId: 'u1', game: 1, innings: 1 as const, over: 7, bucket: '0-5' as const };

function make(overrides: Partial<SimulatorDeps> = {}) {
  const writer = fakeWriter(() => Date.now());
  const reset = vi.fn(async (): Promise<ResetGameResult> => ({
    game: 2,
    battingTeam: 'MUM',
    bowlingTeam: 'KOL',
    voided: [VOIDED, VOIDED, VOIDED],
    next: state(),
    atSeq: 100,
  }));
  const onNotLeader = vi.fn();
  const sim = createSimulator({
    matchId: 'demo',
    instanceId: 'app-1',
    logger,
    roster,
    intervalMs: 2_500,
    write: writer.write,
    reset,
    loadHead: async () => ({ lastSeq: 100, lastBallAt: null }),
    onNotLeader,
    ...overrides,
  });
  return { sim, writer, reset, onNotLeader };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('simulator schedule', () => {
  it('bowls one ball per interval once leading, and nothing before', async () => {
    vi.useFakeTimers();
    const { sim, writer } = make();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(writer.calls).toHaveLength(0);
    await sim.lead(7);
    expect(sim.view()).toMatchObject({ status: 'running', lastSeq: 100, leader: 'app-1' });
    await vi.advanceTimersByTimeAsync(2_499);
    expect(writer.calls).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(writer.calls).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(25_000);
    expect(writer.calls).toHaveLength(11);
    expect(writer.calls.every((c) => c.epoch === 7)).toBe(true);
    await sim.halt();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(writer.calls).toHaveLength(11);
    expect(sim.status).toBe('stopped');
  });

  it('a new leader bowls one interval after the previous leader’s last ball', async () => {
    vi.useFakeTimers();
    const lastBallAt = Date.now() - 1_500; // the old leader bowled 1.5 s ago
    const { sim, writer } = make({ loadHead: async () => ({ lastSeq: 50, lastBallAt }) });
    const t0 = Date.now();
    await sim.lead(2);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(writer.calls.map((c) => c.at - t0)).toEqual([1_000]);
  });

  it('after a long outage the new leader bowls once at once, then at the normal pace', async () => {
    vi.useFakeTimers();
    const lastBallAt = Date.now() - 3_600_000; // an hour ago
    const { sim, writer } = make({ loadHead: async () => ({ lastSeq: 50, lastBallAt }) });
    const t0 = Date.now();
    await sim.lead(2);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(writer.calls.map((c) => c.at - t0)).toEqual([0, 2_500, 5_000]);
  });

  it('drifts less than 50 ms in total over 200 ticks (real timers)', async () => {
    const { sim, writer } = make({ intervalMs: 20 });
    const start = Date.now();
    await sim.lead(1);
    while (writer.calls.length < 200) await new Promise((r) => setTimeout(r, 25));
    await sim.halt();
    const tick200 = writer.calls[199]!.at;
    expect(Math.abs(tick200 - (start + 200 * 20))).toBeLessThan(50);
  }, 15_000);

  it('a slow write does not push later balls back', async () => {
    vi.useFakeTimers();
    let slow = true;
    const writer = fakeWriter(() => Date.now());
    const write: SimulatorDeps['write'] = async (decide, epoch) => {
      if (slow) {
        slow = false;
        await new Promise((r) => setTimeout(r, 2_000));
      }
      return writer.write(decide, epoch);
    };
    const { sim } = make({ write });
    const t0 = Date.now();
    await sim.lead(1);
    await vi.advanceTimersByTimeAsync(10_000);
    // Ball 1 is due at 2.5 s but takes 2 s to write; ball 2 still comes at its 5 s slot.
    expect(writer.calls.map((c) => c.at - t0)).toEqual([4_500, 5_000, 7_500, 10_000]);
  });
});

describe('admin commands', () => {
  it('pause stops balls and resumes on its own after 60 s', async () => {
    vi.useFakeTimers();
    const { sim, writer } = make();
    await sim.lead(1);
    const paused = await sim.apply({ action: 'pause' });
    expect(paused.status).toBe('paused');
    expect(Date.parse(paused.autoResumeAt!)).toBe(Date.now() + 60_000);
    await vi.advanceTimersByTimeAsync(59_999);
    expect(writer.calls).toHaveLength(0);
    expect(sim.status).toBe('paused');
    await vi.advanceTimersByTimeAsync(1);
    expect(sim.view()).toMatchObject({ status: 'running', autoResumeAt: null });
    await vi.advanceTimersByTimeAsync(2_500);
    expect(writer.calls).toHaveLength(1);
  });

  it('resume ends a pause at once; start is a no-op while running', async () => {
    vi.useFakeTimers();
    const { sim, writer } = make();
    await sim.lead(1);
    await sim.apply({ action: 'pause' });
    expect((await sim.apply({ action: 'resume' })).status).toBe('running');
    expect((await sim.apply({ action: 'start' })).status).toBe('running');
    await vi.advanceTimersByTimeAsync(2_500);
    expect(writer.calls).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(60_000); // the old auto-resume timer is gone
    expect(writer.calls).toHaveLength(25);
  });

  it('step bowls exactly one ball, even while paused', async () => {
    vi.useFakeTimers();
    const { sim, writer } = make();
    await sim.lead(1);
    await sim.apply({ action: 'pause' });
    const view = await sim.apply({ action: 'step' });
    expect(writer.calls).toHaveLength(1);
    expect(view).toMatchObject({ status: 'paused', lastSeq: 1 });
    await vi.advanceTimersByTimeAsync(30_000);
    expect(writer.calls).toHaveLength(1);
  });

  it('speed takes effect from the next ball', async () => {
    vi.useFakeTimers();
    const { sim, writer } = make();
    await sim.lead(1);
    await vi.advanceTimersByTimeAsync(2_500); // ball 1 at t0 + 2500
    const t1 = writer.calls[0]!.at;
    expect((await sim.apply({ action: 'speed', intervalMs: 1_000 })).intervalMs).toBe(1_000);
    await vi.advanceTimersByTimeAsync(3_000);
    expect(writer.calls.map((c) => c.at - t1)).toEqual([0, 1_000, 2_000, 3_000]);
  });

  it('force applies to the next delivery only', async () => {
    vi.useFakeTimers();
    const { sim, writer } = make();
    await sim.lead(1);
    await sim.apply({ action: 'pause' });
    await sim.apply({ action: 'force', wicket: true });
    await sim.apply({ action: 'step' });
    await sim.apply({ action: 'force', runs: 6 });
    await sim.apply({ action: 'step' });
    await sim.apply({ action: 'step' });
    expect(writer.calls[0]!.delivery.wicket).toEqual({
      kind: 'bowled',
      playerOutId: 'q1',
      fielderId: null,
    });
    expect(writer.calls[1]!.delivery).toEqual({
      runsBat: 6,
      extra: { type: 'none', runs: 0 },
      wicket: null,
    });
    expect(writer.calls[2]!.delivery).not.toEqual(writer.calls[1]!.delivery);
  });

  it('reset runs through the writer and clears a pending force', async () => {
    vi.useFakeTimers();
    const onReset = vi.fn();
    const { sim, writer, reset } = make({ onReset });
    await sim.lead(5);
    await sim.apply({ action: 'force', runs: 4 });
    await sim.apply({ action: 'reset' });
    expect(reset).toHaveBeenCalledWith(5);
    expect(onReset).toHaveBeenCalledWith(
      expect.objectContaining({ game: 2, voided: [VOIDED, VOIDED, VOIDED] }),
    );
    await vi.advanceTimersByTimeAsync(2_500);
    expect(writer.calls[0]!.delivery).not.toEqual(forcedDelivery(state(), { runs: 4 }));
  });

  it('reports running and paused with its epoch, so every instance can show it', async () => {
    vi.useFakeTimers();
    const onStatus = vi.fn();
    const { sim } = make({ onStatus });
    await sim.lead(7);
    await sim.apply({ action: 'pause' });
    await sim.apply({ action: 'resume' });
    await sim.apply({ action: 'pause' });
    await vi.advanceTimersByTimeAsync(60_000); // auto-resume
    expect(onStatus.mock.calls).toEqual([
      ['running', 7],
      ['paused', 7],
      ['running', 7],
      ['paused', 7],
      ['running', 7],
    ]);
    await sim.halt();
  });

  it('refuses commands when not leading', async () => {
    const { sim } = make();
    await expect(sim.apply({ action: 'step' })).rejects.toBeInstanceOf(SimulatorUnavailableError);
  });
});

describe('fencing and restarts', () => {
  it('a fenced write stops the simulator and reports it', async () => {
    vi.useFakeTimers();
    const { sim, writer, onNotLeader } = make();
    await sim.lead(1);
    writer.failWith(new NotLeaderError('demo', 1));
    await vi.advanceTimersByTimeAsync(2_500);
    expect(sim.status).toBe('stopped');
    expect(sim.isLeading).toBe(false);
    expect(onNotLeader).toHaveBeenCalledOnce();
    await expect(sim.apply({ action: 'pause' })).rejects.toBeInstanceOf(SimulatorUnavailableError);
  });

  it('a fenced step or reset is reported as unavailable', async () => {
    const a = make();
    await a.sim.lead(1);
    a.writer.failWith(new NotLeaderError('demo', 1));
    await expect(a.sim.apply({ action: 'step' })).rejects.toBeInstanceOf(SimulatorUnavailableError);
    const b = make({
      reset: async () => {
        throw new NotLeaderError('demo', 1);
      },
    });
    await b.sim.lead(1);
    await expect(b.sim.apply({ action: 'reset' })).rejects.toBeInstanceOf(
      SimulatorUnavailableError,
    );
    expect(b.onNotLeader).toHaveBeenCalledOnce();
    await a.sim.halt();
    await b.sim.halt();
  });

  it('other write errors are logged and the loop keeps going', async () => {
    vi.useFakeTimers();
    const { sim, writer } = make();
    await sim.lead(1);
    writer.failWith(new Error('connection reset'));
    await vi.advanceTimersByTimeAsync(5_000);
    writer.failWith(null);
    await vi.advanceTimersByTimeAsync(2_500);
    expect(writer.calls).toHaveLength(1);
    expect(sim.status).toBe('running');
  });

  it('restart abandons a hung write and schedules from now', async () => {
    vi.useFakeTimers();
    const writer = fakeWriter(() => Date.now());
    let hang = true;
    const write: SimulatorDeps['write'] = (decide, epoch) =>
      hang ? new Promise(() => undefined) : writer.write(decide, epoch);
    const { sim } = make({ write });
    await sim.lead(1);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(writer.calls).toHaveLength(0);
    hang = false;
    const before = sim.lastProgressAt;
    sim.restart();
    expect(sim.lastProgressAt).toBeGreaterThan(before);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(writer.calls).toHaveLength(2);
  });
});
