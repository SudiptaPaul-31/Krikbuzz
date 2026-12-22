import { applyBall, type Delivery, type InningsState } from '@krikbuzz/shared';
import { describe, expect, it } from 'vitest';
import { DEMO_MATCH, KOLKATA, MUMBAI } from '../../src/db/seed-data.js';
import {
  BASE_WEIGHTS,
  nextDelivery,
  outcomeWeights,
  Rng,
  type Outcome,
} from '../../src/sim/outcome-model.js';
import { createRoster } from '../../src/sim/roster.js';

const roster = createRoster([KOLKATA, MUMBAI]);
const fresh = (overs = 20) =>
  roster.startInnings({ game: 1, innings: 1, battingTeam: 'KOL', oversPerInnings: overs });

/** Bowls `n` deliveries through the engine, starting a new game whenever one ends. */
function bowl(seed: number, n: number) {
  const rng = new Rng(seed);
  const deliveries: Delivery[] = [];
  let state = fresh();
  let game = 1;
  while (deliveries.length < n) {
    const delivery = nextDelivery(state, rng, roster);
    deliveries.push(delivery);
    const { state: next, events } = applyBall(state, delivery, roster.bowlerFor(state));
    const end = events.find((e) => e.type === 'innings_end');
    if (!end) state = next;
    else if (end.target !== null) {
      state = roster.startInnings({
        game,
        innings: 2,
        battingTeam: next.bowlingTeam,
        oversPerInnings: 20,
        target: end.target,
      });
    } else {
      game += 1;
      state = roster.startInnings({
        game,
        innings: 1,
        battingTeam: next.battingTeam,
        oversPerInnings: 20,
      });
    }
  }
  return { deliveries, rng };
}

describe('Rng', () => {
  it('is a deterministic stream of floats in [0, 1)', () => {
    const a = new Rng(42);
    const b = new Rng(42);
    const xs = Array.from({ length: 1000 }, () => a.next());
    expect(xs).toEqual(Array.from({ length: 1000 }, () => b.next()));
    expect(xs.every((x) => x >= 0 && x < 1)).toBe(true);
    expect(new Set(xs).size).toBe(1000);
    expect(new Rng(43).next()).not.toBe(xs[0]);
  });

  it('resumes exactly from its persisted state, which fits rng_state', () => {
    const straight = new Rng(DEMO_MATCH.rngSeed);
    const all = Array.from({ length: 500 }, () => straight.next());
    const first = new Rng(DEMO_MATCH.rngSeed);
    const head = Array.from({ length: 250 }, () => first.next());
    const saved = first.state;
    expect(Number.isInteger(saved) && saved >= 0 && saved < 2 ** 32).toBe(true);
    const resumed = new Rng(saved);
    expect([...head, ...Array.from({ length: 250 }, () => resumed.next())]).toEqual(all);
  });

  it('rejects a state that is not a safe integer', () => {
    expect(() => new Rng(1.5)).toThrow(RangeError);
    expect(() => new Rng(Number.NaN)).toThrow(RangeError);
  });

  it('pick follows the weights and choose covers the list', () => {
    const rng = new Rng(7);
    const counts = { a: 0, b: 0 };
    for (let i = 0; i < 20_000; i++) counts[rng.pick({ a: 3, b: 1 })] += 1;
    expect(counts.a / 20_000).toBeCloseTo(0.75, 1);
    const seen = new Set(Array.from({ length: 200 }, () => rng.choose(['x', 'y', 'z'])));
    expect([...seen].sort()).toEqual(['x', 'y', 'z']);
  });

  it('pick never falls off the end, even when the draw is the top of the range', () => {
    const rng = new Rng(1);
    rng.next = () => 0.999_999_999_999;
    expect(rng.pick({ a: 1, b: 1 })).toBe('b');
    rng.next = () => 1; // impossible from mulberry32, but the guard must hold
    expect(rng.pick({ a: 1, b: 1 })).toBe('b');
  });
});

describe('nextDelivery', () => {
  it('the same seed bowls the same 500 deliveries, across games', () => {
    const a = bowl(DEMO_MATCH.rngSeed, 500);
    const b = bowl(DEMO_MATCH.rngSeed, 500);
    expect(a.deliveries).toEqual(b.deliveries);
    expect(a.rng.state).toBe(b.rng.state);
    expect(bowl(DEMO_MATCH.rngSeed + 1, 500).deliveries).not.toEqual(a.deliveries);
  });

  it('every delivery is accepted by the scoring engine, and wickets are only on legal balls', () => {
    const { deliveries } = bowl(99, 5_000);
    for (const d of deliveries) {
      if (d.wicket) expect(d.extra.type).toBe('none');
    }
    expect(deliveries.some((d) => d.wicket?.kind === 'run_out' && d.runsBat === 1)).toBe(true);
    expect(deliveries.some((d) => d.extra.type === 'leg_bye')).toBe(true);
    expect(deliveries.some((d) => d.extra.type === 'no_ball' && d.runsBat > 0)).toBe(true);
  });

  it('outcome frequencies over 100k draws are within ±1% of the PRD weights', () => {
    const rng = new Rng(DEMO_MATCH.rngSeed);
    const state = fresh();
    const counts = Object.fromEntries(Object.keys(BASE_WEIGHTS).map((k) => [k, 0])) as Record<
      Outcome,
      number
    >;
    const n = 100_000;
    for (let i = 0; i < n; i++) counts[rng.pick(outcomeWeights(state))] += 1;
    for (const [outcome, weight] of Object.entries(BASE_WEIGHTS)) {
      expect(Math.abs((counts[outcome as Outcome] / n) * 100 - weight)).toBeLessThan(1);
    }
  });

  it('delivery kinds over 100k balls match the table', () => {
    const rng = new Rng(5);
    const state = fresh();
    const n = 100_000;
    const tally = { wicket: 0, wide: 0, noBall: 0, byes: 0, four: 0, six: 0 };
    for (let i = 0; i < n; i++) {
      const d = nextDelivery(state, rng, roster);
      if (d.wicket) tally.wicket += 1;
      else if (d.extra.type === 'wide') tally.wide += 1;
      else if (d.extra.type === 'no_ball') tally.noBall += 1;
      else if (d.extra.type !== 'none') tally.byes += 1;
      else if (d.runsBat === 4) tally.four += 1;
      else if (d.runsBat === 6) tally.six += 1;
    }
    const pct = (k: keyof typeof tally) => (tally[k] / n) * 100;
    expect(pct('wicket')).toBeCloseTo(5, 0);
    expect(pct('wide')).toBeCloseTo(3, 0);
    expect(pct('noBall')).toBeCloseTo(1, 0);
    expect(pct('byes')).toBeCloseTo(1, 0);
    expect(pct('four')).toBeCloseTo(11, 0);
    expect(pct('six')).toBeCloseTo(5, 0);
  });

  it('wicket kinds: caught by a fielding player, bowled and lbw to the striker', () => {
    const rng = new Rng(11);
    const state: InningsState = fresh();
    const fielders = new Set(roster.battingOrder('MUM'));
    const kinds = new Set<string>();
    for (let i = 0; i < 20_000; i++) {
      const w = nextDelivery(state, rng, roster).wicket;
      if (!w) continue;
      kinds.add(w.kind);
      if (w.kind === 'run_out') {
        expect([state.strikerId, state.nonStrikerId]).toContain(w.playerOutId);
      } else {
        expect(w.playerOutId).toBe(state.strikerId);
      }
      if (w.kind === 'caught' || w.kind === 'run_out')
        expect(fielders.has(w.fielderId!)).toBe(true);
      else expect(w.fielderId).toBeNull();
    }
    expect([...kinds].sort()).toEqual(['bowled', 'caught', 'lbw', 'run_out']);
  });
});

describe('outcomeWeights', () => {
  it('uses the PRD table in a normal over', () => {
    expect(outcomeWeights(fresh())).toEqual(BASE_WEIGHTS);
  });

  it('raises boundaries and wickets in the last over', () => {
    const w = outcomeWeights({ ...fresh(), legalBalls: 114 });
    expect(w).toMatchObject({ four: 16.5, six: 7.5, wicket: 7.5, dot: 34 });
    expect(outcomeWeights({ ...fresh(), legalBalls: 113 })).toEqual(BASE_WEIGHTS);
  });

  it('raises wickets when the required rate is above 12, and not at 12', () => {
    const chase = (runsNeeded: number) =>
      roster.startInnings({
        game: 1,
        innings: 2,
        battingTeam: 'MUM',
        oversPerInnings: 20,
        target: runsNeeded,
      });
    // 241 off 120 balls = 12.05 an over; 240 off 120 = 12.00.
    expect(outcomeWeights(chase(241)).wicket).toBe(7.5);
    expect(outcomeWeights(chase(240)).wicket).toBe(5);
    // Last over of a steep chase: both boosts.
    expect(outcomeWeights({ ...chase(241), runs: 200, legalBalls: 114 }).wicket).toBe(11.25);
  });
});
