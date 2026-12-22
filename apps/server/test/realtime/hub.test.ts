// The WebSocket hub end to end (API §5, ARCHITECTURE §7): a real database, the real ball writer,
// real sockets on a real HTTP server, and an in-process bus (or a fake one that is "down").
// Replay ordering, reconnects, the commit-during-replay race and two instances: replay.test.ts.
import { describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import type { Bus, BusHandler } from '../../src/realtime/bus.js';
import type { MatchMessage } from '../../src/realtime/messages.js';
import { hasTestDatabase, SKIP_REASON } from '../db/harness.js';
import { contiguous, ORIGIN, realtimeHarness } from './harness.js';

describe.skipIf(!hasTestDatabase)(`WebSocket hub (${SKIP_REASON})`, () => {
  const h = realtimeHarness();
  const { serve, connect, head } = h;
  const write = () => h.write();
  it('since=0 replays every ball, then continues live without a gap or duplicate', async () => {
    const s = await serve();
    const c = connect(s.url('matchId=demo&since=0'));
    const start = await head();
    await c.waitFor((m) => m.seq === start);
    await s.bowl(5);
    await c.waitFor((m) => m.seq === start + 5);
    const seqs = c.seqs();
    expect(seqs[0]).toBe(1);
    expect(seqs.at(-1)).toBe(start + 5);
    expect(contiguous(seqs)).toBe(true);
    expect(c.messages.find((m) => m.type === 'ball')).toHaveProperty('ts');
  });

  it('since=N starts at N+1; since beyond the head waits for balls above it', async () => {
    const s = await serve();
    const c = connect(s.url('matchId=demo&since=17'));
    await c.waitFor((m) => m.type === 'ball');
    expect(c.seqs()[0]).toBe(18);
    const h = await head();
    const ahead = connect(s.url(`matchId=demo&since=${h + 2}`));
    await s.bowl(3);
    await ahead.waitFor((m) => m.seq === h + 3);
    expect(ahead.seqs()).toEqual([h + 3]);
  });

  it('no since: one snapshot (state + up to 12 recent balls), then only newer balls', async () => {
    const s = await serve();
    const c = connect(s.url('matchId=demo'));
    await c.waitFor((m) => m.type === 'snapshot');
    const snap = c.messages[0]!;
    expect(Object.keys(snap).sort()).toEqual([
      'lastSeq',
      'matchId',
      'recentBalls',
      'state',
      'type',
    ]);
    const recent = snap.recentBalls as Array<{ seq: number }>;
    expect(recent.length).toBe(12);
    expect(recent.at(-1)!.seq).toBe(snap.lastSeq);
    expect(contiguous(recent.map((b) => b.seq))).toBe(true);
    expect((snap.state as { lastSeq: number }).lastSeq).toBe(snap.lastSeq);
    await s.bowl(2);
    await c.waitFor((m) => m.seq === (snap.lastSeq as number) + 2);
    expect(c.seqs()).toEqual([(snap.lastSeq as number) + 1, (snap.lastSeq as number) + 2]);
  });

  it('types=ball: only balls and pongs, never a snapshot or events', async () => {
    const s = await serve();
    const c = connect(s.url('matchId=demo&types=ball'));
    const c2 = connect(s.url('matchId=demo&types=ball&since=25'));
    await new Promise((r) => setTimeout(r, 100));
    // Bowl through an over end so events are published.
    await s.bowl(8);
    c2.ws.send(JSON.stringify({ type: 'ping', t: 5 }));
    await c2.waitFor((m) => m.type === 'pong');
    await new Promise((r) => setTimeout(r, 50));
    expect(new Set(c.messages.map((m) => m.type))).toEqual(new Set(['ball']));
    expect(new Set(c2.messages.map((m) => m.type))).toEqual(new Set(['ball', 'pong']));
    expect(contiguous(c2.seqs())).toBe(true);
  });

  it('ping → pong with the client time and the server time; other messages are ignored', async () => {
    const s = await serve();
    const c = connect(s.url('matchId=demo&since=999999'));
    const ws = c.ws;
    // Sent at once: the server holds frames until the hub is listening.
    ws.on('open', () => {
      ws.send('not json');
      ws.send(JSON.stringify({ type: 'subscribe', matchId: 'x' }));
      ws.send(JSON.stringify({ type: 'ping', t: 1234 }));
    });
    await c.waitFor((m) => m.type === 'pong');
    expect(c.messages).toHaveLength(1);
    expect(c.messages[0]).toEqual({ type: 'pong', t: 1234, serverTs: expect.any(Number) });
  });

  it.each([
    ['matchId missing', 'since=0', 4400],
    ['since=-1', 'matchId=demo&since=-1', 4400],
    ['since=abc', 'matchId=demo&since=abc', 4400],
    ['unknown types', 'matchId=demo&types=chat', 4400],
    ['repeated since', 'matchId=demo&since=1&since=2', 4400],
    ['unknown match', 'matchId=nope', 4404],
  ])('%s → close %i', async (_name, qs, code) => {
    const s = await serve();
    const c = connect(s.url(qs));
    expect((await c.closed).code).toBe(code);
  });

  it('a client frame over 1 KB → close 1009', async () => {
    const s = await serve();
    const c = connect(s.url('matchId=demo&since=999999'));
    c.ws.on('open', () => c.ws.send('x'.repeat(2_000)));
    expect((await c.closed).code).toBe(1009);
  });

  it('a gap on the bus is filled from Postgres before the newer ball', async () => {
    const s = await serve();
    const c = connect(s.url(`matchId=demo&since=${await head()}`));
    await new Promise((r) => setTimeout(r, 100));
    await s.bowl(1); // the hub learns the head
    const h = await head();
    await c.waitFor((m) => m.seq === h);
    // Two balls commit but their bus messages are lost; the third arrives.
    await write();
    await write();
    await s.bowl(1);
    await c.waitFor((m) => m.seq === h + 3);
    expect(c.seqs()).toEqual([h, h + 1, h + 2, h + 3]);
  });

  it('while the bus is down, the hub polls Postgres and fans new balls out', async () => {
    const handlers = new Set<BusHandler>();
    const downBus: Bus = {
      publish: () => undefined,
      subscribe: (h) => (handlers.add(h), () => handlers.delete(h)),
      up: false,
      onStatus: () => () => undefined,
      start: async () => undefined,
      close: async () => undefined,
    };
    const s = await serve({ bus: downBus });
    const h = await head();
    const c = connect(s.url(`matchId=demo&since=${h}`));
    await new Promise((r) => setTimeout(r, 150)); // the first poll learns the head
    await write();
    await write();
    await c.waitFor((m) => m.seq === h + 2);
    expect(c.seqs()).toEqual([h + 1, h + 2]);
  });

  it('shutdown closes every socket with 1001', async () => {
    const s = await serve();
    const c = connect(s.url('matchId=demo&since=999999'));
    await new Promise((r) => setTimeout(r, 100));
    expect(s.hub.size).toBe(1);
    s.hub.close();
    expect((await c.closed).code).toBe(1001);
  });

  it('Origin: none and the site are allowed; another site is refused with 403', async () => {
    const s = await serve();
    const ok = connect(s.url('matchId=demo&since=999999'), { origin: ORIGIN });
    const none = connect(s.url('matchId=demo&since=999999'));
    await new Promise((r) => setTimeout(r, 100));
    expect(s.hub.size).toBe(2);
    const refused = await new Promise<number>((resolve) => {
      const ws = new WebSocket(s.url('matchId=demo'), { origin: 'https://evil.example' });
      ws.on('unexpected-response', (_req, res) => resolve(res.statusCode ?? 0));
      ws.on('error', () => undefined);
    });
    expect(refused).toBe(403);
    void ok;
    void none;
  });

  it('per-IP cap: the next socket is refused with 429, and a slot frees on close', async () => {
    const s = await serve({ upgrade: { maxPerIp: 2 } });
    const raw: WebSocket[] = [];
    connect(s.url('matchId=demo&since=999999'));
    const second = connect(s.url('matchId=demo&since=999999'));
    await new Promise((r) => setTimeout(r, 100));
    const status = () =>
      new Promise<number>((resolve) => {
        const ws = new WebSocket(s.url('matchId=demo&since=999999'));
        raw.push(ws);
        ws.on('unexpected-response', (_req, res) => resolve(res.statusCode ?? 0));
        ws.on('open', () => resolve(101));
        ws.on('error', () => undefined);
      });
    expect(await status()).toBe(429);
    second.ws.close();
    await second.closed;
    await new Promise((r) => setTimeout(r, 50));
    expect(await status()).toBe(101);
    for (const ws of raw) ws.terminate();
  });

  it('a valid token gets personal messages; a bad token is anonymous, not closed', async () => {
    const s = await serve();
    const me = connect(s.url(`matchId=demo&since=999999&token=${h.token}`));
    const anon = connect(s.url('matchId=demo&since=999999&token=not.a.jwt'));
    await new Promise((r) => setTimeout(r, 150));
    expect(s.hub.size).toBe(2);
    const userId = (await h.services.auth.resolve(`Bearer ${h.token}`))!.id;
    const personal = {
      type: 'prediction_result',
      matchId: 'demo',
      atSeq: 1,
    } as unknown as MatchMessage;
    s.hub.sendToUser(userId, personal);
    await me.waitFor((m) => m.type === 'prediction_result');
    await new Promise((r) => setTimeout(r, 50));
    expect(anon.messages).toHaveLength(0);
  });

  it('a results bundle on the bus reaches each predictor alone, without any user id', async () => {
    const s = await serve();
    const me = connect(s.url(`matchId=demo&since=999999&token=${h.token}`));
    const meBallsOnly = connect(s.url(`matchId=demo&since=999999&types=ball&token=${h.token}`));
    const anon = connect(s.url('matchId=demo&since=999999'));
    await new Promise((r) => setTimeout(r, 150));
    const userId = (await h.services.auth.resolve(`Bearer ${h.token}`))!.id;
    const result = (who: string, over: number) => ({
      userId: who,
      game: 1,
      innings: 1 as const,
      over,
      bucket: '6-10' as const,
      status: 'scored' as const,
      points: 10 as const,
      actualRuns: 7,
      actualBucket: '6-10' as const,
    });
    s.bus.publish('demo', {
      type: 'prediction_results',
      matchId: 'demo',
      results: [result('01940f6e-0000-7000-8000-00000000beef', 3), result(userId, 4)],
      atSeq: 24,
    });
    await me.waitFor((m) => m.type === 'prediction_result');
    expect(me.messages.find((m) => m.type === 'prediction_result')).toEqual({
      type: 'prediction_result',
      matchId: 'demo',
      game: 1,
      innings: 1,
      over: 4,
      bucket: '6-10',
      status: 'scored',
      points: 10,
      actualRuns: 7,
      actualBucket: '6-10',
      atSeq: 24,
    });
    await new Promise((r) => setTimeout(r, 50));
    expect(me.messages.filter((m) => m.type === 'prediction_result')).toHaveLength(1);
    expect(me.messages.some((m) => m.type === 'prediction_results')).toBe(false);
    expect(anon.messages).toHaveLength(0);
    expect(meBallsOnly.messages).toHaveLength(0);
  });

  it('chat on the bus reaches every match socket except balls-only ones', async () => {
    const s = await serve();
    const fan = connect(s.url('matchId=demo&since=999999'));
    const ballsOnly = connect(s.url('matchId=demo&since=999999&types=ball'));
    await new Promise((r) => setTimeout(r, 150));
    const chat = {
      type: 'chat' as const,
      matchId: 'demo',
      id: '01940f72-0000-7000-8000-000000000001',
      user: { name: 'Asha' },
      text: 'What a yorker',
      ts: 1766314330456,
    };
    s.bus.publish('demo', chat);
    s.bus.publish('demo', { type: 'chat_removed', matchId: 'demo', id: chat.id });
    await fan.waitFor((m) => m.type === 'chat_removed');
    expect(fan.messages.filter((m) => m.type.startsWith('chat'))).toEqual([
      chat,
      { type: 'chat_removed', matchId: 'demo', id: chat.id },
    ]);
    await new Promise((r) => setTimeout(r, 50));
    expect(ballsOnly.messages).toHaveLength(0);
  });

  it('heartbeat: a client that never answers pings is terminated', async () => {
    const s = await serve({ hub: { heartbeatMs: 100 } });
    const c = connect(s.url('matchId=demo&since=999999'), { autoPong: false });
    const answering = connect(s.url('matchId=demo&since=999999'));
    expect((await c.closed).code).toBe(1006); // terminated: no close frame
    await new Promise((r) => setTimeout(r, 150));
    expect(s.hub.size).toBe(1);
    void answering;
  });
});
