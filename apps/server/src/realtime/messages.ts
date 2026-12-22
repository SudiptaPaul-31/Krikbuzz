// Match messages carried on the bus and sent to fans (API.md §5.3). The bus carries exactly the
// wire shape, so a hub can send what it receives without reshaping it. The types live in
// packages/shared so the browser reads the same definitions.
import type { ChatEventMessage, MatchMessage, PredictionResultMessage } from '@krikbuzz/shared';

export type {
  BallMessage,
  ChatEventMessage,
  CommentaryMessage,
  GameStartMessage,
  InningsEndMessage,
  MatchMessage,
  OverEndMessage,
  PredictionResultMessage,
  PredictionWindowMessage,
  StateMessage,
  TeamRef,
} from '@krikbuzz/shared';

/**
 * Bus only, never sent as is: every settled prediction of one ball, which each hub splits into
 * `prediction_result` messages for the signed-in sockets of those users. One message per over
 * instead of one per predictor, and user ids never reach other fans.
 */
export interface PredictionResultsMessage {
  type: 'prediction_results';
  matchId: string;
  results: Array<Omit<PredictionResultMessage, 'type' | 'matchId' | 'atSeq'> & { userId: string }>;
  atSeq: number;
}

/** What travels on the bus: match and chat messages fans receive, plus the results bundle. */
export type BusMessage = MatchMessage | ChatEventMessage | PredictionResultsMessage;

export type MatchMessageType = BusMessage['type'];

const TYPES: ReadonlySet<string> = new Set<MatchMessageType>([
  'ball',
  'commentary',
  'over_end',
  'prediction_window',
  'innings_end',
  'innings_summary',
  'game_start',
  'state',
  'leaderboard',
  'prediction_results',
  'chat',
  'chat_removed',
]);

/** A cheap shape check for messages read off Redis: known type and the matching match id. */
export function isBusMessage(value: unknown, matchId: string): value is BusMessage {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as { type?: unknown; matchId?: unknown };
  return typeof v.type === 'string' && TYPES.has(v.type) && v.matchId === matchId;
}
