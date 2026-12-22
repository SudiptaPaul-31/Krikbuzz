// The release step (src/release.ts) against a fresh database: migrations already applied by the
// harness, so this proves the step is idempotent and seeds through the same entry point.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { release } from '../../src/release.js';
import { createTestDatabase, hasTestDatabase, SKIP_REASON, type TestDatabase } from './harness.js';

describe.skipIf(!hasTestDatabase)(`release step (${SKIP_REASON})`, () => {
  let t: TestDatabase;
  beforeAll(async () => {
    t = await createTestDatabase();
  }, 60_000);
  afterAll(async () => {
    await t?.drop();
  });

  it('skips roles without passwords, migrates and seeds, twice in a row', async () => {
    const env = { DATABASE_MIGRATE_URL: t.urlFor('krikbuzz_migrate') };
    const first = await release(env);
    expect(first[0]).toMatch(/skipped/);
    expect(first).toContain('Migrations applied.');
    expect(first[2]).toMatch(/^Seed done: 2 teams, 22 players/);
    expect(await release(env)).toHaveLength(3);
    const players = await t.migrate.query('SELECT count(*)::int AS n FROM players');
    expect(players.rows[0].n).toBe(22);
  });
});
