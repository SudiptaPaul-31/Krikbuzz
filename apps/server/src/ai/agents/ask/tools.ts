// The planner's tools (AGENTS §5.4): 12 read-only lookups and `cannot_answer`. Each has a strict
// JSON schema for Claude and a zod schema that re-validates the input; each runner reads only the
// request's snapshot (repo.ts) and computes with the shared scoring code, so the numbers match the
// scorecard fans see and cricket rules live in one place (AGENTS B2.4).
import {
  buildScorecard,
  oversDisplay,
  requiredRate,
  runRate,
  type BattingEntry,
  type BowlingEntry,
  type Innings,
  type Scorecard,
} from '@krikbuzz/shared';
import { z } from 'zod';
import type { ToolName, ToolResult } from '../../facts.js';
import type { Tool } from '../../llm.js';
import type { CannotAnswerReason } from '../../templates/refusal.js';
import type { AskBall, AskData } from './repo.js';

export type LookupName = ToolName;
export type ToolOutcome =
  | { kind: 'fact'; fact: ToolResult }
  | { kind: 'error'; error: string }
  | { kind: 'cannot_answer'; reason: CannotAnswerReason };

// --- Input schemas -----------------------------------------------------------------------------

const InningsOrAll = z.union([z.literal(1), z.literal(2)]).nullable();
const OneInnings = z.union([z.literal(1), z.literal(2)]);
const Name = z.string().min(1).max(60);

const INPUTS = {
  get_score: z.object({}).strict(),
  get_top_batters: z.object({ n: z.number().int().min(1).max(5), innings: InningsOrAll }).strict(),
  get_top_bowlers: z.object({ n: z.number().int().min(1).max(5) }).strict(),
  get_batter: z.object({ name: Name }).strict(),
  get_bowler: z.object({ name: Name }).strict(),
  get_over: z.object({ innings: OneInnings, over: z.number().int().min(1).max(50) }).strict(),
  get_extras: z.object({ innings: InningsOrAll }).strict(),
  get_fall_of_wickets: z.object({ innings: OneInnings }).strict(),
  get_partnership: z.object({}).strict(),
  get_boundaries: z.object({ innings: InningsOrAll }).strict(),
  get_required_rate: z.object({}).strict(),
  get_last_balls: z.object({ n: z.number().int().min(1).max(12) }).strict(),
  cannot_answer: z
    .object({ reason: z.enum(['not_in_data', 'future', 'other_match', 'off_topic']) })
    .strict(),
} as const;

export type AnyToolName = keyof typeof INPUTS;

// --- Definitions sent to Claude (strict: every property required, nullable when optional) -----

const inningsOrAll = {
  type: ['integer', 'null'],
  enum: [1, 2, null],
  description: 'Innings 1 or 2 of the current game, or null for both.',
};
const oneInnings = {
  type: 'integer',
  enum: [1, 2],
  description: 'Innings 1 or 2 of the current game.',
};
const count = (max: number, what: string) => ({
  type: 'integer',
  minimum: 1,
  maximum: max,
  description: `How many ${what}, 1 to ${max}.`,
});
const playerName = { type: 'string', description: "The player's name as the fan wrote it." };

function tool(
  name: AnyToolName,
  description: string,
  properties: Record<string, unknown> = {},
): Tool {
  return {
    name,
    description,
    strict: true,
    input_schema: {
      type: 'object',
      properties,
      required: Object.keys(properties),
      additionalProperties: false,
    },
  } as Tool;
}

export const TOOL_DEFINITIONS: readonly Tool[] = [
  tool(
    'get_score',
    'The live score now: batting team, runs, wickets, overs, run rate, and the target and required rate in a chase.',
  ),
  tool('get_top_batters', 'Top run scorers in the current game, optionally for one innings.', {
    n: count(5, 'batters'),
    innings: inningsOrAll,
  }),
  tool('get_top_bowlers', 'Leading bowlers in the current game by wickets, then fewest runs.', {
    n: count(5, 'bowlers'),
  }),
  tool(
    'get_batter',
    "One batter's innings: runs, balls, fours, sixes and how they were out, or that they have not batted.",
    {
      name: playerName,
    },
  ),
  tool('get_bowler', "One bowler's figures: overs, runs, wickets, economy, wides and no-balls.", {
    name: playerName,
  }),
  tool(
    'get_over',
    'One over: runs, wickets, extras and each delivery. Overs are numbered from 1 as fans count them.',
    {
      innings: oneInnings,
      over: {
        type: 'integer',
        minimum: 1,
        maximum: 50,
        description: 'The over number, counting from 1.',
      },
    },
  ),
  tool('get_extras', 'Extras conceded: wides, no-balls, byes, leg byes and the total.', {
    innings: inningsOrAll,
  }),
  tool(
    'get_fall_of_wickets',
    'The score and over at each wicket of one innings, and who was out.',
    {
      innings: oneInnings,
    },
  ),
  tool('get_partnership', 'The current partnership: runs, balls and the two batters.'),
  tool('get_boundaries', 'Fours and sixes, in total and by batter.', { innings: inningsOrAll }),
  tool(
    'get_required_rate',
    'In a chase: the target, runs needed, balls left and the required rate.',
  ),
  tool('get_last_balls', 'The most recent deliveries, newest first, with what happened on each.', {
    n: count(12, 'deliveries'),
  }),
  tool(
    'cannot_answer',
    "Use when the question needs anything this match's ball-by-ball data cannot provide. Ends planning.",
    {
      reason: {
        type: 'string',
        enum: ['not_in_data', 'future', 'other_match', 'off_topic'],
        description:
          'not_in_data: career, records, venue, weather or other facts not recorded; future: what will happen or who will win; other_match: another match or series; off_topic: not about cricket.',
      },
    },
  ),
];

// --- Running a tool ----------------------------------------------------------------------------

/** What one request's tools read, built once from the snapshot. */
export interface ToolContext {
  data: AskData;
  cards: Record<Innings, Scorecard>;
  overs: string;
}

export function toolContext(data: AskData): ToolContext {
  const of = (innings: Innings) => data.balls.filter((b) => b.innings === innings);
  return {
    data,
    cards: { 1: buildScorecard(of(1)), 2: buildScorecard(of(2)) },
    overs: oversDisplay(data.snapshot.legalBalls),
  };
}

const NO_SUCH_PLAYER = 'no such player in this match';

/**
 * A fan's spelling of a player: the full name, or a first or last name that only one player has,
 * case-insensitively. Anything else is unknown rather than a guess.
 */
export function resolvePlayer(players: ReadonlyMap<string, string>, typed: string): string | null {
  const want = typed.trim().toLowerCase().replace(/\s+/g, ' ');
  for (const [id, name] of players) if (name.toLowerCase() === want) return id;
  const parts = [...players].filter(([, name]) => name.toLowerCase().split(' ').includes(want));
  return parts.length === 1 ? parts[0]![0] : null;
}

const innings = (sel: 1 | 2 | null): Innings[] => (sel === null ? [1, 2] : [sel]);
const name = (ctx: ToolContext, id: string | null) =>
  id ? (ctx.data.players.get(id) ?? id) : 'unknown';

function howOut(ctx: ToolContext, e: BattingEntry): string | null {
  if (!e.out) return null;
  const by = (id: string | null) => name(ctx, id);
  switch (e.out.kind) {
    case 'caught':
      return `caught by ${by(e.out.fielderId)} off ${by(e.out.bowlerId)}`;
    case 'bowled':
      return `bowled by ${by(e.out.bowlerId)}`;
    case 'lbw':
      return `lbw to ${by(e.out.bowlerId)}`;
    case 'stumped':
      return `stumped off ${by(e.out.bowlerId)}`;
    case 'hit_wicket':
      return `hit wicket off ${by(e.out.bowlerId)}`;
    case 'run_out':
      return 'run out';
  }
}

function outcome(b: AskBall): string {
  if (b.wicket) return `wicket (${b.wicket.kind.replace('_', ' ')})`;
  const extra = b.extras.type;
  if (extra === 'wide') return b.extras.runs === 1 ? 'wide' : `${b.extras.runs} wides`;
  if (extra === 'no_ball') return b.runsBat > 0 ? `no-ball, ${b.runsBat} off the bat` : 'no-ball';
  if (extra === 'bye' || extra === 'leg_bye') {
    return `${b.extras.runs} ${extra === 'bye' ? 'bye' : 'leg bye'}${b.extras.runs === 1 ? '' : 's'}`;
  }
  if (b.runsBat === 0) return 'dot';
  if (b.runsBat === 4) return 'four';
  if (b.runsBat === 6) return 'six';
  return `${b.runsBat} run${b.runsBat === 1 ? '' : 's'}`;
}

const batterRow = (ctx: ToolContext, e: BattingEntry) => ({
  name: name(ctx, e.playerId),
  runs: e.runs,
  balls: e.balls,
  fours: e.fours,
  sixes: e.sixes,
});
const bowlerRow = (ctx: ToolContext, e: BowlingEntry) => ({
  name: name(ctx, e.playerId),
  overs: e.overs,
  runs: e.runs,
  wickets: e.wickets,
  economy: e.economy,
});

/** Runs a tool call. Bad input or an unknown player is an error result, never a guess. */
export function runTool(ctx: ToolContext, toolName: string, input: unknown): ToolOutcome {
  const schema = INPUTS[toolName as AnyToolName];
  if (!schema) return { kind: 'error', error: `unknown tool ${toolName}` };
  const parsed = schema.safeParse(input ?? {});
  if (!parsed.success) return { kind: 'error', error: 'invalid input' };
  const s = ctx.data.snapshot;
  const asOf = { asOfSeq: s.asOfSeq, overs: ctx.overs };
  const fact = (f: ToolResult): ToolOutcome => ({ kind: 'fact', fact: f });
  const args: unknown = parsed.data;

  switch (toolName as AnyToolName) {
    case 'cannot_answer':
      return { kind: 'cannot_answer', reason: (args as { reason: CannotAnswerReason }).reason };
    case 'get_score':
      return fact({
        tool: 'get_score',
        ...asOf,
        battingTeam: s.battingTeam,
        runs: s.runs,
        wickets: s.wickets,
        runRate: runRate(s.runs, s.legalBalls),
        target: s.target,
        requiredRate: requiredRate(s),
      });
    case 'get_top_batters': {
      const { n, innings: sel } = args as { n: number; innings: 1 | 2 | null };
      const rows = innings(sel)
        .flatMap((i) => ctx.cards[i].batting)
        .filter((e) => e.balls > 0 || e.out !== null)
        .sort((a, b) => b.runs - a.runs || a.balls - b.balls)
        .slice(0, n);
      return fact({
        tool: 'get_top_batters',
        ...asOf,
        batters: rows.map((e) => batterRow(ctx, e)),
      });
    }
    case 'get_top_bowlers': {
      const { n } = args as { n: number };
      const rows = [...ctx.cards[1].bowling, ...ctx.cards[2].bowling]
        .sort((a, b) => b.wickets - a.wickets || a.runs - b.runs)
        .slice(0, n);
      return fact({
        tool: 'get_top_bowlers',
        ...asOf,
        bowlers: rows.map((e) => bowlerRow(ctx, e)),
      });
    }
    case 'get_batter': {
      const id = resolvePlayer(ctx.data.players, (args as { name: string }).name);
      if (!id) return { kind: 'error', error: NO_SUCH_PLAYER };
      const e = [...ctx.cards[1].batting, ...ctx.cards[2].batting].find((b) => b.playerId === id);
      if (!e)
        return fact({
          tool: 'get_batter',
          ...asOf,
          batter: { name: name(ctx, id), didNotBat: true },
        });
      return fact({
        tool: 'get_batter',
        ...asOf,
        batter: { ...batterRow(ctx, e), howOut: howOut(ctx, e) },
      });
    }
    case 'get_bowler': {
      const id = resolvePlayer(ctx.data.players, (args as { name: string }).name);
      if (!id) return { kind: 'error', error: NO_SUCH_PLAYER };
      const e = [...ctx.cards[1].bowling, ...ctx.cards[2].bowling].find((b) => b.playerId === id);
      const row = e
        ? { ...bowlerRow(ctx, e), wides: e.wides, noBalls: e.noBalls }
        : {
            name: name(ctx, id),
            overs: '0.0',
            runs: 0,
            wickets: 0,
            economy: 0,
            wides: 0,
            noBalls: 0,
          };
      return fact({ tool: 'get_bowler', ...asOf, bowler: row });
    }
    case 'get_over': {
      const { innings: i, over } = args as { innings: Innings; over: number };
      const balls = ctx.data.balls.filter((b) => b.innings === i && b.over === over - 1);
      if (balls.length === 0)
        return { kind: 'error', error: 'that over has not been bowled in this game' };
      return fact({
        tool: 'get_over',
        ...asOf,
        innings: i,
        over,
        runs: balls.reduce((r, b) => r + b.runsBat + b.extras.runs, 0),
        wickets: balls.filter((b) => b.wicket).length,
        extras: balls.reduce((r, b) => r + b.extras.runs, 0),
        deliveries: balls.map(outcome),
      });
    }
    case 'get_extras': {
      const sel = innings((args as { innings: 1 | 2 | null }).innings).map(
        (i) => ctx.cards[i].extras,
      );
      const sum = (k: 'wides' | 'noBalls' | 'byes' | 'legByes' | 'total') =>
        sel.reduce((r, e) => r + e[k], 0);
      return fact({
        tool: 'get_extras',
        ...asOf,
        wides: sum('wides'),
        noBalls: sum('noBalls'),
        byes: sum('byes'),
        legByes: sum('legByes'),
        total: sum('total'),
      });
    }
    case 'get_fall_of_wickets': {
      const i = (args as { innings: Innings }).innings;
      return fact({
        tool: 'get_fall_of_wickets',
        ...asOf,
        innings: i,
        wickets: ctx.cards[i].fallOfWickets.map((w) => ({
          score: `${w.runs}/${w.wicket}`,
          over: w.overs,
          batter: name(ctx, w.playerOutId),
        })),
      });
    }
    case 'get_partnership': {
      const now = ctx.data.balls.filter((b) => b.innings === s.innings);
      const lastWicket = now.findLastIndex((b) => b.wicket !== null);
      const since = now.slice(lastWicket + 1);
      return fact({
        tool: 'get_partnership',
        ...asOf,
        runs: since.reduce((r, b) => r + b.runsBat + b.extras.runs, 0),
        balls: since.filter((b) => b.isLegal).length,
        batters: [name(ctx, s.strikerId), name(ctx, s.nonStrikerId)],
      });
    }
    case 'get_boundaries': {
      const entries = innings((args as { innings: 1 | 2 | null }).innings).flatMap(
        (i) => ctx.cards[i].batting,
      );
      return fact({
        tool: 'get_boundaries',
        ...asOf,
        fours: entries.reduce((r, e) => r + e.fours, 0),
        sixes: entries.reduce((r, e) => r + e.sixes, 0),
        byBatter: entries
          .filter((e) => e.fours + e.sixes > 0)
          .map((e) => ({ name: name(ctx, e.playerId), fours: e.fours, sixes: e.sixes })),
      });
    }
    case 'get_required_rate': {
      const rate = requiredRate(s);
      if (s.target === null || rate === null)
        return { kind: 'error', error: 'no chase in progress' };
      return fact({
        tool: 'get_required_rate',
        ...asOf,
        target: s.target,
        runsNeeded: Math.max(0, s.target - s.runs),
        ballsLeft: Math.max(0, s.oversPerInnings * 6 - s.legalBalls),
        requiredRate: rate,
      });
    }
    case 'get_last_balls': {
      const { n } = args as { n: number };
      return fact({
        tool: 'get_last_balls',
        ...asOf,
        balls: ctx.data.balls
          .slice(-n)
          .reverse()
          .map((b) => ({ display: b.display, outcome: outcome(b) })),
      });
    }
  }
}
