import { describe, expect, it } from 'vitest';
import {
  legalBalls,
  overSummaries,
  partnership,
  projectedTotal,
  recentOvers,
  type StatBall,
} from '../../src/scoring/index.js';

type D = { runs: number; legal?: boolean; out?: boolean };
const r = (runs: number): D => ({ runs });
const W = (runs = 1): D => ({ runs, legal: false }); // wide or no-ball: runs include the extra
const OUT: D = { runs: 0, out: true };
const six = (d: D) => Array.from({ length: 6 }, () => d);

/** Builds an innings' balls with the scoreboard after each, the way the engine stamps them. */
function innings(ds: D[]): StatBall[] {
  let runs = 0;
  let wickets = 0;
  let legal = 0;
  return ds.map((d) => {
    const over = Math.floor(legal / 6);
    runs += d.runs;
    if (d.out) wickets += 1;
    const isLegal = d.legal ?? true;
    if (isLegal) legal += 1;
    return { over, isLegal, wicket: d.out ? {} : null, score: { runs, wickets } };
  });
}

describe('innings stats', () => {
  it('sums each over from the scoreboard, extras included', () => {
    const b = innings([r(4), W(), r(0), W(2), r(1), r(0), r(0), r(0), ...six(r(0))]);
    expect(overSummaries(b)).toEqual([
      { over: 1, runs: 8, wickets: 0, total: 8, totalWickets: 0, complete: true },
      { over: 2, runs: 0, wickets: 0, total: 8, totalWickets: 0, complete: true },
    ]);
  });

  it('marks wickets and an over still in progress', () => {
    const b = innings([...six(r(1)), r(2), OUT, r(4)]);
    expect(overSummaries(b).at(-1)).toEqual({
      over: 2,
      runs: 6,
      wickets: 1,
      total: 12,
      totalWickets: 1,
      complete: false,
    });
  });

  it('counts the partnership from the last wicket, not that ball', () => {
    expect(partnership(innings([r(4), r(2), OUT, r(1), W(), r(6)]))).toEqual({
      runs: 8,
      balls: 2,
    });
    expect(partnership(innings([r(4), r(0)]))).toEqual({ runs: 4, balls: 2 });
    expect(partnership([])).toBeNull();
  });

  it('gives the last five overs, the one in progress counting', () => {
    const b = innings([
      ...six(r(1)), // over 1: 6, left out
      ...six(r(0)),
      ...six(r(0)),
      ...six(r(0)),
      ...six(r(0)),
      ...six(r(2)), // over 6: 12
      OUT, // over 7 in progress
    ]);
    expect(recentOvers(b, 5)).toEqual({ overs: 5, runs: 12, wickets: 1 });
    expect(recentOvers(innings([r(4)]), 5)).toEqual({ overs: 1, runs: 4, wickets: 0 });
    expect(recentOvers([], 5)).toBeNull();
  });

  it('projects the total at the current rate once an over is done', () => {
    expect(projectedTotal(10, 5, 20)).toBeNull();
    expect(projectedTotal(48, 36, 20)).toBe(160);
    expect(projectedTotal(50, 37, 20)).toBe(162);
    expect(legalBalls(innings([r(1), W(), W(), r(0)]))).toBe(2);
  });
});
