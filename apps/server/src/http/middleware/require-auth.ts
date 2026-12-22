// Bearer authentication (API.md §2.4, AUTHENTICATION.md §6.3). The token proves identity only:
// the user is re-read on every request, so deletion, demotion and token-version bumps apply at once,
// and the role used for authorization is the database's, never the token's.
import type { PublicUser } from '@krikbuzz/shared';
import type { RequestHandler } from 'express';
import type { AuthRepo } from '../../modules/auth/repo.js';
import { toPublicUser } from '../../modules/auth/service.js';
import type { Tokens } from '../../modules/auth/tokens.js';
import { AppError } from '../errors.js';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      /** Set by requireAuth / optionalAuth from a verified token and a fresh database read. */
      user?: PublicUser | undefined;
    }
  }
}

const MAX_HEADER_LENGTH = 2048;
export const WWW_AUTHENTICATE = 'Bearer realm="krikbuzz"';

export const unauthorized = () =>
  new AppError('UNAUTHORIZED', 'Sign in to continue.', undefined, {
    'WWW-Authenticate': WWW_AUTHENTICATE,
  });

export interface AuthMiddleware {
  requireAuth: RequestHandler;
  /** Sets req.user when a valid token is present; never rejects (e.g. leaderboard `me`). */
  optionalAuth: RequestHandler;
  /** Header → user, or null. Reused by the WebSocket upgrade with a `Bearer ${token}` string. */
  resolve(authorization: string | undefined): Promise<PublicUser | null>;
}

export function createAuthMiddleware(deps: {
  tokens: Tokens;
  repo: Pick<AuthRepo, 'findAuthById'>;
}): AuthMiddleware {
  async function resolve(header: string | undefined): Promise<PublicUser | null> {
    if (!header || header.length > MAX_HEADER_LENGTH) return null;
    const match = /^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/.exec(header);
    if (!match?.[1]) return null;
    const claims = deps.tokens.verify(match[1]);
    if (!claims) return null;
    const user = await deps.repo.findAuthById(claims.sub);
    if (!user || user.tokenVersion !== claims.ver) return null;
    return toPublicUser(user);
  }

  return {
    resolve,
    requireAuth: async (req, _res, next) => {
      const user = await resolve(req.headers.authorization);
      if (!user) throw unauthorized();
      req.user = user;
      next();
    },
    optionalAuth: async (req, _res, next) => {
      req.user = (await resolve(req.headers.authorization)) ?? undefined;
      next();
    },
  };
}
