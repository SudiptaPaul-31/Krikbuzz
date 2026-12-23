// Security headers for every page (ARCHITECTURE §13.1, API §8). The API gets the same set from
// helmet; pages are served by Next, so they get theirs here, from middleware.ts.
//
// Scripts: only our own files and Next's inline bootstrap, which carries the per-request nonce
// ('strict-dynamic' lets those scripts load the chunks they need). Styles allow inline because
// next/font and a few React style attributes write them; styles can't run code.

export function contentSecurityPolicy({
  nonce,
  dev,
  insecureLocal,
}: {
  nonce: string;
  /** next dev needs eval for hot reload. */
  dev: boolean;
  /** A plain-http local run: the match socket is ws:, not wss:. */
  insecureLocal: boolean;
}): string {
  return [
    `default-src 'self'`,
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ''}`,
    `style-src 'self' 'unsafe-inline'`,
    `img-src 'self' data: blob:`,
    `font-src 'self'`,
    `connect-src 'self' wss:${insecureLocal ? ' ws:' : ''}`,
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
