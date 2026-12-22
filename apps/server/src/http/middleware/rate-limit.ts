// Rate-limit middleware (API.md §2.5): sets RateLimit-* on every response of a limited route and,
// on 429, Retry-After and details.retryAfter. The limiter itself (Redis + fallback) is injected.
import type { RateLimitRule } from '@krikbuzz/shared';
import type { Request, RequestHandler, Response } from 'express';
import { AppError } from '../errors.js';

/** Matches redis/rate-limit.ts's RateLimiter; declared here so http/ doesn't depend on redis/. */
export interface Limiter {
  consume(check: RateLimitRule & { key: string; countBlocked?: boolean | undefined }): Promise<{
    allowed: boolean;
    limit: number;
    remaining: number;
    resetMs: number;
  }>;
}

export interface RateLimitOptions {
  limiter: Limiter;
  rule: RateLimitRule;
  /** The full key (built with redis/keys.ts), or undefined to skip the check for this request. */
  key: (req: Request, res: Response) => string | undefined;
  countBlocked?: boolean | undefined;
}

const toSeconds = (ms: number) => Math.max(1, Math.ceil(ms / 1000));

export function rateLimit({ limiter, rule, key, countBlocked }: RateLimitOptions): RequestHandler {
  return async (req, res, next) => {
    const id = key(req, res);
    if (id === undefined) {
      next();
      return;
    }
    const decision = await limiter.consume({ ...rule, key: id, countBlocked });
    const reset = toSeconds(decision.resetMs);
    res.set({
      'RateLimit-Limit': String(decision.limit),
      'RateLimit-Remaining': String(decision.remaining),
      'RateLimit-Reset': String(reset),
    });
    if (!decision.allowed) {
      throw new AppError(
        'RATE_LIMITED',
        'Too many requests. Try again shortly.',
        { retryAfter: reset },
        { 'Retry-After': String(reset) },
      );
    }
    next();
  };
}

/** The client IP as Express resolved it with `trust proxy` (ARCHITECTURE.md §13.1). */
export const clientIp = (req: Request): string => req.ip ?? req.socket.remoteAddress ?? 'unknown';
