// Match messages carried on the bus and sent to fans (API.md §5.3). The bus carries exactly the
// wire shape, so a hub can send what it receives without reshaping it.
import type { Bucket, Innings, Score } from '@krikbuzz/shared';
import type { WireBall } from '../modules/balls/mapper.js';

/** A live ball: `ts` is when the leader published it (API §3.4). */
export type BallMessage = WireBall & { ts: number };

export interface TeamRef {
  id: string;
  name: string;
  shortName: string;
}

export interface OverEndMessage {
  type: 'over_end';
  matchId: string;
  game: number;
  innings: Innings;
  over: number;
  runs: number;
  wickets: number;
  bucket: Bucket;
  score: Score;
  atSeq: number;
}

export interface PredictionWindowMessage {
  type: 'prediction_window';
  matchId: string;
  game: number;
  innings: Innings;
  over: number;
  status: 'open' | 'locked';
  atSeq: number;
}

export interface InningsEndMessage {
  type: 'innings_end';
  matchId: string;
  game: number;
  innings: Innings;
  score: Score;
  /** The chase target for innings 2, or null after the second innings. */
  target: number | null;
  atSeq: number;
}

export interface GameStartMessage {
  type: 'game_start';
  matchId: string;
  game: number;
  battingTeam: TeamRef;
  bowlingTeam: TeamRef;
  atSeq: number;
}

/** Everything the simulator publishes. Later tasks add commentary, chat and leaderboard. */
export type MatchMessage =
  BallMessage | OverEndMessage | PredictionWindowMessage | InningsEndMessage | GameStartMessage;

export type MatchMessageType = MatchMessage['type'];

const TYPES: ReadonlySet<string> = new Set<MatchMessageType>([
  'ball',
  'over_end',
  'prediction_window',
  'innings_end',
  'game_start',
]);

/** A cheap shape check for messages read off Redis: known type and the matching match id. */
export function isMatchMessage(value: unknown, matchId: string): value is MatchMessage {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as { type?: unknown; matchId?: unknown };
  return typeof v.type === 'string' && TYPES.has(v.type) && v.matchId === matchId;
}
