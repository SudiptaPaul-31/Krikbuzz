// pino JSON logger (ARCHITECTURE.md §16). Secrets are redacted at the source.
import { pino, type Logger } from 'pino';

export type { Logger };

/** Paths never written to logs: auth headers, passwords, tokens, cookies. */
export const REDACT_PATHS = [
  'req.headers.authorization',
  'req.headers.cookie',
  'res.headers["set-cookie"]',
  '*.password',
  '*.currentPassword',
  '*.newPassword',
  '*.passwordHash',
  '*.totpSecret',
  '*.totpPendingSecret',
  '*.recoveryCodes',
  '*.token',
  '*.accessToken',
  '*.secret',
];

/** Database error fields copied into logs: they say what failed, never which data. */
const SAFE_ERROR_FIELDS = [
  'code',
  'severity',
  'routine',
  'schema',
  'table',
  'column',
  'constraint',
  'status',
  'statusCode',
  'query',
] as const;

/** Drizzle appends the bound values ("\nparams: a@b.c,$2b$…") to its message. Drop them. */
const stripParams = (text: string) => text.replace(/\nparams: [\s\S]*$/, '\nparams: [redacted]');

/**
 * Error serializer for every `err` in the logs. Unlike pino's default it never copies an error's
 * own properties wholesale: query parameters, Postgres `detail` ("Key (email)=(…) already
 * exists") and similar fields can hold emails, password hashes or chat text.
 */
export function serializeError(err: unknown, depth = 0): Record<string, unknown> {
  if (typeof err !== 'object' || err === null) return { message: String(err) };
  const e = err as Record<string, unknown> & { message?: unknown; stack?: unknown };
  const type = (err as { constructor?: { name?: string } }).constructor?.name ?? 'Error';
  const rawMessage = typeof e.message === 'string' ? e.message : '';
  const message = stripParams(rawMessage);
  const out: Record<string, unknown> = { type, message };
  if (typeof e.stack === 'string') {
    // The stack starts with "Name: message"; replace that message, keep the frames.
    out.stack = rawMessage ? e.stack.replace(rawMessage, message) : e.stack;
  }
  for (const key of SAFE_ERROR_FIELDS) {
    if (typeof e[key] === 'string' || typeof e[key] === 'number') out[key] = e[key];
  }
  if (e.cause !== undefined && depth < 3) out.cause = serializeError(e.cause, depth + 1);
  return out;
}

export interface LoggerOptions {
  level: string;
  instanceId: string;
  /** Tests pass a stream to capture lines. */
  destination?: pino.DestinationStream;
}

export function createLogger({ level, instanceId, destination }: LoggerOptions): Logger {
  return pino(
    {
      level,
      base: { instanceId },
      redact: { paths: REDACT_PATHS, censor: '[redacted]' },
      serializers: { err: (err: unknown) => serializeError(err) },
      timestamp: pino.stdTimeFunctions.isoTime,
      formatters: { level: (label) => ({ level: label }) },
    },
    destination,
  );
}

/** Removes the `token` query parameter from a URL before it is logged (used for `/ws?token=`). */
export function redactUrl(url: string): string {
  return url.replace(/([?&]token=)[^&#]*/gi, '$1[redacted]');
}
