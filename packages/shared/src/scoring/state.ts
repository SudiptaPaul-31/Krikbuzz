// Innings state, deliveries and the derived numbers fans see (PRD §8, API §3.3,
// ARCHITECTURE §8.1). Everything here is pure: the server's ball writer and the browser's
// scorecard use the same code, so they can never disagree.
import { CRICKET } from '../constants.js';
import type { ExtraType, Innings, WicketKind } from '../schemas/common.js';

/** One delivery as the simulator (or a future live feed) describes it. */
export interface Delivery {
  /** Runs off the bat, 0–7. Always 0 for wides, byes and leg byes. */
  runsBat: number;
  /** `runs` includes the 1-run penalty for wides and no-balls, plus any runs taken on them. */
  extra: { type: ExtraType; runs: number };
  wicket: { kind: WicketKind; playerOutId: string; fielderId: string | null } | null;
}

/**
 * Everything needed to score the next delivery of one innings. Plain data, so the writer can
 * persist it (DATABASE §4 match_state) or rebuild it by folding the innings' balls.
 */
export interface InningsState {
  game: number;
  innings: Innings;
  battingTeam: string;
  bowlingTeam: string;
  oversPerInnings: number;
  /** Runs needed to win in the second innings (first-innings total + 1); null in the first. */
  target: number | null;
  /** Player ids in batting order (11). Openers are positions 1 and 2. */
  battingOrder: readonly string[];
  /** 1-based batting position of the next batter in (DATABASE `next_batter_order`). */
  nextBatterOrder: number;
  runs: number;
  wickets: number;
  legalBalls: number;
  /** Over of the latest delivery this innings, -1 before the first (predictions lock on it). */
  lastBallOver: number;
  strikerId: string;
  nonStrikerId: string;
  /** Bowler of the current (or last completed) over; null before the first ball. */
  bowlerId: string | null;
  /** Bowler of the last completed over: may not bowl the next one. */
  lastOverBowlerId: string | null;
  /** Running totals of the over in progress (all extras included, as predictions count them). */
  overRuns: number;
  overWickets: number;
  /** Deliveries bowled in the over in progress, extras included. */
  overDeliveries: number;
}

/** The scoreboard after a ball (API §3.3). */
export interface Score {
  runs: number;
  wickets: number;
  overs: string;
  runRate: number;
  target: number | null;
}

/** Thrown for input that breaks the rules of the game; a bug in the caller, never retried. */
export class ScoringError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ScoringError';
  }
}

export interface StartInningsInput {
  game: number;
  innings: Innings;
  battingTeam: string;
  bowlingTeam: string;
  battingOrder: readonly string[];
  oversPerInnings: number;
  /** Required for the second innings, forbidden in the first. */
  target?: number | null;
}

/** A fresh innings: the first two in the batting order open, striker first. */
export function startInnings(input: StartInningsInput): InningsState {
  const target = input.target ?? null;
  if (input.battingOrder.length !== 11 || new Set(input.battingOrder).size !== 11) {
    throw new ScoringError('battingOrder must list 11 different players.');
  }
  if (!Number.isInteger(input.oversPerInnings) || input.oversPerInnings < 1) {
    throw new ScoringError('oversPerInnings must be a positive integer.');
  }
  if ((input.innings === 2) !== (target !== null)) {
    throw new ScoringError('The second innings needs a target; the first must not have one.');
  }
  if (target !== null && (!Number.isInteger(target) || target < 1)) {
    throw new ScoringError('target must be a positive integer.');
  }
  return {
    game: input.game,
    innings: input.innings,
    battingTeam: input.battingTeam,
    bowlingTeam: input.bowlingTeam,
    oversPerInnings: input.oversPerInnings,
    target,
    battingOrder: [...input.battingOrder],
    nextBatterOrder: 3,
    runs: 0,
    wickets: 0,
    legalBalls: 0,
    lastBallOver: -1,
    strikerId: input.battingOrder[0]!,
    nonStrikerId: input.battingOrder[1]!,
    bowlerId: null,
    lastOverBowlerId: null,
    overRuns: 0,
    overWickets: 0,
    overDeliveries: 0,
  };
}

/** The chase target after a first innings of `runs`. */
export const targetFor = (runs: number): number => runs + 1;

/** `floor(legal / 6) + "." + legal % 6`, so "3.10" can never appear. */
export function oversDisplay(legalBalls: number): string {
  const perOver = CRICKET.BALLS_PER_OVER;
  return `${Math.floor(legalBalls / perOver)}.${legalBalls % perOver}`;
}

/** Runs per six legal balls, rounded to 2 decimals; computed from integers to limit drift. */
function perOver(runs: number, legalBalls: number): number {
  return Math.round((runs * CRICKET.BALLS_PER_OVER * 100) / legalBalls) / 100;
}

/** Runs per over to 2 decimals; 0 before the first legal ball (the UI shows 0.00). */
export function runRate(runs: number, legalBalls: number): number {
  return legalBalls === 0 ? 0 : perOver(runs, legalBalls);
}

/** The part of an innings the rates and end checks read; a stored snapshot is enough. */
export type InningsProgress = Pick<
  InningsState,
  'runs' | 'wickets' | 'legalBalls' | 'target' | 'oversPerInnings'
>;

/** Legal balls left in the innings. */
export const ballsLeft = (s: InningsProgress): number =>
  s.oversPerInnings * CRICKET.BALLS_PER_OVER - s.legalBalls;

/**
 * Runs per over still needed in the chase, 2 decimals. Null in the first innings and once the
 * innings is over (target reached or no balls left), when there is nothing left to require.
 */
export function requiredRate(s: InningsProgress): number | null {
  if (s.target === null || isInningsComplete(s)) return null;
  return perOver(s.target - s.runs, ballsLeft(s));
}

/** The innings has ended: overs used up, all out, or target reached. */
export function isInningsComplete(s: InningsProgress): boolean {
  return inningsEndReason(s) !== null;
}

export type InningsEndReason = 'target' | 'all_out' | 'overs';

/** Why the innings is over, or null. A target reached on the last ball counts as `target`. */
export function inningsEndReason(s: InningsProgress): InningsEndReason | null {
  if (s.target !== null && s.runs >= s.target) return 'target';
  if (s.wickets >= CRICKET.MAX_WICKETS) return 'all_out';
  if (ballsLeft(s) <= 0) return 'overs';
  return null;
}

export function scoreOf(s: InningsState): Score {
  return {
    runs: s.runs,
    wickets: s.wickets,
    overs: oversDisplay(s.legalBalls),
    runRate: runRate(s.runs, s.legalBalls),
    target: s.target,
  };
}
