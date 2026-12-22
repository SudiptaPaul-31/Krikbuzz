// `node dist/db/roles.js`: the first release step in production (SETUP.md §7.3). Creates the two
// login roles from DATABASE.md §8.1 when missing and sets their passwords from the host's secret
// store, so the database never needs a public address or a shell. Idempotent; runs as the schema
// owner before migrations (whose grants name these roles). Locally, infra/postgres/init.sql does
// this instead and the variables are unset, so the step is skipped.
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { loadRolesConfig } from '../config/env.js';
import { describeError } from './errors.js';

export interface RoleSpec {
  name: string;
  password: string;
  /** `ALTER ROLE … SET` pairs, DATABASE.md §8.1. */
  settings: Record<string, string>;
}

export const appRoles = (passwords: { app: string; aiRo: string }): RoleSpec[] => [
  {
    name: 'krikbuzz_app',
    password: passwords.app,
    settings: {
      statement_timeout: '5s',
      lock_timeout: '2s',
      idle_in_transaction_session_timeout: '10s',
    },
  },
  {
    name: 'krikbuzz_ai_ro',
    password: passwords.aiRo,
    settings: { statement_timeout: '2s', default_transaction_read_only: 'on' },
  },
];

/** Creates or updates each role in one transaction. Returns the roles it created. */
export async function provisionRoles(url: string, roles: RoleSpec[]): Promise<string[]> {
  const client = new pg.Client({ connectionString: url, application_name: 'krikbuzz-roles' });
  await client.connect();
  const created: string[] = [];
  try {
    await client.query('BEGIN');
    for (const role of roles) {
      const ident = client.escapeIdentifier(role.name);
      // Role DDL takes no bind parameters; escapeLiteral quotes the password safely.
      const password = client.escapeLiteral(role.password);
      const { rowCount } = await client.query('SELECT 1 FROM pg_roles WHERE rolname = $1', [
        role.name,
      ]);
      if (rowCount === 0) {
        await client.query(`CREATE ROLE ${ident} LOGIN PASSWORD ${password}`);
        created.push(role.name);
      } else {
        await client.query(`ALTER ROLE ${ident} WITH LOGIN PASSWORD ${password}`);
      }
      for (const [key, value] of Object.entries(role.settings)) {
        await client.query(
          `ALTER ROLE ${ident} SET ${client.escapeIdentifier(key)} = ${client.escapeLiteral(value)}`,
        );
      }
    }
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    await client.end();
  }
  return created;
}

async function main(): Promise<void> {
  const config = loadRolesConfig(process.env);
  if (!config) {
    process.stdout.write('Roles: APP_DB_PASSWORD and AI_RO_DB_PASSWORD not set, skipped.\n');
    return;
  }
  const created = await provisionRoles(
    config.DATABASE_MIGRATE_URL,
    appRoles({ app: config.APP_DB_PASSWORD, aiRo: config.AI_RO_DB_PASSWORD }),
  );
  process.stdout.write(`Roles ready${created.length ? ` (created ${created.join(', ')})` : ''}.\n`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((err: unknown) => {
    process.stderr.write(`Role setup failed: ${describeError(err)}\n`);
    process.exit(1);
  });
}
