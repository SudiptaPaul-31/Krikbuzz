// Query plans for the hot reads on `balls` (TESTING.md, DATABASE §5): with 50,000 balls loaded and
// analysed, none of them may scan the whole table. The SQL is taken from the repos themselves.
import { drizzle } from 'drizzle-orm/node-postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, asc, desc, eq, gt, lt, sql } from 'drizzle-orm';
import * as schema from '../../src/db/schema.js';
import { balls, chatMessages, predictions } from '../../src/db/schema.js';
import { release } from '../../src/release.js';
import { createTestDatabase, hasTestDatabase, SKIP_REASON, type TestDatabase } from './harness.js';

const N = 50_000;

/** Every node type in an EXPLAIN (FORMAT JSON) plan, with the relation it reads. */
function nodes(plan: { Plan: PlanNode }): PlanNode[] {
  const out: PlanNode[] = [];
  const walk = (n: PlanNode) => {
    out.push(n);
    for (const child of n.Plans ?? []) walk(child);
  };
  walk(plan.Plan);
  return out;
}
interface PlanNode {
  'Node Type': string;
  'Relation Name'?: string;
  'Index Name'?: string;
  Plans?: PlanNode[];
}

describe.skipIf(!hasTestDatabase)(`query plans on balls (${SKIP_REASON})`, () => {
  let t: TestDatabase;
  let db: ReturnType<typeof drizzle<typeof schema>>;

  beforeAll(async () => {
    t = await createTestDatabase();
    await release({ DATABASE_MIGRATE_URL: t.urlFor('krikbuzz_migrate') });
    db = drizzle(t.migrate, { schema });
    // 50k plausible deliveries: 240 per game, two innings of 20 six-ball overs.
    await t.migrate.query(
      `INSERT INTO balls (match_id, seq, game_no, innings, over, legal_in_over, delivery_in_over,
                          batting_team_id, striker_id, non_striker_id, bowler_id,
                          runs_bat, extra_type, extra_runs, is_legal, score)
       SELECT 'demo', s, (s - 1) / 240 + 1, ((s - 1) / 120) % 2 + 1,
              ((s - 1) % 120) / 6, (s - 1) % 6 + 1, (s - 1) % 6 + 1,
              'MUM', 'p1', 'p2', 'q3', 1, 'none', 0, true,
              '{"runs":1,"wickets":0,"overs":"0.1","runRate":6,"target":null}'::jsonb
         FROM generate_series(1, $1::int) AS s`,
      [N],
    );
    await t.migrate.query('ANALYZE balls');
    // 2,000 fans × 25 predictions each.
    await t.migrate.query(
      `INSERT INTO users (id, email, password_hash, name)
       SELECT ('00000000-0000-7000-8000-' || lpad(to_hex(u), 12, '0'))::uuid,
              'fan' || u || '@example.com', '$2b$12$' || repeat('a', 53), 'Fan ' || u
         FROM generate_series(1, 2000) AS u`,
    );
    await t.migrate.query(
      `INSERT INTO predictions (id, user_id, match_id, game_no, innings, over, bucket)
       SELECT gen_random_uuid(), ('00000000-0000-7000-8000-' || lpad(to_hex(u), 12, '0'))::uuid,
              'demo', g, 1, 0, '6-10'
         FROM generate_series(1, 2000) AS u, generate_series(1, 25) AS g`,
    );
    // 50k chat messages, one in ten blocked.
    await t.migrate.query(
      `INSERT INTO chat_messages (id, match_id, user_id, author_name, text, status,
                                  moderation_category, moderation_source)
       SELECT gen_random_uuid(), 'demo', NULL, 'Fan', 'message ' || m,
              CASE WHEN m % 10 = 0 THEN 'blocked' ELSE 'visible' END,
              CASE WHEN m % 10 = 0 THEN 'abuse' ELSE 'ok' END, 'local'
         FROM generate_series(1, 50000) AS m`,
    );
    await t.migrate.query('ANALYZE users, predictions, chat_messages');
  }, 120_000);

  afterAll(async () => {
    await t?.drop();
  });

  async function plan(query: { toSQL(): { sql: string; params: unknown[] } }) {
    const { sql, params } = query.toSQL();
    const res = await t.migrate.query(`EXPLAIN (FORMAT JSON) ${sql}`, params);
    return nodes((res.rows[0]['QUERY PLAN'] as Array<{ Plan: PlanNode }>)[0]!);
  }

  const seqScansOnBalls = (n: PlanNode[]) =>
    n.filter((x) => x['Node Type'] === 'Seq Scan' && x['Relation Name'] === 'balls');

  it('replay (/balls?since): a primary-key range scan', async () => {
    // The same builder as balls/repo.ts `since`.
    const q = db
      .select()
      .from(balls)
      .where(and(eq(balls.matchId, 'demo'), gt(balls.seq, N - 100)))
      .orderBy(asc(balls.seq))
      .limit(1001);
    const n = await plan(q);
    expect(seqScansOnBalls(n)).toEqual([]);
    expect(n.some((x) => x['Index Name'] === 'balls_pkey')).toBe(true);
  });

  it('current innings (/matches/:id state): an index scan, not the whole table', async () => {
    // The same builder as matches/repo.ts `inningsBalls`.
    const q = db
      .select()
      .from(balls)
      .where(and(eq(balls.matchId, 'demo'), eq(balls.gameNo, 150), eq(balls.innings, 2)))
      .orderBy(asc(balls.seq));
    const n = await plan(q);
    expect(seqScansOnBalls(n)).toEqual([]);
  });

  it('earlier results (/results): an index range over the last few games', async () => {
    // The same SQL as results/repo.ts `inningsEnds`: games 203 to 207 before current game 208.
    const res = await t.migrate.query(
      `EXPLAIN (FORMAT JSON)
       SELECT DISTINCT ON (game_no, innings) game_no, innings, batting_team_id, score,
              seq AS last_seq, min(seq) OVER (PARTITION BY game_no) AS first_seq
         FROM balls
        WHERE match_id = $1 AND game_no < $2 AND game_no >= $3
        ORDER BY game_no DESC, innings, seq DESC`,
      ['demo', 208, 203],
    );
    const n = nodes((res.rows[0]['QUERY PLAN'] as Array<{ Plan: PlanNode }>)[0]!);
    expect(seqScansOnBalls(n)).toEqual([]);
  });

  it('my predictions (/predictions/me): the unique key, not the whole table', async () => {
    // The same builder as predictions/repo.ts `findMine` (scope=all).
    const q = db
      .select()
      .from(predictions)
      .where(
        and(
          eq(predictions.userId, '00000000-0000-7000-8000-0000000003e8'),
          eq(predictions.matchId, 'demo'),
        ),
      )
      .orderBy(desc(predictions.createdAt), desc(predictions.id))
      .limit(100);
    const n = await plan(q);
    expect(n.filter((x) => x['Node Type'] === 'Seq Scan')).toEqual([]);
    expect(n.some((x) => x['Index Name'] === 'predictions_one_per_over_key')).toBe(true);
  });

  it('chat page (/chat?before): an ordered index walk, not the whole table', async () => {
    // The same builder as chat/repo.ts `page`.
    const q = db
      .select({ id: chatMessages.id, text: chatMessages.text })
      .from(chatMessages)
      .where(
        and(
          eq(chatMessages.matchId, 'demo'),
          sql`${chatMessages.status} = 'visible'`,
          lt(chatMessages.id, '80000000-0000-7000-8000-000000000000'),
        ),
      )
      .orderBy(desc(chatMessages.id))
      .limit(51);
    const n = await plan(q);
    // An ordered index walk that stops after `limit` rows: no full scan and no sort. With a single
    // match Postgres may walk the primary key backwards instead of the partial feed index; both
    // read about `limit` rows.
    expect(n.filter((x) => x['Node Type'] === 'Seq Scan' || x['Node Type'] === 'Sort')).toEqual([]);
    expect(
      n.some((x) =>
        ['chat_messages_feed_idx', 'chat_messages_pkey'].includes(x['Index Name'] ?? ''),
      ),
    ).toBe(true);
  });
});
