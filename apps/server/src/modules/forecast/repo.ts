// Fan forecast votes (DATABASE §4.5b, §5.9): the tally for a game, a fan's own pick, and the vote
// itself, which only lands while the game it names is in its first innings.
import { sql } from 'drizzle-orm';
import type { Db } from '../../db/client.js';

export function createForecastRepo(db: Db) {
  return {
    /** Where the match is now. */
    async position(matchId: string): Promise<{ game: number; innings: number } | null> {
      const res = await db.execute<{ game_no: number; innings: number }>(sql`
        SELECT game_no, innings FROM match_state WHERE match_id = ${matchId}`);
      const row = res.rows[0];
      return row ? { game: row.game_no, innings: row.innings } : null;
    },

    /** Votes per team for one game (forecasts_tally_idx). */
    async tally(matchId: string, game: number): Promise<Map<string, number>> {
      const res = await db.execute<{ team_id: string; votes: number }>(sql`
        SELECT team_id, count(*)::int AS votes
          FROM forecasts
         WHERE match_id = ${matchId} AND game_no = ${game}
         GROUP BY team_id`);
      return new Map(res.rows.map((r) => [r.team_id, r.votes]));
    },

    async mine(matchId: string, game: number, userId: string): Promise<string | null> {
      const res = await db.execute<{ team_id: string }>(sql`
        SELECT team_id FROM forecasts
         WHERE match_id = ${matchId} AND game_no = ${game} AND user_id = ${userId}`);
      return res.rows[0]?.team_id ?? null;
    },

    /**
     * Casts or changes the fan's pick in one statement. It reads match_state FOR SHARE, so it
     * waits for an in-flight ball and sees its result: a vote that races the last ball of the
     * first innings either lands before it or finds the innings over. Returns the game voted in,
     * or null when voting has closed (or the game moved on).
     */
    async vote(matchId: string, game: number, userId: string, teamId: string) {
      const res = await db.execute<{ game_no: number }>(sql`
        WITH s AS (
          SELECT game_no, innings FROM match_state WHERE match_id = ${matchId} FOR SHARE
        )
        INSERT INTO forecasts (match_id, game_no, user_id, team_id)
        SELECT ${matchId}, s.game_no, ${userId}, ${teamId}
          FROM s
         WHERE s.innings = 1 AND s.game_no = ${game}
        ON CONFLICT (match_id, game_no, user_id)
        DO UPDATE SET team_id = EXCLUDED.team_id, updated_at = now()
        RETURNING game_no`);
      return res.rows[0]?.game_no ?? null;
    },
  };
}

export type ForecastRepo = ReturnType<typeof createForecastRepo>;
