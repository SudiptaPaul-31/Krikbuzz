import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BallMessage, ServerMessage } from '@krikbuzz/shared';
import { ball, matchState } from './fixtures';
import {
  backoffDelay,
  eventSeq,
  MatchFeed,
  storageKey,
  type ConnectionStatus,
  type SocketLike,
} from './ws-client';

class FakeSocket implements SocketLike {
  readyState = 0;
  onopen: SocketLike['onopen'] = null;
  onmessage: SocketLike['onmessage'] = null;
  onclose: SocketLike['onclose'] = null;
  onerror: SocketLike['onerror'] = null;
  closed: number | null = null;
  constructor(readonly url: string) {}
  open() {
    this.readyState = 1;
    this.onopen?.({});
  }
  send(msg: ServerMessage) {
    this.onmessage?.({ data: JSON.stringify(msg) });
  }
  close(code = 1000) {
    if (this.closed !== null) return;
    this.closed = code;
    this.readyState = 3;
    this.onclose?.({ code });
  }
}

function setup(
  opts: { online?: () => boolean; fetchBalls?: (url: string) => BallMessage[] | null } = {},
) {
  const sockets: FakeSocket[] = [];
  const got = {
    balls: [] as number[],
    events: [] as string[],
    chat: [] as string[],
    statuses: [] as string[],
    snapshots: 0,
  };
  const store = new Map<string, string>();
  const fetchCalls: string[] = [];
  const feed = new MatchFeed({
    matchId: 'demo',
    wsUrl: 'wss://x/ws',
    apiOrigin: 'https://x',
    handlers: {
      onSnapshot: () => void got.snapshots++,
      onBall: (b) => void got.balls.push(b.seq),
      onEvent: (e) => void got.events.push(`${e.type}@${eventSeq(e)}`),
      onChat: (m) => void got.chat.push(`${m.type}:${m.id}`),
      onStatus: (s: ConnectionStatus, n?: number) => void got.statuses.push(n ? `${s}:${n}` : s),
    },
    createSocket: (url) => {
      const s = new FakeSocket(url);
      sockets.push(s);
      return s;
    },
    fetch: (async (url: string) => {
      fetchCalls.push(url);
      const balls = opts.fetchBalls?.(url) ?? null;
      return balls === null
        ? new Response('no', { status: 503 })
        : new Response(JSON.stringify({ balls }), { status: 200 });
    }) as typeof fetch,
    storage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => void store.set(k, v) },
    isOnline: opts.online ?? (() => true),
    random: () => 0.5, // no jitter: delay = base
  });
  const last = () => sockets.at(-1)!;
  const snapshot = (lastSeq: number) =>
    last().send({
      type: 'snapshot',
      matchId: 'demo',
      state: matchState(lastSeq),
      recentBalls: [],
      lastSeq,
    });
  return { feed, sockets, got, store, fetchCalls, last, snapshot };
}

const flush = () => vi.advanceTimersByTimeAsync(0);

describe('MatchFeed', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('connects for a snapshot first, then applies balls in order and drops repeats', () => {
    const t = setup();
    t.feed.start();
    expect(t.last().url).toBe('wss://x/ws?matchId=demo');
    t.last().open();
    t.snapshot(10);
    expect(t.got.snapshots).toBe(1);
    expect(t.feed.status).toBe('live');
    for (const seq of [11, 12, 12, 9, 13]) t.last().send(ball(seq));
    expect(t.got.balls).toEqual([11, 12, 13]);
    expect(t.store.get(storageKey('demo'))).toBe('13');
  });

  it('a jump past lastSeq + 1 is filled over REST before the newer ball', async () => {
    const t = setup({ fetchBalls: () => [ball(11), ball(12)] });
    t.feed.start();
    t.last().open();
    t.snapshot(10);
    t.last().send(ball(13));
    expect(t.got.balls).toEqual([]);
    await flush();
    expect(t.fetchCalls).toEqual(['https://x/api/matches/demo/balls?since=10&limit=2']);
    expect(t.got.balls).toEqual([11, 12, 13]);
  });

  it('balls arriving during a gap fill wait their turn', async () => {
    const t = setup({ fetchBalls: () => [ball(11)] });
    t.feed.start();
    t.last().open();
    t.snapshot(10);
    t.last().send(ball(12));
    t.last().send(ball(13));
    await flush();
    expect(t.got.balls).toEqual([11, 12, 13]);
    expect(t.fetchCalls).toHaveLength(1);
  });

  it('a failed gap fill falls back to reconnecting with since', async () => {
    const t = setup({ fetchBalls: () => null });
    t.feed.start();
    t.last().open();
    t.snapshot(10);
    t.last().send(ball(12));
    await flush();
    expect(t.sockets[0]!.closed).toBe(4000);
    await vi.advanceTimersByTimeAsync(500);
    expect(t.last().url).toBe('wss://x/ws?matchId=demo&since=10');
  });

  it('chat is handed over at once, without waiting for a ball', () => {
    const t = setup();
    t.feed.start();
    t.last().open();
    t.snapshot(10);
    t.last().send({
      type: 'chat',
      matchId: 'demo',
      id: 'm1',
      user: { name: 'Asha' },
      text: 'What a yorker',
      ts: 1,
    });
    t.last().send({ type: 'chat_removed', matchId: 'demo', id: 'm1' });
    expect(t.got.chat).toEqual(['chat:m1', 'chat_removed:m1']);
    expect(t.got.events).toEqual([]);
  });

  it('an event waits for the ball it follows', () => {
    const t = setup();
    t.feed.start();
    t.last().open();
    t.snapshot(10);
    t.last().send({
      type: 'state',
      matchId: 'demo',
      state: matchState(11),
      atSeq: 11,
    });
    expect(t.got.events).toEqual([]);
    t.last().send(ball(11));
    expect(t.got.events).toEqual(['state@11']);
  });

  it('commentary waits for its own ball (it carries seq, not atSeq)', () => {
    const t = setup();
    t.feed.start();
    t.last().open();
    t.snapshot(10);
    t.last().send({
      type: 'commentary',
      matchId: 'demo',
      seq: 10,
      text: 'Old line.',
      source: 'template',
    });
    t.last().send({ type: 'commentary', matchId: 'demo', seq: 11, text: 'Four!', source: 'llm' });
    expect(t.got.events).toEqual(['commentary@10']);
    t.last().send(ball(11));
    expect(t.got.events).toEqual(['commentary@10', 'commentary@11']);
  });

  it('a personal prediction result also waits for the ball that settled it', () => {
    const t = setup();
    t.feed.start();
    t.last().open();
    t.snapshot(10);
    t.last().send({
      type: 'prediction_result',
      matchId: 'demo',
      game: 1,
      innings: 1,
      over: 1,
      bucket: '6-10',
      status: 'scored',
      points: 10,
      actualRuns: 7,
      actualBucket: '6-10',
      atSeq: 11,
    });
    expect(t.got.events).toEqual([]);
    t.last().send(ball(11));
    expect(t.got.events).toEqual(['prediction_result@11']);
  });

  it('reconnects with since=lastSeq after backoff and reports how many balls it caught up', async () => {
    const t = setup();
    t.feed.start();
    t.last().open();
    t.snapshot(10);
    t.last().close(1006);
    expect(t.feed.status).toBe('reconnecting');
    await vi.advanceTimersByTimeAsync(499);
    expect(t.sockets).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(t.last().url).toBe('wss://x/ws?matchId=demo&since=10');
    expect(t.feed.status).toBe('replaying');
    t.last().open();
    for (const seq of [11, 12, 13]) t.last().send(ball(seq));
    await vi.advanceTimersByTimeAsync(300);
    expect(t.got.statuses.at(-1)).toBe('live:3');
    expect(t.got.balls).toEqual([11, 12, 13]);
  });

  it('a reconnect with nothing missed goes live without a count', async () => {
    const t = setup();
    t.feed.start();
    t.last().open();
    t.snapshot(10);
    t.last().close(1006);
    await vi.advanceTimersByTimeAsync(500);
    t.last().open();
    await vi.advanceTimersByTimeAsync(300);
    expect(t.got.statuses.at(-1)).toBe('live');
  });

  it('backs off 0.5 → 1 → 2 s on repeated failures', async () => {
    const t = setup();
    t.feed.start();
    t.last().close(1006); // never opened, no snapshot yet
    await vi.advanceTimersByTimeAsync(500);
    expect(t.sockets).toHaveLength(2);
    t.last().close(1006);
    await vi.advanceTimersByTimeAsync(999);
    expect(t.sockets).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(t.sockets).toHaveLength(3);
    expect(t.last().url).toBe('wss://x/ws?matchId=demo'); // still no snapshot: ask for one
  });

  it('offline: shows offline, then reconnects at once when the browser is back online', async () => {
    let online = false;
    const t = setup({ online: () => online });
    t.feed.start();
    t.last().open();
    t.snapshot(10);
    t.last().close(1006);
    expect(t.feed.status).toBe('offline');
    online = true;
    t.feed.wake();
    expect(t.sockets).toHaveLength(2);
    expect(t.last().url).toBe('wss://x/ws?matchId=demo&since=10');
  });

  it('stops retrying on 4404 (unknown match) and 4400 (bad parameters)', async () => {
    for (const code of [4404, 4400]) {
      const t = setup();
      t.feed.start();
      t.last().close(code);
      await vi.advanceTimersByTimeAsync(20_000);
      expect(t.sockets).toHaveLength(1);
      expect(t.feed.status).toBe('offline');
    }
  });

  it('replaces a socket that has been silent for 30 s', async () => {
    const t = setup();
    t.feed.start();
    t.last().open();
    t.snapshot(10);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(t.sockets[0]!.closed).toBe(4000);
  });

  it('stop() closes the socket and never reconnects', async () => {
    const t = setup();
    t.feed.start();
    t.last().open();
    t.feed.stop();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(t.sockets).toHaveLength(1);
  });
});

describe('backoffDelay', () => {
  it('doubles from 0.5 s to a 10 s cap with ±50% jitter', () => {
    expect([0, 1, 2, 3, 4, 5, 6].map((a) => backoffDelay(a, () => 0.5))).toEqual([
      500, 1000, 2000, 4000, 8000, 10_000, 10_000,
    ]);
    expect(backoffDelay(0, () => 0)).toBe(250);
    expect(backoffDelay(10, () => 0.999)).toBeLessThan(15_000);
  });
});
