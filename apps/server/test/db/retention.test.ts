// Retention on a real database (DATABASE.md §9.3): old chat goes, old games' balls and
// summaries go, the current game and recent rows stay, and only the leader prunes.
import { drizzle } from 'drizzle-orm/node-postgres';
import { pino } from 'pino';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import * as schema from '../../src/db/schema.js';
import { release } from '../../src/release.js';
import { createTestDatabase, hasTestDatabase, SKIP_REASON, type TestDatabase } from './harness.js';
import { createRetention } from '../../src/db/retention.js';

const logger = pino({ level: 'silent' });

describe.skipIf(!hasTestDatabase)(`retention (${SKIP_REASON})`, () => {
  let t: TestDatabase;
  const q = (text: string, params: unknown[] = []) => t.migrate.query(text, params);
  const count = async (table: string) =>
    Number((await q(`SELECT count(*)::int AS n FROM ${table} WHERE match_id = 'demo'`)).rows[0].n);

  beforeAll(async () => {
    t = await createTestDatabase();
    await release({ DATABASE_MIGRATE_URL: t.urlFor('krikbuzz_migrate') });
  }, 60_000);
  afterAll(async () => {
    await t?.drop();
  });

  beforeEach(async () => {
    await q(`DELETE FROM chat_messages; DELETE FROM innings_summaries; DELETE FROM balls;`);
  });

  /** Copies a template ball row into games 1–3, aged by game. */
  async function seed() {
    await q(`UPDATE matches SET game_no = 3 WHERE id = 'demo'`);
    const ages: Record<number, string> = { 1: '10 days', 2: '4 days', 3: '1 hour' };
    let seq = 0;
    for (const game of [1, 2, 3]) {
      for (let i = 0; i < 3; i++) {
        seq++;
        await q(
          `INSERT INTO balls (match_id, seq, game_no, innings, over, legal_in_over,
              delivery_in_over, batting_team_id, striker_id, non_striker_id, bowler_id,
              runs_bat, is_legal, score, created_at)
           SELECT 'demo', $1, $2, 1, 0, $3, $3, p.team_id, p.id, p.id, p.id, 1, true,
              '{"runs":1,"wickets":0,"overs":"0.1","runRate":6}'::jsonb, now() - $4::interval
             FROM players p LIMIT 1`,
          [seq, game, i + 1, ages[game]],
        );
      }
    }
  }

  const job = (leader = true) =>
    createRetention({
      db: drizzle(t.app, { schema }) as never,
      matchId: 'demo',
      logger,
      isLeader: () => leader,
      ballHours: 72,
      chatDays: 30,
      batch: 2,
    });

  it('removes games before the newest one with a ball older than the cutoff, keeps the rest', async () => {
    await seed();
    const run = await job().runOnce();
    // Game 2 has balls older than 72 h, so game 1 goes; game 2 itself may still be watched in
    // replay, and game 3 is being played.
    expect(run).toMatchObject({ balls: 3, throughGame: 1 });
    const games = (await q(`SELECT DISTINCT game_no FROM balls ORDER BY 1`)).rows.map(
      (r) => r.game_no,
    );
    expect(games).toEqual([2, 3]);
  });

  it('deletes chat older than the window only', async () => {
    const user = (await q(`SELECT id FROM users LIMIT 1`)).rows[0]?.id ?? null;
    for (const age of ['40 days', '31 days', '2 days']) {
      await q(
        `INSERT INTO chat_messages (id, match_id, user_id, author_name, text, status, moderation_source, created_at)
         VALUES (gen_random_uuid(), 'demo', $1, 'Fan', 'hello', 'visible', 'local', now() - $2::interval)`,
        [user, age],
      );
    }
    const run = await job().runOnce();
    expect(run?.chat).toBe(2);
    expect(await count('chat_messages')).toBe(1);
  });

  it('does nothing on a follower', async () => {
    await seed();
    expect(await job(false).runOnce()).toBeNull();
    expect(await count('balls')).toBe(9);
  });
});
