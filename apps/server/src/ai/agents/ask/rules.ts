// The rule-based planner Ask falls back to when Claude can't plan (AI off, breaker open, budget
// spent, timeout): AGENTS §5.4 "As built" and §12. It does what the planner prompt asks of Claude,
// with patterns instead of a model: refuse what the data can't answer, else pick the one or two
// tools the question needs. Every fact still comes from `runTool`, so the answer template and the
// verifier treat its results exactly like Claude's. A question it can't place returns null, and the
// route answers 503 rather than guessing.
import type { Innings } from '@krikbuzz/shared';
import type { ToolResult } from '../../facts.js';
import type { CannotAnswerReason } from '../../templates/refusal.js';
import { resolvePlayer, runTool, type ToolContext } from './tools.js';

export type RulePlan =
  { kind: 'refuse'; reason: CannotAnswerReason } | { kind: 'facts'; facts: ToolResult[] };

/** Questions the match data cannot answer, in the planner prompt's order. */
const REFUSALS: ReadonlyArray<[RegExp, CannotAnswerReason]> = [
  [
    /\b(who (will|is going to|'ll) win|will .+ win|going to win|predict|next (ball|over|wicket)|will (he|she|they) (score|take|get|make))\b/i,
    'future',
  ],
  [
    /\b(career|average|strike rate in (t20|odi|test)s?|record|all[- ]time|previous match|last season|ipl|world cup|series|in (19|20)\d\d)\b/i,
    'other_match',
  ],
  [
    /\b(weather|rain|pitch report|venue|stadium|ground|crowd|news|injur(y|ed)|ticket)\b/i,
    'not_in_data',
  ],
];

/** Innings the question names: "chase", "first innings", a team's name. Null when none. */
function inningsOf(ctx: ToolContext, q: string): Innings | null {
  if (/\b(chase|chasing|second innings|2nd innings|innings 2)\b/i.test(q)) return 2;
  if (/\b(first innings|1st innings|innings 1|batting first|set(ting)? the target)\b/i.test(q)) {
    return 1;
  }
  const s = ctx.data.snapshot;
  const named = (team: string) =>
    team
      .toLowerCase()
      .split(/\s+/)
      .some((word) => word.length > 2 && new RegExp(`\\b${word}\\b`, 'i').test(q));
  // The team batting now is in the current innings; the other one batted first, if anyone has.
  if (named(s.battingTeam)) return s.innings;
  if (named(s.bowlingTeam) && s.innings === 2) return 1;
  return null;
}

/** A player the question names, by the same rule as the tools: full name, or a unique part. */
function playerIn(ctx: ToolContext, q: string): string | null {
  const words = q.replace(/'s\b/gi, '').match(/[A-Za-z]+/g) ?? [];
  // Longest run of words first, so "Arjun Rao" wins over "Rao".
  for (let len = Math.min(3, words.length); len >= 1; len--) {
    for (let i = 0; i + len <= words.length; i++) {
      const typed = words.slice(i, i + len).join(' ');
      if (len === 1 && typed.length < 3) continue;
      const id = resolvePlayer(ctx.data.players, typed);
      if (id) return ctx.data.players.get(id) ?? null;
    }
  }
  return null;
}

/** Which tool calls the question needs, in order: [tool, input]. */
function calls(ctx: ToolContext, q: string): Array<[string, Record<string, unknown>]> {
  const inn = inningsOf(ctx, q);
  const player = playerIn(ctx, q);
  if (player) {
    const asBowler = /\b(bowl(ed|ing|er)?|wickets?|economy|spell|figures|overs?)\b/i.test(q);
    return [[asBowler ? 'get_bowler' : 'get_batter', { name: player }]];
  }
  const over = q.match(/\bover (\d{1,2})\b|\b(\d{1,2})(st|nd|rd|th) over\b/i);
  if (over) {
    const n = Number(over[1] ?? over[2]);
    return [['get_over', { innings: inn ?? ctx.data.snapshot.innings, over: n }]];
  }
  if (/\b(fall of wickets?|wickets? fell|when .*wicket)\b/i.test(q)) {
    return [['get_fall_of_wickets', { innings: inn ?? ctx.data.snapshot.innings }]];
  }
  if (/\b(required|need(ed|s)?|to win|asking rate)\b/i.test(q)) return [['get_required_rate', {}]];
  if (/\b(top|highest|leading|most runs|best bat)\w*\b.*\b(scor|bat|run)/i.test(q)) {
    return [['get_top_batters', { n: 3, innings: inn }]];
  }
  if (/\b(most wickets|best bowl|leading wicket|top bowl|wicket[- ]taker)/i.test(q)) {
    return [['get_top_bowlers', { n: 3 }]];
  }
  if (/\b(extras|wides|no[- ]balls|byes)\b/i.test(q)) return [['get_extras', { innings: inn }]];
  if (/\bpartnership\b/i.test(q)) return [['get_partnership', {}]];
  if (/\b(boundar(y|ies)|fours|sixes)\b/i.test(q)) return [['get_boundaries', { innings: inn }]];
  const last = q.match(/\blast (\d{1,2} )?(balls?|deliver(y|ies))\b/i);
  if (last) return [['get_last_balls', { n: last[1] ? Number(last[1]) : 1 }]];
  if (/\b(score|how many runs|total|run rate)\b/i.test(q)) return [['get_score', {}]];
  return [];
}

export function rulePlan(ctx: ToolContext, question: string): RulePlan | null {
  for (const [pattern, reason] of REFUSALS) {
    if (pattern.test(question)) return { kind: 'refuse', reason };
  }
  const facts: ToolResult[] = [];
  for (const [tool, input] of calls(ctx, question)) {
    const out = runTool(ctx, tool, input);
    if (out.kind === 'fact') facts.push(out.fact);
  }
  if (facts.length > 0) return { kind: 'facts', facts };
  return null;
}
