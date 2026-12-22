// Shared setup for WebSocket tests (TESTING §4.5): a real database with the demo match, the real
// ball writer, and hubs on real HTTP servers with real `ws` clients. Call `realtimeHarness()`
// inside a `describe`: it registers its own hooks and cleans up every server and socket.
import { drizzle } from 'drizzle-orm/node-postgres';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { pino } from 'pino';
import request from 'supertest';
import { afterAll, afterEach, beforeAll } from 'vitest';
import WebSocket from 'ws';
import { composeApi } from '../../src/compose.js';
import * as schema from '../../src/db/schema.js';
import { createInProcessBus, type Bus } from '../../src/realtime/bus.js';
import { createHub, type Hub, type HubDeps } from '../../src/realtime/hub.js';
import { createWsUpgrade, type WsUpgrade } from '../../src/realtime/upgrade.js';
import { createMemoryRateLimiter } from '../../src/redis/rate-limit.js';
import { release } from '../../src/release.js';
import { writeBall, type Decide, type WriteBallResult } from '../../src/sim/ball-writer.js';
import { ballMessages } from '../../src/sim/events.js';
import { nextDelivery, Rng } from '../../src/sim/outcome-model.js';
import { createSimRepo } from '../../src/sim/repo.js';
import type { Roster } from '../../src/sim/roster.js';
import { createTestDatabase, type TestDatabase } from '../db/harness.js';

export const logger = pino({ level: 'silent' });
export const ORIGIN = 'https://krikbuzz.example';

export type Message = Record<string, unknown> & { type: string };

export interface Client {
  ws: WebSocket;
  messages: Message[];
  closed: Promise<{ code: number; reason: string }>;
  /** Ball seqs in arrival order. */
  seqs(): number[];
  /** The highest ball seq received (what a client sends back as `since`). */
  lastSeq(): number;
  waitFor(pred: (m: Message) => boolean, ms?: number): Promise<void>;
  /** Network loss: the socket dies without a close handshake. */
  drop(): void;
}

export interface Served {
  hub: Hub;
  bus: Bus;
  port: number;
  url(qs: string): string;
  /** Commits `n` balls and publishes their messages on this server's bus, as the leader does. */
  bowl(n?: number): Promise<void>;
}

export interface ServeOptions {
  bus?: Bus;
  hub?: Partial<HubDeps>;
  upgrade?: { maxPerIp?: number };
}

/** True when every seq is exactly one more than the one before it (no gap, no repeat). */
export const contiguous = (seqs: number[]) =>
  seqs.every((s, i) => i === 0 || s === seqs[i - 1]! + 1);

export const range = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => from + i);

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function realtimeHarness(opts: { initialBalls?: number } = {}) {
  let t: TestDatabase;
  let roster: Roster;
  let writer: () => Promise<WriteBallResult>;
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
    writer = () => writeBall(db, { matchId: 'demo', epoch, roster, decide });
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
    for (let i = 0; i < (opts.initialBalls ?? 30); i++) await writer();
  }, 60_000);

  afterEach(async () => {
    for (const ws of sockets.splice(0)) ws.terminate();
    for (const c of cleanups.splice(0).reverse()) await c();
  });

  afterAll(async () => {
    await t?.drop();
  });

  /** A hub + upgrade handler on a fresh HTTP server. */
  async function serve(o: ServeOptions = {}): Promise<Served> {
    const bus = o.bus ?? createInProcessBus({ logger });
    const hub = createHub({
      logger,
      bus,
      balls: services.balls,
      state: async (id) => (await services.matches.detail(id))?.state ?? null,
      pollMs: 50,
      ...o.hub,
    });
    const upgrade: WsUpgrade = createWsUpgrade({
      logger,
      hub,
      allowedOrigins: new Set([ORIGIN]),
      maxPerIp: o.upgrade?.maxPerIp ?? 100,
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
    const bowl = async (n = 1) => {
      for (let i = 0; i < n; i++) {
        const r = await writer();
        for (const m of ballMessages('demo', roster, r, Date.now())) bus.publish('demo', m);
      }
    };
    return { hub, bus, port, bowl, url: (qs) => `ws://127.0.0.1:${port}/ws?${qs}` };
  }

  function connect(url: string, options: WebSocket.ClientOptions = {}): Client {
    const ws = new WebSocket(url, options);
    sockets.push(ws);
    const messages: Message[] = [];
    const waiters: Array<() => void> = [];
    ws.on('message', (d) => {
      messages.push(JSON.parse(String(d)));
      for (const w of waiters.splice(0)) w();
    });
    ws.on('error', () => undefined);
    const closed = new Promise<{ code: number; reason: string }>((resolve) =>
      ws.on('close', (code, reason) => resolve({ code, reason: String(reason) })),
    );
    const seqs = () => messages.filter((m) => m.type === 'ball').map((m) => m.seq as number);
    return {
      ws,
      messages,
      closed,
      seqs,
      lastSeq: () => Math.max(0, ...seqs()),
      drop: () => ws.terminate(),
      waitFor: (pred, ms = 3_000) =>
        new Promise<void>((resolve, reject) => {
          const timer = setTimeout(
            () => reject(new Error(`timed out; got ${messages.length} messages`)),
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

  return {
    serve,
    connect,
    /** Commits a ball without publishing it (a message lost on the bus). */
    write: () => writer(),
    head: async () =>
      Number((await t.migrate.query('SELECT last_seq FROM match_state')).rows[0].last_seq),
    get services() {
      return services;
    },
    get token() {
      return token;
    },
  };
}
