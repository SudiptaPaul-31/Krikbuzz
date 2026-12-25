// The wire shapes the server sends and the browser reads (API.md §3.4, §3.5, §5.3). Types only:
// one definition for both sides, so the client can't drift from the contract.
import type { Bucket, ExtraType, Innings, PlayerRef, WicketKind } from './schemas/common.js';
import type { Score } from './scoring/state.js';

export interface TeamRef {
  id: string;
  name: string;
  shortName: string;
}

/** API §3.4 Ball, without `ts` (stamped by whoever sends it). */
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

/** A ball as sent: `ts` is the server's send time (API §3.4). */
export type BallMessage = WireBall & { ts: number };

export interface BatterLine extends PlayerRef {
  runs: number;
  balls: number;
}

export interface BowlerLine extends PlayerRef {
  overs: string;
  runs: number;
  wickets: number;
}

/** API §3.5 Match state. */
export interface MatchState {
  game: number;
  innings: Innings;
  battingTeam: TeamRef;
  bowlingTeam: TeamRef;
  score: Score;
  requiredRate: number | null;
  striker: BatterLine;
  nonStriker: BatterLine;
  bowler: BowlerLine | null;
  lastSeq: number;
  simulator: 'running' | 'paused';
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

/** The innings summary card (API §5.3), sent once per innings after its `innings_end`. */
export interface InningsSummaryMessage {
  type: 'innings_summary';
  matchId: string;
  game: number;
  innings: Innings;
  summary: string;
  highlights: string[];
  /** The innings' last ball. */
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

/** One leaderboard row (API §3.7). Ties in points, exact hits and first prediction share a rank. */
export interface LeaderboardEntry {
  rank: number;
  userId: string;
  name: string;
  points: number;
  exact: number;
  near: number;
}

/** Top 20 of `all`, after each over that scored predictions. */
export interface LeaderboardMessage {
  type: 'leaderboard';
  matchId: string;
  scope: 'all';
  leaderboard: LeaderboardEntry[];
  atSeq: number;
}

/** The live state after a ball: batter and bowler figures for the scoreboard header. */
export interface StateMessage {
  type: 'state';
  matchId: string;
  state: MatchState;
  /** Equals `state.lastSeq`. */
  atSeq: number;
}

/** One fan's prediction settled (API §5.3); sent only to that fan's signed-in sockets. */
export interface PredictionResultMessage {
  type: 'prediction_result';
  matchId: string;
  game: number;
  innings: Innings;
  over: number;
  bucket: Bucket;
  status: 'scored' | 'void';
  /** null when void. */
  points: 0 | 3 | 10 | null;
  actualRuns: number | null;
  actualBucket: Bucket | null;
  atSeq: number;
}

export interface SnapshotMessage {
  type: 'snapshot';
  matchId: string;
  state: MatchState;
  recentBalls: BallMessage[];
  lastSeq: number;
}

export interface PongMessage {
  type: 'pong';
  t: number;
  serverTs: number;
}

/** A visible chat message (API §5.3): the REST shape plus `type` and `matchId`. No `atSeq`: chat is not tied to a ball. */
export interface ChatWireMessage {
  type: 'chat';
  matchId: string;
  id: string;
  user: { name: string };
  text: string;
  ts: number;
}

/** A message taken down after it was shown (moderation re-check or admin). */
export interface ChatRemovedMessage {
  type: 'chat_removed';
  matchId: string;
  id: string;
}

/** Chat events, published by whichever instance accepted or removed the message. */
export type ChatEventMessage = ChatWireMessage | ChatRemovedMessage;

/** Match events published by the leader and fanned out by every hub. */
/**
 * API §5.3: the AI or template line for a ball, sent after the ball itself. It carries the ball's
 * `seq` (not `atSeq`) because it belongs to that ball rather than following it.
 */
export interface CommentaryMessage {
  type: 'commentary';
  matchId: string;
  seq: number;
  text: string;
  source: 'llm' | 'template';
}

export type MatchMessage =
  | BallMessage
  | CommentaryMessage
  | OverEndMessage
  | PredictionWindowMessage
  | InningsEndMessage
  | InningsSummaryMessage
  | GameStartMessage
  | StateMessage
  | LeaderboardMessage;

/** Everything a fan's socket can receive so far. Later tasks add commentary and summaries. */
export type ServerMessage =
  MatchMessage | ChatEventMessage | PredictionResultMessage | SnapshotMessage | PongMessage;

/** API §4.12: the fan forecast for the current game. Every figure is a count of real votes. */
export interface Forecast {
  game: number;
  /** Votes are taken during the first innings only. */
  open: boolean;
  teams: Array<{ team: TeamRef; votes: number }>;
  total: number;
  /** The signed-in fan's pick, or null (also when signed out). */
  mine: string | null;
}

/** API §4.13: a finished game, from its last ball in each innings. */
export interface GameResultCard {
  game: number;
  /** The game's first and last ball `seq`: `GET /balls?since=from-1` replays the whole game. */
  seqs: { from: number; to: number };
  innings: Array<{ team: TeamRef; runs: number; wickets: number; overs: string }>;
  /** "MUM won by 6 wickets", "KOL won by 12 runs" or "The match was tied". */
  result: string;
}
