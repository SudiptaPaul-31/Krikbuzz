// Matches and ball replay (API.md §4.3).
import { z } from 'zod';
import { QueryInt } from './common.js';

export const BALLS_LIMIT_DEFAULT = 1000;
export const BALLS_LIMIT_MAX = 5000;

/** `GET /api/matches/:id/balls?since&limit`: `since` defaults to 0, `limit` 1–5000 (default 1000). */
export const BallsQuery = z.object({
  since: QueryInt.optional().transform((v) => v ?? 0),
  limit: QueryInt.pipe(
    z
      .number()
      .min(1, 'Must be at least 1.')
      .max(BALLS_LIMIT_MAX, `Must be at most ${BALLS_LIMIT_MAX}.`),
  )
    .optional()
    .transform((v) => v ?? BALLS_LIMIT_DEFAULT),
});
export type BallsQuery = z.output<typeof BallsQuery>;

export const MatchStatus = z.enum(['scheduled', 'live', 'paused', 'completed']);
export type MatchStatus = z.infer<typeof MatchStatus>;
