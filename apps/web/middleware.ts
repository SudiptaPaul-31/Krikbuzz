// Per-request CSP nonce and security headers for pages (lib/security-headers.ts). Next reads the
// nonce from the request's CSP header and puts it on its own inline scripts.
import { NextResponse, type NextRequest } from 'next/server';
import { contentSecurityPolicy, otherSecurityHeaders } from './lib/security-headers';

export function middleware(request: NextRequest) {
  const nonce = btoa(crypto.randomUUID());
  const host = request.nextUrl.hostname;
  const local = host === 'localhost' || host === '127.0.0.1' || host === '[::1]';
  // Behind Railway's proxy the app sees http; the original scheme is in X-Forwarded-Proto.
  const https =
    (request.headers.get('x-forwarded-proto') ?? request.nextUrl.protocol.replace(':', '')) ===
    'https';
  const csp = contentSecurityPolicy({
    nonce,
    dev: process.env.NODE_ENV === 'development',
    insecureLocal: local && !https,
    host: request.headers.get('host') ?? request.nextUrl.host,
  });

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set('x-nonce', nonce);
  requestHeaders.set('Content-Security-Policy', csp);
  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set('Content-Security-Policy', csp);
  for (const [k, v] of Object.entries(otherSecurityHeaders({ https }))) response.headers.set(k, v);
  return response;
}

export const config = {
  // Pages only: not static files, icons, the service worker or the manifest. Prefetches are
  // skipped too, as Next's own CSP guide does.
  matcher: [
    {
      source:
        '/((?!api|ws|_next/static|_next/image|icons|sw.js|swe-worker|manifest.webmanifest|favicon.ico).*)',
      missing: [
        { type: 'header', key: 'next-router-prefetch' },
        { type: 'header', key: 'purpose', value: 'prefetch' },
      ],
    },
  ],
};
