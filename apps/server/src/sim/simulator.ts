// The tick loop (ARCHITECTURE §8.2–8.3, FEATURES F3 step 5 and F14). Runs only on the leader:
// one ball every `intervalMs`, scheduled from a fixed anchor (`anchor + n × interval`) rather than
// from "now", so timer lateness never accumulates into drift. Writes are queued one at a time;
// admin commands (pause, resume, step, speed, reset, force) act on the same queue.
import {
  SIMULATOR,
  type Delivery,
  type InningsState,
  type SimulateBody,
  type SimulatorStatus,
  type SimulatorView,
} from '@krikbuzz/shared';
import { SimulatorUnavailableError } from '../modules/admin/port.js';
import type { Logger } from '../observability/logger.js';
import {
  NotLeaderError,
  type Decide,
  type ResetGameResult,
  type WriteBallResult,
} from './ball-writer.js';
import { nextDelivery, Rng } from './outcome-model.js';
import type { Roster } from './roster.js';

export type ForceOverride = { wicket: true } | { runs: number };

export interface SimulatorDeps {
  matchId: string;
  instanceId: string;
  logger: Logger;
  roster: Roster;
  intervalMs: number;
  /** writeBall bound to the database. */
  write: (decide: Decide, epoch: number) => Promise<WriteBallResult>;
  /** resetGame bound to the database. */
  reset: (epoch: number) => Promise<ResetGameResult>;
  /**
   * The committed head, read when leadership starts: the last seq, and when the last ball was
   * committed (epoch ms), so a new leader continues the rhythm instead of waiting a full interval.
   */
  loadHead: () => Promise<{ lastSeq: number; lastBallAt: number | null }>;
  /** After each committed ball (publish, commentary, …). Must not throw. */
  onBall?: (result: WriteBallResult) => void;
  onReset?: (result: ResetGameResult) => void;
  /**
   * The schedule started (running) or paused, so every instance can report it: main.ts stores it
   * in `matches.status` (API §3.5 `simulator`, §4.3 `status`).
   */
  onStatus?: (status: 'running' | 'paused', epoch: number) => void;
  /** The fence rejected a write: another instance has taken over. */
  onNotLeader?: () => void;
  autoResumeMs?: number;
  now?: () => number;
}

export interface Simulator {
  /** Leadership won: start bowling with this fencing epoch. */
  lead(epoch: number): Promise<void>;
  /** Leadership lost or shutting down: stop scheduling and wait for the write in flight. */
  halt(): Promise<void>;
  apply(command: SimulateBody): Promise<SimulatorView>;
  view(): SimulatorView;
  /** Watchdog: drop the current schedule (and a hung write) and start again from now. */
  restart(): void;
  readonly isLeading: boolean;
  readonly status: SimulatorStatus;
  readonly intervalMs: number;
  /** Last committed ball, or the last time the schedule (re)started, whichever is later. */
  readonly lastProgressAt: number;
}

/** The delivery an admin forced, made valid for the current striker. */
export function forcedDelivery(state: InningsState, force: ForceOverride): Delivery {
  if ('wicket' in force) {
    return {
      runsBat: 0,
      extra: { type: 'none', runs: 0 },
      wicket: { kind: 'bowled', playerOutId: state.strikerId, fielderId: null },
    };
  }
  return { runsBat: force.runs, extra: { type: 'none', runs: 0 }, wicket: null };
}

export function createSimulator(deps: SimulatorDeps): Simulator {
  const now = deps.now ?? Date.now;
  const autoResumeMs = deps.autoResumeMs ?? SIMULATOR.PAUSE_AUTO_RESUME_MS;
  const log = deps.logger.child({ component: 'simulator', matchId: deps.matchId });

  let status: SimulatorStatus = 'stopped';
  let epoch: number | null = null;
  let intervalMs = deps.intervalMs;
  let anchor = 0;
  let n = 0;
  /** Bumped whenever the schedule changes, so timers from an older schedule do nothing. */
  let generation = 0;
  let timer: NodeJS.Timeout | undefined;
  let resumeTimer: NodeJS.Timeout | undefined;
  let autoResumeAt: number | null = null;
  let force: ForceOverride | null = null;
  let queue: Promise<unknown> = Promise.resolve();
  let lastSeq = 0;
  let lastProgressAt = now();

  const decide: Decide = (state, rngState) => {
    const forced = force;
    force = null;
    if (forced) return { delivery: forcedDelivery(state, forced), rngState };
    const rng = new Rng(rngState);
    return { delivery: nextDelivery(state, rng, deps.roster), rngState: rng.state };
  };

  /** Runs `fn` after everything already queued, even if that failed. */
  function enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const run = queue.then(fn, fn);
    queue = run.catch(() => undefined);
    return run;
  }

  async function writeOnce(): Promise<WriteBallResult> {
    if (epoch === null) throw new SimulatorUnavailableError('This instance is not the leader.');
    try {
      const result = await deps.write(decide, epoch);
      lastSeq = result.ball.seq;
      lastProgressAt = now();
      deps.onBall?.(result);
      return result;
    } catch (err) {
      if (err instanceof NotLeaderError) {
        log.warn('fenced out by a newer leader; stopping');
        stopSchedule();
        status = 'stopped';
        epoch = null;
        deps.onNotLeader?.();
        throw new SimulatorUnavailableError();
      }
      throw err;
    }
  }

  function stopSchedule(): void {
    generation += 1;
    clearTimeout(timer);
    clearTimeout(resumeTimer);
    timer = undefined;
    resumeTimer = undefined;
    autoResumeAt = null;
  }

  function scheduleNext(gen: number): void {
    if (gen !== generation || status !== 'running') return;
    n += 1;
    const due = anchor + n * intervalMs;
    timer = setTimeout(
      () => {
        if (gen !== generation || status !== 'running') return;
        void enqueue(writeOnce)
          .catch((err: unknown) => {
            if (!(err instanceof SimulatorUnavailableError))
              log.error({ err }, 'ball write failed');
          })
          .finally(() => scheduleNext(gen));
      },
      Math.max(0, due - now()),
    );
  }

  /** Starts a fresh schedule whose first ball is one interval after `from`. */
  function run(from = now()): void {
    stopSchedule();
    status = 'running';
    if (epoch !== null) deps.onStatus?.('running', epoch);
    anchor = from;
    n = 0;
    lastProgressAt = now();
    scheduleNext(generation);
  }

  function pause(): void {
    if (status !== 'running') return;
    stopSchedule();
    status = 'paused';
    if (epoch !== null) deps.onStatus?.('paused', epoch);
    autoResumeAt = now() + autoResumeMs;
    // A forgotten pause must never kill the live match (PRD §8).
    resumeTimer = setTimeout(() => {
      log.info('pause expired; resuming');
      resume();
    }, autoResumeMs);
  }

  function resume(): void {
    if (status !== 'paused') return;
    run();
  }

  function view(): SimulatorView {
    return {
      status,
      intervalMs,
      autoResumeAt: autoResumeAt === null ? null : new Date(autoResumeAt).toISOString(),
      lastSeq,
      leader: deps.instanceId,
    };
  }

  return {
    async lead(newEpoch) {
      epoch = newEpoch;
      const head = await deps.loadHead();
      lastSeq = head.lastSeq;
      // First ball one interval after the previous leader's last ball, or at once if that has
      // passed (a handover must not leave a gap of more than one interval plus the election).
      // Never earlier than one interval ago: after a long outage, no burst of catch-up balls.
      const t = now();
      run(Math.max(head.lastBallAt ?? t, t - intervalMs));
      log.info({ epoch: newEpoch, intervalMs, lastSeq }, 'simulator running');
    },

    async halt() {
      stopSchedule();
      status = 'stopped';
      epoch = null;
      await queue;
    },

    async apply(command) {
      if (epoch === null) throw new SimulatorUnavailableError('This instance is not the leader.');
      switch (command.action) {
        case 'start':
          if (status === 'stopped') run();
          break;
        case 'pause':
          pause();
          break;
        case 'resume':
          resume();
          break;
        case 'step':
          await enqueue(writeOnce);
          break;
        case 'speed': {
          // Takes effect from the next ball: one new interval after the last ball's slot.
          const lastSlot = anchor + Math.max(0, n - 1) * intervalMs;
          intervalMs = command.intervalMs;
          if (status === 'running') run(lastSlot);
          break;
        }
        case 'reset': {
          const result = await enqueue(async () => {
            if (epoch === null) throw new SimulatorUnavailableError();
            try {
              return await deps.reset(epoch);
            } catch (err) {
              if (err instanceof NotLeaderError) {
                stopSchedule();
                status = 'stopped';
                epoch = null;
                deps.onNotLeader?.();
                throw new SimulatorUnavailableError();
              }
              throw err;
            }
          });
          force = null;
          deps.onReset?.(result);
          if (status === 'running') run();
          break;
        }
        case 'force':
          force = command.wicket ? { wicket: true } : { runs: command.runs! };
          break;
      }
      return view();
    },

    view,

    restart() {
      if (status !== 'running') return;
      log.error({ intervalMs }, 'no ball committed in time; restarting the tick loop');
      queue = Promise.resolve(); // abandon a hung write; the fence and row locks keep it safe
      run();
    },

    get isLeading() {
      return epoch !== null;
    },
    get status() {
      return status;
    },
    get intervalMs() {
      return intervalMs;
    },
    get lastProgressAt() {
      return lastProgressAt;
    },
  };
}
