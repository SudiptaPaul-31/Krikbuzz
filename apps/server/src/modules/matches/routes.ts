// GET /api/matches and /api/matches/:id (API §4.3). Public, cached for a second.
import { MatchId, RATE_LIMITS } from '@krikbuzz/shared';
import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import { AppError } from '../../http/errors.js';
import { clientIp, rateLimit, type Limiter } from '../../http/middleware/rate-limit.js';
import { inputOf, validate } from '../../http/validate.js';
import { keys } from '../../redis/keys.js';
import type { MatchesService } from './service.js';

export const PUBLIC_CACHE = 'public, max-age=1';

const Params = z.object({ id: MatchId });

/** The public GET limit: 3,000 / 60 s per client IP (API §7). */
export function getRateLimit(limiter: Limiter): RequestHandler {
  return rateLimit({
    limiter,
    rule: RATE_LIMITS.GET_PER_IP,
    key: (req) => keys.rateLimit('get:ip', clientIp(req)),
  });
}

export function matchesRoutes(deps: { service: MatchesService; limiter: Limiter }): Router {
  const router = Router();
  const limit = getRateLimit(deps.limiter);

  router.get('/matches', limit, async (_req, res) => {
    res.set('Cache-Control', PUBLIC_CACHE).json({ matches: await deps.service.list() });
  });

  router.get('/matches/:id', limit, validate({ params: Params }), async (_req, res) => {
    const { params } = inputOf<{ params: typeof Params }>(res);
    const detail = await deps.service.detail(params.id);
    if (!detail) throw new AppError('MATCH_NOT_FOUND', 'No such match.');
    res.set('Cache-Control', PUBLIC_CACHE).json(detail);
  });

  return router;
}
