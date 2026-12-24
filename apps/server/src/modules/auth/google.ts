// Sign in with Google: OAuth 2.0 authorization code flow with PKCE and state (AUTHENTICATION.md
// §18). The ID token comes straight from Google's token endpoint over TLS, so its claims are
// checked (issuer, audience, expiry, verified email) without fetching signing keys (OpenID
// Connect Core §3.1.3.7). Needs GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET; without them every
// Google route answers 404 and the button is hidden.
import { createHash, randomBytes } from 'node:crypto';

export interface GoogleClaims {
  sub: string;
  email: string;
  name: string | null;
}

export interface GoogleOAuth {
  /** Where to send the browser, with a fresh state and PKCE challenge. */
  authUrl(state: string, codeChallenge: string): string;
  /** Swaps the code for the account's claims; throws GoogleError when anything is off. */
  exchange(code: string, codeVerifier: string): Promise<GoogleClaims>;
}

export class GoogleError extends Error {
  constructor(readonly reason: 'exchange_failed' | 'bad_token' | 'unverified_email') {
    super(reason);
  }
}

const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const ISSUERS = new Set(['https://accounts.google.com', 'accounts.google.com']);

export const randomToken = (): string => randomBytes(32).toString('base64url');
export const pkceChallenge = (verifier: string): string =>
  createHash('sha256').update(verifier).digest('base64url');

/** Checks an ID token's claims (the payload only; see the file comment for why). */
export function claimsFromIdToken(idToken: string, clientId: string, nowMs: number): GoogleClaims {
  const part = idToken.split('.')[1];
  if (!part) throw new GoogleError('bad_token');
  let c: Record<string, unknown>;
  try {
    c = JSON.parse(Buffer.from(part, 'base64url').toString('utf8')) as Record<string, unknown>;
  } catch {
    throw new GoogleError('bad_token');
  }
  const aud = c.aud;
  const audOk = aud === clientId || (Array.isArray(aud) && aud.includes(clientId));
  if (
    typeof c.iss !== 'string' ||
    !ISSUERS.has(c.iss) ||
    !audOk ||
    typeof c.exp !== 'number' ||
    c.exp * 1000 <= nowMs ||
    typeof c.sub !== 'string' ||
    c.sub.length === 0 ||
    typeof c.email !== 'string'
  ) {
    throw new GoogleError('bad_token');
  }
  if (c.email_verified !== true) throw new GoogleError('unverified_email');
  return {
    sub: c.sub,
    email: c.email.toLowerCase(),
    name: typeof c.name === 'string' ? c.name : null,
  };
}

export function createGoogleOAuth(d: {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  fetch?: typeof fetch;
  now?: () => number;
}): GoogleOAuth {
  const doFetch = d.fetch ?? fetch;
  const now = d.now ?? Date.now;
  return {
    authUrl(state, codeChallenge) {
      const q = new URLSearchParams({
        client_id: d.clientId,
        redirect_uri: d.redirectUri,
        response_type: 'code',
        scope: 'openid email profile',
        state,
        code_challenge: codeChallenge,
        code_challenge_method: 'S256',
        prompt: 'select_account',
      });
      return `${AUTH_URL}?${q.toString()}`;
    },
    async exchange(code, codeVerifier) {
      let res: Response;
      try {
        res = await doFetch(TOKEN_URL, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            code,
            client_id: d.clientId,
            client_secret: d.clientSecret,
            redirect_uri: d.redirectUri,
            grant_type: 'authorization_code',
            code_verifier: codeVerifier,
          }),
          signal: AbortSignal.timeout(5000),
        });
      } catch {
        throw new GoogleError('exchange_failed');
      }
      if (!res.ok) throw new GoogleError('exchange_failed');
      const body = (await res.json().catch(() => null)) as { id_token?: unknown } | null;
      if (!body || typeof body.id_token !== 'string') throw new GoogleError('bad_token');
      return claimsFromIdToken(body.id_token, d.clientId, now());
    },
  };
}
