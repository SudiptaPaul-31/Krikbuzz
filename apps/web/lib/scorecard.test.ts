import { describe, expect, it } from 'vitest';
import { ball, matchState } from './fixtures';
import { inningsCards } from './scorecard';

const P = (id: string, name: string) => ({ id, name });

describe('inningsCards', () => {
  it('builds the live innings with names, dismissals and the waiting non-striker', () => {
    const balls = [
      ball(1, 0, { runsBat: 4 }),
      ball(2, 0, { runsBat: 0, extras: { type: 'wide', runs: 1 }, isLegal: false }),
      ball(3, 0, {
        runsBat: 0,
        wicket: {
          kind: 'caught',
          playerOut: P('p1', 'Arjun Rao'),
          fielder: P('q9', 'Rohit Mehta'),
        },
        score: { runs: 5, wickets: 1, overs: '0.2', runRate: 15, target: null },
      }),
    ];
    const state = { ...matchState(3), striker: { ...P('p4', 'Sam Das'), runs: 0, balls: 0 } };
    const [card] = inningsCards(balls, state);
    expect(card!.team?.shortName).toBe('MUM');
    expect(card!.score).toMatchObject({ runs: 5, wickets: 1 });
    const rao = card!.batting.find((r) => r.playerId === 'p1')!;
    expect(rao).toMatchObject({
      runs: 4,
      balls: 2,
      fours: 1,
      status: 'c Mehta b Sen',
      name: 'Arjun Rao',
    });
    // The non-striker has faced nothing yet but is at the crease.
    expect(card!.batting.map((r) => r.name)).toEqual(['Arjun Rao', 'Sam Das', 'Dev Iyer']);
    expect(card!.bowling[0]).toMatchObject({ name: 'Kabir Sen', wickets: 1, wides: 1, runs: 5 });
    expect(card!.extras.wides).toBe(1);
    expect(card!.fallOfWickets[0]).toMatchObject({ runs: 5, wicket: 1, name: 'Arjun Rao' });
  });

  it('shows both innings of the current game and ignores the previous game', () => {
    const balls = [ball(1, 0, { game: 0 }), ball(2, 0, { innings: 1 }), ball(3, 0, { innings: 2 })];
    const state = { ...matchState(3), innings: 2 as const };
    const cards = inningsCards(balls, state);
    expect(cards.map((c) => [c.innings, c.team?.shortName])).toEqual([
      [1, 'KOL'],
      [2, 'MUM'],
    ]);
    expect(cards[0]!.batting[0]!.balls).toBe(1);
  });
});
