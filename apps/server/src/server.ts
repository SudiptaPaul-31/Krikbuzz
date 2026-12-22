// One http.Server per instance (ARCHITECTURE.md §3.1): /api/* goes to Express, everything else to
// the web handler. The WebSocket hub attaches to this same server's `upgrade` event later.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';

export type RequestListener = (req: IncomingMessage, res: ServerResponse) => void;

export function isApiPath(url: string | undefined): boolean {
  if (!url) return false;
  return url === '/api' || url.startsWith('/api/') || url.startsWith('/api?');
}

export function createHttpServer(api: RequestListener, web: RequestListener): Server {
  const server = createServer((req, res) => (isApiPath(req.url) ? api(req, res) : web(req, res)));
  // Slow-loris protection; long-lived connections are WebSockets, which leave these timers.
  server.headersTimeout = 15_000;
  server.requestTimeout = 30_000;
  server.keepAliveTimeout = 65_000;
  return server;
}

/**
 * Stand-in for the Next.js handler until the web app exists (it is wired in with the web
 * skeleton). Serves a minimal page at `/` so the single-origin setup can be checked end to end.
 */
export const placeholderWebHandler: RequestListener = (req, res) => {
  const path = (req.url ?? '/').split('?')[0];
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res
      .writeHead(405, { Allow: 'GET, HEAD', 'Content-Type': 'text/plain; charset=utf-8' })
      .end('Method not allowed');
    return;
  }
  if (path !== '/') {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Not found');
    return;
  }
  res
    .writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' })
    .end(
      '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Krikbuzz Live</title></head>' +
        '<body><h1>Krikbuzz Live</h1><p>Server is running. The web app is not built yet.</p></body></html>',
    );
};
