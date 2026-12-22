import { describe, expect, it } from 'vitest';
import { chipFor, dismissalLine, plainLine } from './delivery';
import { ball } from './fixtures';

const P = (id: string, name: string) => ({ id, name });

describe('delivery chips', () => {
  it.each([
    [{ runsBat: 0 }, '•', 'dot', 'Dot ball'],
    [{ runsBat: 2 }, '2', 'runs', '2 runs'],
    [{ runsBat: 4 }, '4', 'four', 'Four'],
    [{ runsBat: 6 }, '6', 'six', 'Six'],
    [{ runsBat: 0, isLegal: false, extras: { type: 'wide', runs: 1 } }, 'wd', 'extra', 'Wide'],
    [
      { runsBat: 0, isLegal: false, extras: { type: 'wide', runs: 5 } },
      'wd+4',
      'extra',
      'Wide, 5 runs',
    ],
    [
      { runsBat: 4, isLegal: false, extras: { type: 'no_ball', runs: 1 } },
      'nb+4',
      'extra',
      'No ball, 4 runs off the bat',
    ],
    [
      { runsBat: 0, isLegal: false, extras: { type: 'no_ball', runs: 1 } },
      'nb',
      'extra',
      'No ball',
    ],
    [{ runsBat: 0, extras: { type: 'bye', runs: 2 } }, '2b', 'extra', '2 byes'],
    [{ runsBat: 0, extras: { type: 'leg_bye', runs: 1 } }, '1lb', 'extra', '1 leg bye'],
  ] as const)('%j → %s', (extra, text, tone, label) => {
    expect(chipFor(ball(1, 0, extra as never))).toEqual({ text, tone, label });
  });

  it('a wicket is W, in words with how', () => {
    const b = ball(1, 0, {
      runsBat: 0,
      wicket: { kind: 'caught', playerOut: P('p1', 'Arjun Rao'), fielder: P('q1', 'Ravi Mehta') },
    });
    expect(chipFor(b)).toEqual({ text: 'W', tone: 'wicket', label: 'Wicket, caught' });
  });
});

describe('dismissal line', () => {
  const out = (kind: never, fielder: { id: string; name: string } | null) =>
    dismissalLine(ball(1, 0, { wicket: { kind, playerOut: P('p1', 'Arjun Rao'), fielder } }));

  it.each([
    ['bowled', null, 'Arjun Rao b Sen'],
    ['caught', P('q1', 'Ravi Mehta'), 'Arjun Rao c Mehta b Sen'],
    ['caught', P('q3', 'Kabir Sen'), 'Arjun Rao c & b Sen'],
    ['lbw', null, 'Arjun Rao lbw b Sen'],
    ['run_out', P('q1', 'Ravi Mehta'), 'Arjun Rao run out (Mehta)'],
    ['stumped', P('q9', 'Om Das'), 'Arjun Rao st Das b Sen'],
    ['hit_wicket', null, 'Arjun Rao hit wicket b Sen'],
  ] as const)('%s', (kind, fielder, line) => {
    expect(out(kind as never, fielder)).toBe(line);
  });

  it('no wicket → null; the plain line names bowler, batter and outcome', () => {
    expect(dismissalLine(ball(1))).toBeNull();
    expect(plainLine(ball(1, 0, { runsBat: 0 }))).toBe('Kabir Sen to Arjun Rao, no run.');
    expect(plainLine(ball(1, 0, { runsBat: 4 }))).toBe('Kabir Sen to Arjun Rao, four.');
  });
});
