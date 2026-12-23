// Scorebook notation for each way out (used by the scorecard, the feed and wicket pushes).
import { describe, expect, it } from 'vitest';
import { howOut } from '../../src/scoring/notation.js';

describe('howOut', () => {
  it.each([
    ['bowled', 'Kabir Sen', null, 'b Sen'],
    ['caught', 'Kabir Sen', 'Dev Mehta', 'c Mehta b Sen'],
    ['caught', 'Kabir Sen', 'Kabir Sen', 'c & b Sen'],
    ['caught', 'Kabir Sen', null, 'c & b Sen'],
    ['lbw', 'Kabir Sen', null, 'lbw b Sen'],
    ['run_out', 'Kabir Sen', 'Dev Mehta', 'run out (Mehta)'],
    ['run_out', 'Kabir Sen', null, 'run out'],
    ['stumped', 'Kabir Sen', 'Ravi Patil', 'st Patil b Sen'],
    ['stumped', 'Kabir Sen', null, 'st b Sen'],
    ['hit_wicket', 'Kabir Sen', null, 'hit wicket b Sen'],
  ] as const)('%s (bowler %s, fielder %s) → %s', (kind, bowler, fielder, expected) => {
    expect(howOut(kind, bowler, fielder)).toBe(expected);
  });

  it('uses the last word of a name, ignoring extra spaces', () => {
    expect(howOut('bowled', '  Kabir  Sen  ', null)).toBe('b Sen');
  });

  it('keeps a one-word name whole', () => {
    expect(howOut('caught', 'Sen', 'Mehta')).toBe('c Mehta b Sen');
  });
});
