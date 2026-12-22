// GET /ws upgrade (API §5.1, FEATURES F5 step 1). Bad parameters and unknown matches are closed
// with 4400 / 4404 after the handshake, so browsers see the code; a disallowed browser Origin or
// too many sockets from one IP are refused before it (403 / 429).
import { SIZE_LIMITS, WS_CLOSE, WsQuery } from '@krikbuzz/shared';
import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocketServer, type WebSocket } from 'ws';
import type { Logger } from '../observability/logger.js';
import type { Hub } from './hub.js';

export interface UpgradeDeps {
  logger: Logger;
  hub: Hub;
  /** Origins a browser may connect from; requests without an Origin (CLI, tests) are allowed. */
  allowedOrigins: ReadonlySet<string>;
  /** Allow any Origin (development). */
  anyOrigin?: boolean;
  maxPerIp: number;
  trustProxyHops: number;
  matchExists(matchId: string): Promise<boolean>;
  /** A token's user id, or null (invalid or expired → anonymous). */
  userIdFor(token: string): Promise<string | null>;
}

/** The client's IP, trusting exactly `hops` proxies (as Express's `trust proxy` number does). */
export function clientIpOf(req: IncomingMessage, hops: number): string {
  const remote = req.socket.remoteAddress ?? 'unknown';
  if (hops <= 0) return remote;
  const header = req.headers['x-forwarded-for'];
  const forwarded = (Array.isArray(header) ? header.join(',') : (header ?? ''))
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const chain = [...forwarded, remote];
  return chain[Math.max(0, chain.length - 1 - hops)] ?? remote;
}

function refuse(socket: Duplex, status: number, text: string): void {
  socket.end(`HTTP/1.1 ${status} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
}

export function createWsUpgrade(deps: UpgradeDeps) {
  const log = deps.logger.child({ component: 'ws' });
  const wss = new WebSocketServer({
    noServer: true,
    perMessageDeflate: false,
    // ws closes larger client frames with 1009 (API §5.4).
    maxPayload: SIZE_LIMITS.WS_INBOUND_MAX_BYTES,
  });
  const perIp = new Map<string, number>();

  async function accept(ws: WebSocket, url: URL): Promise<void> {
    const parsed = WsQuery.safeParse(Object.fromEntries(url.searchParams));
    const repeated = [...new Set(url.searchParams.keys())].some(
      (k) => url.searchParams.getAll(k).length > 1,
    );
    if (!parsed.success || repeated) {
      ws.resume(); // so the close handshake can complete
      ws.close(WS_CLOSE.BAD_REQUEST, 'bad parameters');
      return;
    }
    const q = parsed.data;
    if (!(await deps.matchExists(q.matchId))) {
      ws.resume();
      ws.close(WS_CLOSE.MATCH_NOT_FOUND, 'unknown match');
      return;
    }
    const userId = q.token ? await deps.userIdFor(q.token).catch(() => null) : null;
    if (ws.readyState !== ws.OPEN) return;
    const connected = deps.hub.connect(ws, {
      matchId: q.matchId,
      since: q.since,
      ballsOnly: q.types === 'ball',
      userId,
    });
    // The hub attached its listeners synchronously; frames sent meanwhile are read now.
    ws.resume();
    await connected;
  }

  return {
    handle(req: IncomingMessage, socket: Duplex, head: Buffer): void {
      const origin = req.headers.origin;
      if (origin && !deps.anyOrigin && !deps.allowedOrigins.has(origin)) {
        refuse(socket, 403, 'Forbidden');
        return;
      }
      const ip = clientIpOf(req, deps.trustProxyHops);
      const count = perIp.get(ip) ?? 0;
      if (count >= deps.maxPerIp) {
        refuse(socket, 429, 'Too Many Requests');
        return;
      }
      perIp.set(ip, count + 1);
      let released = false;
      const release = () => {
        if (released) return;
        released = true;
        const n = (perIp.get(ip) ?? 1) - 1;
        if (n <= 0) perIp.delete(ip);
        else perIp.set(ip, n);
      };
      socket.once('close', release);
      wss.handleUpgrade(req, socket, head, (ws) => {
        // Hold the client's frames (e.g. a ping sent on open) until the hub is listening.
        ws.pause();
        ws.once('close', release);
        const url = new URL(req.url ?? '/', 'http://localhost');
        accept(ws, url).catch((err: unknown) => {
          log.error({ err }, 'websocket accept failed');
          ws.resume();
          ws.close(WS_CLOSE.GOING_AWAY, 'try again');
        });
      });
    },
    close(): void {
      wss.close();
    },
  };
}

export type WsUpgrade = ReturnType<typeof createWsUpgrade>;
