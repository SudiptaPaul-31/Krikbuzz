// POST /api/matches/:id/simulate (API.md §4.9, FEATURES F14). Admin only; every call is
// audit-logged with the admin's user id.
import { MatchId, RATE_LIMITS, SimulateBody } from '@krikbuzz/shared';
import { Router } from 'express';
import { z } from 'zod';
import { AppError } from '../../http/errors.js';
import { rateLimit, type Limiter } from '../../http/middleware/rate-limit.js';
import type { AuthMiddleware } from '../../http/middleware/require-auth.js';
import { requireRole } from '../../http/middleware/require-role.js';
import { inputOf, validate } from '../../http/validate.js';
import { keys } from '../../redis/keys.js';
import { SimulatorUnavailableError, type SimulatorPort } from './port.js';

export interface AdminRoutesDeps {
  auth: AuthMiddleware;
  limiter: Limiter;
  simulator: SimulatorPort;
  /** The one live match (`demo`). */
  matchId: string;
}

const Params = z.object({ id: MatchId });
type Input = { params: typeof Params; body: typeof SimulateBody };

export function adminRoutes({ auth, limiter, simulator, matchId }: AdminRoutesDeps): Router {
  const router = Router();
  router.post(
    '/matches/:id/simulate',
    auth.requireAuth,
    requireRole('admin'),
    rateLimit({
      limiter,
      rule: RATE_LIMITS.SIMULATE_PER_USER,
      key: (req) => keys.rateLimit('simulate', req.user!.id),
    }),
    validate({ params: Params, body: SimulateBody }),
    async (req, res) => {
      const { params, body } = inputOf<Input>(res);
      if (params.id !== matchId) throw new AppError('MATCH_NOT_FOUND', 'No such match.');
      req.log.info({ msg: 'admin_action', userId: req.user!.id, action: body.action, body });
      try {
        res.set('Cache-Control', 'no-store').json({ simulator: await simulator.apply(body) });
      } catch (err) {
        if (err instanceof SimulatorUnavailableError) {
          throw new AppError('SIMULATOR_UNAVAILABLE', err.message, undefined, {
            'Retry-After': '2',
          });
        }
        throw err;
      }
    },
  );
  return router;
}
