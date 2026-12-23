// GET /api/push/public-key, POST and DELETE /api/push/subscribe (API §4.10).
import { PushSubscribeBody, PushUnsubscribeBody } from '@krikbuzz/shared';
import { Router } from 'express';
import type { Limiter } from '../../http/middleware/rate-limit.js';
import type { AuthMiddleware } from '../../http/middleware/require-auth.js';
import { inputOf, validate } from '../../http/validate.js';
import { getRateLimit } from '../matches/routes.js';
import type { PushService } from './service.js';

export function pushRoutes(deps: {
  service: PushService;
  auth: AuthMiddleware;
  limiter: Limiter;
}): Router {
  const router = Router();
  router.get('/push/public-key', getRateLimit(deps.limiter), (_req, res) => {
    res.json({ publicKey: deps.service.publicKey() });
  });
  router.post(
    '/push/subscribe',
    deps.auth.requireAuth,
    validate({ body: PushSubscribeBody }),
    async (req, res) => {
      const { body } = inputOf<{ body: typeof PushSubscribeBody }>(res);
      const { created, subscription } = await deps.service.subscribe(req.user!.id, body);
      res
        .status(created ? 201 : 200)
        .set('Cache-Control', 'no-store')
        .json({ subscription });
    },
  );
  router.delete(
    '/push/subscribe',
    deps.auth.requireAuth,
    validate({ body: PushUnsubscribeBody }),
    async (req, res) => {
      const { body } = inputOf<{ body: typeof PushUnsubscribeBody }>(res);
      await deps.service.unsubscribe(req.user!.id, body.endpoint);
      res.status(204).end();
    },
  );
  return router;
}
