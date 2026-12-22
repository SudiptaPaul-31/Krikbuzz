// The WebSocket hub end to end (API §5, ARCHITECTURE §7): a real database, the real ball writer,
// real sockets on a real HTTP server, and an in-process bus (or a fake one that is "down").
import { drizzle } from 'drizzle-orm/node-postgres';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { pino } from 'pino';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { composeApi } from '../../src/compose.js';
import * as schema from '../../src/db/schema.js';
import { createInProcessBus, type Bus, type BusHandler } from '../../src/realtime/bus.js';
import { createHub, type Hub, type HubDeps } from '../../src/realtime/hub.js';
import type { MatchMessage } from '../../src/realtime/messages.js';
import { createWsUpgrade, type WsUpgrade } from '../../src/realtime/upgrade.js';
import { createMemoryRateLimiter } from '../../src/redis/rate-limit.js';
import { release } from '../../src/release.js';
import { writeBall, type Decide, type WriteBallResult } from '../../src/sim/ball-writer.js';
import { ballMessages } from '../../src/sim/events.js';
import { nextDelivery, Rng } from '../../src/sim/outcome-model.js';
import { createSimRepo } from '../../src/sim/repo.js';
import type { Roster } from '../../src/sim/roster.js';
import {
  createTestDatabase,
  hasTestDatabase,
  SKIP_REASON,
  type TestDatabase,
} from '../db/harness.js';

const logger = pino({ level: 'silent' });
const ORIGIN = 'https://krikbuzz.example';

interface Received {
  messages: Array<Record<string, unknown> & { type: string }>;
  closed: Promise<{ code: number; reason: string }>;
  seqs(): number[];
  waitFor(pred: (m: Record<string, unknown>) => boolean, ms?: number): Promise<void>;
}

describe.skipIf(!hasTestDatabase)(`WebSocket hub (${SKIP_REASON})`, () => {
  let t: TestDatabase;
  let roster: Roster;
  let write: () => Promise<WriteBallResult>;
  let services: ReturnType<typeof composeApi>;
  let token = '';
  const cleanups: Array<() => void | Promise<void>> = [];
  const sockets: WebSocket[] = [];

  beforeAll(async () => {
    t = await createTestDatabase();
    await release({ DATABASE_MIGRATE_URL: t.urlFor('krikbuzz_migrate') });
    const db = drizzle(t.app, { schema });
    const simRepo = createSimRepo(db);
    roster = await simRepo.loadRoster('demo');
    const epoch = await simRepo.takeEpoch('demo');
    const decide: Decide = (state, rngState) => {
      const rng = new Rng(rngState);
      return { delivery: nextDelivery(state, rng, roster), rngState: rng.state };
    };
    write = () => writeBall(db, { matchId: 'demo', epoch, roster, decide });
    services = composeApi({
      logger,
      db,
      redis: undefined,
      trustProxyHops: 1,
      jwt: { secret: 'hub-test-secret-at-least-thirty-two-characters', ttlSeconds: 3600 },
      adminEmails: new Set(),
      signupPerMinute: 30,
      limiter: createMemoryRateLimiter(),
    });
    const res = await request(services.app)
      .post('/api/auth/signup')
      .send({ email: 'fan@example.com', password: 'correct-horse-9', name: 'Fan' });
    token = res.body.token;
    for (let i = 0; i < 30; i++) await write(); // seq 1..30 before anyone connects
  }, 60_000);

  afterEach(async () => {
    for (const ws of sockets.splice(0)) ws.terminate();
    for (const c of cleanups.splice(0).reverse()) await c();
  });

  afterAll(async () => {
    await t?.drop();
  });

  /** A hub + upgrade handler on a fresh HTTP server. */
  async function serve(
    opts: { bus?: Bus; hub?: Partial<HubDeps>; upgrade?: { maxPerIp?: number } } = {},
  ) {
    const bus = opts.bus ?? createInProcessBus({ logger });
    const hub: Hub = createHub({
      logger,
      bus,
      balls: services.balls,
      state: async (id) => (await services.matches.detail(id))?.state ?? null,
      pollMs: 50,
      ...opts.hub,
    });
    const upgrade: WsUpgrade = createWsUpgrade({
      logger,
      hub,
      allowedOrigins: new Set([ORIGIN]),
      maxPerIp: opts.upgrade?.maxPerIp ?? 100,
      trustProxyHops: 0,
      matchExists: async (id) => (await services.matches.directory(id)) !== null,
      userIdFor: async (tok) => (await services.auth.resolve(`Bearer ${tok}`))?.id ?? null,
    });
    const server: Server = createServer((_req, res) => res.end());
    server.on('upgrade', upgrade.handle);
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const port = (server.address() as AddressInfo).port;
    cleanups.push(async () => {
      hub.close();
      upgrade.close();
      server.closeAllConnections();
      await new Promise((r) => server.close(r));
      await bus.close();
    });
    /** Writes a ball and publishes its messages, as the leader does. */
    const bowl = async (n = 1) => {
      for (let i = 0; i < n; i++) {
        const r = await write();
        for (const m of ballMessages('demo', roster, r, Date.now())) bus.publish('demo', m);
      }
    };
    return { hub, bus, port, bowl, url: (qs: string) => `ws://127.0.0.1:${port}/ws?${qs}` };
  }

  function connect(url: string, options: WebSocket.ClientOptions = {}): Received {
    const ws = new WebSocket(url, options);
    sockets.push(ws);
    const messages: Received['messages'] = [];
    const waiters: Array<() => void> = [];
    ws.on('message', (d) => {
      messages.push(JSON.parse(String(d)));
      for (const w of waiters.splice(0)) w();
    });
    ws.on('error', () => undefined);
    const closed = new Promise<{ code: number; reason: string }>((resolve) =>
      ws.on('close', (code, reason) => resolve({ code, reason: String(reason) })),
    );
    return {
      messages,
      closed,
      seqs: () => messages.filter((m) => m.type === 'ball').map((m) => m.seq as number),
      waitFor: (pred, ms = 3_000) =>
        new Promise<void>((resolve, reject) => {
          const timer = setTimeout(
            () => reject(new Error(`timed out; got ${messages.length}`)),
            ms,
          );
          const check = () => {
            if (messages.some(pred)) {
              clearTimeout(timer);
              resolve();
            } else waiters.push(check);
          };
          check();
        }),
    };
  }

  const head = async () =>
    Number((await t.migrate.query('SELECT last_seq FROM match_state')).rows[0].last_seq);
  const contiguous = (seqs: number[]) => seqs.every((s, i) => i === 0 || s === seqs[i - 1]! + 1);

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
    sockets.at(-1)!.send(JSON.stringify({ type: 'ping', t: 5 }));
    await c2.waitFor((m) => m.type === 'pong');
    await new Promise((r) => setTimeout(r, 50));
    expect(new Set(c.messages.map((m) => m.type))).toEqual(new Set(['ball']));
    expect(new Set(c2.messages.map((m) => m.type))).toEqual(new Set(['ball', 'pong']));
    expect(contiguous(c2.seqs())).toBe(true);
  });

  it('ping → pong with the client time and the server time; other messages are ignored', async () => {
    const s = await serve();
    const c = connect(s.url('matchId=demo&since=999999'));
    const ws = sockets.at(-1)!;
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
    sockets.at(-1)!.on('open', () => sockets.at(-1)!.send('x'.repeat(2_000)));
    expect((await c.closed).code).toBe(1009);
  });

  it('a ball committed during replay is delivered exactly once', async () => {
    // The replay hook needs the server it is part of, so it reads it through a ref.
    const ref: { bowl?: (n?: number) => Promise<void> } = {};
    let raced = false;
    const s = await serve({
      hub: {
        balls: {
          latest: services.balls.latest,
          // After the replay's last page is read, a new ball commits and hits the bus before
          // the flush: it must come from the buffer, once.
          async since(matchId, since, limit) {
            const page = await services.balls.since(matchId, since, limit);
            if (!raced && page && page.nextSince === undefined) {
              raced = true;
              await ref.bowl!(1);
              await new Promise((r) => setTimeout(r, 20)); // let the bus deliver into the buffer
            }
            return page;
          },
        },
      },
    });
    ref.bowl = s.bowl;
    const h = await head();
    const c = connect(s.url('matchId=demo&since=0'));
    await c.waitFor((m) => m.seq === h + 1);
    await s.bowl(1);
    await c.waitFor((m) => m.seq === h + 2);
    const seqs = c.seqs();
    expect(raced).toBe(true);
    expect(seqs.filter((x) => x === h + 1)).toHaveLength(1);
    expect(contiguous(seqs)).toBe(true);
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
    connect(s.url('matchId=demo&since=999999'));
    const second = connect(s.url('matchId=demo&since=999999'));
    await new Promise((r) => setTimeout(r, 100));
    const status = () =>
      new Promise<number>((resolve) => {
        const ws = new WebSocket(s.url('matchId=demo&since=999999'));
        sockets.push(ws);
        ws.on('unexpected-response', (_req, res) => resolve(res.statusCode ?? 0));
        ws.on('open', () => resolve(101));
        ws.on('error', () => undefined);
      });
    expect(await status()).toBe(429);
    sockets[1]!.close();
    await second.closed;
    await new Promise((r) => setTimeout(r, 50));
    expect(await status()).toBe(101);
  });

  it('a valid token gets personal messages; a bad token is anonymous, not closed', async () => {
    const s = await serve();
    const me = connect(s.url(`matchId=demo&since=999999&token=${token}`));
    const anon = connect(s.url('matchId=demo&since=999999&token=not.a.jwt'));
    await new Promise((r) => setTimeout(r, 150));
    expect(s.hub.size).toBe(2);
    const userId = (await services.auth.resolve(`Bearer ${token}`))!.id;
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
