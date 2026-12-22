import { describe, expect, it } from 'vitest';
import { ballAnnouncement, isHeadline, overEndAnnouncement } from './announcer';
import { ball } from './fixtures';

const four = ball(3, 2, { runsBat: 4 });
const single = ball(4, 2);
const out = ball(5, 2, {
  runsBat: 0,
  wicket: { kind: 'bowled', playerOut: { id: 'p1', name: 'Arjun Rao' }, fielder: null },
  score: { runs: 40, wickets: 3, overs: '2.5', runRate: 8, target: null },
});

describe('announcer', () => {
  it('reads wickets, fours and sixes by default and stays silent otherwise', () => {
    expect(isHeadline(four)).toBe(true);
    expect(isHeadline(out)).toBe(true);
    expect(isHeadline(single)).toBe(false);
    expect(ballAnnouncement(single, false)).toBeNull();
    expect(ballAnnouncement(four, false)).toMatch(/^2\.3\. Kabir Sen to Arjun Rao, four\.$/i);
  });

  it('gives a wicket its dismissal and the score', () => {
    const line = ballAnnouncement(out, false) ?? '';
    expect(line).toContain('Arjun Rao b Sen.');
    expect(line).toContain('40 for 3.');
  });

  it('reads every ball, with the score, when the setting is on', () => {
    expect(ballAnnouncement(single, true)).toBe('2.4. Kabir Sen to Arjun Rao, 1 run. 4 for 0.');
  });

  it('counts overs from 1 at the end of an over', () => {
    expect(overEndAnnouncement({ over: 4, runs: 1, score: { runs: 33, wickets: 1 } })).toBe(
      'End of over 5, 1 run. Score 33 for 1.',
    );
  });
});
