// Both innings of the current game as scorecards, from the balls the browser has. The figures come
// from the shared scorer (`buildScorecard`), the same code the server and Ask use, so the page can
// never disagree with them; this file only adapts wire balls to it and attaches names.
import {
  buildScorecard,
  type BattingEntry,
  type BowlingEntry,
  type Extras,
  type FallOfWicket,
  type Innings,
  type MatchState,
  type PlayerRef,
  type Score,
  type ScoredBall,
  type TeamRef,
  type WireBall,
} from '@krikbuzz/shared';
import { howOut } from './delivery';

export interface BattingRow extends BattingEntry {
  name: string;
  /** `c Mehta b Sen`, or `not out`. */
  status: string;
  strikeRate: string;
}

export interface BowlingRow extends BowlingEntry {
  name: string;
}

export interface InningsCard {
  innings: Innings;
  team: TeamRef | null;
  score: Score | null;
  batting: BattingRow[];
  bowling: BowlingRow[];
  extras: Extras;
  fallOfWickets: Array<FallOfWicket & { name: string }>;
}

/**
 * The wire ball names the striker and bowler but not the non-striker, so a batter appears once
 * they face a ball (or are run out); the current non-striker is added from the live state.
 */
function toScored(b: WireBall): ScoredBall {
  return {
    game: b.game,
    innings: b.innings,
    battingTeam: '',
    over: b.over,
    ball: b.ball,
    legalInOver: 0,
    deliveryInOver: 0,
    display: b.display,
    strikerId: b.batter.id,
    nonStrikerId: b.batter.id,
    bowlerId: b.bowler.id,
    runsBat: b.runsBat,
    extras: b.extras,
    isLegal: b.isLegal,
    wicket: b.wicket
      ? {
          kind: b.wicket.kind,
          playerOutId: b.wicket.playerOut.id,
          fielderId: b.wicket.fielder?.id ?? null,
        }
      : null,
    score: b.score,
  };
}

export function inningsCards(balls: readonly WireBall[], state: MatchState | null): InningsCard[] {
  const game = state?.game ?? balls.at(-1)?.game;
  const inGame = balls.filter((b) => b.game === game);
  const names = new Map<string, string>();
  const remember = (p: PlayerRef | null | undefined) => {
    if (p) names.set(p.id, p.name);
  };
  for (const b of inGame) {
    remember(b.batter);
    remember(b.bowler);
    remember(b.wicket?.playerOut);
    remember(b.wicket?.fielder);
  }
  if (state) {
    remember(state.striker);
    remember(state.nonStriker);
    remember(state.bowler);
  }
  const name = (id: string) => names.get(id) ?? id;

  const cards: InningsCard[] = [];
  for (const innings of [1, 2] as const) {
    const ofInnings = inGame.filter((b) => b.innings === innings).sort((a, b) => a.seq - b.seq);
    if (ofInnings.length === 0 && state?.innings !== innings) continue;
    const card = buildScorecard(ofInnings.map(toScored));
    const live = state && state.innings === innings;
    if (live) {
      for (const p of [state.striker, state.nonStriker]) {
        if (!card.batting.some((r) => r.playerId === p.id)) {
          card.batting.push({ playerId: p.id, runs: 0, balls: 0, fours: 0, sixes: 0, out: null });
        }
      }
    }
    const team = state ? (innings === state.innings ? state.battingTeam : state.bowlingTeam) : null;
    cards.push({
      innings,
      team,
      score: card.score,
      batting: card.batting.map((r) => ({
        ...r,
        name: name(r.playerId),
        status: r.out
          ? howOut(
              r.out.kind,
              r.out.bowlerId ? name(r.out.bowlerId) : '',
              r.out.fielderId ? name(r.out.fielderId) : null,
            )
          : 'not out',
        strikeRate: r.balls > 0 ? ((100 * r.runs) / r.balls).toFixed(1) : '–',
      })),
      bowling: card.bowling.map((r) => ({ ...r, name: name(r.playerId) })),
      extras: card.extras,
      fallOfWickets: card.fallOfWickets.map((f) => ({ ...f, name: name(f.playerOutId) })),
    });
  }
  return cards;
}
