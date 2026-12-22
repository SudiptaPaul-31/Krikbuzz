// `node dist/release.js`: the release step every deploy runs before new instances start
// (SETUP.md §7.4, ARCHITECTURE.md §18.3). One process, in order: database roles, migrations, seed.
// Hosts run this command without a shell, so the steps cannot be chained with `&&`.
// Each step is idempotent; the first failure exits non-zero and the deploy stops.
import { fileURLToPath } from 'node:url';
import { loadDbScriptConfig, loadRolesConfig } from './config/env.js';
import { describeError } from './db/errors.js';
import { runMigrations } from './db/migrate.js';
import { appRoles, provisionRoles } from './db/roles.js';
import { runSeed } from './seed-cli.js';

export async function release(env: Record<string, string | undefined>): Promise<string[]> {
  const steps: string[] = [];
  const roles = loadRolesConfig(env);
  if (roles) {
    const created = await provisionRoles(
      roles.DATABASE_MIGRATE_URL,
      appRoles({ app: roles.APP_DB_PASSWORD, aiRo: roles.AI_RO_DB_PASSWORD }),
    );
    steps.push(`Roles ready${created.length ? ` (created ${created.join(', ')})` : ''}.`);
  } else {
    steps.push('Roles: APP_DB_PASSWORD and AI_RO_DB_PASSWORD not set, skipped.');
  }
  const config = loadDbScriptConfig(env);
  await runMigrations(config.DATABASE_MIGRATE_URL);
  steps.push('Migrations applied.');
  steps.push(await runSeed(config));
  return steps;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const started = Date.now();
  release(process.env)
    .then((steps) => {
      for (const step of steps) process.stdout.write(`${step}\n`);
      process.stdout.write(`Release done in ${Date.now() - started} ms.\n`);
    })
    .catch((err: unknown) => {
      process.stderr.write(`Release failed: ${describeError(err)}\n`);
      process.exit(1);
    });
}
