// Every invariant is a database constraint (AGENTS.md B2.5): each invalid row is rejected by
// Postgres itself, with 23514 (CHECK) or 23505 (UNIQUE).
import { drizzle } from 'drizzle-orm/node-postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as schema from '../../src/db/schema.js';
import { seed } from '../../src/db/seed.js';
import { hashPassword } from '../../src/modules/auth/passwords.js';
import {
  createTestDatabase,
  hasTestDatabase,
  pgCode,
  SKIP_REASON,
  type TestDatabase,
} from './harness.js';

const USER_ID = '0190d6f2-7c3a-7b4e-9f00-0000000000aa';
const BCRYPT_LIKE = `$2b$12$${'a'.repeat(53)}`;

/** A valid legal dot ball; each case overrides a few columns to break one rule. */
const validBall = {
  match_id: 'demo',
  seq: 1,
  game_no: 1,
  innings: 1,
  over: 0,
  legal_in_over: 1,
  delivery_in_over: 1,
  batting_team_id: 'KOL',
  striker_id: 'q1',
  non_striker_id: 'q2',
  bowler_id: 'p8',
  runs_bat: 0,
  extra_type: 'none',
  extra_runs: 0,
  is_legal: true,
  wicket_kind: null as string | null,
  player_out_id: null as string | null,
  score: { runs: 0, wickets: 0, overs: '0.1', runRate: 0 } as Record<string, unknown>,
  commentary: null as string | null,
  commentary_source: null as string | null,
};

describe.skipIf(!hasTestDatabase)(`database constraints (${SKIP_REASON})`, () => {
  let t: TestDatabase;
  let nextSeq = 100;

  beforeAll(async () => {
    t = await createTestDatabase();
    await seed(
      drizzle(t.migrate, { schema }),
      {
        DATABASE_MIGRATE_URL: 'unused',
        ADMIN_EMAILS: [],
        DEMO_FAN_EMAIL: undefined,
        DEMO_FAN_PASSWORD: undefined,
        OVERS_PER_INNINGS: 20,
      },
      hashPassword,
    );
    await t.app.query(
      `INSERT INTO users (id, email, password_hash, name) VALUES ($1, 'a@example.com', $2, 'Asha')`,
      [USER_ID, BCRYPT_LIKE],
    );
  }, 60_000);
  afterAll(async () => {
    await t?.drop();
  });

  function insertBall(overrides: Partial<typeof validBall>) {
    const ball = { ...validBall, seq: nextSeq++, ...overrides };
    const columns = Object.keys(ball);
    const values = Object.values(ball).map((v) =>
      v !== null && typeof v === 'object' ? JSON.stringify(v) : v,
    );
    return t.app.query(
      `INSERT INTO balls (${columns.join(', ')}) VALUES (${columns.map((_, i) => `$${i + 1}`).join(', ')})`,
      values,
    );
  }

  it('accepts a valid ball and computes total_runs', async () => {
    await insertBall({ seq: 1, runs_bat: 4 });
    await insertBall({
      seq: 2,
      extra_type: 'no_ball',
      extra_runs: 1,
      runs_bat: 6,
      is_legal: false,
    });
    const { rows } = await t.app.query(
      `SELECT seq, total_runs FROM balls WHERE match_id = 'demo' AND seq IN (1, 2) ORDER BY seq`,
    );
    expect(rows).toEqual([
      { seq: '1', total_runs: 4 },
      { seq: '2', total_runs: 7 },
    ]);
  });

  it('accepts the legitimate edge cases', async () => {
    // Run out off a wide; bye with no bat runs; stumped off a wide.
    expect(
      await pgCode(() =>
        insertBall({
          extra_type: 'wide',
          extra_runs: 1,
          is_legal: false,
          wicket_kind: 'run_out',
          player_out_id: 'q1',
        }),
      ),
    ).toBe('ok');
    expect(await pgCode(() => insertBall({ extra_type: 'bye', extra_runs: 2 }))).toBe('ok');
    expect(
      await pgCode(() =>
        insertBall({
          extra_type: 'wide',
          extra_runs: 1,
          is_legal: false,
          wicket_kind: 'stumped',
          player_out_id: 'q1',
        }),
      ),
    ).toBe('ok');
  });

  it.each([
    [
      'runs off the bat on a wide',
      { extra_type: 'wide', extra_runs: 1, is_legal: false, runs_bat: 2 },
    ],
    ['a wide marked legal', { extra_type: 'wide', extra_runs: 1, is_legal: true }],
    ['a normal ball marked illegal', { is_legal: false }],
    ['a wide with no extra run', { extra_type: 'wide', extra_runs: 0, is_legal: false }],
    ['extra runs with no extra type', { extra_runs: 1 }],
    ['a bye with bat runs', { extra_type: 'bye', extra_runs: 1, runs_bat: 1 }],
    ['8 runs off the bat', { runs_bat: 8 }],
    ['an unknown extra type', { extra_type: 'penalty' }],
    ['a wicket without the player out', { wicket_kind: 'bowled' }],
    ['a player out without a wicket kind', { player_out_id: 'q1' }],
    ['an unknown wicket kind', { wicket_kind: 'retired', player_out_id: 'q1' }],
    [
      'bowled off a wide',
      {
        extra_type: 'wide',
        extra_runs: 1,
        is_legal: false,
        wicket_kind: 'bowled',
        player_out_id: 'q1',
      },
    ],
    ['7 legal balls in an over', { legal_in_over: 7 }],
    ['a negative over', { over: -1 }],
    ['innings 3', { innings: 3 }],
    ['seq 0', { seq: 0 }],
    ['a score without runRate', { score: { runs: 0, wickets: 0, overs: '0.1' } }],
    ['a score that is an array', { score: [0] as unknown as Record<string, unknown> }],
    ['commentary without a source', { commentary: 'Dot ball.' }],
    ['a source without commentary', { commentary_source: 'llm' }],
    ['an unknown commentary source', { commentary: 'Dot ball.', commentary_source: 'human' }],
  ])('rejects %s with 23514', async (_label, overrides) => {
    expect(await pgCode(() => insertBall(overrides))).toBe('23514');
  });

  it('rejects a repeated seq with 23505', async () => {
    expect(await pgCode(() => insertBall({ seq: 1 }))).toBe('23505');
  });

  it.each([
    ['a plaintext password', `'plain-password-1234'`, `'Ravi'`, `'r@example.com'`],
    ['a blank name', `'${BCRYPT_LIKE}'`, `'   '`, `'r@example.com'`],
    ['a 51-character name', `'${BCRYPT_LIKE}'`, `'${'x'.repeat(51)}'`, `'r@example.com'`],
    ['an email without a domain', `'${BCRYPT_LIKE}'`, `'Ravi'`, `'ravi@localhost'`],
  ])('users: rejects %s with 23514', async (_label, hash, name, email) => {
    const code = await pgCode(() =>
      t.app.query(
        `INSERT INTO users (id, email, password_hash, name)
         VALUES ('0190d6f2-7c3a-7b4e-9f00-0000000000bb', ${email}, ${hash}, ${name})`,
      ),
    );
    expect(code).toBe('23514');
  });

  it('users: email is case-insensitive (23505) and role defaults to fan', async () => {
    const code = await pgCode(() =>
      t.app.query(
        `INSERT INTO users (id, email, password_hash, name)
         VALUES ('0190d6f2-7c3a-7b4e-9f00-0000000000cc', 'A@EXAMPLE.COM', $1, 'Asha 2')`,
        [BCRYPT_LIKE],
      ),
    );
    expect(code).toBe('23505');
    const { rows } = await t.app.query('SELECT role FROM users WHERE id = $1', [USER_ID]);
    expect(rows[0].role).toBe('fan');
  });

  it('users: updated_at moves on update', async () => {
    const before = await t.app.query('SELECT updated_at FROM users WHERE id = $1', [USER_ID]);
    await new Promise((r) => setTimeout(r, 20));
    await t.app.query(`UPDATE users SET name = 'Asha R' WHERE id = $1`, [USER_ID]);
    const after = await t.app.query('SELECT updated_at FROM users WHERE id = $1', [USER_ID]);
    expect(after.rows[0].updated_at.getTime()).toBeGreaterThan(before.rows[0].updated_at.getTime());
  });

  describe('predictions', () => {
    const insert = (id: string, extra = '') =>
      t.app.query(
        `INSERT INTO predictions (id, user_id, match_id, game_no, innings, over, bucket ${extra ? ', status, points, resolved_at' : ''})
         VALUES ($1, $2, 'demo', 1, 1, 3, '6-10' ${extra})`,
        [id, USER_ID],
      );

    it('allows one per fan per over (second → 23505)', async () => {
      expect(await pgCode(() => insert('0190d6f2-7c3a-7b4e-9f00-000000000101'))).toBe('ok');
      expect(await pgCode(() => insert('0190d6f2-7c3a-7b4e-9f00-000000000102'))).toBe('23505');
    });

    it.each([
      ['an unknown bucket', `UPDATE predictions SET bucket = '12+'`],
      ['scored without points', `UPDATE predictions SET status = 'scored', resolved_at = now()`],
      [
        'points that are not 0, 3 or 10',
        `UPDATE predictions SET status = 'scored', points = 5, resolved_at = now()`,
      ],
      ['scored without resolved_at', `UPDATE predictions SET status = 'scored', points = 10`],
      ['an unknown status', `UPDATE predictions SET status = 'locked'`],
    ])('rejects %s with 23514', async (_label, statement) => {
      expect(await pgCode(() => t.app.query(statement))).toBe('23514');
    });

    it('accepts a correctly scored prediction', async () => {
      const code = await pgCode(() =>
        t.app.query(
          `UPDATE predictions SET status = 'scored', points = 10, actual_runs = 8, resolved_at = now()`,
        ),
      );
      expect(code).toBe('ok');
    });
  });

  it('chat: rejects empty or 281-character messages and unknown statuses', async () => {
    const insert = (text: string, status = 'visible') =>
      t.app.query(
        `INSERT INTO chat_messages (id, match_id, user_id, author_name, text, status, moderation_source)
         VALUES (gen_random_uuid(), 'demo', $1, 'Asha', $2, $3, 'local')`,
        [USER_ID, text, status],
      );
    expect(await pgCode(() => insert('Shot!'))).toBe('ok');
    expect(await pgCode(() => insert(''))).toBe('23514');
    expect(await pgCode(() => insert('x'.repeat(281)))).toBe('23514');
    expect(await pgCode(() => insert('Shot!', 'hidden'))).toBe('23514');
  });

  it('summaries: exactly 3 highlights, and one per innings', async () => {
    const insert = (highlights: string[]) =>
      t.app.query(
        `INSERT INTO innings_summaries (match_id, game_no, innings, summary, highlights, source, as_of_seq)
         VALUES ('demo', 1, 1, 'Kolkata made 168/7.', $1, 'template', 120)`,
        [JSON.stringify(highlights)],
      );
    expect(await pgCode(() => insert(['a', 'b', 'c', 'd']))).toBe('23514');
    expect(await pgCode(() => insert(['a', 'b', 'c']))).toBe('ok');
    expect(await pgCode(() => insert(['a', 'b', 'c']))).toBe('23505');
  });

  it('match_state: the target exists only in the second innings', async () => {
    const code = await pgCode(() =>
      t.migrate.query(`UPDATE match_state SET target = 150 WHERE match_id = 'demo'`),
    );
    expect(code).toBe('23514');
  });
});
