// What happens on the next delivery (PRD §8 outcome table, ARCHITECTURE §8.2, FEATURES F3 step 2).
// A seeded PRNG makes every game reproducible: its whole state is one 32-bit integer, saved in
// match_state.rng_state with each ball, so a restarted or newly elected leader carries on with
// exactly the deliveries the old one would have bowled.
import { CRICKET, requiredRate, type Delivery, type InningsState } from '@krikbuzz/shared';
import type { Roster } from './roster.js';

/** mulberry32: small, fast, good enough for a game, and its state fits in rng_state. */
export class Rng {
  #state: number;

  constructor(state: number) {
    if (!Number.isSafeInteger(state)) throw new RangeError(`Invalid rng state: ${state}`);
    this.#state = state >>> 0;
  }

  /** The value to persist; `new Rng(rng.state)` continues the same sequence. */
  get state(): number {
    return this.#state;
  }

  /** A float in [0, 1). */
  next(): number {
    this.#state = (this.#state + 0x6d2b79f5) >>> 0;
    let t = this.#state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  }

  /** Picks a key with probability proportional to its weight. */
  pick<K extends string | number>(weights: Readonly<Record<K, number>>): K {
    const entries = Object.entries(weights) as [K, number][];
    const total = entries.reduce((sum, [, w]) => sum + w, 0);
    let r = this.next() * total;
    for (const [key, w] of entries) {
      r -= w;
      if (r < 0) return key;
    }
    return entries[entries.length - 1]![0];
  }

  /** One element of a non-empty list, uniformly. */
  choose<T>(items: readonly T[]): T {
    return items[Math.floor(this.next() * items.length)]!;
  }
}

export type Outcome =
  'dot' | 'one' | 'two' | 'three' | 'four' | 'six' | 'wicket' | 'wide' | 'no_ball' | 'bye';

/** PRD §8, in percent. */
export const BASE_WEIGHTS: Readonly<Record<Outcome, number>> = {
  dot: 34,
  one: 30,
  two: 9,
  three: 1,
  four: 11,
  six: 5,
  wicket: 5,
  wide: 3,
  no_ball: 1,
  bye: 1,
};

/** Last over: batters swing, so more boundaries and more wickets. */
export const LAST_OVER_BOOST = { four: 1.5, six: 1.5, wicket: 1.5 } as const;
/** A chase above this required rate makes batters take risks. */
export const HIGH_REQUIRED_RATE = 12;
export const HIGH_RATE_WICKET_BOOST = 1.5;

/** The weights for the next delivery, with the PRD §8 context adjustments applied. */
export function outcomeWeights(state: InningsState): Record<Outcome, number> {
  const weights = { ...BASE_WEIGHTS };
  const over = Math.floor(state.legalBalls / CRICKET.BALLS_PER_OVER);
  if (over === state.oversPerInnings - 1) {
    weights.four *= LAST_OVER_BOOST.four;
    weights.six *= LAST_OVER_BOOST.six;
    weights.wicket *= LAST_OVER_BOOST.wicket;
  }
  const rate = requiredRate(state);
  if (rate !== null && rate > HIGH_REQUIRED_RATE) weights.wicket *= HIGH_RATE_WICKET_BOOST;
  return weights;
}

const WICKET_KINDS = { caught: 45, bowled: 25, lbw: 15, run_out: 15 } as const;
const NO_BALL_BAT_RUNS = { 0: 50, 1: 30, 2: 5, 4: 10, 6: 5 } as const;
const BYE_RUNS = { 1: 80, 2: 10, 4: 10 } as const;

const runs = (runsBat: number): Delivery => ({
  runsBat,
  extra: { type: 'none', runs: 0 },
  wicket: null,
});

/**
 * The next delivery, valid for `applyBall`. Wickets fall only on legal deliveries (the engine
 * also accepts a run out on a wide, for a future live feed, but the simulator never bowls one).
 */
export function nextDelivery(state: InningsState, rng: Rng, roster: Roster): Delivery {
  switch (rng.pick(outcomeWeights(state))) {
    case 'dot':
      return runs(0);
    case 'one':
      return runs(1);
    case 'two':
      return runs(2);
    case 'three':
      return runs(3);
    case 'four':
      return runs(4);
    case 'six':
      return runs(6);
    case 'wide':
      return { runsBat: 0, extra: { type: 'wide', runs: 1 }, wicket: null };
    case 'no_ball':
      return {
        runsBat: Number(rng.pick(NO_BALL_BAT_RUNS)),
        extra: { type: 'no_ball', runs: 1 },
        wicket: null,
      };
    case 'bye':
      return {
        runsBat: 0,
        extra: { type: rng.next() < 0.5 ? 'bye' : 'leg_bye', runs: Number(rng.pick(BYE_RUNS)) },
        wicket: null,
      };
    case 'wicket':
      return wicket(state, rng, roster);
  }
}

function wicket(state: InningsState, rng: Rng, roster: Roster): Delivery {
  const fielders = roster.battingOrder(state.bowlingTeam);
  const kind = rng.pick(WICKET_KINDS);
  switch (kind) {
    case 'caught':
      return {
        ...runs(0),
        wicket: { kind, playerOutId: state.strikerId, fielderId: rng.choose(fielders) },
      };
    case 'bowled':
    case 'lbw':
      return { ...runs(0), wicket: { kind, playerOutId: state.strikerId, fielderId: null } };
    case 'run_out': {
      // Out going for a run: either batter, with or without one run completed first.
      const playerOutId = rng.next() < 0.5 ? state.strikerId : state.nonStrikerId;
      return {
        ...runs(rng.next() < 0.5 ? 0 : 1),
        wicket: { kind, playerOutId, fielderId: rng.choose(fielders) },
      };
    }
  }
}
