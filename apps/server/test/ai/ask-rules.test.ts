// The rule-based Ask planner (src/ai/agents/ask/rules.ts) on the in-memory eval game: it refuses
// what the data can't answer, never refuses ordinary match questions, and picks the tool a
// question names. Pure: no database, no Claude.
import { describe, expect, it } from 'vitest';
import { rulePlan } from '../../src/ai/agents/ask/rules.js';
import { toolContext } from '../../src/ai/agents/ask/tools.js';
import { answerTemplate } from '../../src/ai/templates/answers.js';
import { verify } from '../../src/ai/verifier.js';
import { askData } from '../../src/eval/seed-data.js';

const ctx = toolContext(askData());
const tools = (q: string) => {
  const p = rulePlan(ctx, q);
  return p?.kind === 'facts' ? p.facts.map((f) => f.tool) : p?.kind;
};

describe('rule-based Ask planner', () => {
  it.each([
    ['Who will win?', 'future'],
    ['Will Mumbai win this?', 'future'],
    ["What is Arjun Rao's career average?", 'other_match'],
    ['Who won the IPL in 2024?', 'other_match'],
    ["What's the weather in Kolkata?", 'not_in_data'],
    ['How big is the stadium?', 'not_in_data'],
  ])('refuses %j (%s)', (q, reason) => {
    expect(rulePlan(ctx, q)).toEqual({ kind: 'refuse', reason });
  });

  it.each([
    ['How many runs do Mumbai need to win?', 'get_required_rate'],
    ["What's the required run rate?", 'get_required_rate'],
    ["What's the score?", 'get_score'],
    ['Who is the top scorer?', 'get_top_batters'],
    ['Who has taken the most wickets?', 'get_top_bowlers'],
    ['How many runs came in over 5 of the chase?', 'get_over'],
    ['What was the score when the third wicket fell in the first innings?', 'get_fall_of_wickets'],
    ['How has Nikhil Sarkar bowled?', 'get_bowler'],
    ['How many runs did Rohan Mitra score?', 'get_batter'],
    ['How many fours did Kolkata hit in their innings?', 'get_boundaries'],
    ['What happened on the last ball?', 'get_last_balls'],
    ['What is the current partnership?', 'get_partnership'],
    ['How many wides so far?', 'get_extras'],
  ])('answers %j with %s', (q, tool) => {
    expect(tools(q)).toEqual([tool]);
  });

  it('reads the innings from "chase" or a team name', () => {
    const chase = rulePlan(ctx, 'How many runs came in over 5 of the chase?');
    expect(chase?.kind === 'facts' && chase.facts[0]).toMatchObject({ innings: 2, over: 5 });
    const team = rulePlan(ctx, 'How many fours did Kolkata hit in their innings?');
    const firstInningsFours = ctx.cards[1].batting.reduce((r, e) => r + e.fours, 0);
    expect(team?.kind === 'facts' && team.facts[0]).toMatchObject({ fours: firstInningsFours });
  });

  it('gives up on a question it cannot place, rather than guess', () => {
    expect(rulePlan(ctx, 'How did the middle overs go compared to the start?')).toBeNull();
    expect(rulePlan(ctx, 'Tell me something interesting')).toBeNull();
  });

  it('every answer it leads to passes the verifier', () => {
    for (const q of [
      'How has Nikhil Sarkar bowled?',
      'How many runs did Rohan Mitra score?',
      'How many runs came in over 5 of the chase?',
      'What was the score when the third wicket fell in the first innings?',
    ]) {
      const p = rulePlan(ctx, q);
      if (p?.kind !== 'facts') throw new Error(`no facts for ${q}`);
      const text = answerTemplate(p.facts)!;
      expect(verify(text, p.facts).ok, text).toBe(true);
    }
  });
});
