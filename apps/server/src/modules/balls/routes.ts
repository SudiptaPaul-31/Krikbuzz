// GET /api/matches/:id/balls?since&limit (API §4.3): gap-free replay over REST.
import { BallsQuery, MatchId } from '@krikbuzz/shared';
import { Router } from 'express';
import { z } from 'zod';
import { AppError } from '../../http/errors.js';
import type { Limiter } from '../../http/middleware/rate-limit.js';
import { inputOf, validate } from '../../http/validate.js';
import { getRateLimit, PUBLIC_CACHE } from '../matches/routes.js';
import type { BallsService } from './service.js';

const Params = z.object({ id: MatchId });
type Input = { params: typeof Params; query: typeof BallsQuery };

export function ballsRoutes(deps: { service: BallsService; limiter: Limiter }): Router {
  const router = Router();
  router.get(
    '/matches/:id/balls',
    getRateLimit(deps.limiter),
    validate({ params: Params, query: BallsQuery }),
    async (_req, res) => {
      const { params, query } = inputOf<Input>(res);
      const page = await deps.service.since(params.id, query.since, query.limit);
      if (!page) throw new AppError('MATCH_NOT_FOUND', 'No such match.');
      res.set('Cache-Control', PUBLIC_CACHE).json(page);
    },
  );
  return router;
}
