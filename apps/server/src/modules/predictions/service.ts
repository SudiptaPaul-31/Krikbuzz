// Over predictions (API §4.4, DATABASE §5.3). Scoring and voiding happen in the ball writer.
import {
  MY_PREDICTIONS_LIMIT,
  type Bucket,
  type CreatePredictionBody,
  type Innings,
  type Prediction,
  type PredictionStatus,
} from '@krikbuzz/shared';
import { uuidv7 } from 'uuidv7';
import { AppError } from '../../http/errors.js';
import type { MatchesService } from '../matches/service.js';
import type { Position, PredictionRow, PredictionsRepo } from './repo.js';

/** `open` in the database but its over has a delivery (or its innings or game is over) → `locked`. */
export function statusOf(row: PredictionRow, at: Position | null): PredictionStatus {
  if (row.status !== 'open') return row.status as PredictionStatus;
  if (!at) return 'open';
  const started =
    row.gameNo < at.gameNo ||
    (row.gameNo === at.gameNo &&
      (row.innings < at.innings || (row.innings === at.innings && row.over <= at.lastBallOver)));
  return started ? 'locked' : 'open';
}

export function toPrediction(row: PredictionRow, status: PredictionStatus): Prediction {
  return {
    id: row.id,
    matchId: row.matchId,
    game: row.gameNo,
    innings: row.innings as Innings,
    over: row.over,
    bucket: row.bucket as Bucket,
    status,
    points: row.points as Prediction['points'],
    actualRuns: row.actualRuns,
    createdAt: row.createdAt.toISOString(),
  };
}

const notFound = () => new AppError('MATCH_NOT_FOUND', 'No such match.');

export function createPredictionsService(deps: {
  repo: PredictionsRepo;
  matches: Pick<MatchesService, 'directory'>;
  newId?: () => string;
}) {
  const { repo } = deps;
  const newId = deps.newId ?? uuidv7;

  return {
    async create(userId: string, matchId: string, body: CreatePredictionBody): Promise<Prediction> {
      const dir = await deps.matches.directory(matchId);
      if (!dir) throw notFound();
      if (body.over >= dir.oversPerInnings) {
        throw new AppError('VALIDATION_FAILED', 'Over is out of range.', {
          fields: { over: `Must be less than ${dir.oversPerInnings}.` },
        });
      }
      const result = await repo.insertIfOpen({ id: newId(), userId, matchId, ...body });
      if (result.kind === 'created') return toPrediction(result.row, 'open');
      if (result.kind === 'locked') {
        throw new AppError(
          'OVER_LOCKED',
          `Predictions for over ${body.over + 1} of innings ${body.innings} are closed.`,
        );
      }
      const existing = await repo.findOne(userId, matchId, result.gameNo, body.innings, body.over);
      const at = await repo.position(matchId);
      throw new AppError('PREDICTION_EXISTS', 'You already predicted this over.', {
        prediction: existing ? toPrediction(existing, statusOf(existing, at)) : null,
      });
    },

    async mine(userId: string, matchId: string, scope: 'all' | 'game'): Promise<Prediction[]> {
      const at = await repo.position(matchId);
      if (!at) throw notFound();
      const rows = await repo.findMine(
        userId,
        matchId,
        scope === 'game' ? at.gameNo : null,
        MY_PREDICTIONS_LIMIT,
      );
      return rows.map((r) => toPrediction(r, statusOf(r, at)));
    },
  };
}

export type PredictionsService = ReturnType<typeof createPredictionsService>;
