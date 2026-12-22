// The seed games (TESTING §5): the demo roster played in memory with a fixed PRNG seed through
// the real outcome model and scoring engine, so the same seed always gives the same balls. The AI
// evals and `pnpm seed:game` use it; it never touches the database.
import { applyBall, type EngineEvent, type InningsState, type ScoredBall } from '@krikbuzz/shared';
import { DEMO_MATCH, TEAMS } from '../db/seed-data.js';
import { toWireBall, type BallRow } from '../modules/balls/mapper.js';
import { nextDelivery, Rng } from './outcome-model.js';
import { createRoster, type Roster } from './roster.js';
import { playerRefs } from './events.js';

export const SEED_GAME = { SEED: 42, OVERS: 20 } as const;

export interface SeedBall {
  seq: number;
  ball: ScoredBall;
  events: EngineEvent[];
  /** The innings after this ball (for the innings' last ball, how it ended). */
  state: InningsState;
  /** The ball as a database row would hold it, for code that maps rows (`toWireBall`). */
  row: BallRow;
}

export interface SeedGames {
  roster: Roster;
  balls: SeedBall[];
  wire: (b: SeedBall) => ReturnType<typeof toWireBall>;
}

export function seedRoster(): Roster {
  return createRoster(TEAMS);
}

/** Plays `games` complete games from seed `seed`; game n+1 starts with the side that chased. */
export function playSeedGames(games = 1, seed: number = SEED_GAME.SEED): SeedGames {
  const roster = seedRoster();
  const rng = new Rng(seed);
  const out: SeedBall[] = [];
  let state = roster.startInnings({
    game: 1,
    innings: 1,
    battingTeam: DEMO_MATCH.firstBatting.id,
    oversPerInnings: SEED_GAME.OVERS,
  });
  for (let seq = 1; ; seq++) {
    const delivery = nextDelivery(state, rng, roster);
    const res = applyBall(state, delivery, roster.bowlerFor(state));
    const b = res.ball;
    out.push({
      seq,
      ball: b,
      events: res.events,
      state: res.state,
      row: {
        matchId: DEMO_MATCH.id,
        seq,
        gameNo: b.game,
        innings: b.innings,
        over: b.over,
        legalInOver: b.legalInOver,
        deliveryInOver: b.deliveryInOver,
        battingTeamId: b.battingTeam,
        strikerId: b.strikerId,
        nonStrikerId: b.nonStrikerId,
        bowlerId: b.bowlerId,
        runsBat: b.runsBat,
        extraType: b.extras.type,
        extraRuns: b.extras.runs,
        isLegal: b.isLegal,
        totalRuns: b.runsBat + b.extras.runs,
        wicketKind: b.wicket?.kind ?? null,
        playerOutId: b.wicket?.playerOutId ?? null,
        fielderId: b.wicket?.fielderId ?? null,
        score: b.score,
        commentary: null,
        commentarySource: null,
        createdAt: new Date(0),
      },
    });
    const end = res.events.find((e) => e.type === 'innings_end');
    if (!end) {
      state = res.state;
    } else if (end.target != null) {
      state = roster.startInnings({
        game: b.game,
        innings: 2,
        battingTeam: res.state.bowlingTeam,
        oversPerInnings: SEED_GAME.OVERS,
        target: end.target,
      });
    } else if (b.game === games) {
      break;
    } else {
      state = roster.startInnings({
        game: b.game + 1,
        innings: 1,
        battingTeam: res.state.battingTeam,
        oversPerInnings: SEED_GAME.OVERS,
      });
    }
  }
  const refs = playerRefs(roster);
  return { roster, balls: out, wire: (b) => toWireBall(b.row, refs) };
}
