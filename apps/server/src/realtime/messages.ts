// Match messages carried on the bus and sent to fans (API.md §5.3). The bus carries exactly the
// wire shape, so a hub can send what it receives without reshaping it. The types live in
// packages/shared so the browser reads the same definitions.
import type { MatchMessage } from '@krikbuzz/shared';

export type {
  BallMessage,
  GameStartMessage,
  InningsEndMessage,
  MatchMessage,
  OverEndMessage,
  PredictionWindowMessage,
  StateMessage,
  TeamRef,
} from '@krikbuzz/shared';

export type MatchMessageType = MatchMessage['type'];

const TYPES: ReadonlySet<string> = new Set<MatchMessageType>([
  'ball',
  'over_end',
  'prediction_window',
  'innings_end',
  'game_start',
  'state',
]);

/** A cheap shape check for messages read off Redis: known type and the matching match id. */
export function isMatchMessage(value: unknown, matchId: string): value is MatchMessage {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as { type?: unknown; matchId?: unknown };
  return typeof v.type === 'string' && TYPES.has(v.type) && v.matchId === matchId;
}
