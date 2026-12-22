// POST /api/matches/:id/ask (API §4.7): signed in, 10 questions a minute per fan.
import { AskBody, MatchId, RATE_LIMITS } from '@krikbuzz/shared';
import { Router } from 'express';
import { z } from 'zod';
import { rateLimit, type Limiter } from '../../http/middleware/rate-limit.js';
import type { AuthMiddleware } from '../../http/middleware/require-auth.js';
import { inputOf, validate } from '../../http/validate.js';
import { keys } from '../../redis/keys.js';
import type { AskService } from './service.js';

const Params = z.object({ id: MatchId });

export function askRoutes(deps: {
  service: AskService;
  auth: AuthMiddleware;
  limiter: Limiter;
}): Router {
  const router = Router();
  router.post(
    '/matches/:id/ask',
    deps.auth.requireAuth,
    validate({ params: Params, body: AskBody }),
    rateLimit({
      limiter: deps.limiter,
      rule: RATE_LIMITS.ASK_PER_USER,
      key: (req) => keys.rateLimit('ask', req.user!.id),
    }),
    async (req, res) => {
      const { params, body } = inputOf<{ params: typeof Params; body: typeof AskBody }>(res);
      const result = await deps.service.ask(params.id, body.question);
      res.set('Cache-Control', 'no-store').json(result);
    },
  );
  return router;
}
