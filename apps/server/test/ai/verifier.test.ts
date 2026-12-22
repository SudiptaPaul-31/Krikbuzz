// The grounding verifier (AGENTS §6, FEATURES F10): every number and name in AI output must come
// from the facts the model was given.
import { describe, expect, it } from 'vitest';
import { verify } from '../../src/ai/verifier.js';

const ball = {
  display: '16.3',
  batter: 'Arjun Rao',
  bowler: 'Kabir Sen',
  runsBat: 4,
  extras: 'none',
  score: '141/4',
  target: null,
  event: 'four',
};

describe('verifier', () => {
  it.each([
    'Rao drives Sen through the covers for four.',
    'Four! Arjun Rao finds the gap, 141/4 now.',
    "Sen strays and Rao's flick races away for four.",
    'Lovely shot from Rao off Kabir Sen at 16.3.',
    'Over 16 continues, Rao takes 4.',
  ])('accepts a grounded line: %s', (line) => {
    expect(verify(line, ball)).toEqual({ ok: true });
  });

  it('numbers: 9.50 matches 9.5, 141 and 4 come from 141/4, 16 and 3 from 16.3', () => {
    const facts = { economy: 9.5, score: '141/4', overs: '16.3' };
    expect(verify('As of 16.3 overs, economy 9.50 at 141 for 4.', facts)).toEqual({ ok: true });
    expect(verify('As of 16 overs and 3 balls, 141/4.', facts)).toEqual({ ok: true });
  });

  it.each([
    ['an unsupported score', 'The score is 500/0.', ['500', '0']],
    ['an invented player', 'Virat Kohli hits four.', ['Virat', 'Kohli']],
    ['an ordinal', 'Rao hits his 17th four.', ['17th']],
    ['a number word', 'Rao has hit twenty fours.', ['twenty']],
    ['a milestone word', 'A century for Rao.', ['century']],
    ['a rounded decimal', 'Rao at a run rate of 8.6.', ['8.6']],
    ['a percentage', 'Rao scores 40% of the runs.', ['40%']],
    ['an invented venue', 'Rao hits four at Wankhede.', ['Wankhede']],
  ])('rejects %s', (_name, line, offending) => {
    expect(verify(line, ball)).toEqual({ ok: false, offending });
  });

  it('a rounded value never matches the exact one, nor the reverse', () => {
    expect(verify('Economy 6.55.', { economy: 6.6 }).ok).toBe(false);
    expect(verify('Economy 6.6.', { economy: 6.55 }).ok).toBe(false);
  });

  it('a common word is fine starting a sentence, not as a mid-sentence capital', () => {
    expect(verify('Huge hit from Rao.', ball).ok).toBe(true);
    expect(verify('Rao hits a Huge four.', ball)).toEqual({ ok: false, offending: ['Huge'] });
  });

  it('commentary limits: word count, one line, no emoji', () => {
    const long = Array.from({ length: 21 }, () => 'Rao').join(' ');
    expect(verify(long, ball, { maxWords: 20 })).toEqual({ ok: false, offending: ['(21 words)'] });
    expect(verify('Four!\nRao again.', ball, { singleLine: true })).toEqual({
      ok: false,
      offending: ['(newline)'],
    });
    expect(verify('Four for Rao 🔥', ball, { singleLine: true })).toEqual({
      ok: false,
      offending: ['(emoji)'],
    });
  });

  it('reads names out of nested facts', () => {
    const facts = { batters: [{ name: 'Rohan Mitra', runs: 54 }], team: 'Mumbai Mavericks' };
    expect(
      verify('As of 9.2 overs, Mitra has 54 for Mumbai Mavericks.', { ...facts, overs: '9.2' }),
    ).toEqual({ ok: true });
  });
});

describe('verifier: number words in the facts', () => {
  it('an outcome stored as "four" supports "four" and "4"', () => {
    const facts = { balls: [{ display: '14.2', outcome: 'four' }] };
    expect(verify('The 14.2 ball went for four.', facts).ok).toBe(true);
    expect(verify('That was 4 at 14.2.', facts).ok).toBe(true);
    expect(verify('That was six at 14.2.', facts)).toEqual({ ok: false, offending: ['six'] });
  });
});
