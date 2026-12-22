// GET /api/health and GET /api/health/details (API.md §4.1).
// /health is liveness only: it touches no dependency, and the body is exactly {"status":"ok"} with
// no other keys, ever (AGENTS.md B2.1). /health/details is for operators and the uptime monitor:
// an admin token or the X-Health-Token header. Fields for the leader, match, sockets, fan-out and
// LLM arrive with the features that own them (additive only).
import { createHash, timingSafeEqual } from 'node:crypto';
import { DEFAULT_MATCH_ID } from '@krikbuzz/shared';
import { Router, type RequestHandler } from 'express';
import type { AuthMiddleware } from '../../http/middleware/require-auth.js';
import { requireRole } from '../../http/middleware/require-role.js';
import type { HealthService } from './service.js';

/** Sent as a fixed string so no serializer can ever add or reorder keys. */
export const HEALTH_BODY = '{"status":"ok"}';

export interface HealthDeps {
  auth: AuthMiddleware;
  service: HealthService;
  /** HEALTH_TOKEN; when unset only admins can read the details. */
  healthToken: string | undefined;
  instanceId: string;
  version: string;
  startedAt?: number;
  /** This instance's simulator role; absent until the simulator is wired in. */
  leader?: (() => { isLeader: boolean; status: string }) | undefined;
  bus?: (() => { up: boolean; lastSeq: number | null }) | undefined;
  /** The Claude gateway's breaker and remaining daily budgets (AGENTS §8). */
  llm?: (() => Promise<unknown>) | undefined;
  sockets?: (() => number) | undefined;
  /** The live match whose head is reported. */
  matchId?: string;
}

const digest = (value: string) => createHash('sha256').update(value).digest();

/** Constant-time comparison on fixed-length digests, so length differences leak nothing. */
function tokenMatches(expected: string | undefined, given: unknown): boolean {
  if (!expected || typeof given !== 'string' || given.length === 0) return false;
  return timingSafeEqual(digest(expected), digest(given));
}

export function healthRoutes(deps?: HealthDeps): Router {
  const router = Router();
  router.get('/health', (_req, res) => {
    res.set('Cache-Control', 'no-store').type('application/json').send(HEALTH_BODY);
  });
  if (!deps) return router;

  const startedAt = deps.startedAt ?? Date.now();
  const adminOnly = [deps.auth.requireAuth, requireRole('admin')];
  // The uptime monitor's header skips the user lookup; anything else must be an admin.
  const allow: RequestHandler = (req, res, next) => {
    if (tokenMatches(deps.healthToken, req.get('X-Health-Token'))) return next();
    return next('route');
  };

  const details: RequestHandler = async (_req, res) => {
    const matchId = deps.matchId ?? DEFAULT_MATCH_ID;
    const self = deps.leader?.();
    const [dependencies, head, lockHolder, llm] = await Promise.all([
      deps.service.dependencies(),
      deps.service.match(matchId),
      self?.isLeader ? Promise.resolve(deps.instanceId) : deps.service.leaderInstance(matchId),
      deps.llm?.(),
    ]);
    const healthy = dependencies.postgres === 'ok' && dependencies.redis !== 'down';
    res
      .status(healthy ? 200 : 503)
      .set('Cache-Control', 'no-store')
      .json({
        status: healthy ? 'ok' : 'degraded',
        instanceId: deps.instanceId,
        version: deps.version,
        uptimeSec: Math.floor((Date.now() - startedAt) / 1000),
        dependencies,
        // API §4.1. A stalled match shows as a growing lastBallAgeMs (ARCHITECTURE §8.4).
        leader: { instanceId: lockHolder, epoch: head?.epoch ?? null },
        match: head
          ? { id: matchId, lastSeq: head.lastSeq, lastBallAgeMs: head.lastBallAgeMs }
          : null,
        ...(self ? { simulator: self } : {}),
        ...(deps.sockets ? { sockets: { thisInstance: deps.sockets() } } : {}),
        ...(deps.bus ? { bus: deps.bus() } : {}),
        ...(llm === undefined ? {} : { llm }),
      });
  };

  router.get('/health/details', allow, details);
  router.get('/health/details', ...adminOnly, details);
  return router;
}
