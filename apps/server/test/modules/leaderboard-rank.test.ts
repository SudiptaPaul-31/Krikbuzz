import { describe, expect, it } from 'vitest';
import { rank } from '../../src/modules/leaderboard/service.js';

const at = (s: number) => new Date(1_766_000_000_000 + s * 1000);
const s = (userId: string, points: number, exact: number, first: number) => ({
  userId,
  name: userId,
  points,
  exact,
  near: 0,
  firstAt: at(first),
});

describe('leaderboard ranking', () => {
  it('points, then exact hits, then the earliest first prediction; full ties share a rank', () => {
    const ranked = rank([
      s('e', 10, 1, 5),
      s('a', 30, 2, 9),
      s('b', 30, 3, 9), // more exact hits than a
      s('c', 20, 1, 1), // earlier than d
      s('d', 20, 1, 2),
      s('f', 10, 1, 5), // full tie with e
      s('g', 3, 0, 0),
    ]);
    expect(ranked.map((r) => [r.userId, r.rank])).toEqual([
      ['b', 1],
      ['a', 2],
      ['c', 3],
      ['d', 4],
      ['e', 5],
      ['f', 5],
      ['g', 7],
    ]);
  });

  it('an empty board is empty', () => {
    expect(rank([])).toEqual([]);
  });
});
