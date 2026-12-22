// Ball replay (DATABASE §5.2): a primary-key range scan.
import { and, asc, eq, gt } from 'drizzle-orm';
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
  };
}

export type BallsRepo = ReturnType<typeof createBallsRepo>;
