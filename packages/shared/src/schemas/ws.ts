// WebSocket connect parameters (API.md §5.1). Anything invalid closes the socket with 4400.
import { z } from 'zod';
import { MatchId, QueryInt } from './common.js';

export const WsQuery = z.object({
  matchId: MatchId,
  /** Present → replay every ball with seq > since, then live. Absent → one snapshot, then live. */
  since: QueryInt.optional(),
  /** Only `ball` is defined: the connection then receives only `ball` (and `pong`). */
  types: z.literal('ball').optional(),
  /** A JWT; invalid or expired means anonymous, never a close (API §5.1). */
  token: z.string().max(4096).optional(),
});
export type WsQuery = z.output<typeof WsQuery>;

/** The one client message the server reads (API §5.4). */
export const WsPing = z.object({ type: z.literal('ping'), t: z.number().finite() });
