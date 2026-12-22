// Shared helpers for the scoring tests: a fixed batting order, deliveries by name, and a way to
// play a script of deliveries through applyBall.
import {
  applyBall,
  startInnings,
  type ApplyBallResult,
  type Delivery,
  type InningsState,
} from '../../src/scoring/index.js';

export const ORDER = ['b1', 'b2', 'b3', 'b4', 'b5', 'b6', 'b7', 'b8', 'b9', 'b10', 'b11'];
export const BOWLERS = ['w1', 'w2', 'w3', 'w4', 'w5'];

export const first = (overs = 20): InningsState =>
  startInnings({
    game: 1,
    innings: 1,
    battingTeam: 'MUM',
    bowlingTeam: 'KOL',
    battingOrder: ORDER,
    oversPerInnings: overs,
  });

export const chase = (target: number, overs = 20): InningsState =>
  startInnings({
    game: 1,
    innings: 2,
    battingTeam: 'KOL',
    bowlingTeam: 'MUM',
    battingOrder: ORDER,
    oversPerInnings: overs,
    target,
  });

const d = (
  runsBat: number,
  type: Delivery['extra']['type'] = 'none',
  runs = 0,
  wicket: Delivery['wicket'] = null,
): Delivery => ({ runsBat, extra: { type, runs }, wicket });

export const dot = () => d(0);
export const bat = (runs: number) => d(runs);
export const wide = (runs = 1) => d(0, 'wide', runs);
export const noBall = (runsBat = 0, runs = 1) => d(runsBat, 'no_ball', runs);
export const bye = (runs: number) => d(0, 'bye', runs);
export const legBye = (runs: number) => d(0, 'leg_bye', runs);
export const out = (
  kind: NonNullable<Delivery['wicket']>['kind'],
  playerOutId: string,
  fielderId: string | null = null,
  base: Delivery = dot(),
): Delivery => ({ ...base, wicket: { kind, playerOutId, fielderId } });

/** Bowler for the next delivery: the current one mid-over, the next of the five at a new over. */
export function bowlerFor(s: InningsState): string {
  if (s.overDeliveries > 0 && s.bowlerId) return s.bowlerId;
  const over = Math.floor(s.legalBalls / 6);
  return BOWLERS[over % BOWLERS.length]!;
}

/** Plays deliveries in order; returns the final result and every intermediate one. */
export function play(
  start: InningsState,
  deliveries: Delivery[],
): { last: ApplyBallResult; all: ApplyBallResult[] } {
  let state = start;
  const all: ApplyBallResult[] = [];
  for (const delivery of deliveries) {
    const result = applyBall(state, delivery, bowlerFor(state));
    all.push(result);
    state = result.state;
  }
  return { last: all[all.length - 1]!, all };
}

/** Deep-freezes a value so a test fails if the engine mutates its input. */
export function freeze<T>(value: T): T {
  if (value && typeof value === 'object') {
    for (const v of Object.values(value)) freeze(v);
    Object.freeze(value);
  }
  return value;
}
