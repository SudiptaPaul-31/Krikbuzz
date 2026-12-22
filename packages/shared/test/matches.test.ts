import { describe, expect, it } from 'vitest';
import { BALLS_LIMIT_DEFAULT, BallsQuery } from '../src/schemas/matches.js';

describe('BallsQuery', () => {
  it('defaults since to 0 and limit to 1000', () => {
    expect(BallsQuery.parse({})).toEqual({ since: 0, limit: BALLS_LIMIT_DEFAULT });
  });

  it('reads whole numbers from strings', () => {
    expect(BallsQuery.parse({ since: '1840', limit: '5000' })).toEqual({
      since: 1840,
      limit: 5000,
    });
    expect(BallsQuery.parse({ since: '0', limit: '1' })).toEqual({ since: 0, limit: 1 });
  });

  it.each([
    [{ since: '-1' }],
    [{ since: 'abc' }],
    [{ since: '1.5' }],
    [{ since: '' }],
    [{ since: '1e3' }],
    [{ since: ['1', '2'] }],
    [{ limit: '0' }],
    [{ limit: '5001' }],
    [{ limit: 'ten' }],
  ])('rejects %j', (query) => {
    expect(BallsQuery.safeParse(query).success).toBe(false);
  });
});
