// The two teams the simulator plays with (PRD §8, FEATURES F3 step 1): batting orders, bowlers,
// fielders, and a bowler rotation in which nobody bowls two overs running. Loaded once at start
// (from the database in the ball writer, from seed data in tests) and read-only afterwards.
import { CRICKET, startInnings, type InningsState } from '@krikbuzz/shared';

export interface RosterPlayer {
  id: string;
  name: string;
  role: 'bat' | 'bowl' | 'all' | 'wk';
  bowls: boolean;
}

export interface RosterTeam {
  id: string;
  name: string;
  shortName: string;
  /** In batting order, 1 to 11. */
  players: readonly RosterPlayer[];
}

export const PLAYERS_PER_TEAM = 11;
export const BOWLERS_PER_TEAM = 5;

export interface Roster {
  team(teamId: string): RosterTeam;
  player(playerId: string): RosterPlayer & { teamId: string };
  /** Player ids in batting order. */
  battingOrder(teamId: string): readonly string[];
  /** The 5 bowlers, in the order they rotate. */
  bowlers(teamId: string): readonly string[];
  wicketKeeper(teamId: string): string;
  /**
   * Bowler of the next delivery: the current bowler mid-over, otherwise the next bowler in the
   * rotation for that over. Over n goes to bowler n mod 5, so in 20 overs each of the 5 bowls
   * exactly 4 (the T20 limit) and nobody bowls consecutive overs.
   */
  bowlerFor(state: InningsState): string;
  /** A fresh innings for `battingTeam` against the other team. */
  startInnings(input: {
    game: number;
    innings: 1 | 2;
    battingTeam: string;
    oversPerInnings: number;
    target?: number | null;
  }): InningsState;
}

export class RosterError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RosterError';
  }
}

function check(team: RosterTeam): void {
  const ids = new Set(team.players.map((p) => p.id));
  if (team.players.length !== PLAYERS_PER_TEAM || ids.size !== PLAYERS_PER_TEAM) {
    throw new RosterError(`${team.id}: needs ${PLAYERS_PER_TEAM} different players.`);
  }
  const bowlers = team.players.filter((p) => p.bowls).length;
  if (bowlers !== BOWLERS_PER_TEAM) {
    throw new RosterError(`${team.id}: ${bowlers} bowlers, needs ${BOWLERS_PER_TEAM}.`);
  }
  if (team.players.filter((p) => p.role === 'wk').length !== 1) {
    throw new RosterError(`${team.id}: needs exactly one wicket-keeper.`);
  }
}

export function createRoster(teams: readonly [RosterTeam, RosterTeam]): Roster {
  teams.forEach(check);
  const [a, b] = teams;
  if (a.id === b.id) throw new RosterError('The two teams must be different.');

  const byTeam = new Map(teams.map((t) => [t.id, t]));
  const players = new Map<string, RosterPlayer & { teamId: string }>();
  for (const t of teams) {
    for (const p of t.players) {
      if (players.has(p.id)) throw new RosterError(`Player ${p.id} is in both teams.`);
      players.set(p.id, { ...p, teamId: t.id });
    }
  }

  const team = (teamId: string): RosterTeam => {
    const t = byTeam.get(teamId);
    if (!t) throw new RosterError(`Unknown team ${teamId}.`);
    return t;
  };
  const orders = new Map(teams.map((t) => [t.id, t.players.map((p) => p.id)]));
  const bowlerLists = new Map(
    teams.map((t) => [t.id, t.players.filter((p) => p.bowls).map((p) => p.id)]),
  );

  return {
    team,
    player(playerId) {
      const p = players.get(playerId);
      if (!p) throw new RosterError(`Unknown player ${playerId}.`);
      return p;
    },
    battingOrder: (teamId) => orders.get(team(teamId).id)!,
    bowlers: (teamId) => bowlerLists.get(team(teamId).id)!,
    wicketKeeper: (teamId) => team(teamId).players.find((p) => p.role === 'wk')!.id,
    bowlerFor(state) {
      if (state.overDeliveries > 0 && state.bowlerId) return state.bowlerId;
      const list = bowlerLists.get(team(state.bowlingTeam).id)!;
      const over = Math.floor(state.legalBalls / CRICKET.BALLS_PER_OVER);
      const pick = list[over % list.length]!;
      // Only reachable if a state was built by hand; keeps the law even then.
      return pick === state.lastOverBowlerId ? list[(over + 1) % list.length]! : pick;
    },
    startInnings({ game, innings, battingTeam, oversPerInnings, target }) {
      const batting = team(battingTeam);
      const bowling = batting.id === a.id ? b : a;
      return startInnings({
        game,
        innings,
        battingTeam: batting.id,
        bowlingTeam: bowling.id,
        battingOrder: orders.get(batting.id)!,
        oversPerInnings,
        target: target ?? null,
      });
    },
  };
}
