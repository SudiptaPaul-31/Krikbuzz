// /api/auth/* (API.md §4.2). Rate limits run before validation and bcrypt, so a flood costs one
// Redis call per request (AUTHENTICATION.md §10).
import { LoginBody, RATE_LIMITS, SignupBody } from '@krikbuzz/shared';
import { Router } from 'express';
import type { AuthMiddleware } from '../../http/middleware/require-auth.js';
import { clientIp, rateLimit, type Limiter } from '../../http/middleware/rate-limit.js';
import { inputOf, validate } from '../../http/validate.js';
import { keys } from '../../redis/keys.js';
import type { AuthService } from './service.js';

export interface AuthRoutesDeps {
  service: AuthService;
  auth: AuthMiddleware;
  limiter: Limiter;
  signupPerMinute: number;
}

export function authRoutes({ service, auth, limiter, signupPerMinute }: AuthRoutesDeps): Router {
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

  return router;
}
