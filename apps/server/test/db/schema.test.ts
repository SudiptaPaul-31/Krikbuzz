import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { bucketOf, pointsFor, type Bucket } from '@krikbuzz/shared';
import { drizzle } from 'drizzle-orm/node-postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runMigrations } from '../../src/db/migrate.js';
import * as schema from '../../src/db/schema.js';
import { seed } from '../../src/db/seed.js';
import { hashPassword } from '../../src/modules/auth/passwords.js';
import { createTestDatabase, hasTestDatabase, SKIP_REASON, type TestDatabase } from './harness.js';

const run = promisify(execFile);

const seedConfig = {
  DATABASE_MIGRATE_URL: 'unused',
  ADMIN_EMAILS: ['boss@example.com'],
  DEMO_FAN_EMAIL: 'fan@krikbuzz.demo',
  // Low entropy is fine: throwaway database. bcrypt cost stays 12 as in production.
  DEMO_FAN_PASSWORD: 'local-demo-pass',
  OVERS_PER_INNINGS: 20,
};

describe('drizzle-kit check', () => {
  it('schema.ts and the migration snapshots agree', async () => {
    const { stdout, stderr } = await run('pnpm', ['exec', 'drizzle-kit', 'check'], {
      cwd: new URL('../..', import.meta.url),
    });
    expect(`${stdout}${stderr}`).toMatch(/Everything's fine/);
  }, 30_000);
});

describe.skipIf(!hasTestDatabase)(`migrations and seed (${SKIP_REASON})`, () => {
  let t: TestDatabase;

  beforeAll(async () => {
    t = await createTestDatabase();
  }, 60_000);
  afterAll(async () => {
    await t?.drop();
  });

  it('re-running migrations is a no-op', async () => {
    await runMigrations(t.urlFor('krikbuzz_migrate'));
    const { rows } = await t.migrate.query(
      'SELECT count(*)::int AS n FROM drizzle.__drizzle_migrations',
    );
    expect(rows[0].n).toBe(6);
  });

  it('creates every table, index, trigger and storage setting from DATABASE.md', async () => {
    const tables = await t.migrate.query(
      `SELECT relname, reloptions FROM pg_class
       WHERE relnamespace = 'public'::regnamespace AND relkind = 'r' ORDER BY relname`,
    );
    expect(tables.rows.map((r) => r.relname)).toEqual([
      'balls',
      'chat_messages',
      'forecasts',
      'innings_summaries',
      'match_state',
      'matches',
      'players',
      'predictions',
      'push_subscriptions',
      'teams',
      'users',
    ]);
    const options = Object.fromEntries(tables.rows.map((r) => [r.relname, r.reloptions ?? []]));
    expect(options.balls).toContain('fillfactor=90');
    expect(options.matches).toContain('fillfactor=50');
    expect(options.match_state).toEqual(
      expect.arrayContaining(['fillfactor=50', 'autovacuum_vacuum_threshold=5000']),
    );

    const indexes = await t.migrate.query(
      `SELECT indexname FROM pg_indexes WHERE schemaname = 'public' ORDER BY indexname`,
    );
    expect(indexes.rows.map((r) => r.indexname)).toEqual(
      expect.arrayContaining([
        'balls_pkey',
        'balls_over_idx',
        'balls_wickets_idx',
        'balls_created_brin',
        'predictions_one_per_over_key',
        'predictions_open_over_idx',
        'predictions_scored_idx',
        'chat_messages_feed_idx',
        'forecasts_pkey',
        'forecasts_tally_idx',
        'users_email_key',
        'push_subscriptions_endpoint_key',
      ]),
    );

    const triggers = await t.migrate.query(
      `SELECT tgname FROM pg_trigger WHERE NOT tgisinternal ORDER BY tgname`,
    );
    expect(triggers.rows.map((r) => r.tgname)).toEqual(['chat_messages_touch', 'users_touch']);
  });

  it('seeds twice without error and without duplicating anything', async () => {
    const db = drizzle(t.migrate, { schema });
    await t.migrate.query(
      `INSERT INTO users (id, email, password_hash, name)
       VALUES ('0190d6f2-7c3a-7b4e-9f00-000000000001', 'Boss@Example.com',
               '$2b$12$' || repeat('a', 53), 'Boss')`,
    );
    const first = await seed(db, seedConfig, hashPassword);
    const second = await seed(db, seedConfig, hashPassword);
    expect(first).toEqual({ demoFan: 'created', promotedAdmins: 1 });
    expect(second).toEqual({ demoFan: 'exists', promotedAdmins: 0 });

    const counts = await t.migrate.query(
      `SELECT (SELECT count(*) FROM teams)::int AS teams,
              (SELECT count(*) FROM players)::int AS players,
              (SELECT count(*) FROM players WHERE bowls)::int AS bowlers,
              (SELECT count(*) FROM matches)::int AS matches,
              (SELECT count(*) FROM match_state)::int AS states,
              (SELECT count(*) FROM users)::int AS users`,
    );
    expect(counts.rows[0]).toEqual({
      teams: 2,
      players: 22,
      bowlers: 10,
      matches: 1,
      states: 1,
      users: 2,
    });

    const boss = await t.migrate.query(
      `SELECT role, token_version FROM users WHERE email = 'boss@example.com'`,
    );
    // citext matched the mixed-case address; promotion revokes old tokens.
    expect(boss.rows[0]).toEqual({ role: 'admin', token_version: 1 });

    const fan = await t.migrate.query(
      `SELECT role, password_hash FROM users WHERE email = 'fan@krikbuzz.demo'`,
    );
    expect(fan.rows[0].role).toBe('fan');
    expect(fan.rows[0].password_hash).toMatch(/^\$2b\$12\$/);

    const state = await t.migrate.query(
      `SELECT innings, batting_team_id, striker_id, non_striker_id, last_ball_over, target
       FROM match_state WHERE match_id = 'demo'`,
    );
    expect(state.rows[0]).toEqual({
      innings: 1,
      batting_team_id: 'KOL',
      striker_id: 'q1',
      non_striker_id: 'q2',
      last_ball_over: -1,
      target: null,
    });
  });

  it('never resets a match that is being played', async () => {
    await t.migrate.query(`UPDATE match_state SET runs = 41, last_seq = 7 WHERE match_id = 'demo'`);
    await seed(drizzle(t.migrate, { schema }), seedConfig, hashPassword);
    const { rows } = await t.migrate.query(
      `SELECT runs, last_seq FROM match_state WHERE match_id = 'demo'`,
    );
    expect(rows[0]).toEqual({ runs: 41, last_seq: '7' });
  });

  it('SQL bucket functions agree with the TypeScript ones for 0–36 runs', async () => {
    const buckets: Bucket[] = ['0-5', '6-10', '11+'];
    const { rows } = await t.ai.query<{
      runs: number;
      bucket: Bucket;
      predicted: Bucket;
      points: number;
    }>(
      `SELECT r AS runs, bucket_for(r) AS bucket, p AS predicted, bucket_points(p, bucket_for(r)) AS points
       FROM generate_series(0, 36) AS r, unnest($1::text[]) AS p`,
      [buckets],
    );
    expect(rows).toHaveLength(37 * 3);
    for (const row of rows) {
      expect(row.bucket).toBe(bucketOf(row.runs));
      expect(row.points).toBe(pointsFor(row.predicted, bucketOf(row.runs)));
    }
  });
});
