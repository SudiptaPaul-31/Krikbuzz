// JWT access tokens (API.md §2.4, AUTHENTICATION.md §5). HS256 only, 24 h, issuer and audience
// pinned. The `role` claim is informational: authorization reads the role from the database.
import type { Role } from '@krikbuzz/shared';
import jwt from 'jsonwebtoken';

export const TOKEN_ISSUER = 'krikbuzz';
export const TOKEN_AUDIENCE = 'krikbuzz-api';
const CLOCK_TOLERANCE_SECONDS = 30;

export interface Claims {
  sub: string;
  role: Role;
  ver: number;
  iat: number;
  exp: number;
}

export interface TokenSubject {
  id: string;
  role: Role;
  tokenVersion: number;
}

export interface Tokens {
  sign(user: TokenSubject): string;
  /** Claims, or null for anything invalid. Never throws. */
  verify(token: string): Claims | null;
}

export function createTokens(cfg: {
  secret: string;
  /** Still accepted (never used to sign) during a planned rotation (AUTHENTICATION.md §14). */
  previousSecret?: string | undefined;
  ttlSeconds: number;
}): Tokens {
  const secrets = [cfg.secret, cfg.previousSecret].filter((s): s is string => Boolean(s));

  return {
    sign(user) {
      return jwt.sign({ role: user.role, ver: user.tokenVersion }, cfg.secret, {
        algorithm: 'HS256',
        subject: user.id,
        issuer: TOKEN_ISSUER,
        audience: TOKEN_AUDIENCE,
        expiresIn: cfg.ttlSeconds,
      });
    },

    verify(token) {
      for (const secret of secrets) {
        let payload: string | jwt.JwtPayload;
        try {
          payload = jwt.verify(token, secret, {
            algorithms: ['HS256'],
            issuer: TOKEN_ISSUER,
            audience: TOKEN_AUDIENCE,
            clockTolerance: CLOCK_TOLERANCE_SECONDS,
          });
        } catch {
          continue;
        }
        if (
          typeof payload === 'string' ||
          typeof payload.sub !== 'string' ||
          typeof payload.ver !== 'number' ||
          !Number.isInteger(payload.ver) ||
          (payload.role !== 'fan' && payload.role !== 'admin') ||
          typeof payload.iat !== 'number' ||
          typeof payload.exp !== 'number'
        ) {
          return null;
        }
        return {
          sub: payload.sub,
          role: payload.role,
          ver: payload.ver,
          iat: payload.iat,
          exp: payload.exp,
        };
      }
      return null;
    },
  };
}
