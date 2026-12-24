// /api/auth/* (API.md §4.2). Rate limits run before validation and bcrypt, so a flood costs one
// Redis call per request (AUTHENTICATION.md §10).
import {
  ChangePasswordBody,
  DeleteMeBody,
  LoginBody,
  PasswordRangeParams,
  RATE_LIMITS,
  SignupBody,
  TwoFactorDisableBody,
  TwoFactorEnableBody,
  TwoFactorSetupBody,
  UpdateMeBody,
} from '@krikbuzz/shared';
import { Router, type Request, type Response } from 'express';
import { AppError } from '../../http/errors.js';
import type { AuthMiddleware } from '../../http/middleware/require-auth.js';
import { clientIp, rateLimit, type Limiter } from '../../http/middleware/rate-limit.js';
import { inputOf, validate } from '../../http/validate.js';
import { keys } from '../../redis/keys.js';
import { GoogleError, pkceChallenge, randomToken, type GoogleOAuth } from './google.js';
import type { PasswordRange } from './password-range.js';
import type { AuthService } from './service.js';
import { readCookie, type SignedCookies } from './signed-cookie.js';

export interface AuthRoutesDeps {
  service: AuthService;
  auth: AuthMiddleware;
  limiter: Limiter;
  signupPerMinute: number;
  /** Sign in with Google; absent → the Google routes answer 404 and providers says false. */
  google?: { oauth: GoogleOAuth; cookies: SignedCookies; secureCookies: boolean } | undefined;
  /** Breached-password range lookups; absent → 503 and the browser skips the warning. */
  passwordRange?: PasswordRange | undefined;
}

const STATE_COOKIE = 'kb_google_state';
const TICKET_COOKIE = 'kb_google_ticket';
const COOKIE_PATH = '/api/auth/google';

/** Only same-site paths: "/match/demo" yes, "//evil.example" or "https://…" no. */
export const safeNext = (next: unknown): string =>
  typeof next === 'string' && /^\/(?![/\\])[^\s]*$/.test(next) && next.length <= 512 ? next : '/';

export function authRoutes({
  service,
  auth,
  limiter,
  signupPerMinute,
  google,
  passwordRange,
}: AuthRoutesDeps): Router {
  const router = Router();
  router.use('/auth', (_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

  router.post(
    '/auth/signup',
    rateLimit({
      limiter,
      rule: { ...RATE_LIMITS.SIGNUP_PER_IP_DEFAULT, limit: signupPerMinute },
      key: (req) => keys.rateLimit('signup:ip', clientIp(req)),
    }),
    validate({ body: SignupBody }),
    async (req, res) => {
      const { body } = inputOf<{ body: typeof SignupBody }>(res);
      res.status(201).json(await service.signup(body, clientIp(req)));
    },
  );

  // Shares the signup budget per IP: a guest is an account like any other.
  router.post(
    '/auth/guest',
    rateLimit({
      limiter,
      rule: { ...RATE_LIMITS.SIGNUP_PER_IP_DEFAULT, limit: signupPerMinute },
      key: (req) => keys.rateLimit('signup:ip', clientIp(req)),
    }),
    async (req, res) => {
      res.status(201).json(await service.guest(clientIp(req)));
    },
  );

  router.post(
    '/auth/login',
    rateLimit({
      limiter,
      rule: RATE_LIMITS.LOGIN_PER_IP,
      key: (req) => keys.rateLimit('login:ip', clientIp(req)),
    }),
    validate({ body: LoginBody }),
    rateLimit({
      limiter,
      rule: RATE_LIMITS.LOGIN_PER_ACCOUNT,
      key: (_req, res) =>
        keys.rateLimit(
          'login:email',
          service.emailHash(inputOf<{ body: typeof LoginBody }>(res).body.email),
        ),
    }),
    async (req, res) => {
      const { body } = inputOf<{ body: typeof LoginBody }>(res);
      res.json(await service.login(body, clientIp(req)));
    },
  );

  router.get('/auth/me', auth.requireAuth, (req, res) => {
    res.json({ user: req.user });
  });

  // Account management (AUTHENTICATION.md §8.2). Password checks cost a bcrypt compare each, so
  // they share one per-user limit that runs before validation.
  const sensitive = rateLimit({
    limiter,
    rule: RATE_LIMITS.SENSITIVE_PER_USER,
    key: (req) => keys.rateLimit('sensitive:user', req.user!.id),
  });

  router.patch('/auth/me', auth.requireAuth, validate({ body: UpdateMeBody }), async (req, res) => {
    const { body } = inputOf<{ body: typeof UpdateMeBody }>(res);
    res.json({ user: await service.updateName(req.user!.id, body.name) });
  });

  router.post(
    '/auth/password',
    auth.requireAuth,
    sensitive,
    validate({ body: ChangePasswordBody }),
    async (req, res) => {
      const { body } = inputOf<{ body: typeof ChangePasswordBody }>(res);
      res.json(await service.changePassword(req.user!.id, body));
    },
  );

  router.post('/auth/logout-all', auth.requireAuth, async (req, res) => {
    await service.logoutAll(req.user!.id);
    res.status(204).end();
  });

  router.delete(
    '/auth/me',
    auth.requireAuth,
    sensitive,
    validate({ body: DeleteMeBody }),
    async (req, res) => {
      const { body } = inputOf<{ body: typeof DeleteMeBody }>(res);
      await service.deleteAccount(req.user!.id, body);
      res.status(204).end();
    },
  );

  // ---- Two-step sign-in and sign-in methods (AUTHENTICATION.md §18–§19) ----

  router.get('/auth/security', auth.requireAuth, async (req, res) => {
    res.json(await service.security(req.user!.id));
  });

  router.post(
    '/auth/2fa/setup',
    auth.requireAuth,
    sensitive,
    validate({ body: TwoFactorSetupBody }),
    async (req, res) => {
      const { body } = inputOf<{ body: typeof TwoFactorSetupBody }>(res);
      res.json(await service.twoFactorSetup(req.user!.id, body.password));
    },
  );

  router.post(
    '/auth/2fa/enable',
    auth.requireAuth,
    sensitive,
    validate({ body: TwoFactorEnableBody }),
    async (req, res) => {
      const { body } = inputOf<{ body: typeof TwoFactorEnableBody }>(res);
      res.json(await service.twoFactorEnable(req.user!.id, body.code));
    },
  );

  router.post(
    '/auth/2fa/disable',
    auth.requireAuth,
    sensitive,
    validate({ body: TwoFactorDisableBody }),
    async (req, res) => {
      const { body } = inputOf<{ body: typeof TwoFactorDisableBody }>(res);
      await service.twoFactorDisable(req.user!.id, body);
      res.status(204).end();
    },
  );

  router.get('/auth/providers', (_req, res) => {
    res.json({ google: Boolean(google) });
  });

  // ---- Sign in with Google: authorization code + PKCE + state (AUTHENTICATION.md §18.2) ----

  const googleLimit = rateLimit({
    limiter,
    rule: RATE_LIMITS.GOOGLE_PER_IP,
    key: (req) => keys.rateLimit('google:ip', clientIp(req)),
  });
  const needGoogle = () => {
    if (!google) throw new AppError('NOT_FOUND', 'Google sign-in is not set up.');
    return google;
  };
  const setCookie = (res: Response, name: string, value: string, maxAge: number) => {
    const g = needGoogle();
    res.append(
      'Set-Cookie',
      `${name}=${encodeURIComponent(value)}; Path=${COOKIE_PATH}; Max-Age=${maxAge}; HttpOnly; SameSite=Lax${g.secureCookies ? '; Secure' : ''}`,
    );
  };
  const clearCookie = (res: Response, name: string) => setCookie(res, name, '', 0);
  const backToLogin = (res: Response, error: string, next: string) =>
    res.redirect(302, `/login?error=${error}&next=${encodeURIComponent(next)}`);

  router.get('/auth/google/start', googleLimit, (req: Request, res: Response) => {
    const g = needGoogle();
    const state = randomToken();
    const verifier = randomToken();
    const next = safeNext(req.query.next);
    setCookie(res, STATE_COOKIE, g.cookies.sign({ s: state, v: verifier, n: next }, 600), 600);
    res.redirect(302, g.oauth.authUrl(state, pkceChallenge(verifier)));
  });

  router.get('/auth/google/callback', googleLimit, async (req: Request, res: Response) => {
    const g = needGoogle();
    const raw = readCookie(req.headers.cookie, STATE_COOKIE);
    const saved = raw ? g.cookies.verify<{ s: string; v: string; n: string }>(raw) : null;
    clearCookie(res, STATE_COOKIE);
    const next = safeNext(saved?.n);
    const { state, code, error } = req.query;
    if (typeof error === 'string') return backToLogin(res, 'google_cancelled', next);
    // The state proves this browser started the sign-in (no login CSRF).
    if (!saved || typeof state !== 'string' || state !== saved.s || typeof code !== 'string') {
      return backToLogin(res, 'google_failed', next);
    }
    try {
      const claims = await g.oauth.exchange(code, saved.v);
      const user = await service.googleSignIn(claims, clientIp(req));
      setCookie(res, TICKET_COOKIE, g.cookies.sign({ u: user.id, n: next }, 120), 120);
      return res.redirect(302, '/auth/google');
    } catch (err) {
      if (err instanceof AppError && err.code === 'EMAIL_TAKEN') {
        return backToLogin(res, 'google_email_taken', next);
      }
      if (err instanceof GoogleError && err.reason === 'unverified_email') {
        return backToLogin(res, 'google_unverified', next);
      }
      if (!(err instanceof GoogleError)) throw err;
      return backToLogin(res, 'google_failed', next);
    }
  });

  /** Swaps the hand-over cookie for a normal token; the cookie works once and for 2 minutes. */
  router.post('/auth/google/session', googleLimit, async (req: Request, res: Response) => {
    const g = needGoogle();
    const raw = readCookie(req.headers.cookie, TICKET_COOKIE);
    const ticket = raw ? g.cookies.verify<{ u: string; n: string }>(raw) : null;
    clearCookie(res, TICKET_COOKIE);
    const issued = ticket && typeof ticket.u === 'string' ? await service.issueFor(ticket.u) : null;
    if (!issued) {
      throw new AppError('UNAUTHORIZED', 'Sign in with Google again.', undefined, {
        'WWW-Authenticate': 'Bearer realm="krikbuzz"',
      });
    }
    res.json({ ...issued, next: safeNext(ticket?.n) });
  });

  // ---- Breached-password range (AUTHENTICATION.md §4.4) ----

  router.get(
    '/passwords/range/:prefix',
    rateLimit({
      limiter,
      rule: RATE_LIMITS.PASSWORD_RANGE_PER_IP,
      key: (req) => keys.rateLimit('pwrange:ip', clientIp(req)),
    }),
    validate({ params: PasswordRangeParams }),
    async (_req, res) => {
      const { params } = inputOf<{ params: typeof PasswordRangeParams }>(res);
      const body = passwordRange ? await passwordRange.lookup(params.prefix) : null;
      if (body === null) {
        throw new AppError('SERVICE_UNAVAILABLE', 'The breach check is unavailable right now.');
      }
      res.set('Cache-Control', 'private, max-age=86400');
      res.type('text/plain').send(body);
    },
  );

  return router;
}
