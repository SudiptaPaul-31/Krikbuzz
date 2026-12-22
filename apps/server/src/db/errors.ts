// Postgres error helpers. Codes: https://www.postgresql.org/docs/16/errcodes-appendix.html
import pg from 'pg';

export const PG = {
  UNIQUE_VIOLATION: '23505',
  CHECK_VIOLATION: '23514',
  FOREIGN_KEY_VIOLATION: '23503',
  INSUFFICIENT_PRIVILEGE: '42501',
} as const;

/** The Postgres error behind a Drizzle error (Drizzle wraps it as `cause`), if any. */
export function pgErrorOf(err: unknown): pg.DatabaseError | undefined {
  let current: unknown = err;
  for (let depth = 0; depth < 5 && current; depth++) {
    if (current instanceof pg.DatabaseError) return current;
    current = current instanceof Error ? current.cause : undefined;
  }
  return undefined;
}

/** One line for script output: the Postgres message and code when there is one, never params. */
export function describeError(err: unknown): string {
  const pgError = pgErrorOf(err);
  if (pgError) {
    const where = pgError.constraint ? ` (${pgError.constraint})` : '';
    return `${pgError.message}${where} [${pgError.code ?? 'no code'}]`;
  }
  return err instanceof Error ? err.message : String(err);
}
