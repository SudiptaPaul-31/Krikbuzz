// POST /api/matches/:id/predictions and GET …/predictions/me (API §4.4).
import { CreatePredictionBody, MatchId, MyPredictionsQuery, RATE_LIMITS } from '@krikbuzz/shared';
import { Router } from 'express';
import { z } from 'zod';
import { rateLimit, type Limiter } from '../../http/middleware/rate-limit.js';
import type { AuthMiddleware } from '../../http/middleware/require-auth.js';
import { inputOf, validate } from '../../http/validate.js';
import { keys } from '../../redis/keys.js';
import type { PredictionsService } from './service.js';

const Params = z.object({ id: MatchId });

export function predictionsRoutes(deps: {
  service: PredictionsService;
  auth: AuthMiddleware;
  limiter: Limiter;
}): Router {
  const router = Router();
  router.post(
    '/matches/:id/predictions',
    deps.auth.requireAuth,
    rateLimit({
      limiter: deps.limiter,
      rule: RATE_LIMITS.PREDICTIONS_PER_USER,
      key: (req) => keys.rateLimit('predictions', req.user!.id),
    }),
    validate({ params: Params, body: CreatePredictionBody }),
    async (req, res) => {
      const { params, body } = inputOf<{
        params: typeof Params;
        body: typeof CreatePredictionBody;
      }>(res);
      const prediction = await deps.service.create(req.user!.id, params.id, body);
      res.status(201).set('Cache-Control', 'no-store').json({ prediction });
    },
  );
  router.get(
    '/matches/:id/predictions/me',
    deps.auth.requireAuth,
    validate({ params: Params, query: MyPredictionsQuery }),
    async (req, res) => {
      const { params, query } = inputOf<{
        params: typeof Params;
        query: typeof MyPredictionsQuery;
      }>(res);
      const predictions = await deps.service.mine(req.user!.id, params.id, query.scope);
      res.set('Cache-Control', 'no-store').json({ predictions });
    },
  );
  return router;
}
