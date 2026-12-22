// GET /api/matches/:id/summary?innings&game (API §4.8).
import { MatchId, SummaryQuery } from '@krikbuzz/shared';
import { Router } from 'express';
import { z } from 'zod';
import type { Limiter } from '../../http/middleware/rate-limit.js';
import { inputOf, validate } from '../../http/validate.js';
import { getRateLimit } from '../matches/routes.js';
import type { SummaryService } from './service.js';

const Params = z.object({ id: MatchId });

export function summaryRoutes(deps: { service: SummaryService; limiter: Limiter }): Router {
  const router = Router();
  router.get(
    '/matches/:id/summary',
    getRateLimit(deps.limiter),
    validate({ params: Params, query: SummaryQuery }),
    async (req, res) => {
      const { params, query } = inputOf<{ params: typeof Params; query: typeof SummaryQuery }>(res);
      const card = await deps.service.get(params.id, query);
      // A stored card never changes, but the default (no params) moves to the next innings.
      res.set('Cache-Control', 'no-store').json(card);
    },
  );
  return router;
}
