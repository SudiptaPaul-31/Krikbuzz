import type { Forecast } from '@krikbuzz/shared';
import { describe, expect, it } from 'vitest';
import { forecastLine, shares } from './forecast';

const f = (mum: number, kol: number, open = true): Forecast => ({
  game: 3,
  open,
  teams: [
    { team: { id: 'MUM', name: 'Mumbai', shortName: 'MUM' }, votes: mum },
    { team: { id: 'KOL', name: 'Kolkata', shortName: 'KOL' }, votes: kol },
  ],
  total: mum + kol,
  mine: null,
});

describe('fan forecast', () => {
  it('splits into whole percentages that total 100', () => {
    expect(shares(f(2, 1))).toEqual([67, 33]);
    expect(shares(f(1, 2))).toEqual([33, 67]);
    expect(shares(f(0, 0))).toEqual([0, 0]);
    expect(shares(f(5, 0))).toEqual([100, 0]);
  });

  it('says who the fans back, from the real counts', () => {
    expect(forecastLine(f(87, 53))).toBe('62% of 140 fans back MUM.');
    expect(forecastLine(f(0, 1))).toBe('1 fan backs KOL.');
    expect(forecastLine(f(4, 4))).toBe('8 fans split evenly.');
    expect(forecastLine(f(0, 0))).toBe('No votes yet. Be the first to call it.');
    expect(forecastLine(f(0, 0, false))).toBe('Nobody voted this game.');
  });
});
