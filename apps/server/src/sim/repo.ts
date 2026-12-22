// Simulator queries outside the ball transaction: the leader's fencing epoch, the roster, and the
// snapshot head for health and admin responses.
import { and, asc, eq, sql } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { matches, matchState, players, teams } from '../db/schema.js';
import { createRoster, type Roster, type RosterTeam } from './roster.js';

export class MatchNotFoundError extends Error {
  constructor(matchId: string) {
    super(`Match ${matchId} is not in the database. Run the seed (pnpm seed).`);
    this.name = 'MatchNotFoundError';
  }
}

export function createSimRepo(db: Db) {
  return {
    /**
     * Takes a new fencing token (ARCHITECTURE §3.3 step 2). Every ball transaction checks it, so
     * once this returns, any older leader's writes roll back.
     */
    async takeEpoch(matchId: string): Promise<number> {
      const [row] = await db
        .update(matches)
        .set({ leaderEpoch: sql`${matches.leaderEpoch} + 1`, updatedAt: sql`now()` })
        .where(eq(matches.id, matchId))
        .returning({ epoch: matches.leaderEpoch });
      if (!row) throw new MatchNotFoundError(matchId);
      return row.epoch;
    },

    /** Both teams of the match, players in batting order. */
    async loadRoster(matchId: string): Promise<Roster> {
      const [match] = await db
        .select({ a: matches.teamAId, b: matches.teamBId })
        .from(matches)
        .where(eq(matches.id, matchId));
      if (!match) throw new MatchNotFoundError(matchId);
      const load = async (teamId: string): Promise<RosterTeam> => {
        const [team] = await db.select().from(teams).where(eq(teams.id, teamId));
        if (!team) throw new MatchNotFoundError(matchId);
        const squad = await db
          .select({ id: players.id, name: players.name, role: players.role, bowls: players.bowls })
          .from(players)
          .where(eq(players.teamId, teamId))
          .orderBy(asc(players.battingOrder));
        return {
          id: team.id,
          name: team.name,
          shortName: team.shortName,
          players: squad.map((p) => ({
            ...p,
            role: p.role as RosterTeam['players'][number]['role'],
          })),
        };
      };
      return createRoster([await load(match.a), await load(match.b)]);
    },

    /**
     * Records whether the leader is bowling (`live`) or paused, for every instance's reads.
     * Fenced like a ball, so a deposed leader can't overwrite its successor.
     */
    async setStatus(matchId: string, epoch: number, status: 'live' | 'paused'): Promise<void> {
      await db
        .update(matches)
        .set({ status, updatedAt: sql`now()` })
        .where(and(eq(matches.id, matchId), eq(matches.leaderEpoch, epoch)));
    },

    /** Last committed ball and when the snapshot last moved. */
    async head(matchId: string): Promise<{ lastSeq: number; updatedAt: Date } | null> {
      const [row] = await db
        .select({ lastSeq: matchState.lastSeq, updatedAt: matchState.updatedAt })
        .from(matchState)
        .where(eq(matchState.matchId, matchId));
      return row ?? null;
    },
  };
}

export type SimRepo = ReturnType<typeof createSimRepo>;
