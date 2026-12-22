// What Ask the match reads (AGENTS §5.4, DATABASE §5.7), on the read-only `krikbuzz_ai_ro` pool:
// the match snapshot and this game's balls up to it. Two reads per question; the tools then work
// from this one snapshot, so every fact in an answer describes the same instant.
import type { ExtraType, Innings, Score, ScoredBall, WicketKind } from '@krikbuzz/shared';
import { sql } from 'drizzle-orm';
import type { Db } from '../../../db/client.js';

export interface AskSnapshot {
  matchId: string;
  game: number;
  innings: Innings;
  /** `match_state.last_seq`: the ball every fact is "as of". */
  asOfSeq: number;
  runs: number;
  wickets: number;
  legalBalls: number;
  target: number | null;
  oversPerInnings: number;
  strikerId: string;
  nonStrikerId: string;
  battingTeam: string;
  bowlingTeam: string;
}

export type AskBall = ScoredBall & { seq: number };

export interface AskData {
  snapshot: AskSnapshot;
  /** This game's balls with `seq <= asOfSeq`, in order. */
  balls: AskBall[];
  /** Every player of both teams: id → name. */
  players: ReadonlyMap<string, string>;
}

type SnapshotRow = Record<string, unknown> & {
  game_no: number;
  innings: number;
  last_seq: string;
  runs: number;
  wickets: number;
  legal_balls: number;
  target: number | null;
  overs_per_innings: number;
  striker_id: string;
  non_striker_id: string;
  batting_team: string;
  bowling_team: string;
};

export type BallRow = Record<string, unknown> & {
  seq: string;
  game_no: number;
  innings: number;
  batting_team_id: string;
  over: number;
  legal_in_over: number;
  delivery_in_over: number;
  striker_id: string;
  non_striker_id: string;
  bowler_id: string;
  runs_bat: number;
  extra_type: string;
  extra_runs: number;
  is_legal: boolean;
  wicket_kind: string | null;
  player_out_id: string | null;
  fielder_id: string | null;
  score: Score;
};

export function toBall(r: BallRow): AskBall {
  const ball = r.is_legal ? r.legal_in_over : r.legal_in_over + 1;
  return {
    seq: Number(r.seq),
    game: r.game_no,
    innings: r.innings as Innings,
    battingTeam: r.batting_team_id,
    over: r.over,
    ball,
    legalInOver: r.legal_in_over,
    deliveryInOver: r.delivery_in_over,
    display: `${r.over}.${ball}`,
    strikerId: r.striker_id,
    nonStrikerId: r.non_striker_id,
    bowlerId: r.bowler_id,
    runsBat: r.runs_bat,
    extras: { type: r.extra_type as ExtraType, runs: r.extra_runs },
    isLegal: r.is_legal,
    wicket:
      r.wicket_kind && r.player_out_id
        ? {
            kind: r.wicket_kind as WicketKind,
            playerOutId: r.player_out_id,
            fielderId: r.fielder_id,
          }
        : null,
    score: r.score,
  };
}

export function createAskRepo(db: Db) {
  return {
    /** The snapshot, this game's balls up to it and the roster; null for an unknown match. */
    async load(matchId: string): Promise<AskData | null> {
      const snap = await db.execute<SnapshotRow>(sql`
        SELECT s.game_no, s.innings, s.last_seq, s.runs, s.wickets, s.legal_balls, s.target,
               m.overs_per_innings, s.striker_id, s.non_striker_id,
               bt.name AS batting_team, bw.name AS bowling_team
          FROM match_state s
          JOIN matches m ON m.id = s.match_id
          JOIN teams bt ON bt.id = s.batting_team_id
          JOIN teams bw ON bw.id = s.bowling_team_id
         WHERE s.match_id = ${matchId}`);
      const s = snap.rows[0];
      if (!s) return null;
      const asOfSeq = Number(s.last_seq);
      const [balls, players] = await Promise.all([
        db.execute<BallRow>(sql`
          SELECT seq, game_no, innings, batting_team_id, over, legal_in_over, delivery_in_over,
                 striker_id, non_striker_id, bowler_id, runs_bat, extra_type, extra_runs, is_legal,
                 wicket_kind, player_out_id, fielder_id, score
            FROM balls
           WHERE match_id = ${matchId} AND game_no = ${s.game_no} AND seq <= ${asOfSeq}
           ORDER BY seq`),
        db.execute<{ id: string; name: string }>(sql`
          SELECT p.id, p.name
            FROM players p
            JOIN matches m ON p.team_id IN (m.team_a_id, m.team_b_id)
           WHERE m.id = ${matchId}`),
      ]);
      return {
        snapshot: {
          matchId,
          game: s.game_no,
          innings: s.innings as Innings,
          asOfSeq,
          runs: s.runs,
          wickets: s.wickets,
          legalBalls: s.legal_balls,
          target: s.target,
          oversPerInnings: s.overs_per_innings,
          strikerId: s.striker_id,
          nonStrikerId: s.non_striker_id,
          battingTeam: s.batting_team,
          bowlingTeam: s.bowling_team,
        },
        balls: balls.rows.map(toBall),
        players: new Map(players.rows.map((p) => [p.id, p.name])),
      };
    },
  };
}

export type AskRepo = ReturnType<typeof createAskRepo>;
