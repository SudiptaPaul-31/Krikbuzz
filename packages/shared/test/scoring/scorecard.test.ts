import { describe, expect, it } from 'vitest';
import { buildScorecard, type ScoredBall } from '../../src/scoring/index.js';
import { bat, bye, dot, first, legBye, noBall, out, play, wide } from './fixtures.js';

const balls = (deliveries: Parameters<typeof play>[1]): ScoredBall[] =>
  play(first(), deliveries).all.map((r) => r.ball);

describe('buildScorecard', () => {
  it('is empty before the first ball', () => {
    expect(buildScorecard([])).toEqual({
      batting: [],
      bowling: [],
      extras: { wides: 0, noBalls: 0, byes: 0, legByes: 0, total: 0 },
      fallOfWickets: [],
      score: null,
    });
  });

  it('credits batters, bowlers and extras the way the laws do', () => {
    const card = buildScorecard(
      balls([
        bat(4), // b1 4 (1 ball)
        wide(), // not faced; bowler +1
        noBall(6), // b1 6 off a no-ball: faced, bowler +7, not legal
        legBye(1), // b1 faces, 0 runs; extras only; ends change
        bye(2), // b2 faces; extras only
        bat(1), // b2 1; ends change
        dot(), // b1 faces
        dot(), // b1 faces; 6th legal ball
      ]),
    );
    expect(card.batting).toEqual([
      { playerId: 'b1', runs: 10, balls: 5, fours: 1, sixes: 1, out: null },
      { playerId: 'b2', runs: 1, balls: 2, fours: 0, sixes: 0, out: null },
    ]);
    expect(card.bowling).toEqual([
      {
        playerId: 'w1',
        legalBalls: 6,
        overs: '1.0',
        maidens: 0,
        runs: 13,
        wickets: 0,
        economy: 13,
        wides: 1,
        noBalls: 1,
      },
    ]);
    expect(card.extras).toEqual({ wides: 1, noBalls: 1, byes: 2, legByes: 1, total: 5 });
    expect(card.score).toMatchObject({ runs: 16, overs: '1.0' });
  });

  it('a maiden allows byes but not wides', () => {
    const maidenWithByes = buildScorecard(balls([dot(), bye(4), dot(), dot(), dot(), dot()]));
    expect(maidenWithByes.bowling[0]!.maidens).toBe(1);
    const notAMaiden = buildScorecard(balls([dot(), wide(), dot(), dot(), dot(), dot(), dot()]));
    expect(notAMaiden.bowling[0]!.maidens).toBe(0);
    const unfinished = buildScorecard(balls([dot(), dot(), dot()]));
    expect(unfinished.bowling[0]!.maidens).toBe(0);
  });

  it('records how each batter was out and the fall of wickets; run outs go uncredited', () => {
    const card = buildScorecard(
      balls([
        bat(2),
        out('caught', 'b1', 'f9'),
        bat(1), // b3 single, b2 on strike
        out('run_out', 'b3', 'f4', bat(1)), // b2 hits a single, b3 run out; b4 in on strike
        dot(),
        dot(), // over ends: ends swap, b2 on strike
        out('stumped', 'b2', 'wk', wide()), // next over, new bowler w2
      ]),
    );
    const byId = Object.fromEntries(card.batting.map((b) => [b.playerId, b]));
    expect(byId.b1!.out).toEqual({ kind: 'caught', bowlerId: 'w1', fielderId: 'f9' });
    expect(byId.b3!.out).toEqual({ kind: 'run_out', bowlerId: null, fielderId: 'f4' });
    expect(byId.b2!.out).toEqual({ kind: 'stumped', bowlerId: 'w2', fielderId: 'wk' });
    expect(byId.b4!.out).toBeNull();
    expect(card.batting.map((b) => b.playerId)).toEqual(['b1', 'b2', 'b3', 'b4']);
    expect(card.bowling.map((b) => [b.playerId, b.wickets])).toEqual([
      ['w1', 1],
      ['w2', 1],
    ]);
    expect(card.fallOfWickets).toEqual([
      { wicket: 1, runs: 2, overs: '0.2', playerOutId: 'b1' },
      { wicket: 2, runs: 4, overs: '0.4', playerOutId: 'b3' },
      { wicket: 3, runs: 5, overs: '1.0', playerOutId: 'b2' },
    ]);
  });

  it('agrees with the engine on every total for a long scripted innings', () => {
    const script = [bat(1), bat(4), dot(), wide(2), bat(6), legBye(1), noBall(2), bat(3)];
    const deliveries = Array.from({ length: 60 }, (_, i) => script[i % script.length]!);
    const { all } = play(first(), deliveries);
    const card = buildScorecard(all.map((r) => r.ball));
    const runs = card.batting.reduce((n, b) => n + b.runs, 0) + card.extras.total;
    expect(runs).toBe(all.at(-1)!.state.runs);
    const conceded = card.bowling.reduce((n, b) => n + b.runs, 0);
    expect(conceded + card.extras.byes + card.extras.legByes).toBe(runs);
    const legal = card.bowling.reduce((n, b) => n + b.legalBalls, 0);
    expect(legal).toBe(all.at(-1)!.state.legalBalls);
  });
});
