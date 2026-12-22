// POST /api/matches/:id/chat and GET …/chat?before&limit (API §4.6).
import { ChatBody, ChatPageQuery, MatchId, RATE_LIMITS } from '@krikbuzz/shared';
import { Router } from 'express';
import { z } from 'zod';
import { getRateLimit } from '../matches/routes.js';
import { rateLimit, type Limiter } from '../../http/middleware/rate-limit.js';
import type { AuthMiddleware } from '../../http/middleware/require-auth.js';
import { inputOf, validate } from '../../http/validate.js';
import { keys } from '../../redis/keys.js';
import type { ChatService } from './service.js';

const Params = z.object({ id: MatchId });

export function chatRoutes(deps: {
  service: ChatService;
  auth: AuthMiddleware;
  limiter: Limiter;
}): Router {
  const router = Router();
  router.post(
    '/matches/:id/chat',
    deps.auth.requireAuth,
    validate({ params: Params, body: ChatBody }),
    // After validation, before moderation: blocked messages count, and so do refused attempts,
    // so hammering the endpoint keeps the window full (API §4.6, §7).
    rateLimit({
      limiter: deps.limiter,
      rule: RATE_LIMITS.CHAT_PER_USER,
      key: (req) => keys.rateLimit('chat', req.user!.id),
      countBlocked: true,
    }),
    async (req, res) => {
      const { params, body } = inputOf<{ params: typeof Params; body: typeof ChatBody }>(res);
      const message = await deps.service.send(req.user!, params.id, body.text);
      res.status(201).set('Cache-Control', 'no-store').json({ message });
    },
  );
  router.get(
    '/matches/:id/chat',
    getRateLimit(deps.limiter),
    validate({ params: Params, query: ChatPageQuery }),
    async (req, res) => {
      const { params, query } = inputOf<{ params: typeof Params; query: typeof ChatPageQuery }>(
        res,
      );
      const page = await deps.service.page(params.id, query.before, query.limit);
      res.set('Cache-Control', 'no-store').json(page);
    },
  );
  return router;
}
