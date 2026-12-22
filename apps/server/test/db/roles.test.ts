// Role isolation (DATABASE.md §8.1, AGENTS.md §7): the AI role reads match facts only and
// cannot write; the app role cannot change reference data or the schema.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createTestDatabase,
  hasTestDatabase,
  pgCode,
  SKIP_REASON,
  type TestDatabase,
} from './harness.js';

describe.skipIf(!hasTestDatabase)(`database roles (${SKIP_REASON})`, () => {
  let t: TestDatabase;

  beforeAll(async () => {
    t = await createTestDatabase();
  }, 60_000);
  afterAll(async () => {
    await t?.drop();
  });

  it.each(['users', 'predictions', 'chat_messages', 'push_subscriptions'])(
    'krikbuzz_ai_ro cannot read %s (42501)',
    async (table) => {
      expect(await pgCode(() => t.ai.query(`SELECT * FROM ${table} LIMIT 1`))).toBe('42501');
    },
  );

  it.each(['teams', 'players', 'matches', 'match_state', 'balls', 'innings_summaries'])(
    'krikbuzz_ai_ro can read %s',
    async (table) => {
      expect(await pgCode(() => t.ai.query(`SELECT * FROM ${table} LIMIT 1`))).toBe('ok');
    },
  );

  it('krikbuzz_ai_ro cannot write anything', async () => {
    const code = await pgCode(() =>
      t.ai.query(`INSERT INTO teams (id, name, short_name) VALUES ('XX', 'X', 'XX')`),
    );
    // Read-only transactions refuse first (25006); without that setting the grant would (42501).
    expect(['25006', '42501']).toContain(code);
    const { rows } = await t.ai.query('SHOW statement_timeout');
    expect(rows[0].statement_timeout).toBe('2s');
  });

  it('krikbuzz_app cannot change reference data, delete predictions or alter the schema', async () => {
    expect(
      await pgCode(() =>
        t.app.query(`INSERT INTO teams (id, name, short_name) VALUES ('XX', 'X', 'XX')`),
      ),
    ).toBe('42501');
    expect(await pgCode(() => t.app.query('DELETE FROM predictions'))).toBe('42501');
    expect(await pgCode(() => t.app.query('CREATE TABLE sneaky (id int)'))).toBe('42501');
    expect(await pgCode(() => t.app.query('DROP TABLE balls'))).toBe('42501');
  });

  it('krikbuzz_app can use the bucket functions', async () => {
    const { rows } = await t.app.query(`SELECT bucket_points('6-10', bucket_for(12)) AS points`);
    expect(rows[0].points).toBe(3);
  });
});
