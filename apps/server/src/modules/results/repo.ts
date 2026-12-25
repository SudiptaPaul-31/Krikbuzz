// Earlier games' results (DATABASE §5.10): the last ball of each innings of the games before the
// current one, read from balls_over_idx. At most `limit` games of about 260 balls each.
import type { Score } from '@krikbuzz/shared';
import { sql } from 'drizzle-orm';
import type { Db } from '../../db/client.js';

export interface InningsEnd {
  game: number;
  innings: number;
  battingTeamId: string;
  score: Score;
  /** The game's first ball and this innings' last ball, for fetching the game's balls. */
  firstSeq: number;
  lastSeq: number;
}

export function createResultsRepo(db: Db) {
  return {
    async currentGame(matchId: string): Promise<number | null> {
      const res = await db.execute<{ game_no: number }>(sql`
        SELECT game_no FROM match_state WHERE match_id = ${matchId}`);
      return res.rows[0]?.game_no ?? null;
    },

    /** Newest game first, innings 1 before 2. */
    async inningsEnds(matchId: string, current: number, limit: number): Promise<InningsEnd[]> {
      const res = await db.execute<{
        game_no: number;
        innings: number;
        batting_team_id: string;
        score: Score;
        first_seq: string | number;
        last_seq: string | number;
      }>(sql`
        SELECT DISTINCT ON (game_no, innings) game_no, innings, batting_team_id, score,
               seq AS last_seq, min(seq) OVER (PARTITION BY game_no) AS first_seq
          FROM balls
         WHERE match_id = ${matchId}
           AND game_no < ${current}
           AND game_no >= ${current - limit}
         ORDER BY game_no DESC, innings, seq DESC`);
      return res.rows.map((r) => ({
        game: r.game_no,
        innings: r.innings,
        battingTeamId: r.batting_team_id,
        score: r.score,
        firstSeq: Number(r.first_seq),
        lastSeq: Number(r.last_seq),
      }));
    },
  };
}

export type ResultsRepo = ReturnType<typeof createResultsRepo>;
