// Security headers for every page (ARCHITECTURE §13.1, API §8). The API gets the same set from
// helmet; pages are served by Next, so they get theirs here, from middleware.ts.
//
// Scripts: only our own files and Next's inline bootstrap, which carries the per-request nonce
// ('strict-dynamic' lets those scripts load the chunks they need). Styles allow inline because
// next/font and a few React style attributes write them; styles can't run code.

/** A Host header we will echo into the CSP: a plain host name with an optional port, nothing else. */
const SAFE_HOST = /^[a-z0-9.-]+(:\d{1,5})?$/i;

export function contentSecurityPolicy({
  nonce,
  dev,
  insecureLocal,
  host,
}: {
  nonce: string;
  /** next dev needs eval for hot reload. */
  dev: boolean;
  /** A plain-http local run: the match socket is ws:, not wss:. */
  insecureLocal: boolean;
  /** This site's host (and port), so sockets may open only back to it, never to any wss: host. */
  host: string | null;
}): string {
  const own = host && SAFE_HOST.test(host) ? host.toLowerCase() : null;
  const sockets = own ? ` wss://${own}${insecureLocal ? ` ws://${own}` : ''}` : '';
  return [
    `default-src 'self'`,
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ''}`,
    `style-src 'self' 'unsafe-inline'`,
    `img-src 'self' data: blob:`,
    `font-src 'self'`,
    `connect-src 'self'${sockets}`,
    `worker-src 'self'`,
    `manifest-src 'self'`,
    `media-src 'none'`,
    `object-src 'none'`,
    `base-uri 'self'`,
    `form-action 'self'`,
    `frame-ancestors 'none'`,
    ...(insecureLocal ? [] : ['upgrade-insecure-requests']),
  ].join('; ');
}

/** Everything but the CSP; the same on every page response. */
export function otherSecurityHeaders({ https }: { https: boolean }): Record<string, string> {
  return {
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'X-Frame-Options': 'DENY',
    'Cross-Origin-Opener-Policy': 'same-origin',
    // The mic is for voice Ask on this site only; nothing else is used.
    'Permissions-Policy': 'microphone=(self), camera=(), geolocation=(), payment=(), usb=()',
    ...(https ? { 'Strict-Transport-Security': 'max-age=31536000; includeSubDomains' } : {}),
  };
}
