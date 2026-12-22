// The bus (ARCHITECTURE §7.1): in-process and over real Redis, as two instances would use it.
import { pino } from 'pino';
import { afterAll, describe, expect, it } from 'vitest';
import { createInProcessBus, createRedisBus, type Bus } from '../../src/realtime/bus.js';
import type { BallMessage, BusMessage, MatchMessage } from '../../src/realtime/messages.js';
import { createRedis, waitForRedis, type Redis } from '../../src/redis/client.js';
import { channels } from '../../src/redis/keys.js';
import { requireInCi } from '../db/harness.js';

const logger = pino({ level: 'silent' });
const REDIS_URL = process.env.TEST_REDIS_URL;
requireInCi('TEST_REDIS_URL', REDIS_URL);

const ball = (matchId: string, seq: number) =>
  ({ type: 'ball', matchId, seq, ts: seq }) as BallMessage;

/**
 * Collects what a bus delivers, and resolves once `n` messages arrived. `accept` drops other
 * matches: other test files share the Redis server and publish on their own channels.
 */
function collector(bus: Bus, accept: (matchId: string) => boolean = () => true) {
  const got: Array<[string, BusMessage]> = [];
  let waiting: { n: number; resolve: () => void } | null = null;
  bus.subscribe((matchId, msg) => {
    if (!accept(matchId)) return;
    got.push([matchId, msg]);
    if (waiting && got.length >= waiting.n) waiting.resolve();
  });
  return {
    got,
    seqs: (matchId: string) =>
      got
        .filter(([id, m]) => id === matchId && m.type === 'ball')
        .map(([, m]) => (m as BallMessage).seq),
    until: (n: number, ms = 3_000) =>
      new Promise<void>((resolve, reject) => {
        if (got.length >= n) return resolve();
        const timer = setTimeout(() => reject(new Error(`got ${got.length} of ${n}`)), ms);
        waiting = {
          n,
          resolve: () => {
            clearTimeout(timer);
            resolve();
          },
        };
      }),
  };
}

describe('in-process bus', () => {
  it('delivers in publish order, after publish returns', async () => {
    const bus = createInProcessBus({ logger });
    const c = collector(bus);
    for (let seq = 1; seq <= 100; seq++) bus.publish('demo', ball('demo', seq));
    expect(c.got).toHaveLength(0); // never inside the publisher's call
    await c.until(100);
    expect(c.seqs('demo')).toEqual(Array.from({ length: 100 }, (_, i) => i + 1));
    expect(bus.up).toBe(true);
  });

  it('a handler that throws does not stop the others; unsubscribe and close stop delivery', async () => {
    const bus = createInProcessBus({ logger });
    bus.subscribe(() => {
      throw new Error('boom');
    });
    const c = collector(bus);
    const late: number[] = [];
    const off = bus.subscribe((_id, m) => late.push((m as BallMessage).seq));
    bus.publish('demo', ball('demo', 1));
    await c.until(1);
    off();
    bus.publish('demo', ball('demo', 2));
    await c.until(2);
    expect(late).toEqual([1]);
    await bus.close();
    bus.publish('demo', ball('demo', 3));
    await new Promise((r) => setTimeout(r, 20));
    expect(c.got).toHaveLength(2);
  });
});

describe.skipIf(!REDIS_URL)('Redis bus', () => {
  const connections: Redis[] = [];
  const buses: Bus[] = [];
  // Channels aren't key-prefixed, so a per-run match id keeps parallel runs on one Redis apart.
  const matchId = `bus${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const mine = (id: string) => id.startsWith(matchId);

  async function instance() {
    const publisher = createRedis({ url: REDIS_URL!, logger });
    expect(await waitForRedis(publisher)).toBe(true);
    connections.push(publisher);
    // Named, so a test can kill exactly this subscriber and nobody else's.
    const name = `bustest-${matchId}-${buses.length}`;
    const subscriber = publisher.duplicate({ connectionName: name });
    const bus = createRedisBus({ logger, publisher, subscriber });
    await bus.start();
    buses.push(bus);
    return Object.assign(bus, { subscriberName: name });
  }

  afterAll(async () => {
    await Promise.all(buses.map((b) => b.close()));
    await Promise.allSettled(connections.map((r) => r.quit()));
  });

  it('every instance, the publisher included, gets every ball in order', async () => {
    const a = await instance();
    const b = await instance();
    expect(a.up && b.up).toBe(true);
    const onA = collector(a, mine);
    const onB = collector(b, mine);
    const n = 1_000;
    for (let seq = 1; seq <= n; seq++) a.publish(matchId, ball(matchId, seq));
    await Promise.all([onA.until(n), onB.until(n)]);
    const expected = Array.from({ length: n }, (_, i) => i + 1);
    expect(onA.seqs(matchId)).toEqual(expected);
    expect(onB.seqs(matchId)).toEqual(expected);
  });

  it('keeps matches apart by channel and passes event messages through unchanged', async () => {
    const a = await instance();
    const c = collector(a, mine);
    const other = `${matchId}x`;
    const event: MatchMessage = {
      type: 'prediction_window',
      matchId,
      game: 3,
      innings: 2,
      over: 5,
      status: 'open',
      atSeq: 40,
    };
    a.publish(other, ball(other, 7));
    a.publish(matchId, event);
    await c.until(2);
    expect(c.got).toContainEqual([other, ball(other, 7)]);
    expect(c.got).toContainEqual([matchId, event]);
  });

  it('ignores junk on the channel: not JSON, unknown type, or another match’s id', async () => {
    const a = await instance();
    const c = collector(a, mine);
    const raw = connections.at(-1)!;
    await raw.publish(channels.match(matchId), 'not json');
    await raw.publish(channels.match(matchId), JSON.stringify({ type: 'drop_tables', matchId }));
    await raw.publish(channels.match(matchId), JSON.stringify(ball('elsewhere', 1)));
    a.publish(matchId, ball(matchId, 99));
    await c.until(1);
    await new Promise((r) => setTimeout(r, 50));
    expect(c.got).toEqual([[matchId, ball(matchId, 99)]]);
  });

  it('publishing while Redis is unreachable neither throws nor delivers', async () => {
    const dead = createRedis({ url: 'redis://127.0.0.1:1', logger });
    const bus = createRedisBus({ logger, publisher: dead, subscriber: dead.duplicate() });
    expect(bus.up).toBe(false);
    expect(() => bus.publish(matchId, ball(matchId, 1))).not.toThrow();
    await new Promise((r) => setTimeout(r, 50));
    await bus.close();
    dead.disconnect();
  });

  it('reports down when the subscriber connection drops, and up again after it reconnects', async () => {
    const a = await instance();
    const seen: boolean[] = [];
    a.onStatus((up) => seen.push(up));
    const c = collector(a, mine);
    // Kill this bus's subscriber connection (only it: other files share this Redis) from the
    // server side; ioredis reconnects and re-subscribes by itself.
    const admin = connections.at(-1)!;
    const clients = (await admin.call('CLIENT', 'LIST')) as string;
    const ids = clients
      .split('\n')
      .filter((l) => l.includes(`name=${a.subscriberName} `))
      .map((l) => /id=(\d+)/.exec(l)?.[1])
      .filter(Boolean) as string[];
    expect(ids).toHaveLength(1);
    for (const id of ids) await admin.call('CLIENT', 'KILL', 'ID', id);
    await new Promise((r) => setTimeout(r, 1_000));
    expect(seen).toContain(false);
    expect(a.up).toBe(true);
    a.publish(matchId, ball(matchId, 500));
    await c.until(1);
    expect(c.seqs(matchId)).toEqual([500]);
  });
});
