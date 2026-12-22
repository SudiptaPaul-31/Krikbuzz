import { describe, expect, it } from 'vitest';
import { bucketOf, bucketRank, pointsFor } from '../src/index.js';

describe('bucketOf', () => {
  it.each([
    [0, '0-5'],
    [5, '0-5'],
    [6, '6-10'],
    [10, '6-10'],
    [11, '11+'],
    [24, '11+'],
  ])('%d runs → %s', (runs, bucket) => {
    expect(bucketOf(runs)).toBe(bucket);
  });

  it.each([-1, 1.5, Number.NaN])('rejects %d', (runs) => {
    expect(() => bucketOf(runs)).toThrow(RangeError);
  });
});

describe('pointsFor', () => {
  it('10 exact, 3 adjacent, 0 two apart', () => {
    expect(pointsFor('6-10', '6-10')).toBe(10);
    expect(pointsFor('0-5', '6-10')).toBe(3);
    expect(pointsFor('11+', '6-10')).toBe(3);
    expect(pointsFor('0-5', '11+')).toBe(0);
    expect(pointsFor('11+', '0-5')).toBe(0);
  });

  it('ranks are 0, 1, 2', () => {
    expect(['0-5', '6-10', '11+'].map((b) => bucketRank(b as '0-5'))).toEqual([0, 1, 2]);
  });
});
