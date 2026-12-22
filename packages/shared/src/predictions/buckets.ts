// Prediction buckets and points (PRD §9). The same logic exists in SQL (`bucket_for`,
// `bucket_rank`, `bucket_points`, DATABASE.md §4.1); a server test checks they agree for 0–36 runs.
import { PREDICTION_POINTS } from '../constants.js';
import type { Bucket } from '../schemas/common.js';

const ORDER: readonly Bucket[] = ['0-5', '6-10', '11+'];

/** The bucket an over's run total falls in. */
export function bucketOf(runs: number): Bucket {
  if (!Number.isInteger(runs) || runs < 0) throw new RangeError(`Invalid runs: ${runs}`);
  if (runs <= 5) return '0-5';
  if (runs <= 10) return '6-10';
  return '11+';
}

/** 0, 1 or 2: the bucket's position, so adjacent buckets differ by 1. */
export function bucketRank(bucket: Bucket): number {
  return ORDER.indexOf(bucket);
}

/** 10 for the exact bucket, 3 for an adjacent one, 0 otherwise. */
export function pointsFor(predicted: Bucket, actual: Bucket): number {
  switch (Math.abs(bucketRank(predicted) - bucketRank(actual))) {
    case 0:
      return PREDICTION_POINTS.EXACT;
    case 1:
      return PREDICTION_POINTS.ADJACENT;
    default:
      return PREDICTION_POINTS.MISS;
  }
}
