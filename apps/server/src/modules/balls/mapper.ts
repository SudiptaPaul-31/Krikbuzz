// A stored `balls` row → the API §3.4 Ball, the one shape REST replay, WebSocket replay and live
// delivery all send. `ts` is stamped by whoever sends it, so it is not part of the mapping.
import type { ExtraType, Innings, PlayerRef, Score, WicketKind } from '@krikbuzz/shared';
import type { balls } from '../../db/schema.js';

export type BallRow = typeof balls.$inferSelect;

export interface WireBall {
  type: 'ball';
  seq: number;
  matchId: string;
  game: number;
  innings: Innings;
  over: number;
  ball: number;
  display: string;
  batter: PlayerRef;
  bowler: PlayerRef;
  runsBat: number;
  extras: { type: ExtraType; runs: number };
  isLegal: boolean;
  wicket: { kind: WicketKind; playerOut: PlayerRef; fielder: PlayerRef | null } | null;
  score: Score;
  commentary: string | null;
}

/** Looks a player up by id; the roster provides it (names never change mid-match). */
export type PlayerLookup = (id: string) => PlayerRef;

export function toWireBall(row: BallRow, player: PlayerLookup): WireBall {
  // For a wide or no-ball, `ball` is the legal ball still to be bowled (API §3.4).
  const ball = row.isLegal ? row.legalInOver : row.legalInOver + 1;
  return {
    type: 'ball',
    seq: row.seq,
    matchId: row.matchId,
    game: row.gameNo,
    innings: row.innings as Innings,
    over: row.over,
    ball,
    display: `${row.over}.${ball}`,
    batter: player(row.strikerId),
    bowler: player(row.bowlerId),
    runsBat: row.runsBat,
    extras: { type: row.extraType as ExtraType, runs: row.extraRuns },
    isLegal: row.isLegal,
    wicket:
      row.wicketKind && row.playerOutId
        ? {
            kind: row.wicketKind as WicketKind,
            playerOut: player(row.playerOutId),
            fielder: row.fielderId ? player(row.fielderId) : null,
          }
        : null,
    score: row.score as Score,
    commentary: row.commentary,
  };
}
