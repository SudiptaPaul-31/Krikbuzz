// GET and POST /api/matches/:id/forecast (API §4.12).
import { ForecastBody, MatchId, RATE_LIMITS } from '@krikbuzz/shared';
import { Router } from 'express';
import { z } from 'zod';
import { rateLimit, type Limiter } from '../../http/middleware/rate-limit.js';
import type { AuthMiddleware } from '../../http/middleware/require-auth.js';
import { inputOf, validate } from '../../http/validate.js';
import { keys } from '../../redis/keys.js';
import { getRateLimit } from '../matches/routes.js';
import type { ForecastService } from './service.js';

const Params = z.object({ id: MatchId });

export function forecastRoutes(deps: {
  service: ForecastService;
  auth: AuthMiddleware;
  limiter: Limiter;
}): Router {
  const router = Router();
  router.get(
    '/matches/:id/forecast',
    getRateLimit(deps.limiter),
    deps.auth.optionalAuth,
    validate({ params: Params }),
    async (req, res) => {
      const { params } = inputOf<{ params: typeof Params }>(res);
      const forecast = await deps.service.get(params.id, req.user?.id ?? null);
      res.set('Cache-Control', 'no-store').json(forecast);
    },
  );
  router.post(
    '/matches/:id/forecast',
    deps.auth.requireAuth,
    rateLimit({
      limiter: deps.limiter,
      rule: RATE_LIMITS.FORECAST_PER_USER,
      key: (req) => keys.rateLimit('forecast', req.user!.id),
    }),
    validate({ params: Params, body: ForecastBody }),
    async (req, res) => {
      const { params, body } = inputOf<{ params: typeof Params; body: typeof ForecastBody }>(res);
      const forecast = await deps.service.vote(req.user!.id, params.id, body.teamId);
      res.set('Cache-Control', 'no-store').json(forecast);
    },
  );
  return router;
}
