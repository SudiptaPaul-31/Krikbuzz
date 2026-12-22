// Commentary write-back (DATABASE §5.6): first writer wins, and replays carry the stored line.
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { pino } from 'pino';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ballFacts, createCommentator } from '../../src/ai/agents/commentator.js';
import { createAiRepo } from '../../src/ai/repo.js';
import { loadPrompts } from '../../src/ai/prompts.js';
import * as schema from '../../src/db/schema.js';
import { createBallsRepo } from '../../src/modules/balls/repo.js';
import { toWireBall } from '../../src/modules/balls/mapper.js';
import { release } from '../../src/release.js';
import { writeBall } from '../../src/sim/ball-writer.js';
import { playerRefs } from '../../src/sim/events.js';
import { nextDelivery, Rng } from '../../src/sim/outcome-model.js';
import { createSimRepo } from '../../src/sim/repo.js';
import type { Roster } from '../../src/sim/roster.js';
import {
  createTestDatabase,
  hasTestDatabase,
  SKIP_REASON,
  teardownSafe,
  type TestDatabase,
} from './harness.js';

const logger = pino({ level: 'silent' });

describe.skipIf(!hasTestDatabase)(`commentary write-back (${SKIP_REASON})`, () => {
  let t: TestDatabase;
  let pool: pg.Pool;
  let db: ReturnType<typeof drizzle<typeof schema>>;
  let roster: Roster;
  let epoch: number;

  beforeAll(async () => {
    t = await createTestDatabase();
    await release({ DATABASE_MIGRATE_URL: t.urlFor('krikbuzz_migrate') });
    pool = teardownSafe(new pg.Pool({ connectionString: t.urlFor('krikbuzz_app') }));
    db = drizzle(pool, { schema });
    const sim = createSimRepo(db);
    roster = await sim.loadRoster('demo');
    epoch = await sim.takeEpoch('demo');
  });
  afterAll(async () => {
    await pool?.end();
    await t?.drop();
  });

  const bowl = () =>
    writeBall(db, {
      matchId: 'demo',
      epoch,
      roster,
      decide: (state, rngState) => {
        const rng = new Rng(rngState);
        return { delivery: nextDelivery(state, rng, roster), rngState: rng.state };
      },
    });

  it('the app role writes a line once; a second writer changes nothing', async () => {
    const { ball } = await bowl();
    const repo = createAiRepo(db);
    expect(await repo.setCommentary('demo', ball.seq, 'First line.', 'llm')).toBe(true);
    expect(await repo.setCommentary('demo', ball.seq, 'Second line.', 'template')).toBe(false);
    const [row] = await createBallsRepo(db).since('demo', ball.seq - 1, 1);
    expect(row).toMatchObject({ commentary: 'First line.', commentarySource: 'llm' });
  });

  it('a committed ball gets a template line end to end, and a replay carries it', async () => {
    const { ball } = await bowl();
    const wire = toWireBall(ball, playerRefs(roster));
    const published: string[] = [];
    const commentator = createCommentator({
      gateway: { complete: async () => ({ ok: false, reason: 'disabled' }) },
      prompt: loadPrompts().commentator,
      repo: createAiRepo(db),
      publish: (_id, m) => void published.push(`${m.seq}:${m.source}`),
      fansConnected: async () => 1,
      logger,
    });
    commentator.enqueue(wire);
    await commentator.idle();
    expect(published).toEqual([`${ball.seq}:template`]);
    const [replayed] = await createBallsRepo(db).since('demo', ball.seq - 1, 1);
    expect(replayed?.commentarySource).toBe('template');
    expect(replayed?.commentary?.length).toBeGreaterThan(0);
    expect(ballFacts(wire).display).toBe(wire.display);
  });
});
