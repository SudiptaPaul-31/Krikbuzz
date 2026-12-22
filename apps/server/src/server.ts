// One http.Server per instance (ARCHITECTURE.md §3.1): /api/* goes to Express, everything else to
// the web handler. Upgrades on /ws go to the WebSocket hub on this same server.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { Duplex } from 'node:stream';

export type RequestListener = (req: IncomingMessage, res: ServerResponse) => void;
export type UpgradeListener = (req: IncomingMessage, socket: Duplex, head: Buffer) => void;

/** The WebSocket hub's path (API.md §5). */
export const WS_PATH = '/ws';

export function isApiPath(url: string | undefined): boolean {
  if (!url) return false;
  return url === '/api' || url.startsWith('/api/') || url.startsWith('/api?');
}

export function pathOf(url: string | undefined): string {
  return (url ?? '/').split('?')[0] ?? '/';
}

export function createHttpServer(
  api: RequestListener,
  web: RequestListener,
  webUpgrade?: UpgradeListener,
  wsUpgrade?: UpgradeListener,
): Server {
  const server = createServer((req, res) => (isApiPath(req.url) ? api(req, res) : web(req, res)));
  server.on('upgrade', (req, socket, head) => {
    const path = pathOf(req.url);
    // /ws belongs to the hub and /api never upgrades; Next gets the rest (dev HMR).
    if (path === WS_PATH && wsUpgrade) {
      wsUpgrade(req, socket, head);
      return;
    }
    if (path === WS_PATH || isApiPath(req.url) || !webUpgrade) {
      socket.destroy();
      return;
    }
    webUpgrade(req, socket, head);
  });
  // Slow-loris protection; long-lived connections are WebSockets, which leave these timers.
  server.headersTimeout = 15_000;
  server.requestTimeout = 30_000;
  server.keepAliveTimeout = 65_000;
  return server;
}
