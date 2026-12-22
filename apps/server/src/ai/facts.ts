// The facts each agent is given (AGENTS §5): the only source of numbers and names in its output.
// The verifier checks output against these, and the templates are built from them, so a template
// line can never say more than the model was allowed to.
import type { ExtraType, WicketKind } from '@krikbuzz/shared';

/** What the commentator sees for one delivery (AGENTS §5.1). */
export interface BallFacts {
  /** "16.3" */
  display: string;
  batter: string;
  bowler: string;
  runsBat: number;
  extras: ExtraType;
  extraRuns: number;
  wicket: { kind: WicketKind; playerOut: string; fielder: string | null } | null;
  /** "141/4" after this ball. */
  score: string;
  target: number | null;
  event: CommentaryEvent;
}

export type CommentaryEvent =
  | 'dot'
  | 'single'
  | 'two'
  | 'three'
  | 'four'
  | 'six'
  /** 5 or 7 off the bat (overthrows; only an admin-forced ball): a neutral line. */
  | 'runs'
  | 'wide'
  | 'no_ball'
  | 'bye'
  | 'leg_bye'
  | `wicket:${WicketKind}`;

/** The template key for a delivery: wickets first, then extras, then runs off the bat. */
export function commentaryEvent(b: {
  runsBat: number;
  extras: ExtraType;
  wicket: { kind: WicketKind } | null;
}): CommentaryEvent {
  if (b.wicket) return `wicket:${b.wicket.kind}`;
  if (b.extras !== 'none') return b.extras;
  if (b.runsBat === 6) return 'six';
  if (b.runsBat === 4) return 'four';
  if (b.runsBat > 3) return 'runs';
  return (['dot', 'single', 'two', 'three'] as const)[b.runsBat]!;
}

// ---------------------------------------------------------------------------
// Ask the match: one result shape per tool (AGENTS §5.4). Every result says where the match was
// (`asOfSeq`) and the overs at that moment, which is how answers start ("As of 14.3 overs, …").
// ---------------------------------------------------------------------------

interface AsOf {
  asOfSeq: number;
  /** Overs of the innings in play at asOfSeq, "14.3". */
  overs: string;
}

export interface BatterRow {
  name: string;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
}
export interface BowlerRow {
  name: string;
  overs: string;
  runs: number;
  wickets: number;
  economy: number;
}

export type ToolResult =
  | ({ tool: 'get_score' } & AsOf & {
        battingTeam: string;
        runs: number;
        wickets: number;
        runRate: number;
        target: number | null;
        requiredRate: number | null;
      })
  | ({ tool: 'get_top_batters' } & AsOf & { batters: BatterRow[] })
  | ({ tool: 'get_top_bowlers' } & AsOf & { bowlers: BowlerRow[] })
  | ({ tool: 'get_batter' } & AsOf & {
        batter: (BatterRow & { howOut: string | null }) | { name: string; didNotBat: true };
      })
  | ({ tool: 'get_bowler' } & AsOf & {
        bowler: BowlerRow & { wides: number; noBalls: number };
      })
  | ({ tool: 'get_over' } & AsOf & {
        innings: number;
        /** As fans count it: the first over is 1. */
        over: number;
        runs: number;
        wickets: number;
        extras: number;
        deliveries: string[];
      })
  | ({ tool: 'get_extras' } & AsOf & {
        wides: number;
        noBalls: number;
        byes: number;
        legByes: number;
        total: number;
      })
  | ({ tool: 'get_fall_of_wickets' } & AsOf & {
        innings: number;
        wickets: Array<{ score: string; over: string; batter: string }>;
      })
  | ({ tool: 'get_partnership' } & AsOf & { runs: number; balls: number; batters: string[] })
  | ({ tool: 'get_boundaries' } & AsOf & {
        fours: number;
        sixes: number;
        byBatter: Array<{ name: string; fours: number; sixes: number }>;
      })
  | ({ tool: 'get_required_rate' } & AsOf & {
        target: number;
        runsNeeded: number;
        ballsLeft: number;
        requiredRate: number;
      })
  | ({ tool: 'get_last_balls' } & AsOf & {
        balls: Array<{ display: string; outcome: string }>;
      });

export type ToolName = ToolResult['tool'];

/** The innings summary's facts pack, built in SQL at `innings_end` (AGENTS §5.5). */
export interface InningsFacts {
  innings: number;
  battingTeam: string;
  bowlingTeam: string;
  total: { runs: number; wickets: number; overs: string };
  topBatters: Array<{ name: string; runs: number; balls: number }>;
  topBowlers: Array<{ name: string; wickets: number; runs: number; overs: string }>;
  mostExpensiveOver: { over: number; runs: number; bowler: string } | null;
  fallOfWickets: Array<{ score: string; over: string; batter: string }>;
  fours: number;
  sixes: number;
  /** Second innings: what the chase needed. */
  target: number | null;
  /** Second innings: "Mumbai Mavericks won by 6 wickets". */
  result: string | null;
}
