// GET /api/matches/:id/leaderboard?scope=all|game (API §4.5). Auth is optional: a valid token adds
// `me`; an invalid one is treated as anonymous.
import { LeaderboardQuery, MatchId } from '@krikbuzz/shared';
import { Router } from 'express';
import { z } from 'zod';
import type { Limiter } from '../../http/middleware/rate-limit.js';
import type { AuthMiddleware } from '../../http/middleware/require-auth.js';
import { inputOf, validate } from '../../http/validate.js';
import { getRateLimit } from '../matches/routes.js';
import type { LeaderboardService } from './service.js';

const Params = z.object({ id: MatchId });

export function leaderboardRoutes(deps: {
  service: LeaderboardService;
  auth: AuthMiddleware;
  limiter: Limiter;
}): Router {
  const router = Router();
  router.get(
    '/matches/:id/leaderboard',
    getRateLimit(deps.limiter),
    deps.auth.optionalAuth,
    validate({ params: Params, query: LeaderboardQuery }),
    async (req, res) => {
      const { params, query } = inputOf<{ params: typeof Params; query: typeof LeaderboardQuery }>(
        res,
      );
      const body = await deps.service.get(params.id, query.scope, req.user?.id);
      // Anonymous answers are the same for everyone; a signed-in one carries `me`.
      res.set('Cache-Control', req.user ? 'private, no-store' : 'public, max-age=2').json(body);
    },
  );
  return router;
}
