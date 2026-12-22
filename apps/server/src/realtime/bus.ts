// The bus (ARCHITECTURE.md §5.1, §7.1): how the simulator's committed balls and events reach the
// hub on every instance. The simulator publishes only after its transaction commits; the bus
// never touches Postgres. Messages from one publisher arrive in the order they were published.
//
// - InProcessBus: one instance without Redis (local dev, tests). Delivery is asynchronous, as
//   with Redis, so a slow or failing handler never runs inside the simulator's tick.
// - RedisBus: pub/sub on `match:{id}`, read through a separate subscriber connection that
//   pattern-subscribes to `match:*`. The publishing instance receives its own messages back
//   through Redis, so every hub sees one ordered stream.
//
// Publishing never throws. If Redis is down a message is dropped and logged: the ball is already
// in Postgres, and hubs fill gaps from there (ARCHITECTURE §7.3).
import { EventEmitter } from 'node:events';
import type { Logger } from '../observability/logger.js';
import { waitForRedis, type Redis } from '../redis/client.js';
import { channels } from '../redis/keys.js';
import { isMatchMessage, type MatchMessage } from './messages.js';

export type BusHandler = (matchId: string, message: MatchMessage) => void;

export interface Bus {
  /** Queues a message for every subscriber, on every instance. Returns at once; never throws. */
  publish(matchId: string, message: MatchMessage): void;
  /** Adds a handler for every match's messages. Returns a function that removes it. */
  subscribe(handler: BusHandler): () => void;
  /** False while messages may be lost (Redis down); hubs then read Postgres instead. */
  readonly up: boolean;
  /** Called with the new value whenever `up` changes. Returns a function that removes it. */
  onStatus(listener: (up: boolean) => void): () => void;
  /** Starts receiving. Resolves when ready, or after a short wait if Redis is down. */
  start(): Promise<void>;
  close(): Promise<void>;
}

/** Runs each handler on its own, so one that throws can't stop the others. */
function deliver(handlers: Set<BusHandler>, log: Logger, matchId: string, msg: MatchMessage) {
  for (const handler of handlers) {
    try {
      handler(matchId, msg);
    } catch (err) {
      log.error({ err, matchId, type: msg.type }, 'bus handler failed');
    }
  }
}

export function createInProcessBus(deps: { logger: Logger }): Bus {
  const log = deps.logger.child({ component: 'bus', kind: 'in-process' });
  const handlers = new Set<BusHandler>();
  const emitter = new EventEmitter();
  emitter.on('message', (matchId: string, msg: MatchMessage) => {
    deliver(handlers, log, matchId, msg);
  });
  let closed = false;
  return {
    publish(matchId, message) {
      if (closed) return;
      // setImmediate keeps publish order (FIFO) and runs handlers outside the caller.
      setImmediate(() => emitter.emit('message', matchId, message));
    },
    subscribe(handler) {
      handlers.add(handler);
      return () => handlers.delete(handler);
    },
    up: true,
    onStatus: () => () => undefined,
    start: async () => undefined,
    async close() {
      closed = true;
      handlers.clear();
    },
  };
}

const MATCH_PATTERN = channels.match('*');

export function createRedisBus(deps: {
  logger: Logger;
  /** Shared command connection, used to publish. */
  publisher: Redis;
  /** A dedicated connection (a subscribed connection can run no other commands). */
  subscriber: Redis;
}): Bus {
  const { publisher, subscriber } = deps;
  const log = deps.logger.child({ component: 'bus', kind: 'redis' });
  const handlers = new Set<BusHandler>();
  const statusListeners = new Set<(up: boolean) => void>();
  let up = false;
  let subscribed = false;
  let dropping = false;
  let closed = false;

  const setUp = (value: boolean) => {
    if (value === up) return;
    up = value;
    log.info({ up }, value ? 'bus connected' : 'bus disconnected');
    for (const listener of statusListeners) listener(value);
  };

  subscriber.on('pmessage', (_pattern: string, channel: string, raw: string) => {
    const matchId = channel.slice(channels.match('').length);
    let msg: unknown;
    try {
      msg = JSON.parse(raw);
    } catch {
      log.warn({ channel }, 'bus message is not JSON; ignored');
      return;
    }
    if (!isMatchMessage(msg, matchId)) {
      log.warn({ channel }, 'unknown bus message; ignored');
      return;
    }
    deliver(handlers, log, matchId, msg);
  });
  // ioredis re-subscribes by itself after a reconnect; 'ready' then means we are receiving again.
  subscriber.on('ready', () => {
    if (subscribed) setUp(true);
  });
  subscriber.on('close', () => setUp(false));

  let subscribing: Promise<void> | null = null;
  const subscribe = () => {
    if (subscribed || closed) return Promise.resolve();
    subscribing ??= subscriber.psubscribe(MATCH_PATTERN).then(
      () => {
        subscribed = true;
        setUp(true);
      },
      (err: unknown) => {
        subscribing = null;
        throw err;
      },
    );
    return subscribing;
  };

  return {
    publish(matchId, message) {
      if (closed) return;
      // One connection sends commands in order, so not awaiting keeps publish order.
      publisher.publish(channels.match(matchId), JSON.stringify(message)).then(
        () => {
          if (dropping) log.info('bus publishing again');
          dropping = false;
        },
        (err: unknown) => {
          // Logged once per outage: the ball is committed, and hubs recover it from Postgres.
          if (!dropping) log.warn({ err, matchId, type: message.type }, 'bus publish failed');
          dropping = true;
        },
      );
    },
    subscribe(handler) {
      handlers.add(handler);
      return () => handlers.delete(handler);
    },
    get up() {
      return up;
    },
    onStatus(listener) {
      statusListeners.add(listener);
      return () => statusListeners.delete(listener);
    },
    async start() {
      // A duplicate()d connection starts disconnected and doesn't queue commands, so wait for
      // it. If Redis is down now, subscribe as soon as it comes up.
      subscriber.once('ready', () => {
        subscribe().catch((err: unknown) => log.warn({ err }, 'bus subscribe failed'));
      });
      if (await waitForRedis(subscriber)) await subscribe();
    },
    async close() {
      closed = true;
      handlers.clear();
      statusListeners.clear();
      await subscriber.quit().catch(() => undefined);
    },
  };
}
