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
  '*.token',
  '*.accessToken',
  '*.secret',
];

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
