// buildScorecard: folds one innings' balls into the scorecard (FEATURES F2 step 5). Used by the
// server for the scorecard API and the summary facts, and by the browser offline, from the same
// balls, so both always agree.
import { CRICKET } from '../constants.js';
import type { WicketKind } from '../schemas/common.js';
import type { ScoredBall } from './apply-ball.js';
import { oversDisplay, runRate, type Score } from './state.js';

export interface BattingEntry {
  playerId: string;
  runs: number;
  /** Every delivery faced except wides (no-balls count). */
  balls: number;
  /** Runs off the bat of exactly 4 / 6; the ledger has no all-run flag, and the simulator only
   * produces 4 and 6 as boundaries. */
  fours: number;
  sixes: number;
  /** Null while not out. Bowler is null for run outs, which bowlers are not credited with. */
  out: { kind: WicketKind; bowlerId: string | null; fielderId: string | null } | null;
}

export interface BowlingEntry {
  playerId: string;
  legalBalls: number;
  overs: string;
  maidens: number;
  /** Runs off the bat, wides and no-balls; byes and leg byes are not the bowler's. */
  runs: number;
  /** Every dismissal except run outs. */
  wickets: number;
  economy: number;
  wides: number;
  noBalls: number;
}

export interface Extras {
  wides: number;
  noBalls: number;
  byes: number;
  legByes: number;
  total: number;
}

export interface FallOfWicket {
  /** 1 for the first wicket. */
  wicket: number;
  runs: number;
  overs: string;
  playerOutId: string;
}

export interface Scorecard {
  /** In order of appearance: openers first, then each new batter as they come in. */
  batting: BattingEntry[];
  /** In order of first over bowled. */
  bowling: BowlingEntry[];
  extras: Extras;
  fallOfWickets: FallOfWicket[];
  /** Scoreboard after the last ball, or null before the first. */
  score: Score | null;
}

/** Balls of a single innings, in `seq` order. */
export function buildScorecard(balls: readonly ScoredBall[]): Scorecard {
  const batting = new Map<string, BattingEntry>();
  const bowling = new Map<string, BowlingEntry>();
  /** Runs each bowler conceded in each over, to count maidens. */
  const overRuns = new Map<string, { bowlerId: string; runs: number; legal: number }>();
  const extras: Extras = { wides: 0, noBalls: 0, byes: 0, legByes: 0, total: 0 };
  const fallOfWickets: FallOfWicket[] = [];

  const batter = (playerId: string): BattingEntry => {
    let entry = batting.get(playerId);
    if (!entry) {
      entry = { playerId, runs: 0, balls: 0, fours: 0, sixes: 0, out: null };
      batting.set(playerId, entry);
    }
    return entry;
  };

  for (const b of balls) {
    const striker = batter(b.strikerId);
    batter(b.nonStrikerId);

    let bowler = bowling.get(b.bowlerId);
    if (!bowler) {
      bowler = {
        playerId: b.bowlerId,
        legalBalls: 0,
        overs: '0.0',
        maidens: 0,
        runs: 0,
        wickets: 0,
        economy: 0,
        wides: 0,
        noBalls: 0,
      };
      bowling.set(b.bowlerId, bowler);
    }

    const { type, runs } = b.extras;
    striker.runs += b.runsBat;
    if (type !== 'wide') striker.balls += 1;
    if (b.runsBat === 4) striker.fours += 1;
    if (b.runsBat === 6) striker.sixes += 1;

    let conceded = b.runsBat;
    if (type === 'wide') {
      extras.wides += runs;
      bowler.wides += runs;
      conceded += runs;
    } else if (type === 'no_ball') {
      extras.noBalls += runs;
      bowler.noBalls += runs;
      conceded += runs;
    } else if (type === 'bye') {
      extras.byes += runs;
    } else if (type === 'leg_bye') {
      extras.legByes += runs;
    }
    extras.total += runs;
    bowler.runs += conceded;
    if (b.isLegal) bowler.legalBalls += 1;

    const key = `${b.over}`;
    const over = overRuns.get(key) ?? { bowlerId: b.bowlerId, runs: 0, legal: 0 };
    over.runs += conceded;
    over.legal += b.isLegal ? 1 : 0;
    overRuns.set(key, over);

    if (b.wicket) {
      const credited = b.wicket.kind !== 'run_out';
      if (credited) bowler.wickets += 1;
      batter(b.wicket.playerOutId).out = {
        kind: b.wicket.kind,
        bowlerId: credited ? b.bowlerId : null,
        fielderId: b.wicket.fielderId,
      };
      fallOfWickets.push({
        wicket: b.score.wickets,
        runs: b.score.runs,
        overs: b.score.overs,
        playerOutId: b.wicket.playerOutId,
      });
    }
  }

  for (const over of overRuns.values()) {
    if (over.legal === CRICKET.BALLS_PER_OVER && over.runs === 0) {
      bowling.get(over.bowlerId)!.maidens += 1;
    }
  }
  for (const bowler of bowling.values()) {
    bowler.overs = oversDisplay(bowler.legalBalls);
    bowler.economy = runRate(bowler.runs, bowler.legalBalls);
  }

  return {
    batting: [...batting.values()],
    bowling: [...bowling.values()],
    extras,
    fallOfWickets,
    score: balls.length > 0 ? balls[balls.length - 1]!.score : null,
  };
}
