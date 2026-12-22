// How many fans are connected across all instances (AGENTS §5.1 connected-fan gate). Each instance
// writes its own socket count into one Redis hash every few seconds; a reader sums the entries
// that are still fresh, so a crashed instance stops counting within PRESENCE.STALE_MS. Without
// Redis, or if it fails, only this instance's own count is known.
import type { Logger } from 'pino';
import type { Redis } from './client.js';
import { keys } from './keys.js';

export const PRESENCE = { PUBLISH_MS: 5_000, STALE_MS: 15_000 } as const;

export interface Presence {
  /** Sockets open on every instance (this one counted live). */
  total(): Promise<number>;
  /** Starts publishing this instance's count. Returns a function that stops it. */
  start(): () => void;
}

export function createPresence(deps: {
  redis: Redis | undefined;
  instanceId: string;
  /** This instance's open sockets, right now. */
  local: () => number;
  logger: Logger;
  now?: () => number;
}): Presence {
  const now = deps.now ?? Date.now;
  const log = deps.logger.child({ component: 'presence' });

  async function publish() {
    if (!deps.redis) return;
    await deps.redis
      .hset(keys.wsSockets(), deps.instanceId, `${deps.local()}:${now()}`)
      .catch((err: unknown) => log.debug({ err }, 'could not publish socket count'));
  }

  return {
    async total() {
      const own = deps.local();
      if (!deps.redis) return own;
      try {
        const all = await deps.redis.hgetall(keys.wsSockets());
        let sum = own;
        for (const [instance, value] of Object.entries(all)) {
          if (instance === deps.instanceId) continue;
          const [count, at] = value.split(':').map(Number);
          if (Number.isFinite(count) && Number.isFinite(at) && now() - at! <= PRESENCE.STALE_MS) {
            sum += count!;
          }
        }
        return sum;
      } catch (err) {
        log.debug({ err }, 'could not read socket counts; using this instance only');
        return own;
      }
    },
    start() {
      void publish();
      const timer = setInterval(() => void publish(), PRESENCE.PUBLISH_MS);
      timer.unref();
      return () => {
        clearInterval(timer);
        void deps.redis?.hdel(keys.wsSockets(), deps.instanceId).catch(() => undefined);
      };
    },
  };
}
