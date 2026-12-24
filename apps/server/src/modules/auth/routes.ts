// /api/auth/* (API.md §4.2). Rate limits run before validation and bcrypt, so a flood costs one
// Redis call per request (AUTHENTICATION.md §10).
import {
  ChangePasswordBody,
  DeleteMeBody,
  LoginBody,
  RATE_LIMITS,
  SignupBody,
  UpdateMeBody,
} from '@krikbuzz/shared';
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
      await service.deleteAccount(req.user!.id, body.password);
      res.status(204).end();
    },
  );

  return router;
}
