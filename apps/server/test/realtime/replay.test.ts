// Replay ordering, reconnects, the commit-during-replay race, slow consumers and two instances
// (API §10 WebSocket row, PRD §14, TESTING §6.4). Every feed is checked for the one guarantee
// fans rely on: ball seqs strictly increasing, with no gap and no repeat, across reconnects.
import { WS_CLOSE } from '@krikbuzz/shared';
import { afterAll, describe, expect, it } from 'vitest';
import { createRedisBus, type Bus } from '../../src/realtime/bus.js';
import type { MatchMessage } from '../../src/realtime/messages.js';
import { createRedis, waitForRedis, type Redis } from '../../src/redis/client.js';
import { hasTestDatabase, requireInCi, SKIP_REASON } from '../db/harness.js';
import { contiguous, logger, range, realtimeHarness, sleep } from './harness.js';

const REDIS_URL = process.env.TEST_REDIS_URL;
requireInCi('TEST_REDIS_URL', REDIS_URL);

/** TESTING §6.5: a race that passes once proves little. */
const RACE_REPEATS = 20;

describe.skipIf(!hasTestDatabase)(`WebSocket replay and reconnect (${SKIP_REASON})`, () => {
  const h = realtimeHarness({ initialBalls: 50 });
  const { serve, connect, head } = h;

  it('since=0: seq strictly increasing from 1, through replay and into live', async () => {
    const s = await serve();
    const c = connect(s.url('matchId=demo&since=0'));
    const start = await head();
    await c.waitFor((m) => m.seq === start);
    await s.bowl(4);
    await c.waitFor((m) => m.seq === start + 4);
    expect(c.seqs()).toEqual(range(1, start + 4));
  });

  it.each([0, 1, 25, 49])('since=%i starts at the next ball', async (since) => {
    const s = await serve();
    const c = connect(s.url(`matchId=demo&since=${since}`));
    const top = await head();
    await c.waitFor((m) => m.seq === top);
    expect(c.seqs()).toEqual(range(since + 1, top));
  });

  it('a replay longer than one page (500) stays in order', async () => {
    // More than a page behind: write until the head is past 500 + 50.
    while ((await head()) < 560) await h.write();
    const s = await serve();
    const c = connect(s.url('matchId=demo&since=10'));
    const top = await head();
    await c.waitFor((m) => m.seq === top, 10_000);
    expect(c.seqs()).toEqual(range(11, top));
  });

  it('network loss, balls missed while away, reconnect with since → continuous feed', async () => {
    const s = await serve();
    const top = await head();
    const first = connect(s.url(`matchId=demo&since=${top - 5}`));
    await s.bowl(3);
    await first.waitFor((m) => m.seq === top + 3);
    first.drop();
    await first.closed;
    // Away for ten deliveries: ten seconds of play at the fastest admin speed.
    await s.bowl(10);
    const second = connect(s.url(`matchId=demo&since=${first.lastSeq()}`));
    await second.waitFor((m) => m.seq === top + 13);
    await s.bowl(2);
    await second.waitFor((m) => m.seq === top + 15);
    const all = [...first.seqs(), ...second.seqs()];
    expect(all).toEqual(range(top - 4, top + 15));
    expect(s.hub.size).toBe(1); // the dropped socket was cleaned up
  });

  it('a reconnect while balls keep arriving every 50 ms misses nothing', async () => {
    const s = await serve();
    const top = await head();
    let bowling = true;
    const bowler = (async () => {
      while (bowling) {
        await s.bowl(1);
        await sleep(50);
      }
    })();
    const seen: number[] = [];
    let since = top;
    for (let round = 0; round < 4; round++) {
      const c = connect(s.url(`matchId=demo&since=${since}`));
      await c.waitFor((m) => (m.seq as number) >= since + 3, 5_000);
      c.drop();
      await c.closed;
      seen.push(...c.seqs());
      since = c.lastSeq();
    }
    bowling = false;
    await bowler;
    expect(seen[0]).toBe(top + 1);
    expect(contiguous(seen)).toBe(true);
  });

  it.each(range(1, RACE_REPEATS))(
    'a ball committed between the replay query and the flush is delivered exactly once (run %i)',
    async () => {
      // The hook needs the server it belongs to, so it reaches it through a ref.
      const ref: { bowl?: (n?: number) => Promise<void> } = {};
      let raced = false;
      const s = await serve({
        hub: {
          balls: {
            latest: h.services.balls.latest,
            async since(matchId, since, limit) {
              const page = await h.services.balls.since(matchId, since, limit);
              if (!raced && page && page.nextSince === undefined) {
                raced = true;
                await ref.bowl!(1); // committed and published after the last page was read
                await sleep(5); // the bus delivers it into the socket's replay buffer
              }
              return page;
            },
          },
        },
      });
      ref.bowl = s.bowl;
      const top = await head();
      const c = connect(s.url(`matchId=demo&since=${top - 10}`));
      await c.waitFor((m) => m.seq === top + 1);
      await s.bowl(1); // the next ball arrives live
      await c.waitFor((m) => m.seq === top + 2);
      expect(raced).toBe(true);
      expect(c.seqs()).toEqual(range(top - 9, top + 2));
    },
  );

  it('a ball the replay already sent is not sent again by the flush', async () => {
    // The opposite interleaving: the ball is published before the last page is read, so it is
    // both in the page and in the buffer.
    const ref: { bowl?: (n?: number) => Promise<void> } = {};
    let raced = false;
    const s = await serve({
      hub: {
        balls: {
          latest: h.services.balls.latest,
          async since(matchId, since, limit) {
            if (!raced) {
              raced = true;
              await ref.bowl!(1);
              await sleep(5);
            }
            return h.services.balls.since(matchId, since, limit);
          },
        },
      },
    });
    ref.bowl = s.bowl;
    const top = await head();
    const c = connect(s.url(`matchId=demo&since=${top - 3}`));
    await c.waitFor((m) => m.seq === top + 1);
    await s.bowl(1);
    await c.waitFor((m) => m.seq === top + 2);
    expect(c.seqs()).toEqual(range(top - 2, top + 2));
  });

  it('slow consumer: more than 2,000 live messages while replaying → close 4008', async () => {
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    const s = await serve({
      hub: {
        balls: {
          latest: h.services.balls.latest,
          async since(matchId, since, limit) {
            await held; // a replay that cannot keep up
            return h.services.balls.since(matchId, since, limit);
          },
        },
      },
    });
    const c = connect(s.url('matchId=demo&since=0'));
    await sleep(100);
    const event = { type: 'over_end', matchId: 'demo' } as unknown as MatchMessage;
    for (let i = 0; i < 2_001; i++) s.bus.publish('demo', event);
    const closed = await c.closed;
    release();
    expect(closed.code).toBe(WS_CLOSE.SLOW_CONSUMER);
    expect(c.seqs()).toEqual([]);
  });
});

describe.skipIf(!hasTestDatabase || !REDIS_URL)(`Two instances over Redis (${SKIP_REASON})`, () => {
  const h = realtimeHarness({ initialBalls: 20 });
  const { serve, connect, head } = h;
  const connections: Redis[] = [];

  async function redisBus(): Promise<Bus> {
    const publisher = createRedis({ url: REDIS_URL!, logger });
    expect(await waitForRedis(publisher)).toBe(true);
    connections.push(publisher);
    const bus = createRedisBus({ logger, publisher, subscriber: publisher.duplicate() });
    await bus.start();
    return bus;
  }

  afterAll(async () => {
    await Promise.allSettled(connections.map((r) => r.quit()));
  });

  it('fans on either instance get the same feed; a fan moving instances misses nothing', async () => {
    const leader = await serve({ bus: await redisBus() });
    const other = await serve({ bus: await redisBus() });
    const top = await head();
    const onLeader = connect(leader.url(`matchId=demo&since=${top}`));
    const onOther = connect(other.url(`matchId=demo&since=${top}`));
    await sleep(100);

    // Only the leader writes and publishes; Redis carries each ball to the other instance.
    await leader.bowl(6);
    await onLeader.waitFor((m) => m.seq === top + 6);
    await onOther.waitFor((m) => m.seq === top + 6);
    expect(onOther.seqs()).toEqual(range(top + 1, top + 6));
    expect(onOther.seqs()).toEqual(onLeader.seqs());
    // Messages that follow a ball (an over_end after the sixth) may still be in flight on one
    // socket, so wait for both lists to settle rather than compare at one instant.
    const types = (c: typeof onLeader) => c.messages.map((m) => m.type);
    await expect.poll(() => types(onOther), { timeout: 3_000 }).toEqual(types(onLeader));
    await expect.poll(() => types(onLeader), { timeout: 3_000 }).toEqual(types(onOther));

    // The leader's instance shuts down: its fan reconnects to the other one with `since`.
    leader.hub.close();
    expect((await onLeader.closed).code).toBe(WS_CLOSE.GOING_AWAY);
    await leader.bowl(4); // still committed and published while the fan is away
    const moved = connect(other.url(`matchId=demo&since=${onLeader.lastSeq()}`));
    await moved.waitFor((m) => m.seq === top + 10);
    expect([...onLeader.seqs(), ...moved.seqs()]).toEqual(range(top + 1, top + 10));
  });
});
