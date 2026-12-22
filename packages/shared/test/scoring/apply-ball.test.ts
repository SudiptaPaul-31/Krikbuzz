import { describe, expect, it } from 'vitest';
import {
  applyBall,
  ScoringError,
  type Delivery,
  type InningsState,
} from '../../src/scoring/index.js';
import {
  bat,
  bye,
  chase,
  dot,
  first,
  freeze,
  legBye,
  noBall,
  out,
  play,
  wide,
} from './fixtures.js';

const one = (d: Delivery, s: InningsState = first(), bowler = 'w1') => applyBall(s, d, bowler);

describe('legal deliveries', () => {
  it('a dot ball is legal, advances the over and keeps the strike', () => {
    const { state, ball, events } = one(dot());
    expect(ball).toMatchObject({
      over: 0,
      ball: 1,
      legalInOver: 1,
      deliveryInOver: 1,
      display: '0.1',
      strikerId: 'b1',
      nonStrikerId: 'b2',
      bowlerId: 'w1',
      isLegal: true,
      wicket: null,
      score: { runs: 0, wickets: 0, overs: '0.1', runRate: 0, target: null },
    });
    expect(state).toMatchObject({ strikerId: 'b1', legalBalls: 1, lastBallOver: 0 });
    expect(events).toEqual([]);
  });

  it.each([
    [1, true],
    [2, false],
    [3, true],
    [4, false],
    [6, false],
  ])('%i off the bat: batters change ends = %s', (runs, swapped) => {
    const { state, ball } = one(bat(runs));
    expect(ball.runsBat).toBe(runs);
    expect(state.runs).toBe(runs);
    expect(state.strikerId).toBe(swapped ? 'b2' : 'b1');
  });

  it('run rate is runs per over to 2 decimals', () => {
    const { last } = play(first(), [bat(4), bat(1), dot()]);
    expect(last.ball.score).toEqual({
      runs: 5,
      wickets: 0,
      overs: '0.3',
      runRate: 10,
      target: null,
    });
    expect(
      play(first(), [bat(1), bat(1), bat(1), bat(1), bat(1), bat(1), bat(1)]).last.ball.score
        .runRate,
    ).toBe(6);
  });
});

describe('extras', () => {
  it('a wide is +1, not legal, does not advance the over, and is the ball still to come', () => {
    const { state, ball } = one(wide());
    expect(ball).toMatchObject({
      isLegal: false,
      ball: 1,
      legalInOver: 0,
      deliveryInOver: 1,
      display: '0.1',
      runsBat: 0,
      extras: { type: 'wide', runs: 1 },
      score: { runs: 1, overs: '0.0', runRate: 0 },
    });
    expect(state).toMatchObject({ legalBalls: 0, strikerId: 'b1', overDeliveries: 1 });
  });

  it.each([
    [2, true],
    [3, false],
    [5, false],
  ])('a wide worth %i (runs run = %i - 1): change ends = %s', (runs, swapped) => {
    const { state } = one(wide(runs));
    expect(state.runs).toBe(runs);
    expect(state.strikerId).toBe(swapped ? 'b2' : 'b1');
  });

  it('a no-ball with 4 off the bat is +5, credits the batter 4, and is not legal', () => {
    const { state, ball } = one(noBall(4));
    expect(state).toMatchObject({ runs: 5, legalBalls: 0, strikerId: 'b1' });
    expect(ball).toMatchObject({ runsBat: 4, isLegal: false, display: '0.1' });
  });

  it('a no-ball with a single changes ends; the penalty run does not', () => {
    expect(one(noBall(1)).state.strikerId).toBe('b2');
    expect(one(noBall(0)).state.strikerId).toBe('b1');
  });

  it('byes and leg byes are legal, go to extras, not the batter, and are run', () => {
    const lb = one(legBye(1));
    expect(lb.state).toMatchObject({ runs: 1, legalBalls: 1, strikerId: 'b2' });
    expect(lb.ball).toMatchObject({ runsBat: 0, isLegal: true, extras: { type: 'leg_bye' } });
    expect(one(bye(4)).state).toMatchObject({ runs: 4, legalBalls: 1, strikerId: 'b1' });
  });

  it('a wide after three legal balls still shows the ball to come: 0.4', () => {
    const { last } = play(first(), [dot(), dot(), dot(), wide()]);
    expect(last.ball).toMatchObject({ display: '0.4', legalInOver: 3, deliveryInOver: 4 });
  });
});

describe('overs', () => {
  it('the 6th legal ball ends the over: event, ends swap, N.0, bowler barred next over', () => {
    const { last } = play(first(), [dot(), wide(), bat(4), dot(), legBye(2), dot(), bat(2)]);
    expect(last.ball).toMatchObject({ display: '0.6', legalInOver: 6, deliveryInOver: 7 });
    expect(last.events).toEqual([
      {
        type: 'over_end',
        over: 0,
        runs: 9,
        wickets: 0,
        score: { runs: 9, wickets: 0, overs: '1.0', runRate: 9, target: null },
      },
    ]);
    expect(last.state).toMatchObject({
      strikerId: 'b2',
      nonStrikerId: 'b1',
      lastOverBowlerId: 'w1',
      overRuns: 0,
      overWickets: 0,
      overDeliveries: 0,
    });
  });

  it('a single off the last ball keeps the strike (two swaps)', () => {
    const { last } = play(first(), [dot(), dot(), dot(), dot(), dot(), bat(1)]);
    expect(last.state.strikerId).toBe('b1');
  });

  it('the next over starts at 1.1 with a new bowler', () => {
    const { last } = play(first(), [dot(), dot(), dot(), dot(), dot(), dot(), bat(1)]);
    expect(last.ball).toMatchObject({ over: 1, display: '1.1', bowlerId: 'w2' });
  });

  it('over_end counts wickets in the over', () => {
    const { last } = play(first(), [
      out('bowled', 'b1'),
      dot(),
      dot(),
      out('lbw', 'b3'),
      dot(),
      dot(),
    ]);
    expect(last.events[0]).toMatchObject({ type: 'over_end', wickets: 2, runs: 0 });
  });
});

describe('wickets', () => {
  it.each([
    ['bowled', null],
    ['caught', 'f1'],
    ['lbw', null],
    ['stumped', 'wk'],
    ['hit_wicket', null],
  ] as const)('out %s: the new batter takes the striker’s end', (kind, fielder) => {
    const { state, ball } = one(out(kind, 'b1', fielder));
    expect(state).toMatchObject({ wickets: 1, strikerId: 'b3', nonStrikerId: 'b2' });
    expect(state.nextBatterOrder).toBe(4);
    expect(ball.wicket).toEqual({ kind, playerOutId: 'b1', fielderId: fielder });
    expect(ball.score.wickets).toBe(1);
  });

  it('caught on ball 3: new batter at the dismissed end', () => {
    const { last } = play(first(), [bat(1), dot(), out('caught', 'b2', 'f1')]);
    // After the single b2 is on strike; b2 is caught, b3 comes in on strike.
    expect(last.state).toMatchObject({ strikerId: 'b3', nonStrikerId: 'b1' });
  });

  it('the non-striker run out after one run: they had crossed, so the new batter is on strike', () => {
    const { state } = one(out('run_out', 'b2', 'f2', bat(1)));
    expect(state).toMatchObject({ runs: 1, strikerId: 'b3', nonStrikerId: 'b1' });
  });

  it('the non-striker run out without a run: the new batter is at the non-striker’s end', () => {
    expect(one(out('run_out', 'b2', null)).state).toMatchObject({
      strikerId: 'b1',
      nonStrikerId: 'b3',
    });
  });

  it('run out on a wide: the wicket counts, the ball is not legal', () => {
    const { state, ball } = one(out('run_out', 'b1', 'f1', wide(2)));
    expect(state).toMatchObject({ runs: 2, wickets: 1, legalBalls: 0 });
    expect(ball).toMatchObject({ isLegal: false, extras: { type: 'wide', runs: 2 } });
    // One run was run before the wicket: b1 was going to the other end, b3 comes in there.
    expect(state).toMatchObject({ strikerId: 'b2', nonStrikerId: 'b3' });
  });

  it('stumped off a wide counts the wide', () => {
    const { state } = one(out('stumped', 'b1', 'wk', wide()));
    expect(state).toMatchObject({ runs: 1, wickets: 1, legalBalls: 0, strikerId: 'b3' });
  });

  it('run out off a no-ball and off byes', () => {
    expect(one(out('run_out', 'b1', 'f1', noBall(1))).state).toMatchObject({ runs: 2, wickets: 1 });
    expect(one(out('run_out', 'b1', 'f1', bye(1))).state).toMatchObject({ runs: 1, wickets: 1 });
  });
});

describe('end of innings', () => {
  it('all out on ball 2 of an over: innings over, no over_end, target set', () => {
    const nine = { ...first(), runs: 87, wickets: 9, legalBalls: 60, nextBatterOrder: 11 };
    const { state: afterDot } = applyBall(nine, dot(), 'w3');
    const { state, events } = applyBall(afterDot, out('bowled', 'b1'), 'w3');
    expect(state.wickets).toBe(10);
    expect(state.nextBatterOrder).toBe(11);
    expect(events).toEqual([
      {
        type: 'innings_end',
        innings: 1,
        reason: 'all_out',
        score: { runs: 87, wickets: 10, overs: '10.2', runRate: 8.42, target: null },
        target: 88,
      },
    ]);
  });

  it('the overs limit ends the first innings after the over_end', () => {
    const { last } = play(first(1), [dot(), dot(), bat(4), dot(), dot(), bat(6)]);
    expect(last.events.map((e) => e.type)).toEqual(['over_end', 'innings_end']);
    expect(last.events[1]).toMatchObject({ reason: 'overs', target: 11 });
  });

  it('chase passed mid-over: innings_end (target) then game_end, chasing side wins by wickets', () => {
    const s = { ...chase(10, 2), runs: 6, wickets: 3, legalBalls: 8, nextBatterOrder: 6 };
    const { events } = applyBall({ ...s, overDeliveries: 2, bowlerId: 'w2' }, bat(4), 'w2');
    expect(events).toEqual([
      {
        type: 'innings_end',
        innings: 2,
        reason: 'target',
        score: { runs: 10, wickets: 3, overs: '1.3', runRate: 6.67, target: 10 },
        target: null,
      },
      { type: 'game_end', result: { winner: 'KOL', margin: { wickets: 7 } } },
    ]);
  });

  it('chase that falls short: the side batting first wins by runs', () => {
    const { last } = play(chase(20, 1), [dot(), dot(), dot(), dot(), bat(4), bat(6)]);
    expect(last.events.at(-1)).toEqual({
      type: 'game_end',
      result: { winner: 'MUM', margin: { runs: 9 } },
    });
  });

  it('scores level at the end: a tie', () => {
    const { last } = play(chase(11, 1), [bat(6), bat(4), dot(), dot(), dot(), dot()]);
    expect(last.events.at(-1)).toEqual({
      type: 'game_end',
      result: { winner: null, margin: null },
    });
  });

  it('all out in the chase also ends the game', () => {
    const s = { ...chase(100), runs: 40, wickets: 9, legalBalls: 50, nextBatterOrder: 11 };
    const { events } = applyBall(s, out('caught', 'b1', 'f1'), 'w4');
    expect(events.map((e) => e.type)).toEqual(['innings_end', 'game_end']);
    expect(events[1]).toEqual({
      type: 'game_end',
      result: { winner: 'MUM', margin: { runs: 59 } },
    });
  });

  it('target reached with a wide', () => {
    const s = { ...chase(10), runs: 9, legalBalls: 30 };
    expect(applyBall(s, wide(), 'w1').events[0]).toMatchObject({ reason: 'target' });
  });
});

describe('purity', () => {
  it('never mutates the state or the delivery it is given', () => {
    const state = freeze(first());
    const delivery = freeze(out('run_out', 'b2', 'f2', bat(1)));
    expect(() => applyBall(state, delivery, 'w1')).not.toThrow();
    const { last } = play(freeze(first(1)), [dot(), dot(), dot(), dot(), dot(), freeze(bat(1))]);
    expect(last.events.length).toBe(2);
  });

  it('the same input always gives the same output', () => {
    const a = applyBall(first(), bat(3), 'w1');
    const b = applyBall(first(), bat(3), 'w1');
    expect(a).toEqual(b);
  });
});

describe('invalid input throws ScoringError', () => {
  const mid = { ...first(), overDeliveries: 2, legalBalls: 2, bowlerId: 'w1' };
  const newOver = { ...first(), legalBalls: 6, lastOverBowlerId: 'w1', bowlerId: 'w1' };
  const d = (patch: Partial<Delivery>): Delivery => ({ ...dot(), ...patch });

  it.each([
    ['a ball after the innings', { ...first(), wickets: 10 }, dot(), 'w1', /innings is over/],
    ['runsBat 8', first(), bat(8), 'w1', /runsBat/],
    ['negative runsBat', first(), bat(-1), 'w1', /runsBat/],
    ['fractional runsBat', first(), bat(1.5), 'w1', /runsBat/],
    ['extra runs 8', first(), wide(8), 'w1', /extra.runs/],
    ['extra runs with no extra', first(), d({ extra: { type: 'none', runs: 1 } }), 'w1', /= 0/],
    ['a wide worth 0', first(), wide(0), 'w1', /at least 1/],
    ['a bye worth 0', first(), bye(0), 'w1', /at least 1/],
    [
      'bat runs on a wide',
      first(),
      d({ runsBat: 1, extra: { type: 'wide', runs: 1 } }),
      'w1',
      /off the bat/,
    ],
    [
      'bat runs on a leg bye',
      first(),
      d({ runsBat: 1, extra: { type: 'leg_bye', runs: 1 } }),
      'w1',
      /off the bat/,
    ],
    ['no bowler', first(), dot(), '', /needs a bowler/],
    ['the same bowler two overs running', newOver, dot(), 'w1', /two overs in a row/],
    ['a bowler change mid-over', mid, dot(), 'w2', /middle of an over/],
    ['caught off a wide', first(), out('caught', 'b1', 'f1', wide()), 'w1', /on a wide/],
    ['bowled off a no-ball', first(), out('bowled', 'b1', null, noBall()), 'w1', /on a no_ball/],
    ['stumped off a bye', first(), out('stumped', 'b1', 'wk', bye(1)), 'w1', /on a bye/],
    ['a player not batting', first(), out('run_out', 'b5', null), 'w1', /one of the two batters/],
    ['the non-striker caught', first(), out('caught', 'b2', 'f1'), 'w1', /Only the striker/],
    ['runs when caught', first(), out('caught', 'b1', 'f1', bat(2)), 'w1', /No runs/],
    ['caught without a fielder', first(), out('caught', 'b1', null), 'w1', /needs a fielder/],
    ['stumped without a keeper', first(), out('stumped', 'b1', null), 'w1', /needs a fielder/],
    ['bowled with a fielder', first(), out('bowled', 'b1', 'f1'), 'w1', /has no fielder/],
  ])('%s', (_name, state, delivery, bowler, message) => {
    expect(() => applyBall(state, delivery, bowler)).toThrow(ScoringError);
    expect(() => applyBall(state, delivery, bowler)).toThrow(message);
  });

  it('allows a different bowler at the start of an over, and the same one mid-over', () => {
    expect(() => applyBall(newOver, dot(), 'w2')).not.toThrow();
    expect(() => applyBall(mid, dot(), 'w1')).not.toThrow();
  });
});
