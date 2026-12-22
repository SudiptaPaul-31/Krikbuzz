// What the innings summary reads and writes (AGENTS §5.5, DATABASE §5.7-style reads): one
// innings' balls with the names to word them, and the idempotent store of the finished card.
import { sql } from 'drizzle-orm';
import type { Db } from '../../../db/client.js';
import { toBall, type AskBall, type BallRow } from '../ask/repo.js';

export interface InningsInput {
  game: number;
  innings: 1 | 2;
  balls: AskBall[];
  players: ReadonlyMap<string, string>;
  teams: ReadonlyMap<string, string>;
}

export interface StoredSummary {
  game: number;
  innings: 1 | 2;
  summary: string;
  highlights: string[];
  source: 'llm' | 'template';
  asOfSeq: number;
}

type SummaryRow = Record<string, unknown> & {
  game_no: number;
  innings: number;
  summary: string;
  highlights: string[];
  source: 'llm' | 'template';
  as_of_seq: string;
};

const toStored = (r: SummaryRow): StoredSummary => ({
  game: r.game_no,
  innings: r.innings as 1 | 2,
  summary: r.summary,
  highlights: r.highlights,
  source: r.source,
  asOfSeq: Number(r.as_of_seq),
});

export function createSummaryRepo(db: Db) {
  return {
    /** One innings' balls in order, with player and team names; null if it has no balls. */
    async innings(matchId: string, game: number, innings: 1 | 2): Promise<InningsInput | null> {
      const [balls, players, teams] = await Promise.all([
        db.execute<BallRow>(sql`
          SELECT seq, game_no, innings, batting_team_id, over, legal_in_over, delivery_in_over,
                 striker_id, non_striker_id, bowler_id, runs_bat, extra_type, extra_runs, is_legal,
                 wicket_kind, player_out_id, fielder_id, score
            FROM balls
           WHERE match_id = ${matchId} AND game_no = ${game} AND innings = ${innings}
           ORDER BY seq`),
        db.execute<{ id: string; name: string }>(sql`
          SELECT p.id, p.name FROM players p
            JOIN matches m ON p.team_id IN (m.team_a_id, m.team_b_id)
           WHERE m.id = ${matchId}`),
        db.execute<{ id: string; name: string }>(sql`
          SELECT t.id, t.name FROM teams t
            JOIN matches m ON t.id IN (m.team_a_id, m.team_b_id)
           WHERE m.id = ${matchId}`),
      ]);
      if (balls.rows.length === 0) return null;
      return {
        game,
        innings,
        balls: balls.rows.map(toBall),
        players: new Map(players.rows.map((p) => [p.id, p.name])),
        teams: new Map(teams.rows.map((t) => [t.id, t.name])),
      };
    },

    /** Where the match is now; null for an unknown match. */
    async position(matchId: string): Promise<{ game: number; innings: 1 | 2 } | null> {
      const res = await db.execute<{ game_no: number; innings: number }>(
        sql`SELECT game_no, innings FROM match_state WHERE match_id = ${matchId}`,
      );
      const r = res.rows[0];
      return r ? { game: r.game_no, innings: r.innings as 1 | 2 } : null;
    },

    /**
     * Finished innings of the current and previous game that have no summary yet: the ones a
     * leader that died mid-job, or a deploy, left behind.
     */
    async missing(matchId: string): Promise<Array<{ game: number; innings: 1 | 2 }>> {
      const res = await db.execute<{ game_no: number; innings: number }>(sql`
        WITH s AS (SELECT game_no, innings FROM match_state WHERE match_id = ${matchId}),
             played AS (
               SELECT DISTINCT b.game_no, b.innings FROM balls b, s
                WHERE b.match_id = ${matchId} AND b.game_no >= s.game_no - 1)
        SELECT p.game_no, p.innings FROM played p, s
         WHERE (p.game_no < s.game_no OR (p.innings = 1 AND s.innings = 2))
           AND NOT EXISTS (
             SELECT 1 FROM innings_summaries i
              WHERE i.match_id = ${matchId} AND i.game_no = p.game_no AND i.innings = p.innings)
         ORDER BY p.game_no, p.innings`);
      return res.rows.map((r) => ({ game: r.game_no, innings: r.innings as 1 | 2 }));
    },

    /** Stores a card once per innings; false if one was already there (a retry or a re-run). */
    async insert(matchId: string, s: StoredSummary): Promise<boolean> {
      const res = await db.execute(sql`
        INSERT INTO innings_summaries
               (match_id, game_no, innings, summary, highlights, source, as_of_seq)
        VALUES (${matchId}, ${s.game}, ${s.innings}, ${s.summary},
                ${JSON.stringify(s.highlights)}::jsonb, ${s.source}, ${s.asOfSeq})
        ON CONFLICT (match_id, game_no, innings) DO NOTHING
        RETURNING 1`);
      return res.rows.length === 1;
    },

    async get(matchId: string, game: number, innings: 1 | 2): Promise<StoredSummary | null> {
      const res = await db.execute<SummaryRow>(sql`
        SELECT game_no, innings, summary, highlights, source, as_of_seq
          FROM innings_summaries
         WHERE match_id = ${matchId} AND game_no = ${game} AND innings = ${innings}`);
      return res.rows[0] ? toStored(res.rows[0]) : null;
    },
  };
}

export type SummaryRepo = ReturnType<typeof createSummaryRepo>;
