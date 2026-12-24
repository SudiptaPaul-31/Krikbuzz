// Template fallbacks (AGENTS §5, PRD §11a): every one is built from the same facts the model gets,
// so every one must pass the verifier the model's output has to pass.
import { WicketKind } from '@krikbuzz/shared';
import { describe, expect, it } from 'vitest';
import {
  commentaryEvent,
  type BallFacts,
  type InningsFacts,
  type ToolResult,
} from '../../src/ai/facts.js';
import { answerTemplate } from '../../src/ai/templates/answers.js';
import { COMMENTARY_TEMPLATES, commentaryTemplate } from '../../src/ai/templates/commentary.js';
import { refusalFor, REFUSAL } from '../../src/ai/templates/refusal.js';
import { summaryTemplate } from '../../src/ai/templates/summary.js';
import { verify } from '../../src/ai/verifier.js';

const base = {
  display: '16.3',
  batter: 'Arjun Rao',
  bowler: 'Kabir Sen',
  score: '141/4',
  target: null,
};

function ballFor(event: string): BallFacts {
  const f = { ...base, runsBat: 0, extras: 'none', extraRuns: 0, wicket: null } as Omit<
    BallFacts,
    'event'
  >;
  const runs: Record<string, number> = { single: 1, two: 2, three: 3, four: 4, runs: 5, six: 6 };
  if (event in runs) f.runsBat = runs[event]!;
  if (['wide', 'no_ball', 'bye', 'leg_bye'].includes(event)) {
    f.extras = event as BallFacts['extras'];
    f.extraRuns = 1;
  }
  if (event.startsWith('wicket:')) {
    const kind = event.slice(7) as WicketKind;
    f.wicket = {
      kind,
      playerOut: 'Arjun Rao',
      fielder: ['caught', 'run_out', 'stumped'].includes(kind) ? 'Dev Malhotra' : null,
    };
  }
  return { ...f, event: commentaryEvent(f) };
}

describe('commentary templates', () => {
  const events = Object.keys(COMMENTARY_TEMPLATES);

  it('cover every event, 40+ variants in all', () => {
    expect(events).toEqual(
      expect.arrayContaining([
        'dot',
        'single',
        'two',
        'three',
        'four',
        'six',
        'wide',
        'no_ball',
        'bye',
        'leg_bye',
        ...WicketKind.options.map((k) => `wicket:${k}`),
      ]),
    );
    const total = Object.values(COMMENTARY_TEMPLATES).reduce((n, l) => n + l.length, 0);
    expect(total).toBeGreaterThanOrEqual(40);
  });

  it.each(events)('%s: every variant passes the verifier (≤ 20 words, one line)', (event) => {
    const facts = ballFor(event);
    expect(facts.event).toBe(event);
    COMMENTARY_TEMPLATES[facts.event].forEach((line, i) => {
      const text = line(facts);
      expect({ i, text, result: verify(text, facts, { maxWords: 20, singleLine: true }) }).toEqual({
        i,
        text,
        result: { ok: true },
      });
    });
  });

  it('the same ball always gets the same line', () => {
    const f = ballFor('four');
    expect(commentaryTemplate(f, 1842)).toBe(commentaryTemplate(f, 1842));
  });

  it('no line repeats within an over, for any common event in any over', () => {
    for (const event of ['dot', 'single', 'two', 'four', 'six'] as const) {
      expect(COMMENTARY_TEMPLATES[event].length).toBeGreaterThanOrEqual(6);
      for (let over = 0; over < 20; over += 1) {
        const lines = [1, 2, 3, 4, 5, 6].map((ball) =>
          commentaryTemplate({ ...ballFor(event), display: `${over}.${ball}` }, over * 6 + ball),
        );
        expect({ event, over, distinct: new Set(lines).size }).toEqual({
          event,
          over,
          distinct: 6,
        });
      }
    }
  });

  it('two wides at the same display read differently', () => {
    const f = { ...ballFor('wide'), display: '8.2' };
    expect(commentaryTemplate(f, 50)).not.toBe(commentaryTemplate(f, 51));
  });

  it('the event key: wicket beats extras beats runs', () => {
    expect(commentaryEvent({ runsBat: 0, extras: 'wide', wicket: { kind: 'stumped' } })).toBe(
      'wicket:stumped',
    );
    expect(commentaryEvent({ runsBat: 4, extras: 'no_ball', wicket: null })).toBe('no_ball');
    expect(commentaryEvent({ runsBat: 5, extras: 'none', wicket: null })).toBe('runs');
    expect(commentaryEvent({ runsBat: 7, extras: 'none', wicket: null })).toBe('runs');
    expect(commentaryEvent({ runsBat: 6, extras: 'none', wicket: null })).toBe('six');
  });
});

const asOf = { asOfSeq: 1842, overs: '14.3' };
const TOOL_RESULTS: ToolResult[] = [
  {
    tool: 'get_score',
    ...asOf,
    battingTeam: 'Mumbai Mavericks',
    runs: 141,
    wickets: 4,
    runRate: 9.72,
    target: 180,
    requiredRate: 11.14,
  },
  {
    tool: 'get_top_batters',
    ...asOf,
    batters: [
      { name: 'Arjun Rao', runs: 54, balls: 32, fours: 5, sixes: 2 },
      { name: 'Rohan Mitra', runs: 31, balls: 25, fours: 3, sixes: 1 },
    ],
  },
  {
    tool: 'get_top_bowlers',
    ...asOf,
    bowlers: [{ name: 'Kabir Sen', overs: '3.3', runs: 28, wickets: 2, economy: 8 }],
  },
  {
    tool: 'get_batter',
    ...asOf,
    batter: { name: 'Arjun Rao', runs: 54, balls: 32, fours: 5, sixes: 2, howOut: null },
  },
  {
    tool: 'get_batter',
    ...asOf,
    batter: {
      name: 'Rohan Mitra',
      runs: 31,
      balls: 25,
      fours: 3,
      sixes: 1,
      howOut: 'c Malhotra b Sen',
    },
  },
  { tool: 'get_batter', ...asOf, batter: { name: 'Dev Malhotra', didNotBat: true } },
  {
    tool: 'get_bowler',
    ...asOf,
    bowler: {
      name: 'Kabir Sen',
      overs: '3.3',
      runs: 28,
      wickets: 2,
      economy: 8,
      wides: 1,
      noBalls: 0,
    },
  },
  {
    tool: 'get_over',
    ...asOf,
    innings: 2,
    over: 12,
    runs: 14,
    wickets: 1,
    extras: 1,
    deliveries: ['1', '4', 'W', '1wd', '6', '2', '0'],
  },
  { tool: 'get_extras', ...asOf, wides: 6, noBalls: 1, byes: 2, legByes: 3, total: 12 },
  {
    tool: 'get_fall_of_wickets',
    ...asOf,
    innings: 2,
    wickets: [{ score: '23/1', over: '3.2', batter: 'Rohan Mitra' }],
  },
  { tool: 'get_fall_of_wickets', ...asOf, innings: 1, wickets: [] },
  { tool: 'get_partnership', ...asOf, runs: 47, balls: 29, batters: ['Arjun Rao', 'Dev Malhotra'] },
  {
    tool: 'get_boundaries',
    ...asOf,
    fours: 14,
    sixes: 6,
    byBatter: [{ name: 'Arjun Rao', fours: 5, sixes: 2 }],
  },
  {
    tool: 'get_required_rate',
    ...asOf,
    target: 180,
    runsNeeded: 39,
    ballsLeft: 33,
    requiredRate: 7.09,
  },
  {
    tool: 'get_last_balls',
    ...asOf,
    balls: [
      { display: '14.2', outcome: 'four' },
      { display: '14.3', outcome: 'dot' },
    ],
  },
];

describe('answer templates', () => {
  it.each(TOOL_RESULTS.map((r, i) => [r.tool, i] as const))(
    '%s (#%i): starts "As of", passes the verifier',
    (_tool, i) => {
      const r = TOOL_RESULTS[i]!;
      const answer = answerTemplate([r])!;
      expect(answer.startsWith('As of 14.3 overs, ')).toBe(true);
      expect({ answer, result: verify(answer, [r]) }).toEqual({ answer, result: { ok: true } });
    },
  );

  it('two results make one answer; none makes no answer', () => {
    const two = answerTemplate([TOOL_RESULTS[0]!, TOOL_RESULTS[13]!])!;
    expect(two).toContain('; ');
    expect(verify(two, TOOL_RESULTS.slice(0, 14)).ok).toBe(true);
    expect(answerTemplate([])).toBeNull();
  });
});

describe('summary template', () => {
  const first: InningsFacts = {
    innings: 1,
    battingTeam: 'Mumbai Mavericks',
    bowlingTeam: 'Kolkata Comets',
    total: { runs: 179, wickets: 6, overs: '20' },
    topBatters: [
      { name: 'Arjun Rao', runs: 64, balls: 41 },
      { name: 'Rohan Mitra', runs: 38, balls: 27 },
    ],
    topBowlers: [{ name: 'Kabir Sen', wickets: 3, runs: 31, overs: '4' }],
    mostExpensiveOver: { over: 18, runs: 21, bowler: 'Dev Malhotra' },
    fallOfWickets: [{ score: '23/1', over: '3.2', batter: 'Rohan Mitra' }],
    fours: 16,
    sixes: 7,
    target: null,
    result: null,
  };
  const second: InningsFacts = {
    ...first,
    innings: 2,
    battingTeam: 'Kolkata Comets',
    bowlingTeam: 'Mumbai Mavericks',
    total: { runs: 150, wickets: 10, overs: '18.4' },
    topBowlers: [{ name: 'Ishan Bose', wickets: 0, runs: 40, overs: '4' }],
    mostExpensiveOver: null,
    topBatters: [],
    target: 180,
    result: 'Mumbai Mavericks won by 29 runs',
  };

  it.each([
    ['first innings', first],
    ['second innings, sparse facts', second],
  ])('%s: passes the verifier with exactly 3 distinct highlights', (_name, facts) => {
    const s = summaryTemplate(facts);
    expect(s.highlights).toHaveLength(3);
    expect(new Set(s.highlights).size).toBe(3);
    expect(s.summary.length).toBeLessThanOrEqual(600);
    for (const text of [s.summary, ...s.highlights]) {
      expect(text.length).toBeLessThanOrEqual(600);
      expect({ text, result: verify(text, facts) }).toEqual({ text, result: { ok: true } });
    }
    for (const h of s.highlights) expect(h.length).toBeLessThanOrEqual(140);
  });
});

describe('refusals', () => {
  it('not_in_data is the documented refusal; the rest carry no facts', () => {
    expect(refusalFor('not_in_data')).toBe(REFUSAL);
    for (const r of ['future', 'other_match', 'off_topic'] as const) {
      expect(refusalFor(r)).not.toMatch(/\d/);
    }
  });
});
