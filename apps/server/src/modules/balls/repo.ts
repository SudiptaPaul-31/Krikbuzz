// Ball replay (DATABASE §5.2): a primary-key range scan.
import { and, asc, desc, eq, gt } from 'drizzle-orm';
import type { Db } from '../../db/client.js';
import { balls } from '../../db/schema.js';
import type { BallRow } from './mapper.js';

export function createBallsRepo(db: Db) {
  return {
    /** Balls with `seq > since`, ascending, at most `limit`. */
    async since(matchId: string, since: number, limit: number): Promise<BallRow[]> {
      return db
        .select()
        .from(balls)
        .where(and(eq(balls.matchId, matchId), gt(balls.seq, since)))
        .orderBy(asc(balls.seq))
        .limit(limit);
    },

    /** The newest `n` balls, ascending (for a WebSocket snapshot). */
    async latest(matchId: string, n: number): Promise<BallRow[]> {
      const rows = await db
        .select()
        .from(balls)
        .where(eq(balls.matchId, matchId))
        .orderBy(desc(balls.seq))
        .limit(n);
      return rows.reverse();
    },
  };
}

export type BallsRepo = ReturnType<typeof createBallsRepo>;
