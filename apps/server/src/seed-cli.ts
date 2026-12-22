// `pnpm seed` (DATABASE.md §9.2): runs db/seed.ts as the schema owner, hashing the demo fan's
// password with the same function signup uses.
import { fileURLToPath } from 'node:url';
import { loadDbScriptConfig, type DbScriptConfig } from './config/env.js';
import { describeError } from './db/errors.js';
import { createDatabase } from './db/client.js';
import { DEMO_MATCH } from './db/seed-data.js';
import { seed } from './db/seed.js';
import { hashPassword } from './modules/auth/passwords.js';

/** Seeds as the schema owner and returns the one-line summary. Also used by release.ts. */
export async function runSeed(config: DbScriptConfig): Promise<string> {
  const database = createDatabase({
    url: config.DATABASE_MIGRATE_URL,
    max: 1,
    applicationName: 'krikbuzz-seed',
  });
  try {
    const report = await seed(database.db, config, hashPassword);
    const fan =
      report.demoFan === 'skipped'
        ? 'demo fan skipped (set DEMO_FAN_EMAIL and DEMO_FAN_PASSWORD)'
        : `demo fan ${report.demoFan}`;
    return `Seed done: 2 teams, 22 players, match "${DEMO_MATCH.id}", ${fan}, ${report.promotedAdmins} admin(s) promoted.`;
  } finally {
    await database.close();
  }
}

async function main(): Promise<void> {
  process.stdout.write(`${await runSeed(loadDbScriptConfig(process.env))}\n`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((err: unknown) => {
    process.stderr.write(`Seed failed: ${describeError(err)}\n`);
    process.exit(1);
  });
}
