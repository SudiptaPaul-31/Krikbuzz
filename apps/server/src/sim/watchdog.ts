// Simulator watchdog (ARCHITECTURE §8.4). If no ball has committed for 2 × interval + 1 s while
// the simulator should be running, restart the tick loop. If two restarts in a row don't bring a
// ball, give up leadership so another instance takes over.
import type { Logger } from '../observability/logger.js';

export interface WatchdogTarget {
  readonly status: 'running' | 'paused' | 'stopped';
  readonly intervalMs: number;
  readonly lastProgressAt: number;
  restart(): void;
}

export interface WatchdogDeps {
  target: WatchdogTarget;
  /** Called after two failed restarts: release the leader lock. */
  giveUp: () => void | Promise<void>;
  logger: Logger;
  checkEveryMs?: number;
  now?: () => number;
}

export const MAX_RESTARTS = 2;

export const stallThresholdMs = (intervalMs: number) => 2 * intervalMs + 1_000;

export function createWatchdog(deps: WatchdogDeps) {
  const now = deps.now ?? Date.now;
  const log = deps.logger.child({ component: 'watchdog' });
  let timer: NodeJS.Timeout | undefined;
  let restarts = 0;
  let progressAtLastRestart = 0;

  async function check(): Promise<void> {
    const { target } = deps;
    if (target.status !== 'running') {
      restarts = 0;
      return;
    }
    if (target.lastProgressAt > progressAtLastRestart) {
      // A ball (or an admin restart of the schedule) happened since our last action.
      if (now() - target.lastProgressAt <= stallThresholdMs(target.intervalMs)) restarts = 0;
    }
    if (now() - target.lastProgressAt <= stallThresholdMs(target.intervalMs)) return;
    if (restarts >= MAX_RESTARTS) {
      log.error({ restarts }, 'simulator still stalled after restarts; giving up leadership');
      restarts = 0;
      await deps.giveUp();
      return;
    }
    restarts += 1;
    target.restart();
    progressAtLastRestart = target.lastProgressAt;
  }

  return {
    start() {
      clearInterval(timer);
      timer = setInterval(() => {
        void check().catch((err: unknown) => log.error({ err }, 'watchdog check failed'));
      }, deps.checkEveryMs ?? 1_000);
      timer.unref();
    },
    stop() {
      clearInterval(timer);
    },
    check,
    get restarts() {
      return restarts;
    },
  };
}

export type Watchdog = ReturnType<typeof createWatchdog>;
