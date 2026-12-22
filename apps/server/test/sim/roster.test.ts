import { applyBall } from '@krikbuzz/shared';
import { describe, expect, it } from 'vitest';
import { KOLKATA, MUMBAI } from '../../src/db/seed-data.js';
import { nextDelivery, Rng } from '../../src/sim/outcome-model.js';
import { createRoster, RosterError, type RosterTeam } from '../../src/sim/roster.js';

const roster = createRoster([KOLKATA, MUMBAI]);

describe('createRoster', () => {
  it('reads teams, players, batting orders, bowlers and keepers', () => {
    expect(roster.team('KOL').name).toBe('Kolkata Comets');
    expect(roster.player('p7')).toMatchObject({ name: 'Arjun Rao', teamId: 'MUM' });
    expect(roster.battingOrder('MUM')).toHaveLength(11);
    expect(roster.battingOrder('MUM')[0]).toBe('p1');
    expect(roster.bowlers('KOL')).toEqual(['q3', 'q7', 'q8', 'q9', 'q10']);
    expect(roster.wicketKeeper('KOL')).toBe('q5');
  });

  it('starts an innings against the other team', () => {
    const s = roster.startInnings({ game: 3, innings: 1, battingTeam: 'MUM', oversPerInnings: 20 });
    expect(s).toMatchObject({ battingTeam: 'MUM', bowlingTeam: 'KOL', strikerId: 'p1', game: 3 });
    const c = roster.startInnings({
      game: 3,
      innings: 2,
      battingTeam: 'KOL',
      oversPerInnings: 20,
      target: 150,
    });
    expect(c).toMatchObject({ bowlingTeam: 'MUM', target: 150 });
  });

  it('throws for unknown teams and players', () => {
    expect(() => roster.team('XYZ')).toThrow(RosterError);
    expect(() => roster.player('nobody')).toThrow(RosterError);
  });

  const withPlayers = (players: RosterTeam['players']): RosterTeam => ({ ...KOLKATA, players });
  it.each([
    ['10 players', withPlayers(KOLKATA.players.slice(0, 10)), /11 different/],
    [
      'a repeated player',
      withPlayers([...KOLKATA.players.slice(0, 10), KOLKATA.players[0]!]),
      /11 different/,
    ],
    [
      '4 bowlers',
      withPlayers(KOLKATA.players.map((p) => (p.id === 'q8' ? { ...p, bowls: false } : p))),
      /4 bowlers/,
    ],
    [
      'two keepers',
      withPlayers(KOLKATA.players.map((p) => (p.id === 'q1' ? { ...p, role: 'wk' as const } : p))),
      /one wicket-keeper/,
    ],
  ])('rejects a team with %s', (_name, team, message) => {
    expect(() => createRoster([team, MUMBAI])).toThrow(message);
  });

  it('rejects the same team twice and a player in both teams', () => {
    expect(() => createRoster([KOLKATA, KOLKATA])).toThrow(/different/);
    const clash = { ...MUMBAI, players: [KOLKATA.players[0]!, ...MUMBAI.players.slice(1)] };
    expect(() => createRoster([KOLKATA, clash])).toThrow(/both teams/);
  });
});

describe('bowlerFor', () => {
  it('rotates the 5 bowlers by over and keeps the bowler for the rest of the over', () => {
    const s = roster.startInnings({ game: 1, innings: 1, battingTeam: 'KOL', oversPerInnings: 20 });
    expect(roster.bowlerFor(s)).toBe('p4');
    expect(roster.bowlerFor({ ...s, legalBalls: 6, lastOverBowlerId: 'p4' })).toBe('p7');
    expect(roster.bowlerFor({ ...s, legalBalls: 3, overDeliveries: 4, bowlerId: 'p4' })).toBe('p4');
  });

  it('never repeats last over’s bowler, even for a state built by hand', () => {
    const s = roster.startInnings({ game: 1, innings: 1, battingTeam: 'KOL', oversPerInnings: 20 });
    expect(roster.bowlerFor({ ...s, legalBalls: 6, lastOverBowlerId: 'p7' })).toBe('p8');
  });

  it('across 50 simulated innings nobody bowls consecutive overs or more than 4', () => {
    const rng = new Rng(2026);
    for (let i = 0; i < 50; i++) {
      const battingTeam = i % 2 === 0 ? 'KOL' : 'MUM';
      let state = roster.startInnings({
        game: i + 1,
        innings: 1,
        battingTeam,
        oversPerInnings: 20,
      });
      const overBowlers: string[] = [];
      for (;;) {
        const bowler = roster.bowlerFor(state);
        const {
          state: next,
          ball,
          events,
        } = applyBall(state, nextDelivery(state, rng, roster), bowler);
        if (ball.deliveryInOver === 1) overBowlers.push(bowler);
        if (events.some((e) => e.type === 'innings_end')) break;
        state = next;
      }
      for (let o = 1; o < overBowlers.length; o++) {
        expect(overBowlers[o]).not.toBe(overBowlers[o - 1]);
      }
      const perBowler = new Map<string, number>();
      for (const b of overBowlers) perBowler.set(b, (perBowler.get(b) ?? 0) + 1);
      expect(Math.max(...perBowler.values())).toBeLessThanOrEqual(20 / 5);
      expect(overBowlers.length).toBeLessThanOrEqual(20);
      expect(
        [...perBowler.keys()].every((b) => roster.bowlers(state.bowlingTeam).includes(b)),
      ).toBe(true);
    }
  });
});
