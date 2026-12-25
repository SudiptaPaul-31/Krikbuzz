// The fan forecast and earlier games' results (API.md §4.12, §4.13).
import { z } from 'zod';

/** `POST /api/matches/:id/forecast`: the team the fan backs to win this game. */
export const ForecastBody = z.strictObject({ teamId: z.string().min(1).max(16) });
export type ForecastBody = z.infer<typeof ForecastBody>;

/** `GET /api/matches/:id/results?limit=` (default 5, at most 10). */
export const ResultsQuery = z.object({
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(10)
    .optional()
    .transform((v) => v ?? 5),
});
export type ResultsQuery = z.output<typeof ResultsQuery>;
