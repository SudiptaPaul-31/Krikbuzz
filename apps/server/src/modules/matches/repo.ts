// Reads for GET /api/matches and /api/matches/:id (API §4.3). Teams and players are static, so
// the service caches them; the match row and snapshot are read on every request.
import { and, asc, eq, inArray } from 'drizzle-orm';
import type { Db } from '../../db/client.js';
import { balls, matches, matchState, players, teams } from '../../db/schema.js';
import type { BallRow } from '../balls/mapper.js';

export type MatchRow = typeof matches.$inferSelect;
export type MatchStateRow = typeof matchState.$inferSelect;

export function createMatchesRepo(db: Db) {
  return {
    async matchIds(): Promise<string[]> {
      const rows = await db.select({ id: matches.id }).from(matches).orderBy(asc(matches.id));
      return rows.map((r) => r.id);
    },

    /** The match and its snapshot, or null if there is no such match. */
    async current(matchId: string): Promise<{ match: MatchRow; state: MatchStateRow } | null> {
      const [row] = await db
        .select({ match: matches, state: matchState })
        .from(matches)
        .innerJoin(matchState, eq(matchState.matchId, matches.id))
        .where(eq(matches.id, matchId));
      return row ?? null;
    },

    /** Both teams, players in batting order. */
    async squads(teamIds: string[]) {
      const [teamRows, playerRows] = await Promise.all([
        db.select().from(teams).where(inArray(teams.id, teamIds)),
        db
          .select({ id: players.id, name: players.name, teamId: players.teamId })
          .from(players)
          .where(inArray(players.teamId, teamIds))
          .orderBy(asc(players.battingOrder)),
      ]);
      return { teams: teamRows, players: playerRows };
    },

    /** Every delivery of one innings, in seq order (balls_over_idx). At most ~150 rows. */
    async inningsBalls(matchId: string, game: number, innings: number): Promise<BallRow[]> {
      return db
        .select()
        .from(balls)
        .where(and(eq(balls.matchId, matchId), eq(balls.gameNo, game), eq(balls.innings, innings)))
        .orderBy(asc(balls.seq));
    },
  };
}

export type MatchesRepo = ReturnType<typeof createMatchesRepo>;
