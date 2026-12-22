import { describe, expect, it } from 'vitest';
import {
  ballsLeft,
  inningsEndReason,
  isInningsComplete,
  oversDisplay,
  requiredRate,
  runRate,
  ScoringError,
  scoreOf,
  startInnings,
  targetFor,
} from '../../src/scoring/index.js';
import { chase, first, ORDER } from './fixtures.js';

describe('startInnings', () => {
  it('opens with batting positions 1 and 2, striker first, and an empty board', () => {
    const s = first();
    expect(s).toMatchObject({
      strikerId: 'b1',
      nonStrikerId: 'b2',
      nextBatterOrder: 3,
      runs: 0,
      wickets: 0,
      legalBalls: 0,
      lastBallOver: -1,
      bowlerId: null,
      lastOverBowlerId: null,
      target: null,
    });
    expect(scoreOf(s)).toEqual({ runs: 0, wickets: 0, overs: '0.0', runRate: 0, target: null });
  });

  it('copies the batting order, so a caller mutating its array cannot change the innings', () => {
    const order = [...ORDER];
    const s = startInnings({
      game: 1,
      innings: 1,
      battingTeam: 'A',
      bowlingTeam: 'B',
      battingOrder: order,
      oversPerInnings: 20,
    });
    order[0] = 'zz';
    expect(s.battingOrder[0]).toBe('b1');
  });

  const base = {
    game: 1,
    innings: 1 as const,
    battingTeam: 'A',
    bowlingTeam: 'B',
    battingOrder: ORDER,
    oversPerInnings: 20,
  };
  it.each([
    ['10 players', { battingOrder: ORDER.slice(0, 10) }, /11 different/],
    ['a repeated player', { battingOrder: [...ORDER.slice(0, 10), 'b1'] }, /11 different/],
    ['0 overs', { oversPerInnings: 0 }, /oversPerInnings/],
    ['fractional overs', { oversPerInnings: 2.5 }, /oversPerInnings/],
    ['a first-innings target', { target: 100 }, /target/],
    ['a chase without a target', { innings: 2 as const }, /target/],
    ['a zero target', { innings: 2 as const, target: 0 }, /positive/],
    ['a fractional target', { innings: 2 as const, target: 1.5 }, /positive/],
  ])('rejects %s', (_name, patch, message) => {
    expect(() => startInnings({ ...base, ...patch })).toThrow(ScoringError);
    expect(() => startInnings({ ...base, ...patch })).toThrow(message);
  });
});

describe('display and rates', () => {
  it.each([
    [0, '0.0'],
    [5, '0.5'],
    [6, '1.0'],
    [64, '10.4'],
    [120, '20.0'],
  ])('oversDisplay(%i) = %s', (legal, expected) => {
    expect(oversDisplay(legal)).toBe(expected);
  });

  it.each([
    [0, 0, 0],
    [4, 0, 0],
    [41, 22, 11.18],
    [1, 3, 2],
    [10, 7, 8.57],
    [7, 6, 7],
  ])('runRate(%i runs, %i legal) = %d', (runs, legal, expected) => {
    expect(runRate(runs, legal)).toBe(expected);
  });

  it('targetFor is one more than the first-innings total', () => {
    expect(targetFor(168)).toBe(169);
  });

  it('requiredRate is null in the first innings', () => {
    expect(requiredRate(first())).toBeNull();
  });

  it('requiredRate is runs needed per remaining over, 2 decimals', () => {
    const s = { ...chase(58), runs: 41, legalBalls: 22 };
    expect(ballsLeft(s)).toBe(98);
    expect(requiredRate(s)).toBe(1.04);
    expect(requiredRate(chase(169))).toBe(8.45);
  });

  it('requiredRate is null once the chase is over', () => {
    expect(requiredRate({ ...chase(58), runs: 58, legalBalls: 30 })).toBeNull();
    expect(requiredRate({ ...chase(58), runs: 40, legalBalls: 120 })).toBeNull();
  });
});

describe('inningsEndReason', () => {
  it.each([
    ['in progress', { runs: 10 }, null],
    ['all out', { wickets: 10 }, 'all_out'],
    ['overs used up', { legalBalls: 120 }, 'overs'],
  ])('first innings: %s', (_name, patch, reason) => {
    const s = { ...first(), ...patch };
    expect(inningsEndReason(s)).toBe(reason);
    expect(isInningsComplete(s)).toBe(reason !== null);
  });

  it('a reached target wins over all out and overs on the same ball', () => {
    expect(inningsEndReason({ ...chase(50), runs: 50, wickets: 10, legalBalls: 120 })).toBe(
      'target',
    );
    expect(inningsEndReason({ ...chase(50), runs: 49, legalBalls: 120 })).toBe('overs');
  });
});
