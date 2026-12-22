// The eval suites' inputs built from the seed games (TESTING §5): the Ask snapshot, the 200
// commentary balls and the summary facts. Pure; no database.
import type { AskBall, AskData } from '../ai/agents/ask/repo.js';
import { ballFacts } from '../ai/agents/commentator.js';
import { inningsFacts } from '../ai/agents/summary/facts.js';
import type { InningsFacts } from '../ai/facts.js';
import { DEMO_MATCH, TEAMS } from '../db/seed-data.js';
import { playSeedGames, type SeedGames } from '../sim/seed-game.js';
import type { WireBall } from '@krikbuzz/shared';

export const EVAL = {
  GAMES: 5,
  /** Ask is asked as of this ball of game 1: 14 overs into the chase. */
  ASK_AS_OF_SEQ: 207,
  COMMENTARY_BALLS: 200,
} as const;

let cached: SeedGames | null = null;
export const seedGames = () => (cached ??= playSeedGames(EVAL.GAMES));

const askBall = (b: SeedGames['balls'][number]): AskBall => ({ ...b.ball, seq: b.seq });
const players = () => new Map(TEAMS.flatMap((t) => t.players.map((p) => [p.id, p.name] as const)));
const teams = () => new Map(TEAMS.map((t) => [t.id, t.name] as const));

/** The match as the Ask tools would read it at `asOfSeq`. */
export function askData(asOfSeq: number = EVAL.ASK_AS_OF_SEQ): AskData {
  const g = seedGames();
  const at = g.balls.find((b) => b.seq === asOfSeq)!;
  const s = at.state;
  const names = teams();
  return {
    snapshot: {
      matchId: DEMO_MATCH.id,
      game: at.ball.game,
      innings: s.innings,
      asOfSeq,
      runs: s.runs,
      wickets: s.wickets,
      legalBalls: s.legalBalls,
      target: s.target,
      oversPerInnings: s.oversPerInnings,
      strikerId: s.strikerId,
      nonStrikerId: s.nonStrikerId,
      battingTeam: names.get(s.battingTeam)!,
      bowlingTeam: names.get(s.bowlingTeam)!,
    },
    balls: g.balls.filter((b) => b.ball.game === at.ball.game && b.seq <= asOfSeq).map(askBall),
    players: players(),
  };
}

/** Kind of delivery, for spreading the commentary sample over every event type. */
const kindOf = (b: WireBall) => ballFacts(b).event;

/** 200 balls from the seed games, taken round-robin across event kinds so each kind appears. */
export function commentaryBalls(n: number = EVAL.COMMENTARY_BALLS): WireBall[] {
  const g = seedGames();
  const buckets = new Map<string, WireBall[]>();
  for (const b of g.balls) {
    const w = { ...g.wire(b), ts: 0 } as WireBall;
    const k = kindOf(w);
    buckets.set(k, [...(buckets.get(k) ?? []), w]);
  }
  const lists = [...buckets.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([, l]) => l);
  const out: WireBall[] = [];
  for (let i = 0; out.length < n; i++) {
    let took = false;
    for (const l of lists) {
      if (l[i] && out.length < n) {
        out.push(l[i]!);
        took = true;
      }
    }
    if (!took) break;
  }
  return out.sort((a, b) => a.seq - b.seq);
}

/** Facts packs for every innings of the seed games, keyed `g<game>i<innings>`. */
export function summaryFacts(): Array<{ id: string; facts: InningsFacts }> {
  const g = seedGames();
  const out: Array<{ id: string; facts: InningsFacts }> = [];
  for (let game = 1; game <= EVAL.GAMES; game++) {
    for (const innings of [1, 2] as const) {
      const balls = g.balls.filter((b) => b.ball.game === game && b.ball.innings === innings);
      out.push({
        id: `g${game}i${innings}`,
        facts: inningsFacts({
          game,
          innings,
          balls: balls.map(askBall),
          players: players(),
          teams: teams(),
        }),
      });
    }
  }
  return out;
}
