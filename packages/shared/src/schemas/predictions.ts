// Over predictions (API.md §3.6, §4.4; PRD §9).
import { z } from 'zod';
import { Bucket, Innings, OverNumber } from './common.js';

/** `POST /api/matches/:id/predictions`. The over's upper bound is the match's, checked by the service. */
export const CreatePredictionBody = z.object({
  innings: Innings,
  over: OverNumber,
  bucket: Bucket,
});
export type CreatePredictionBody = z.infer<typeof CreatePredictionBody>;

/** `GET /api/matches/:id/predictions/me?scope=all|game` (default `all`). */
export const MyPredictionsQuery = z.object({
  scope: z
    .enum(['all', 'game'])
    .optional()
    .transform((v) => v ?? 'all'),
});
export type MyPredictionsQuery = z.output<typeof MyPredictionsQuery>;

export const PredictionStatus = z.enum(['open', 'locked', 'scored', 'void']);
export type PredictionStatus = z.infer<typeof PredictionStatus>;

export const Prediction = z.strictObject({
  id: z.uuid(),
  matchId: z.string(),
  game: z.number().int().min(1),
  innings: Innings,
  over: OverNumber,
  bucket: Bucket,
  status: PredictionStatus,
  points: z.union([z.literal(0), z.literal(3), z.literal(10)]).nullable(),
  actualRuns: z.number().int().min(0).nullable(),
  createdAt: z.iso.datetime(),
});
export type Prediction = z.infer<typeof Prediction>;

/** `GET /api/matches/:id/leaderboard?scope=all|game` (default `all`). */
export const LeaderboardQuery = MyPredictionsQuery;
export type LeaderboardQuery = MyPredictionsQuery;

/** Rows in the leaderboard response and broadcast. */
export const LEADERBOARD_SIZE = 20;

/** Most rows `GET …/predictions/me` returns, newest first. */
export const MY_PREDICTIONS_LIMIT = 100;
