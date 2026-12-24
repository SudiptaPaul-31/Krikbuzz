// Small HMAC-signed, expiring values for the Google redirect's two cookies (AUTHENTICATION.md
// §18.2): the state/PKCE cookie and the hand-over ticket. Stateless, so any instance can read
// them. Not encrypted: they hold nothing secret beyond the PKCE verifier, which is useless
// without the matching authorization code.
import { createHmac, timingSafeEqual } from 'node:crypto';

export interface SignedCookies {
  sign(payload: Record<string, unknown>, ttlSeconds: number, nowMs?: number): string;
  /** Null when the signature is wrong, the value is malformed or it has expired. */
  verify<T extends Record<string, unknown>>(value: string, nowMs?: number): T | null;
}

export function createSignedCookies(secret: string, purpose: string): SignedCookies {
  const mac = (body: string) =>
    createHmac('sha256', secret).update(`${purpose}.${body}`).digest('base64url');
  return {
    sign(payload, ttlSeconds, nowMs = Date.now()) {
      const body = Buffer.from(
        JSON.stringify({ ...payload, exp: Math.floor(nowMs / 1000) + ttlSeconds }),
      ).toString('base64url');
      return `${body}.${mac(body)}`;
    },
    verify(value, nowMs = Date.now()) {
      const [body, sig] = value.split('.');
      if (!body || !sig) return null;
      const want = Buffer.from(mac(body));
      const got = Buffer.from(sig);
      if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
      try {
        const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as {
          exp?: unknown;
        };
        if (typeof payload.exp !== 'number' || payload.exp * 1000 <= nowMs) return null;
        return payload as never;
      } catch {
        return null;
      }
    },
  };
}

/** Reads one cookie from a Cookie header; no cookie-parser dependency for two cookies. */
export function readCookie(header: string | undefined, name: string): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq > 0 && part.slice(0, eq).trim() === name)
      return decodeURIComponent(part.slice(eq + 1).trim());
  }
  return undefined;
}
