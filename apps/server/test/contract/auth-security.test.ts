// Two-step sign-in, Sign in with Google and the breached-password range (AUTHENTICATION.md
// §4.4, §18, §19; API §4.2 version 1.2) against a real Postgres. Google is a fake that hands out
// claims by authorization code; the clock is fixed so codes and replays are deterministic.
import { randomBytes } from 'node:crypto';
import {
  AuthResponse,
  ErrorEnvelope,
  GoogleSessionResponse,
  SecurityResponse,
  TwoFactorEnableResponse,
  TwoFactorSetupResponse,
} from '@krikbuzz/shared';
import { drizzle } from 'drizzle-orm/node-postgres';
import { pino } from 'pino';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { composeApi } from '../../src/compose.js';
import * as schema from '../../src/db/schema.js';
import { GoogleError, type GoogleClaims, type GoogleOAuth } from '../../src/modules/auth/google.js';
import { base32Decode, hotp, stepAt } from '../../src/modules/auth/totp.js';
import { createMemoryRateLimiter } from '../../src/redis/rate-limit.js';
import { release } from '../../src/release.js';
import {
  createTestDatabase,
  hasTestDatabase,
  SKIP_REASON,
  type TestDatabase,
} from '../db/harness.js';

const SECRET = 'auth-security-test-secret-at-least-32-chars';
const PASSWORD = 'correct-horse-9';
const logger = pino({ level: 'silent' });
const run = randomBytes(3).toString('hex');
const uniqueEmail = (tag: string) => `${tag}-${run}-${randomBytes(3).toString('hex')}@example.com`;

let clock = 1_800_000_000_000;
const codeAt = (secret: string, ms = clock) => hotp(base32Decode(secret), stepAt(ms));
/** A fresh client address per request: these tests make more sign-ins than one IP may. */
let ipCounter = 0;
const ip = () => ({ 'X-Forwarded-For': `198.51.100.${(ipCounter++ % 250) + 1}` });

/** Google stand-in: each authorization code maps to the claims it signs in as. */
const googleCodes = new Map<string, GoogleClaims | GoogleError>();
const fakeGoogle: GoogleOAuth = {
  authUrl: (state, challenge) =>
    `https://accounts.google.com/o/oauth2/v2/auth?state=${state}&code_challenge=${challenge}`,
  async exchange(code) {
    const c = googleCodes.get(code);
    if (!c) throw new GoogleError('exchange_failed');
    if (c instanceof GoogleError) throw c;
    return c;
  },
};

describe.skipIf(!hasTestDatabase)(`auth security contract (${SKIP_REASON})`, () => {
  let t: TestDatabase;
  let app: ReturnType<typeof composeApi>['app'];
  const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

  async function signup(email = uniqueEmail('fan')) {
    const res = await request(app)
      .post('/api/auth/signup')
      .set(ip())
      .send({ email, password: PASSWORD, name: 'Fan' })
      .expect(201);
    const body = AuthResponse.parse(res.body);
    return { token: body.token, id: body.user.id, email };
  }
  const login = (email: string, extra: Record<string, string> = {}) =>
    request(app)
      .post('/api/auth/login')
      .set(ip())
      .send({ email, password: PASSWORD, ...extra });

  /** Signs up and turns two-step sign-in on; returns the secret and recovery codes. */
  async function withTwoFactor() {
    const fan = await signup();
    const setup = TwoFactorSetupResponse.parse(
      (
        await request(app)
          .post('/api/auth/2fa/setup')
          .set(ip())
          .set(bearer(fan.token))
          .send({ password: PASSWORD })
          .expect(200)
      ).body,
    );
    const enabled = TwoFactorEnableResponse.parse(
      (
        await request(app)
          .post('/api/auth/2fa/enable')
          .set(ip())
          .set(bearer(fan.token))
          .send({ code: codeAt(setup.secret) })
          .expect(200)
      ).body,
    );
    clock += 30_000; // the enabling code's step is used up
    return { ...fan, secret: setup.secret, recoveryCodes: enabled.recoveryCodes };
  }

  /** Runs the Google redirect with a browser-like cookie jar; returns the final responses. */
  async function googleSignIn(claims: GoogleClaims | GoogleError, next = '/match/demo') {
    const start = await request(app)
      .get(`/api/auth/google/start?next=${encodeURIComponent(next)}`)
      .set(ip())
      .expect(302);
    const location = new URL(String(start.headers.location));
    expect(location.origin).toBe('https://accounts.google.com');
    const stateCookie = [start.headers['set-cookie']].flat().join(';').split(';')[0]!;
    const code = randomBytes(6).toString('hex');
    googleCodes.set(code, claims);
    const callback = await request(app)
      .get(`/api/auth/google/callback?state=${location.searchParams.get('state')}&code=${code}`)
      .set(ip())
      .set('Cookie', stateCookie);
    expect(callback.status).toBe(302);
    const ticket = [callback.headers['set-cookie']]
      .flat()
      .find(
        (c) =>
          typeof c === 'string' && c.startsWith('kb_google_ticket=') && !c.includes('Max-Age=0'),
      );
    return { start, callback, ticket: ticket?.split(';')[0] };
  }

  beforeAll(async () => {
    t = await createTestDatabase();
    await release({ DATABASE_MIGRATE_URL: t.urlFor('krikbuzz_migrate') });
    app = composeApi({
      logger,
      db: drizzle(t.app, { schema }),
      redis: undefined,
      trustProxyHops: 1,
      jwt: { secret: SECRET, ttlSeconds: 86_400 },
      adminEmails: new Set(['boss@gmail.com']),
      signupPerMinute: 10_000,
      leaderboardCacheMs: 0,
      limiter: createMemoryRateLimiter(),
      google: { oauth: fakeGoogle, secureCookies: true },
      passwordRange: {
        lookup: async (prefix) =>
          prefix === 'FFFFF' ? null : `0018A45C4D1DEF81644B54AB7F969B88D65:3\r\nABCDEF:0`,
      },
      now: () => clock,
    }).app;
  }, 60_000);

  afterAll(async () => {
    await t?.drop();
  });

  describe('two-step sign-in', () => {
    it('setup → enable → login needs a code; GET /auth/security reflects it', async () => {
      const fan = await withTwoFactor();
      expect(fan.recoveryCodes).toHaveLength(8);
      const sec = SecurityResponse.parse(
        (await request(app).get('/api/auth/security').set(ip()).set(bearer(fan.token)).expect(200))
          .body,
      );
      expect(sec).toEqual({
        hasPassword: true,
        google: false,
        twoFactor: { enabled: true, recoveryCodesLeft: 8 },
      });

      const missing = await login(fan.email).expect(401);
      expect(ErrorEnvelope.parse(missing.body).error.code).toBe('TWO_FACTOR_REQUIRED');
      const wrong = await login(fan.email, { code: '000000' }).expect(401);
      expect(wrong.body.error.code).toBe('INVALID_TWO_FACTOR_CODE');
      const ok = await login(fan.email, { code: codeAt(fan.secret) }).expect(200);
      expect(AuthResponse.parse(ok.body).user.id).toBe(fan.id);
    });

    it('a wrong password is still the uniform 401, before any code is asked for', async () => {
      const fan = await withTwoFactor();
      const res = await request(app)
        .post('/api/auth/login')
        .set(ip())
        .send({ email: fan.email, password: 'wrong-password-1' })
        .expect(401);
      expect(res.body.error.code).toBe('INVALID_CREDENTIALS');
    });

    it('a code works once (replay refused), the next step works again', async () => {
      const fan = await withTwoFactor();
      const code = codeAt(fan.secret);
      await login(fan.email, { code }).expect(200);
      const replay = await login(fan.email, { code }).expect(401);
      expect(replay.body.error.code).toBe('INVALID_TWO_FACTOR_CODE');
      clock += 30_000;
      await login(fan.email, { code: codeAt(fan.secret) }).expect(200);
    });

    it('a recovery code works once, in any case, and the count drops', async () => {
      const fan = await withTwoFactor();
      const code = fan.recoveryCodes[0]!.toUpperCase();
      await login(fan.email, { code }).expect(200);
      await login(fan.email, { code }).expect(401);
      const sec = (await request(app).get('/api/auth/security').set(ip()).set(bearer(fan.token)))
        .body;
      expect(sec.twoFactor.recoveryCodesLeft).toBe(7);
    });

    it('enable refuses a wrong code; setup needs the password and is refused when on', async () => {
      const fan = await signup();
      const bad = await request(app)
        .post('/api/auth/2fa/setup')
        .set(ip())
        .set(bearer(fan.token))
        .send({ password: 'wrong-password-1' })
        .expect(401);
      expect(bad.body.error.code).toBe('INVALID_CREDENTIALS');
      const noPending = await request(app)
        .post('/api/auth/2fa/enable')
        .set(ip())
        .set(bearer(fan.token))
        .send({ code: '123456' })
        .expect(400);
      expect(noPending.body.error.code).toBe('VALIDATION_FAILED');
      await request(app)
        .post('/api/auth/2fa/setup')
        .set(ip())
        .set(bearer(fan.token))
        .send({ password: PASSWORD })
        .expect(200);
      const wrong = await request(app)
        .post('/api/auth/2fa/enable')
        .set(ip())
        .set(bearer(fan.token))
        .send({ code: '000000' })
        .expect(401);
      expect(wrong.body.error.code).toBe('INVALID_TWO_FACTOR_CODE');

      const on = await withTwoFactor();
      const again = await request(app)
        .post('/api/auth/2fa/setup')
        .set(ip())
        .set(bearer(on.token))
        .send({ password: PASSWORD })
        .expect(403);
      expect(again.body.error.code).toBe('FORBIDDEN');
    });

    it('disable needs the password and a code; afterwards login needs no code', async () => {
      const fan = await withTwoFactor();
      await request(app)
        .post('/api/auth/2fa/disable')
        .set(ip())
        .set(bearer(fan.token))
        .send({ password: PASSWORD, code: '000000' })
        .expect(401);
      await request(app)
        .post('/api/auth/2fa/disable')
        .set(ip())
        .set(bearer(fan.token))
        .send({ password: PASSWORD, code: codeAt(fan.secret) })
        .expect(204);
      await login(fan.email).expect(200);
    });

    it('the secret is stored sealed, never as the base32 the app showed', async () => {
      const fan = await withTwoFactor();
      const { rows } = await t.app.query<{ totp_secret: string }>(
        'SELECT totp_secret FROM users WHERE id = $1',
        [fan.id],
      );
      expect(rows[0]!.totp_secret).toMatch(/^v1\./);
      expect(rows[0]!.totp_secret).not.toContain(fan.secret);
    });
  });

  describe('Sign in with Google', () => {
    const claims = (email = uniqueEmail('g').replace('example.com', 'gmail.com')) => ({
      sub: randomBytes(8).toString('hex'),
      email,
      name: 'Riya\u202E Sen',
    });

    it('providers says google: true', async () => {
      expect((await request(app).get('/api/auth/providers').set(ip()).expect(200)).body).toEqual({
        google: true,
      });
    });

    it('start sets an HttpOnly, Secure, Lax state cookie and sends PKCE S256', async () => {
      const res = await request(app)
        .get('/api/auth/google/start?next=/match/demo')
        .set(ip())
        .expect(302);
      const cookie = [res.headers['set-cookie']].flat().join(';');
      expect(cookie).toMatch(/kb_google_state=/);
      expect(cookie).toMatch(/HttpOnly/);
      expect(cookie).toMatch(/Secure/);
      expect(cookie).toMatch(/SameSite=Lax/);
      expect(cookie).toMatch(/Path=\/api\/auth\/google/);
      expect(new URL(String(res.headers.location)).searchParams.get('code_challenge')).toMatch(
        /^[\w-]{43}$/,
      );
    });

    it('a new Google account: callback → hand-over cookie → token; second visit is the same user', async () => {
      const c = claims();
      const first = await googleSignIn(c, '/match/demo');
      expect(first.callback.headers.location).toBe('/auth/google');
      const session = await request(app)
        .post('/api/auth/google/session')
        .set(ip())
        .set('Cookie', first.ticket!)
        .set('Content-Type', 'application/json')
        .send('{}')
        .expect(200);
      const body = GoogleSessionResponse.parse(session.body);
      expect(body.next).toBe('/match/demo');
      expect(body.user).toMatchObject({ email: c.email, name: 'Riya Sen', role: 'fan' });

      // The ticket works once.
      await request(app)
        .post('/api/auth/google/session')
        .set(ip())
        .set('Content-Type', 'application/json')
        .send('{}')
        .expect(401);

      const again = await googleSignIn(c);
      const second = await request(app)
        .post('/api/auth/google/session')
        .set(ip())
        .set('Cookie', again.ticket!)
        .set('Content-Type', 'application/json')
        .send('{}')
        .expect(200);
      expect(second.body.user.id).toBe(body.user.id);

      const sec = (
        await request(app).get('/api/auth/security').set(ip()).set(bearer(body.token)).expect(200)
      ).body;
      expect(sec).toEqual({
        hasPassword: false,
        google: true,
        twoFactor: { enabled: false, recoveryCodesLeft: 0 },
      });
      // No password: password login, password change and two-step setup don't apply.
      await request(app)
        .post('/api/auth/login')
        .set(ip())
        .send({ email: c.email, password: 'anything-at-all' })
        .expect(401);
      await request(app)
        .post('/api/auth/password')
        .set(ip())
        .set(bearer(body.token))
        .send({ currentPassword: 'anything-at-all', newPassword: 'new-password-9' })
        .expect(403);
      await request(app)
        .post('/api/auth/2fa/setup')
        .set(ip())
        .set(bearer(body.token))
        .send({ password: 'anything-at-all' })
        .expect(403);
    });

    it('never links to an existing password account with the same email', async () => {
      const fan = await signup(uniqueEmail('taken'));
      const res = await googleSignIn({ ...claims(fan.email) });
      expect(res.callback.headers.location).toMatch(/^\/login\?error=google_email_taken/);
      expect(res.ticket).toBeUndefined();
      await login(fan.email).expect(200);
    });

    it('an email in ADMIN_EMAILS becomes admin', async () => {
      const res = await googleSignIn(claims('boss@gmail.com'));
      const session = await request(app)
        .post('/api/auth/google/session')
        .set(ip())
        .set('Cookie', res.ticket!)
        .set('Content-Type', 'application/json')
        .send('{}')
        .expect(200);
      expect(session.body.user.role).toBe('admin');
    });

    it('a wrong state, no state cookie, a cancel or an unverified email go back to /login', async () => {
      const start = await request(app).get('/api/auth/google/start').set(ip()).expect(302);
      const stateCookie = [start.headers['set-cookie']].flat()[0]!.split(';')[0]!;
      const forged = await request(app)
        .get('/api/auth/google/callback?state=forged&code=x')
        .set(ip())
        .set('Cookie', stateCookie)
        .expect(302);
      expect(forged.headers.location).toMatch(/^\/login\?error=google_failed/);
      const noCookie = await request(app)
        .get(
          `/api/auth/google/callback?state=${new URL(String(start.headers.location)).searchParams.get('state')}&code=x`,
        )
        .set(ip())
        .expect(302);
      expect(noCookie.headers.location).toMatch(/^\/login\?error=google_failed/);
      const cancelled = await request(app)
        .get('/api/auth/google/callback?error=access_denied')
        .set(ip())
        .set('Cookie', stateCookie)
        .expect(302);
      expect(cancelled.headers.location).toMatch(/^\/login\?error=google_cancelled/);
      const unverified = await googleSignIn(new GoogleError('unverified_email'));
      expect(unverified.callback.headers.location).toMatch(/^\/login\?error=google_unverified/);
    });

    it('keeps next on this site only', async () => {
      const res = await request(app)
        .get('/api/auth/google/start?next=https%3A%2F%2Fevil.example')
        .set(ip())
        .expect(302);
      const cookie = [res.headers['set-cookie']].flat()[0]!.split(';')[0]!;
      const cancelled = await request(app)
        .get('/api/auth/google/callback?error=access_denied')
        .set(ip())
        .set('Cookie', cookie)
        .expect(302);
      expect(cancelled.headers.location).toBe('/login?error=google_cancelled&next=%2F');
    });

    it('a Google-only account deletes itself by typing its email', async () => {
      const c = claims();
      const res = await googleSignIn(c);
      const token = (
        await request(app)
          .post('/api/auth/google/session')
          .set(ip())
          .set('Cookie', res.ticket!)
          .set('Content-Type', 'application/json')
          .send('{}')
      ).body.token as string;
      const wrong = await request(app)
        .delete('/api/auth/me')
        .set(ip())
        .set(bearer(token))
        .send({ confirmEmail: 'someone-else@gmail.com' })
        .expect(400);
      expect(wrong.body.error.details.fields.confirmEmail).toBeDefined();
      await request(app)
        .delete('/api/auth/me')
        .set(ip())
        .set(bearer(token))
        .send({ confirmEmail: c.email })
        .expect(204);
      await request(app).get('/api/auth/me').set(ip()).set(bearer(token)).expect(401);
    });
  });

  describe('breached-password range', () => {
    it('returns the range as text for a 5-hex prefix, upper-cased', async () => {
      const res = await request(app).get('/api/passwords/range/5baa6').set(ip()).expect(200);
      expect(res.headers['content-type']).toMatch(/text\/plain/);
      expect(res.text).toContain('0018A45C4D1DEF81644B54AB7F969B88D65:3');
    });

    it('400 for a bad prefix, 503 when the service is down', async () => {
      await request(app).get('/api/passwords/range/5baa61').set(ip()).expect(400);
      await request(app).get('/api/passwords/range/xyz12').set(ip()).expect(400);
      const down = await request(app).get('/api/passwords/range/FFFFF').set(ip()).expect(503);
      expect(down.body.error.code).toBe('SERVICE_UNAVAILABLE');
    });
  });
});

describe.skipIf(!hasTestDatabase)(`auth security without Google (${SKIP_REASON})`, () => {
  let t: TestDatabase;
  let app: ReturnType<typeof composeApi>['app'];

  beforeAll(async () => {
    t = await createTestDatabase();
    await release({ DATABASE_MIGRATE_URL: t.urlFor('krikbuzz_migrate') });
    app = composeApi({
      logger,
      db: drizzle(t.app, { schema }),
      redis: undefined,
      trustProxyHops: 1,
      jwt: { secret: SECRET, ttlSeconds: 86_400 },
      adminEmails: new Set(),
      signupPerMinute: 10_000,
      limiter: createMemoryRateLimiter(),
    }).app;
  }, 60_000);

  afterAll(async () => {
    await t?.drop();
  });

  it('providers says false, the Google routes 404 and the range is 503', async () => {
    expect((await request(app).get('/api/auth/providers').set(ip())).body).toEqual({
      google: false,
    });
    const start = await request(app).get('/api/auth/google/start').set(ip()).expect(404);
    expect(start.body.error.code).toBe('NOT_FOUND');
    await request(app).get('/api/passwords/range/5BAA6').set(ip()).expect(503);
  });
});
