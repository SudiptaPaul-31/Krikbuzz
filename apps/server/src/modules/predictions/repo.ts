// Prediction insert under the over lock (DATABASE §5.3) and the user's own predictions.
import { and, desc, eq, sql } from 'drizzle-orm';
import type { Db } from '../../db/client.js';
import { PG, pgErrorOf } from '../../db/errors.js';
import { matchState, predictions } from '../../db/schema.js';

export type PredictionRow = typeof predictions.$inferSelect;

export interface NewPrediction {
  id: string;
  userId: string;
  matchId: string;
  innings: number;
  over: number;
  bucket: string;
}

/** Where the match is now, for deriving `locked`. */
export interface Position {
  gameNo: number;
  innings: number;
  lastBallOver: number;
}

export type InsertResult =
  { kind: 'created'; row: PredictionRow } | { kind: 'locked' } | { kind: 'exists'; gameNo: number };

const UNIQUE_KEY = 'predictions_one_per_over_key';

type RawRow = {
  id: string;
  user_id: string;
  match_id: string;
  game_no: number;
  innings: number;
  over: number;
  bucket: string;
  status: string;
  points: number | null;
  actual_runs: number | null;
  created_at: Date | string;
  resolved_at: Date | string | null;
};

const fromRaw = (r: RawRow): PredictionRow => ({
  id: r.id,
  userId: r.user_id,
  matchId: r.match_id,
  gameNo: r.game_no,
  innings: r.innings,
  over: r.over,
  bucket: r.bucket,
  status: r.status,
  points: r.points,
  actualRuns: r.actual_runs,
  createdAt: new Date(r.created_at),
  resolvedAt: r.resolved_at === null ? null : new Date(r.resolved_at),
});

export function createPredictionsRepo(db: Db) {
  async function position(matchId: string): Promise<Position | null> {
    const [row] = await db
      .select({
        gameNo: matchState.gameNo,
        innings: matchState.innings,
        lastBallOver: matchState.lastBallOver,
      })
      .from(matchState)
      .where(eq(matchState.matchId, matchId));
    return row ?? null;
  }

  return {
    position,

    /**
     * Inserts only while the over has no delivery. `FOR SHARE` on the match_state row waits for an
     * in-flight ball transaction (which holds `FOR UPDATE`) and then reads its result, so a
     * prediction is either committed before the over's first ball or rejected.
     */
    async insertIfOpen(p: NewPrediction): Promise<InsertResult> {
      try {
        const res = await db.execute<RawRow>(sql`
          WITH s AS (
            SELECT game_no, innings, last_ball_over
              FROM match_state
             WHERE match_id = ${p.matchId}
               FOR SHARE
          )
          INSERT INTO predictions (id, user_id, match_id, game_no, innings, over, bucket)
          SELECT ${p.id}, ${p.userId}, ${p.matchId}, s.game_no, ${p.innings}, ${p.over}, ${p.bucket}
            FROM s
           WHERE (${p.innings}::smallint = s.innings AND ${p.over}::smallint > s.last_ball_over)
              OR (${p.innings}::smallint = s.innings + 1 AND ${p.over}::smallint = 0)
          RETURNING *`);
        const row = res.rows[0];
        return row ? { kind: 'created', row: fromRaw(row) } : { kind: 'locked' };
      } catch (err) {
        const pgError = pgErrorOf(err);
        if (pgError?.code === PG.UNIQUE_VIOLATION && pgError.constraint === UNIQUE_KEY) {
          // The conflicting row is in the game the insert read; the caller looks it up.
          const at = await position(p.matchId);
          return { kind: 'exists', gameNo: at?.gameNo ?? 0 };
        }
        throw err;
      }
    },

    async findOne(
      userId: string,
      matchId: string,
      gameNo: number,
      innings: number,
      over: number,
    ): Promise<PredictionRow | null> {
      const [row] = await db
        .select()
        .from(predictions)
        .where(
          and(
            eq(predictions.userId, userId),
            eq(predictions.matchId, matchId),
            eq(predictions.gameNo, gameNo),
            eq(predictions.innings, innings),
            eq(predictions.over, over),
          ),
        );
      return row ?? null;
    },

    /** Newest first; `gameNo` limits to one game. Uses the unique key's (user_id, match_id) prefix. */
    async findMine(
      userId: string,
      matchId: string,
      gameNo: number | null,
      limit: number,
    ): Promise<PredictionRow[]> {
      return db
        .select()
        .from(predictions)
        .where(
          and(
            eq(predictions.userId, userId),
            eq(predictions.matchId, matchId),
            gameNo === null ? undefined : eq(predictions.gameNo, gameNo),
          ),
        )
        .orderBy(desc(predictions.createdAt), desc(predictions.id))
        .limit(limit);
    },
  };
}

export type PredictionsRepo = ReturnType<typeof createPredictionsRepo>;
