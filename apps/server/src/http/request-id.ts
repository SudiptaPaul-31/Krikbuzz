// X-Request-Id (API.md §2.2): echo an incoming id if it is a UUID, otherwise generate one.
import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const REQUEST_ID_HEADER = 'X-Request-Id';

/** Used as pino-http's `genReqId`, so the same id is in the response header and every log line. */
export function requestId(req: IncomingMessage, res: ServerResponse): string {
  const incoming = req.headers['x-request-id'];
  const id =
    typeof incoming === 'string' && UUID.test(incoming) ? incoming.toLowerCase() : randomUUID();
  res.setHeader(REQUEST_ID_HEADER, id);
  return id;
}
