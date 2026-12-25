// Live innings stats (DESIGN.md Key stats and Graphs): per-over runs for the Manhattan and worm
// charts, the current partnership, the last few overs and the projected total. Pure folds over
// one innings' balls in seq order, so the browser and the server can never disagree. Runs come
// from the scoreboard after each ball, never re-added from the ball's parts.
import { CRICKET } from '../constants.js';

/** The fields these folds read: both wire balls and scored balls have them. */
export interface StatBall {
  /** 0-based. */
  over: number;
  isLegal: boolean;
  wicket: unknown;
  score: { runs: number; wickets: number };
}

export interface OverSummary {
  /** 1-based, as fans count. */
  over: number;
  runs: number;
  wickets: number;
  /** Innings total and wickets at the end of this over. */
  total: number;
  totalWickets: number;
  /** All six legal balls bowled. */
  complete: boolean;
}

/** One entry per over that has at least one delivery, in order. */
export function overSummaries(balls: readonly StatBall[]): OverSummary[] {
  const out: OverSummary[] = [];
  let before = 0;
  let legal = 0;
  for (const b of balls) {
    let cur = out.at(-1);
    if (!cur || cur.over !== b.over + 1) {
      before = cur?.total ?? 0;
      legal = 0;
      cur = { over: b.over + 1, runs: 0, wickets: 0, total: 0, totalWickets: 0, complete: false };
      out.push(cur);
    }
    if (b.isLegal) legal += 1;
    if (b.wicket) cur.wickets += 1;
    cur.total = b.score.runs;
    cur.totalWickets = b.score.wickets;
    cur.runs = b.score.runs - before;
    cur.complete = legal >= CRICKET.BALLS_PER_OVER;
  }
  return out;
}

export interface Partnership {
  runs: number;
  /** Legal balls since the last wicket. */
  balls: number;
}

/** The current partnership: everything since the last wicket (that ball's runs are not in it). */
export function partnership(balls: readonly StatBall[]): Partnership | null {
  const last = balls.at(-1);
  if (!last) return null;
  let i = balls.length - 1;
  while (i >= 0 && !balls[i]!.wicket) i -= 1;
  const from = i >= 0 ? balls[i]!.score.runs : 0;
  let legal = 0;
  for (let j = i + 1; j < balls.length; j += 1) if (balls[j]!.isLegal) legal += 1;
  return { runs: last.score.runs - from, balls: legal };
}

export interface RecentOvers {
  /** How many overs the figures cover (fewer early in the innings). */
  overs: number;
  runs: number;
  wickets: number;
}

/** Runs and wickets in the last `n` overs, the over in progress counting as one. */
export function recentOvers(balls: readonly StatBall[], n = 5): RecentOvers | null {
  const last = balls.at(-1);
  if (!last) return null;
  const firstOver = Math.max(0, last.over - n + 1);
  let start = { runs: 0, wickets: 0 };
  for (const b of balls) {
    if (b.over >= firstOver) break;
    start = b.score;
  }
  return {
    overs: last.over - firstOver + 1,
    runs: last.score.runs - start.runs,
    wickets: last.score.wickets - start.wickets,
  };
}

/** Legal balls bowled in the innings so far. */
export function legalBalls(balls: readonly StatBall[]): number {
  let n = 0;
  for (const b of balls) if (b.isLegal) n += 1;
  return n;
}

/**
 * The first-innings total if the current run rate holds for every remaining ball, rounded to
 * the nearest run. Null before the first full over, when one ball would swing it wildly.
 */
export function projectedTotal(
  runs: number,
  legal: number,
  oversPerInnings: number = CRICKET.DEFAULT_OVERS_PER_INNINGS,
): number | null {
  if (legal < CRICKET.BALLS_PER_OVER) return null;
  return Math.round((runs / legal) * oversPerInnings * CRICKET.BALLS_PER_OVER);
}
