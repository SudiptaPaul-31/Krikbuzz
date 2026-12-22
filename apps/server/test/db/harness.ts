// Fresh database per test file (DATABASE.md §12): created from TEST_DATABASE_ADMIN_URL (a
// superuser URL; CI's Postgres service or a local throwaway), migrated as krikbuzz_migrate, and
// dropped afterwards. Without the variable, database suites are skipped and say so.
import { randomBytes } from 'node:crypto';
import pg from 'pg';
import { runMigrations } from '../../src/db/migrate.js';

export const ADMIN_URL = process.env.TEST_DATABASE_ADMIN_URL;

/**
 * Locally, suites that need a service are skipped when it isn't configured. In CI (`CI=true`,
 * set by GitHub Actions) a missing service is an error, so a misconfigured workflow can't go
 * green by skipping every database test.
 */
export function requireInCi(variable: string, value: string | undefined): void {
  if (process.env.CI === 'true' && !value) {
    throw new Error(`${variable} must be set in CI; database and Redis suites may not be skipped.`);
  }
}
requireInCi('TEST_DATABASE_ADMIN_URL', ADMIN_URL);
export const hasTestDatabase = Boolean(ADMIN_URL);
export const SKIP_REASON =
  'set TEST_DATABASE_ADMIN_URL to a Postgres 16 superuser URL to run database tests';

// The same local-only passwords as infra/postgres/init.sql: test databases are throwaway.
const ROLES = [
  { name: 'krikbuzz_migrate', password: 'migrate_local', extra: 'CREATEROLE' },
  { name: 'krikbuzz_app', password: 'app_local', extra: '' },
  { name: 'krikbuzz_ai_ro', password: 'ai_ro_local', extra: '' },
] as const;

export interface TestDatabase {
  name: string;
  /** Connection string for a role on this database. */
  urlFor(role: 'krikbuzz_migrate' | 'krikbuzz_app' | 'krikbuzz_ai_ro'): string;
  migrate: pg.Pool;
  app: pg.Pool;
  ai: pg.Pool;
  drop(): Promise<void>;
}

function withDatabase(url: string, database: string, user?: string, password?: string): string {
  const u = new URL(url);
  u.pathname = `/${database}`;
  if (user) {
    u.username = user;
    u.password = password ?? '';
  }
  return u.toString();
}

async function adminQuery(sql: string): Promise<void> {
  const client = new pg.Client({ connectionString: ADMIN_URL });
  await client.connect();
  try {
    await client.query(sql);
  } finally {
    await client.end();
  }
}

async function ensureRoles(): Promise<void> {
  // Test files start in parallel and all set up the same cluster-wide roles. Concurrent
  // CREATE/ALTER ROLE on one role fails ("tuple concurrently updated"), so take turns.
  const client = new pg.Client({ connectionString: ADMIN_URL });
  await client.connect();
  try {
    await client.query(`SELECT pg_advisory_lock(hashtext('krikbuzz-test-roles'))`);
    for (const role of ROLES) {
      await client.query(
        `DO $$ BEGIN
           IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = '${role.name}') THEN
             CREATE ROLE ${role.name} LOGIN PASSWORD '${role.password}' ${role.extra};
           END IF;
         END $$`,
      );
    }
    await client.query(`ALTER ROLE krikbuzz_app SET statement_timeout = '5s';
      ALTER ROLE krikbuzz_app SET lock_timeout = '2s';
      ALTER ROLE krikbuzz_ai_ro SET statement_timeout = '2s';
      ALTER ROLE krikbuzz_ai_ro SET default_transaction_read_only = on;`);
  } finally {
    await client.end(); // ends the session, which releases the advisory lock
  }
}

/** Creates, migrates and returns a new database. Call `drop()` in afterAll. */
export async function createTestDatabase(): Promise<TestDatabase> {
  if (!ADMIN_URL) throw new Error(SKIP_REASON);
  await ensureRoles();
  const name = `krikbuzz_t_${randomBytes(6).toString('hex')}`;
  await adminQuery(`CREATE DATABASE ${name} OWNER krikbuzz_migrate`);
  const adminOnDb = new pg.Client({ connectionString: withDatabase(ADMIN_URL, name) });
  await adminOnDb.connect();
  await adminOnDb.query('ALTER SCHEMA public OWNER TO krikbuzz_migrate');
  await adminOnDb.end();

  const urlFor: TestDatabase['urlFor'] = (role) => {
    const password = ROLES.find((r) => r.name === role)?.password;
    return withDatabase(ADMIN_URL, name, role, password);
  };
  await runMigrations(urlFor('krikbuzz_migrate'));

  const migrate = teardownSafe(
    new pg.Pool({ connectionString: urlFor('krikbuzz_migrate'), max: 2 }),
  );
  const app = teardownSafe(new pg.Pool({ connectionString: urlFor('krikbuzz_app'), max: 2 }));
  const ai = teardownSafe(new pg.Pool({ connectionString: urlFor('krikbuzz_ai_ro'), max: 2 }));

  return {
    name,
    urlFor,
    migrate,
    app,
    ai,
    async drop() {
      await Promise.all([migrate.end(), app.end(), ai.end()]);
      await adminQuery(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
    },
  };
}

/**
 * `DROP DATABASE … WITH (FORCE)` terminates backends (57P01) that a pool may still be closing; an
 * idle client then emits 'error', which crashes the run if the pool has no listener. Only that
 * code is ignored: any other idle-client error still fails the test run.
 */
export function teardownSafe(pool: pg.Pool): pg.Pool {
  pool.on('error', (err: Error & { code?: string }) => {
    if (err.code !== '57P01') throw err;
  });
  return pool;
}

/** Runs `fn` and returns the Postgres error code it failed with (or 'ok'). */
export async function pgCode(fn: () => Promise<unknown>): Promise<string> {
  try {
    await fn();
    return 'ok';
  } catch (err) {
    return (err as { code?: string }).code ?? String(err);
  }
}
