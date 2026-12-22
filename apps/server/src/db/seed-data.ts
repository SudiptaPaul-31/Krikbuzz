// Fictional teams and players (PRD §5): any likeness to real cricketers is unintended. Ids and
// the two names used in the API examples (p7 Arjun Rao, q3 Kabir Sen) match API.md.
import { DEFAULT_MATCH_ID } from '@krikbuzz/shared';

export type PlayerRole = 'bat' | 'bowl' | 'all' | 'wk';

export interface SeedPlayer {
  id: string;
  name: string;
  role: PlayerRole;
  bowls: boolean;
}

export interface SeedTeam {
  id: string;
  name: string;
  shortName: string;
  /** In batting order, 1 to 11. */
  players: readonly SeedPlayer[];
}

const p = (id: string, name: string, role: PlayerRole): SeedPlayer => ({
  id,
  name,
  role,
  bowls: role === 'bowl' || role === 'all',
});

export const KOLKATA: SeedTeam = {
  id: 'KOL',
  name: 'Kolkata Comets',
  shortName: 'KOL',
  players: [
    p('q1', 'Rohan Mitra', 'bat'),
    p('q2', 'Ishaan Ghosh', 'bat'),
    p('q3', 'Kabir Sen', 'all'),
    p('q4', 'Dev Banerjee', 'bat'),
    p('q5', 'Sayan Dutta', 'wk'),
    p('q6', 'Aniket Basu', 'bat'),
    p('q7', 'Nikhil Sarkar', 'all'),
    p('q8', 'Tanmay Roy', 'bowl'),
    p('q9', 'Subhro Chatterjee', 'bowl'),
    p('q10', 'Arnab Saha', 'bowl'),
    p('q11', 'Pritam Das', 'bat'),
  ],
};

export const MUMBAI: SeedTeam = {
  id: 'MUM',
  name: 'Mumbai Monsoons',
  shortName: 'MUM',
  players: [
    p('p1', 'Vikram Iyer', 'bat'),
    p('p2', 'Aditya Kulkarni', 'bat'),
    p('p3', 'Rahul Deshmukh', 'bat'),
    p('p4', 'Siddharth Naik', 'all'),
    p('p5', 'Omkar Patil', 'wk'),
    p('p6', 'Yash Joshi', 'bat'),
    p('p7', 'Arjun Rao', 'all'),
    p('p8', 'Pranav Gokhale', 'bowl'),
    p('p9', 'Kunal More', 'bowl'),
    p('p10', 'Tejas Sawant', 'bowl'),
    p('p11', 'Harsh Shetty', 'bat'),
  ],
};

export const TEAMS = [KOLKATA, MUMBAI] as const;

export const DEMO_MATCH = {
  id: DEFAULT_MATCH_ID,
  title: `${KOLKATA.name} vs ${MUMBAI.name}`,
  teamAId: KOLKATA.id,
  teamBId: MUMBAI.id,
  /** Kolkata bat first in game 1; the simulator alternates from there. */
  firstBatting: KOLKATA,
  firstBowling: MUMBAI,
  /** Fixed PRNG seed: the same seed always plays the same game. */
  rngSeed: 20_261_227,
} as const;

export const BOWLERS_PER_TEAM = 5;
export const PLAYERS_PER_TEAM = 11;

/** Throws if a team breaks the roster rules the simulator relies on (DATABASE.md §4.3). */
export function assertRoster(team: SeedTeam): void {
  const bowlers = team.players.filter((pl) => pl.bowls).length;
  const wicketKeepers = team.players.filter((pl) => pl.role === 'wk').length;
  if (team.players.length !== PLAYERS_PER_TEAM) {
    throw new Error(`${team.id}: ${team.players.length} players, need ${PLAYERS_PER_TEAM}`);
  }
  if (bowlers !== BOWLERS_PER_TEAM) {
    throw new Error(`${team.id}: ${bowlers} bowlers, need ${BOWLERS_PER_TEAM}`);
  }
  if (wicketKeepers !== 1) throw new Error(`${team.id}: ${wicketKeepers} wicket-keepers, need 1`);
}
