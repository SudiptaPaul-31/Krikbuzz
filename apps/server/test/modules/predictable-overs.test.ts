import { describe, expect, it } from 'vitest';
import { predictableOvers } from '../../src/modules/matches/service.js';

describe('predictableOvers', () => {
  it('first innings: every later over, then over 0 of the chase', () => {
    expect(predictableOvers({ innings: 1, lastBallOver: 17 }, 20)).toEqual([
      { innings: 1, over: 18 },
      { innings: 1, over: 19 },
      { innings: 2, over: 0 },
    ]);
  });

  it('second innings: later overs only, none once the last over has started', () => {
    expect(predictableOvers({ innings: 2, lastBallOver: -1 }, 2)).toEqual([
      { innings: 2, over: 0 },
      { innings: 2, over: 1 },
    ]);
    expect(predictableOvers({ innings: 2, lastBallOver: 19 }, 20)).toEqual([]);
  });
});
