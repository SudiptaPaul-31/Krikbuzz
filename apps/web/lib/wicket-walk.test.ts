import type { WireBall } from '@krikbuzz/shared';
import { describe, expect, it } from 'vitest';
import { isDuck } from './wicket-walk';

const ref = (id: string, name: string) => ({ id, name });
const wicketBall = (over: Partial<WireBall> = {}): WireBall =>
  ({
    type: 'ball',
    seq: 10,
    batter: ref('p1', 'Arjun Rao'),
    bowler: ref('b1', 'Kabir Sen'),
    runsBat: 0,
    wicket: { kind: 'bowled', playerOut: ref('p1', 'Arjun Rao'), fielder: null },
    ...over,
  }) as WireBall;

describe('wicket walk: is it a duck?', () => {
  it('out with 0 runs before and none off the ball is a duck', () => {
    expect(isDuck(wicketBall(), new Map([['p1', 0]]))).toBe(true);
  });

  it('any runs before the wicket is not a duck', () => {
    expect(isDuck(wicketBall(), new Map([['p1', 7]]))).toBe(false);
  });

  it('run out after taking a run off this ball is not a duck', () => {
    const ball = wicketBall({
      runsBat: 1,
      wicket: { kind: 'run_out', playerOut: ref('p1', 'Arjun Rao'), fielder: ref('f1', 'Dev') },
    });
    expect(isDuck(ball, new Map([['p1', 0]]))).toBe(false);
  });

  it('the non-striker run out for 0 is a duck, whatever the striker scored', () => {
    const ball = wicketBall({
      batter: ref('p2', 'Ravi Das'),
      runsBat: 1,
      wicket: { kind: 'run_out', playerOut: ref('p1', 'Arjun Rao'), fielder: null },
    });
    expect(
      isDuck(
        ball,
        new Map([
          ['p1', 0],
          ['p2', 30],
        ]),
      ),
    ).toBe(true);
  });

  it('a batter never seen at the crease is not called a duck', () => {
    expect(isDuck(wicketBall(), new Map())).toBe(false);
  });

  it('no wicket, no duck', () => {
    expect(isDuck(wicketBall({ wicket: null }), new Map([['p1', 0]]))).toBe(false);
  });
});
