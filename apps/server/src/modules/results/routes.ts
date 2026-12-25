// GET /api/matches/:id/results?limit= (API §4.13).
import { MatchId, ResultsQuery } from '@krikbuzz/shared';
import { Router } from 'express';
import { z } from 'zod';
import type { Limiter } from '../../http/middleware/rate-limit.js';
import { inputOf, validate } from '../../http/validate.js';
import { getRateLimit } from '../matches/routes.js';
import type { ResultsService } from './service.js';

const Params = z.object({ id: MatchId });

export function resultsRoutes(deps: { service: ResultsService; limiter: Limiter }): Router {
  const router = Router();
  router.get(
    '/matches/:id/results',
    getRateLimit(deps.limiter),
    validate({ params: Params, query: ResultsQuery }),
    async (_req, res) => {
      const { params, query } = inputOf<{ params: typeof Params; query: typeof ResultsQuery }>(res);
      const results = await deps.service.list(params.id, query.limit);
      // A finished game never changes; the list moves on only when a game ends.
      res.set('Cache-Control', 'public, max-age=15').json({ results });
    },
  );
  return router;
}
