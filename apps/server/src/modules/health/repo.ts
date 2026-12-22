// Dependency probe for /api/health/details: the cheapest query that proves the pool can reach
// Postgres as the app role.
import { sql } from 'drizzle-orm';
import type { Db } from '../../db/client.js';

export interface MatchHead {
  lastSeq: number;
  lastBallAgeMs: number;
  /** Current leader fencing epoch. */
  epoch: number;
}

export function createHealthRepo(db: Db) {
  return {
    async ping(): Promise<void> {
      await db.execute(sql`select 1`);
    },
    /** Head of the live match: last committed seq and how long ago the snapshot moved. */
    async matchHead(matchId: string): Promise<MatchHead | null> {
      const { rows } = await db.execute<{ last_seq: string; age_ms: string; epoch: string }>(sql`
        SELECT s.last_seq, m.leader_epoch AS epoch,
               (extract(epoch FROM now() - s.updated_at) * 1000)::bigint AS age_ms
          FROM match_state s JOIN matches m ON m.id = s.match_id
         WHERE s.match_id = ${matchId}`);
      const row = rows[0];
      return row
        ? {
            lastSeq: Number(row.last_seq),
            lastBallAgeMs: Number(row.age_ms),
            epoch: Number(row.epoch),
          }
        : null;
    },
  };
}

export type HealthRepo = ReturnType<typeof createHealthRepo>;
