// `pnpm db:migrate`: applies src/db/migrations as the schema owner (DATABASE.md §9.1). Forward
// only; the release step runs it once per deploy before new instances start.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';
import { loadDbScriptConfig } from '../config/env.js';
import { describeError } from './errors.js';

/**
 * The SQL folder next to this module: src/db/migrations under tsx, dist/db/migrations when built.
 * When the bundler moves this code into a shared chunk at dist/ (release.js imports it), the
 * folder is one level down instead, so both places are tried.
 */
export const MIGRATIONS_DIR =
  ['./migrations', './db/migrations']
    .map((relative) => fileURLToPath(new URL(relative, import.meta.url)))
    .find((dir) => existsSync(`${dir}/meta/_journal.json`)) ??
  fileURLToPath(new URL('./migrations', import.meta.url));

export async function runMigrations(url: string): Promise<void> {
  const client = new pg.Client({ connectionString: url, application_name: 'krikbuzz-migrate' });
  await client.connect();
  try {
    await migrate(drizzle(client), { migrationsFolder: MIGRATIONS_DIR });
  } finally {
    await client.end();
  }
}

async function main(): Promise<void> {
  const config = loadDbScriptConfig(process.env);
  await runMigrations(config.DATABASE_MIGRATE_URL);
  process.stdout.write('Migrations applied.\n');
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((err: unknown) => {
    process.stderr.write(`Migration failed: ${describeError(err)}\n`);
    process.exit(1);
  });
}
