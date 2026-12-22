// applyBall: one delivery in, the next state, the ball as the ledger stores it, and the events it
// caused (PRD §8, ARCHITECTURE §8.1, FEATURES F2). Pure and deterministic; invalid input throws
// ScoringError instead of producing a scoreboard that breaks the rules.
import { CRICKET } from '../constants.js';
import type { ExtraType, Innings, WicketKind } from '../schemas/common.js';
import {
  inningsEndReason,
  ScoringError,
  scoreOf,
  targetFor,
  type Delivery,
  type InningsEndReason,
  type InningsState,
  type Score,
} from './state.js';

/** The ball as the ledger stores it (DATABASE §4 `balls`), by player id. */
export interface ScoredBall {
  game: number;
  innings: Innings;
  battingTeam: string;
  /** 0-based over this delivery belongs to. */
  over: number;
  /** API `ball`: legal balls in the over including this one; for a wide or no-ball, legal + 1. */
  ball: number;
  /** Legal balls in the over including this one, 0–6 (DATABASE `legal_in_over`). */
  legalInOver: number;
  /** Every delivery in the over including extras, 1-based (DATABASE `delivery_in_over`). */
  deliveryInOver: number;
  /** `"{over}.{ball}"`. */
  display: string;
  /** The batter on strike for this delivery. */
  strikerId: string;
  nonStrikerId: string;
  bowlerId: string;
  runsBat: number;
  extras: { type: ExtraType; runs: number };
  isLegal: boolean;
  wicket: { kind: WicketKind; playerOutId: string; fielderId: string | null } | null;
  /** Scoreboard after this ball. */
  score: Score;
}

export interface GameResult {
  /** Winning team id, or null for a tie. */
  winner: string | null;
  /** `runs` when the side batting first wins, `wickets` when the chase succeeds. */
  margin: { runs: number } | { wickets: number } | null;
}

export type EngineEvent =
  /** After the 6th legal ball. `runs` counts every extra, as predictions do (PRD §9). */
  | { type: 'over_end'; over: number; runs: number; wickets: number; score: Score }
  /** `target` is the chase target for innings 2, or null after the second innings. */
  | {
      type: 'innings_end';
      innings: Innings;
      reason: InningsEndReason;
      score: Score;
      target: number | null;
    }
  | { type: 'game_end'; result: GameResult };

export interface ApplyBallResult {
  state: InningsState;
  ball: ScoredBall;
  events: EngineEvent[];
}

const isInt = (n: number, min: number, max: number) => Number.isInteger(n) && n >= min && n <= max;

/** Dismissals that can only happen to the striker. Run out can happen to either batter. */
const STRIKER_ONLY: ReadonlySet<WicketKind> = new Set([
  'bowled',
  'caught',
  'lbw',
  'stumped',
  'hit_wicket',
]);

/** Dismissals possible on each kind of delivery (Laws 21–22, 24; DATABASE balls checks). */
const WICKETS_ON: Readonly<Record<ExtraType, ReadonlySet<WicketKind>>> = {
  none: new Set(['bowled', 'caught', 'lbw', 'run_out', 'stumped', 'hit_wicket']),
  wide: new Set(['run_out', 'stumped', 'hit_wicket']),
  no_ball: new Set(['run_out']),
  bye: new Set(['run_out']),
  leg_bye: new Set(['run_out']),
};

function validate(state: InningsState, d: Delivery, bowlerId: string): void {
  const reason = inningsEndReason(state);
  if (reason) throw new ScoringError(`The innings is over (${reason}); start the next one.`);

  const { type, runs } = d.extra;
  if (!isInt(d.runsBat, 0, CRICKET.MAX_RUNS_BAT)) {
    throw new ScoringError(`runsBat must be 0–${CRICKET.MAX_RUNS_BAT}.`);
  }
  if (!isInt(runs, 0, CRICKET.MAX_RUNS_BAT)) {
    throw new ScoringError(`extra.runs must be 0–${CRICKET.MAX_RUNS_BAT}.`);
  }
  if (type === 'none' && runs !== 0) throw new ScoringError('No extra means extra.runs = 0.');
  if (type !== 'none' && runs < 1) throw new ScoringError(`A ${type} is worth at least 1.`);
  if ((type === 'wide' || type === 'bye' || type === 'leg_bye') && d.runsBat !== 0) {
    throw new ScoringError(`No runs off the bat on a ${type}.`);
  }

  if (!bowlerId) throw new ScoringError('A delivery needs a bowler.');
  const newOver = state.overDeliveries === 0;
  if (newOver && bowlerId === state.lastOverBowlerId) {
    throw new ScoringError('The same bowler cannot bowl two overs in a row.');
  }
  if (!newOver && bowlerId !== state.bowlerId) {
    throw new ScoringError('The bowler cannot change in the middle of an over.');
  }

  const w = d.wicket;
  if (!w) return;
  if (!WICKETS_ON[type].has(w.kind)) {
    throw new ScoringError(`A batter cannot be out ${w.kind} on a ${type} delivery.`);
  }
  const outIsStriker = w.playerOutId === state.strikerId;
  if (!outIsStriker && w.playerOutId !== state.nonStrikerId) {
    throw new ScoringError('The player out must be one of the two batters.');
  }
  if (STRIKER_ONLY.has(w.kind) && !outIsStriker) {
    throw new ScoringError(`Only the striker can be out ${w.kind}.`);
  }
  // Caught, bowled, lbw and hit wicket end the delivery: nothing is scored on a legal ball.
  if (w.kind !== 'run_out' && type === 'none' && d.runsBat !== 0) {
    throw new ScoringError(`No runs are scored when the batter is out ${w.kind}.`);
  }
  const needsFielder = w.kind === 'caught' || w.kind === 'stumped';
  const noFielder = w.kind === 'bowled' || w.kind === 'lbw' || w.kind === 'hit_wicket';
  if (needsFielder && !w.fielderId) throw new ScoringError(`Out ${w.kind} needs a fielder.`);
  if (noFielder && w.fielderId) throw new ScoringError(`Out ${w.kind} has no fielder.`);
}

/** Runs the batters physically ran: decides whether they changed ends. */
function runsRun(d: Delivery): number {
  switch (d.extra.type) {
    case 'wide':
      return d.extra.runs - 1;
    case 'bye':
    case 'leg_bye':
      return d.extra.runs;
    default:
      return d.runsBat;
  }
}

/**
 * Who won a finished chase, and by how much (PRD §8): the batting side by its wickets in hand, the
 * bowling side by the runs the chase fell short, or a tie. Exported so the innings summary words
 * the same result the engine decided.
 */
export function gameResult(
  s: Pick<InningsState, 'runs' | 'wickets' | 'target' | 'battingTeam' | 'bowlingTeam'>,
): GameResult {
  const target = s.target!;
  if (s.runs >= target) {
    return {
      winner: s.battingTeam,
      margin: { wickets: CRICKET.MAX_WICKETS - s.wickets },
    };
  }
  const short = target - 1 - s.runs;
  if (short === 0) return { winner: null, margin: null };
  return { winner: s.bowlingTeam, margin: { runs: short } };
}

/**
 * Scores one delivery bowled by `bowlerId`. Order (FEATURES F2): legality and totals, ball
 * counting, strike change for runs run, the new batter at the dismissed batter's end, end of
 * over (ends swap), end of innings (overs, all out, or target, mid-over if need be).
 */
export function applyBall(
  state: InningsState,
  delivery: Delivery,
  bowlerId: string,
): ApplyBallResult {
  validate(state, delivery, bowlerId);
  const { runsBat, extra, wicket } = delivery;
  const isLegal = extra.type !== 'wide' && extra.type !== 'no_ball';
  const perOver = CRICKET.BALLS_PER_OVER;

  const over = Math.floor(state.legalBalls / perOver);
  const legalBefore = state.legalBalls % perOver;
  const legalInOver = legalBefore + (isLegal ? 1 : 0);
  const deliveryInOver = state.overDeliveries + 1;
  const ballNumber = isLegal ? legalInOver : legalBefore + 1;
  const total = runsBat + extra.runs;

  const next: InningsState = {
    ...state,
    runs: state.runs + total,
    legalBalls: state.legalBalls + (isLegal ? 1 : 0),
    lastBallOver: over,
    bowlerId,
    overRuns: state.overRuns + total,
    overWickets: state.overWickets + (wicket ? 1 : 0),
    overDeliveries: deliveryInOver,
  };

  // Odd runs run: the batters have changed ends.
  if (runsRun(delivery) % 2 === 1) {
    next.strikerId = state.nonStrikerId;
    next.nonStrikerId = state.strikerId;
  }

  if (wicket) {
    next.wickets = state.wickets + 1;
    if (next.wickets < CRICKET.MAX_WICKETS) {
      // The new batter takes the dismissed batter's end.
      const incoming = state.battingOrder[state.nextBatterOrder - 1]!;
      next.nextBatterOrder = state.nextBatterOrder + 1;
      if (next.strikerId === wicket.playerOutId) next.strikerId = incoming;
      else next.nonStrikerId = incoming;
    }
  }

  const events: EngineEvent[] = [];
  const score = scoreOf(next);

  if (isLegal && next.legalBalls % perOver === 0) {
    events.push({
      type: 'over_end',
      over,
      runs: next.overRuns,
      wickets: next.overWickets,
      score,
    });
    const striker = next.strikerId;
    next.strikerId = next.nonStrikerId;
    next.nonStrikerId = striker;
    next.lastOverBowlerId = bowlerId;
    next.overRuns = 0;
    next.overWickets = 0;
    next.overDeliveries = 0;
  }

  const reason = inningsEndReason(next);
  if (reason) {
    const firstInnings = next.innings === 1;
    events.push({
      type: 'innings_end',
      innings: next.innings,
      reason,
      score,
      target: firstInnings ? targetFor(next.runs) : null,
    });
    if (!firstInnings) events.push({ type: 'game_end', result: gameResult(next) });
  }

  const ball: ScoredBall = {
    game: state.game,
    innings: state.innings,
    battingTeam: state.battingTeam,
    over,
    ball: ballNumber,
    legalInOver,
    deliveryInOver,
    display: `${over}.${ballNumber}`,
    strikerId: state.strikerId,
    nonStrikerId: state.nonStrikerId,
    bowlerId,
    runsBat,
    extras: { type: extra.type, runs: extra.runs },
    isLegal,
    wicket: wicket
      ? { kind: wicket.kind, playerOutId: wicket.playerOutId, fielderId: wicket.fielderId }
      : null,
    score,
  };

  return { state: next, ball, events };
}
