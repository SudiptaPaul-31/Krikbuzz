// Leaderboard reads from the ledger (DATABASE §5.4): the source of truth behind the Redis ZSETs,
// the fallback when Redis is down, and the tie-breakers (exact hits, first prediction) Redis lacks.
import { sql } from 'drizzle-orm';
import type { Db } from '../../db/client.js';

export interface Standing {
  userId: string;
  name: string;
  points: number;
  exact: number;
  near: number;
  /** When the user's first scored prediction in scope was made. */
  firstAt: Date;
}

export interface RankedStanding extends Standing {
  rank: number;
}

type Row = {
  user_id: string;
  name: string;
  points: number;
  exact: number;
  near: number;
  first_at: Date | string;
  rank?: string | number;
};

const toStanding = (r: Row): Standing => ({
  userId: r.user_id,
  name: r.name,
  points: Number(r.points),
  exact: Number(r.exact),
  near: Number(r.near),
  firstAt: new Date(r.first_at),
});

/** Scored predictions of a match, or of one game of it. */
const scope = (matchId: string, game: number | null) =>
  game === null
    ? sql`p.match_id = ${matchId} AND p.status = 'scored'`
    : sql`p.match_id = ${matchId} AND p.status = 'scored' AND p.game_no = ${game}`;

const totals = (matchId: string, game: number | null) => sql`
  SELECT p.user_id,
         u.name,
         sum(p.points)::int                         AS points,
         count(*) FILTER (WHERE p.points = 10)::int AS exact,
         count(*) FILTER (WHERE p.points = 3)::int  AS near,
         -- Milliseconds, so ties here match ties in JavaScript (Date has no microseconds).
         date_trunc('milliseconds', min(p.created_at)) AS first_at
    FROM predictions p
    JOIN users u ON u.id = p.user_id
   WHERE ${scope(matchId, game)}
   GROUP BY p.user_id, u.name`;

export function createLeaderboardRepo(db: Db) {
  return {
    /** The current game of a match, or null for an unknown match. */
    async currentGame(matchId: string): Promise<number | null> {
      const res = await db.execute<{ game_no: number }>(
        sql`SELECT game_no FROM match_state WHERE match_id = ${matchId}`,
      );
      return res.rows[0]?.game_no ?? null;
    },

    /** The top `limit`, ranked: points desc, exact desc, first prediction asc; full ties share. */
    async top(matchId: string, game: number | null, limit: number): Promise<RankedStanding[]> {
      const res = await db.execute<Row>(sql`
        WITH t AS (${totals(matchId, game)})
        SELECT *, rank() OVER (ORDER BY points DESC, exact DESC, first_at ASC) AS rank
          FROM t
         ORDER BY rank, user_id
         LIMIT ${limit}`);
      return res.rows.map((r) => ({ ...toStanding(r), rank: Number(r.rank) }));
    },

    /** One user's standing and rank, or null with no scored prediction in scope. */
    async rankOf(matchId: string, game: number | null, userId: string) {
      const res = await db.execute<Row>(sql`
        WITH t AS (${totals(matchId, game)}),
             r AS (SELECT *, rank() OVER (ORDER BY points DESC, exact DESC, first_at ASC) AS rank
                     FROM t)
        SELECT * FROM r WHERE user_id = ${userId}`);
      const row = res.rows[0];
      return row ? { ...toStanding(row), rank: Number(row.rank) } : null;
    },

    /** Name and tie-breakers for the users Redis picked (points come from Redis). */
    async standings(matchId: string, game: number | null, userIds: string[]): Promise<Standing[]> {
      if (userIds.length === 0) return [];
      const ids = sql.join(
        userIds.map((id) => sql`${id}::uuid`),
        sql`, `,
      );
      const res = await db.execute<Row>(sql`
        WITH t AS (${totals(matchId, game)}) SELECT * FROM t WHERE user_id IN (${ids})`);
      return res.rows.map(toStanding);
    },

    /** Every user's points in scope: the rebuild source. */
    async pointsByUser(
      matchId: string,
      game: number | null,
    ): Promise<Array<{ userId: string; points: number }>> {
      const res = await db.execute<{ user_id: string; points: number }>(sql`
        SELECT p.user_id, sum(p.points)::int AS points
          FROM predictions p
         WHERE ${scope(matchId, game)}
         GROUP BY p.user_id`);
      return res.rows.map((r) => ({ userId: r.user_id, points: Number(r.points) }));
    },

    /**
     * Overs scored in the last few minutes. A rebuild marks them applied, so an over whose
     * projection was still in flight (e.g. from the previous leader) can't be counted twice.
     */
    async recentlyScoredOvers(
      matchId: string,
      withinSeconds: number,
    ): Promise<Array<{ game: number; innings: number; over: number }>> {
      const res = await db.execute<{ game_no: number; innings: number; over: number }>(sql`
        SELECT DISTINCT game_no, innings, over
          FROM predictions
         WHERE match_id = ${matchId} AND status = 'scored'
           AND resolved_at > now() - make_interval(secs => ${withinSeconds})`);
      return res.rows.map((r) => ({ game: r.game_no, innings: r.innings, over: r.over }));
    },
  };
}

export type LeaderboardRepo = ReturnType<typeof createLeaderboardRepo>;
