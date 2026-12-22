import { describe, expect, it } from 'vitest';
import type { PredictionRow } from '../../src/modules/predictions/repo.js';
import { statusOf } from '../../src/modules/predictions/service.js';

const row = (p: Partial<PredictionRow>): PredictionRow => ({
  id: '01940f70-1b2c-7d4e-8f90-a1b2c3d4e5f6',
  userId: '01940f6e-0000-7000-8000-000000000000',
  matchId: 'demo',
  gameNo: 3,
  innings: 1,
  over: 5,
  bucket: '6-10',
  status: 'open',
  points: null,
  actualRuns: null,
  createdAt: new Date(0),
  resolvedAt: null,
  ...p,
});

describe('derived prediction status', () => {
  const at = { gameNo: 3, innings: 1, lastBallOver: 5 };
  it.each([
    [{}, 'locked'], // the over has a ball
    [{ over: 6 }, 'open'],
    [{ innings: 2, over: 0 }, 'open'], // next innings
    [{ gameNo: 2, over: 9 }, 'locked'], // an earlier game
    [{ status: 'scored', points: 10 }, 'scored'],
    [{ status: 'void' }, 'void'],
  ] as const)('%j → %s', (p, status) => {
    expect(statusOf(row(p as Partial<PredictionRow>), at)).toBe(status);
  });

  it('innings 1 rows are locked once innings 2 is on', () => {
    expect(statusOf(row({ over: 19 }), { gameNo: 3, innings: 2, lastBallOver: -1 })).toBe('locked');
  });
});
