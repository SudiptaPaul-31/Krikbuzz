// GET /api/health (API.md §4.1). Liveness only: touches no dependency, and the body is exactly
// {"status":"ok"} with no other keys, ever (AGENTS.md B2.1). /health/details arrives with task 6.x.
import { Router } from 'express';

/** Sent as a fixed string so no serializer can ever add or reorder keys. */
export const HEALTH_BODY = '{"status":"ok"}';

export function healthRoutes(): Router {
  const router = Router();
  router.get('/health', (_req, res) => {
    res.set('Cache-Control', 'no-store').type('application/json').send(HEALTH_BODY);
  });
  return router;
}
