// The hub (ARCHITECTURE §7.2–7.5, FEATURES F5): one per instance. It fans bus messages out to the
// match's sockets (stringified once), and connects new sockets subscribe-then-replay so a
// reconnecting fan misses nothing. Balls are never lost on the bus either: a gap in `seq` is
// filled from Postgres before the newer ball, and while the bus is down the hub polls Postgres.
import {
  PAGE_LIMITS,
  WS_CLOSE,
  WS_HEARTBEAT_MS,
  WsPing,
  type PredictionResultMessage,
} from '@krikbuzz/shared';
import type { WebSocket } from 'ws';
import type { TimedBall } from '../modules/balls/service.js';
import type { MatchState } from '../modules/matches/service.js';
import type { Logger } from '../observability/logger.js';
import type { Bus } from './bus.js';
import { Connection, type ConnectionOptions, type Outgoing } from './connection.js';
import type { BusMessage, PredictionResultsMessage } from './messages.js';

export interface HubDeps {
  logger: Logger;
  bus: Bus;
  balls: {
    since(
      matchId: string,
      since: number,
      limit: number,
    ): Promise<{ balls: TimedBall[]; nextSince?: number } | null>;
    latest(matchId: string, n: number): Promise<TimedBall[] | null>;
  };
  /** The live state for a snapshot (API §3.5); null for an unknown match. */
  state(matchId: string): Promise<MatchState | null>;
  heartbeatMs?: number;
  pollMs?: number;
  /** Replay waits for the socket to drain below this between pages. */
  drainBelowBytes?: number;
  now?: () => number;
}

export interface ConnectOptions extends ConnectionOptions {
  /** Absent → snapshot. */
  since: number | undefined;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function createHub(deps: HubDeps) {
  const log = deps.logger.child({ component: 'hub' });
  const now = deps.now ?? Date.now;
  const heartbeatMs = deps.heartbeatMs ?? WS_HEARTBEAT_MS;
  const pollMs = deps.pollMs ?? 1_000;
  const drainBelow = deps.drainBelowBytes ?? 256 * 1024;

  const byMatch = new Map<string, Set<Connection>>();
  const byUser = new Map<string, Set<Connection>>();
  /** Highest ball seq fanned out per match: drives the gap guard and polling. */
  const lastBroadcast = new Map<string, number>();
  /** Bus messages are handled one at a time per match, so a gap fill can't reorder the feed. */
  const queues = new Map<string, Promise<void>>();

  function fanOut(matchId: string, msg: Outgoing): void {
    const conns = byMatch.get(matchId);
    if (!conns || conns.size === 0) return;
    const raw = JSON.stringify(msg);
    for (const conn of conns) conn.deliver(msg, raw);
  }

  /** Reads balls (last, upTo] from Postgres and fans them out, page by page. */
  async function backfill(matchId: string, last: number, upTo: number): Promise<void> {
    let cursor = last;
    while (cursor < upTo) {
      const page = await deps.balls.since(
        matchId,
        cursor,
        Math.min(PAGE_LIMITS.WS_REPLAY_PAGE, upTo - cursor),
      );
      if (!page || page.balls.length === 0) return;
      for (const ball of page.balls) {
        if (ball.seq > upTo) return;
        fanOut(matchId, ball);
        lastBroadcast.set(matchId, ball.seq);
        cursor = ball.seq;
      }
    }
  }

  /** Each user's own result, to that user's sockets on this instance (none elsewhere). */
  function sendResults(msg: PredictionResultsMessage): void {
    for (const { userId, ...result } of msg.results) {
      const personal: PredictionResultMessage = {
        type: 'prediction_result',
        matchId: msg.matchId,
        ...result,
        atSeq: msg.atSeq,
      };
      sendToUser(userId, personal);
    }
  }

  function sendToUser(userId: string, msg: Outgoing): void {
    const conns = byUser.get(userId);
    if (!conns) return;
    const raw = JSON.stringify(msg);
    for (const conn of conns) conn.deliver(msg, raw);
  }

  async function onBusMessage(matchId: string, msg: BusMessage): Promise<void> {
    if (msg.type === 'prediction_results') {
      sendResults(msg);
      return;
    }
    if (msg.type !== 'ball') {
      fanOut(matchId, msg);
      return;
    }
    const last = lastBroadcast.get(matchId);
    if (last !== undefined && msg.seq <= last) return; // already sent (backfill or poll)
    if (last !== undefined && msg.seq > last + 1 && byMatch.get(matchId)?.size) {
      log.warn({ matchId, from: last + 1, to: msg.seq - 1 }, 'bus gap; filling from Postgres');
      await backfill(matchId, last, msg.seq - 1);
    }
    fanOut(matchId, msg);
    lastBroadcast.set(matchId, msg.seq);
  }

  function enqueue(matchId: string, task: () => Promise<void>): Promise<void> {
    const next = (queues.get(matchId) ?? Promise.resolve())
      .then(task)
      .catch((err: unknown) => log.error({ err, matchId }, 'hub task failed'));
    queues.set(matchId, next);
    return next;
  }

  const unsubscribe = deps.bus.subscribe((matchId, msg) => {
    void enqueue(matchId, () => onBusMessage(matchId, msg));
  });

  // While the bus may be losing messages, read new balls straight from Postgres.
  const poller = setInterval(() => {
    if (deps.bus.up) return;
    for (const [matchId, conns] of byMatch) {
      if (conns.size === 0) continue;
      void enqueue(matchId, async () => {
        let last = lastBroadcast.get(matchId);
        if (last === undefined) {
          last = (await deps.state(matchId))?.lastSeq ?? 0;
          lastBroadcast.set(matchId, last);
          return;
        }
        await backfill(matchId, last, Number.MAX_SAFE_INTEGER);
      });
    }
  }, pollMs);
  poller.unref();

  const heartbeat = setInterval(() => {
    for (const conns of byMatch.values()) {
      for (const conn of conns) {
        if (!conn.alive) {
          conn.ws.terminate();
          continue;
        }
        conn.alive = false;
        conn.ws.ping();
      }
    }
  }, heartbeatMs);
  heartbeat.unref();

  function add<K>(map: Map<K, Set<Connection>>, key: K, conn: Connection) {
    let set = map.get(key);
    if (!set) map.set(key, (set = new Set()));
    set.add(conn);
  }
  function remove<K>(map: Map<K, Set<Connection>>, key: K, conn: Connection) {
    const set = map.get(key);
    if (!set) return;
    set.delete(conn);
    if (set.size === 0) map.delete(key);
  }

  /** Replays balls with seq > since, page by page, waiting for the socket to drain. */
  async function replay(conn: Connection, since: number): Promise<void> {
    // The client has everything up to `since`, even if that is ahead of the head (API §4.3).
    conn.lastSent = Math.max(conn.lastSent, since);
    let cursor = since;
    for (;;) {
      const page = await deps.balls.since(conn.opts.matchId, cursor, PAGE_LIMITS.WS_REPLAY_PAGE);
      if (!page || conn.isClosed()) return;
      for (const ball of page.balls) conn.sendBall(ball, JSON.stringify(ball));
      if (page.nextSince === undefined) return;
      cursor = page.nextSince;
      while (conn.ws.bufferedAmount > drainBelow && !conn.isClosed()) await sleep(10);
    }
  }

  async function snapshot(conn: Connection): Promise<void> {
    const { matchId } = conn.opts;
    // Recent balls first, then the state: the state is at least as new as every ball listed.
    const recent = (await deps.balls.latest(matchId, PAGE_LIMITS.SNAPSHOT_BALLS)) ?? [];
    const state = await deps.state(matchId);
    if (!state || conn.isClosed()) return;
    conn.lastSent = state.lastSeq;
    // `types=ball` receives only balls (API §5.3): it goes live from here without a snapshot.
    if (conn.opts.ballsOnly) return;
    const recentBalls = recent.filter((b) => b.seq <= state.lastSeq);
    conn.send(
      JSON.stringify({ type: 'snapshot', matchId, state, recentBalls, lastSeq: state.lastSeq }),
    );
  }

  function onClientMessage(conn: Connection, data: unknown, isBinary: boolean): void {
    if (isBinary) return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(String(data));
    } catch {
      return; // ignored (API §5.4)
    }
    const ping = WsPing.safeParse(parsed);
    if (ping.success) {
      conn.send(JSON.stringify({ type: 'pong', t: ping.data.t, serverTs: now() }));
    }
  }

  return {
    /** Registers first (so live balls are buffered), then replays or snapshots, then flushes. */
    async connect(ws: WebSocket, opts: ConnectOptions): Promise<void> {
      const conn = new Connection(ws, opts);
      add(byMatch, opts.matchId, conn);
      if (opts.userId) add(byUser, opts.userId, conn);
      ws.on('pong', () => {
        conn.alive = true;
      });
      ws.on('message', (data, isBinary) => onClientMessage(conn, data, isBinary));
      ws.on('close', () => {
        conn.state = 'closed';
        remove(byMatch, opts.matchId, conn);
        if (opts.userId) remove(byUser, opts.userId, conn);
      });
      ws.on('error', (err) => log.debug({ err }, 'socket error'));
      try {
        if (opts.since === undefined) await snapshot(conn);
        else await replay(conn, opts.since);
        conn.flush();
      } catch (err) {
        log.error({ err, matchId: opts.matchId }, 'replay failed');
        conn.close(WS_CLOSE.GOING_AWAY, 'replay failed; reconnect with since');
      }
    },

    /** A personal message (e.g. `prediction_result`) to every socket of one signed-in user. */
    sendToUser,

    /** Open sockets on this instance (for /api/health/details). */
    get size(): number {
      let n = 0;
      for (const conns of byMatch.values()) n += conns.size;
      return n;
    },

    /** Graceful shutdown: every socket gets 1001 and reconnects elsewhere with its `since`. */
    close(): void {
      unsubscribe();
      clearInterval(poller);
      clearInterval(heartbeat);
      for (const conns of byMatch.values()) {
        for (const conn of conns)
          conn.close(WS_CLOSE.GOING_AWAY, 'server restarting; reconnect with since');
      }
    },
  };
}

export type Hub = ReturnType<typeof createHub>;
