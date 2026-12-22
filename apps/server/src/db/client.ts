// Connection pools (DATABASE.md §8.2). Built once in main.ts and injected; nothing else opens
// connections. app → krikbuzz_app (API, hub, workers); ai → krikbuzz_ai_ro (Ask tools, summary
// facts); leader → one dedicated direct client for the session-level advisory lock.
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import * as schema from './schema.js';

export type Db = NodePgDatabase<typeof schema>;

export interface Database {
  pool: pg.Pool;
  db: Db;
  close(): Promise<void>;
}

export interface PoolOptions {
  url: string;
  /** Pool size: 10 for app, 3 for ai (DATABASE.md §8.2). */
  max: number;
  /** Shows in pg_stat_activity, e.g. `krikbuzz-app:app-1`. */
  applicationName: string;
}

export function createDatabase({ url, max, applicationName }: PoolOptions): Database {
  const pool = new pg.Pool({
    connectionString: url,
    max,
    application_name: applicationName,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
  });
  const db = drizzle(pool, { schema });
  return { pool, db, close: () => pool.end() };
}

/** The leader's own connection; must be a direct (non-PgBouncer) URL so session locks hold. */
export function createLeaderClient(url: string, applicationName: string): pg.Client {
  return new pg.Client({ connectionString: url, application_name: applicationName });
}
