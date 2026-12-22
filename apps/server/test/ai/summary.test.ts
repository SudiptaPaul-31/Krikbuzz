// Innings summaries (AGENTS §5.5, API §4.8, FEATURES F13) on a real database: 5 deterministic
// games bowled to the end, the facts pack checked against SQL, every innings' fallback card
// checked against the schema and the verifier, and the job's idempotency and fallbacks with a
// scripted Claude.
import { InningsSummary, errorEnvelope, type InningsSummaryMessage } from '@krikbuzz/shared';
import { drizzle } from 'drizzle-orm/node-postgres';
import { pino } from 'pino';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { checkCard, createSummarizer } from '../../src/ai/agents/summarizer.js';
import { inningsFacts } from '../../src/ai/agents/summary/facts.js';
import { createSummaryRepo, type SummaryRepo } from '../../src/ai/agents/summary/repo.js';
import { createBreaker } from '../../src/ai/breaker.js';
import { createBudget } from '../../src/ai/budget.js';
import { createGateway } from '../../src/ai/llm.js';
import { loadPrompts } from '../../src/ai/prompts.js';
import { summaryTemplate } from '../../src/ai/templates/summary.js';
import { composeApi } from '../../src/compose.js';
import * as schema from '../../src/db/schema.js';
import { createMemoryRateLimiter } from '../../src/redis/rate-limit.js';
import { release } from '../../src/release.js';
import { writeBall, type WriteBallResult } from '../../src/sim/ball-writer.js';
import { nextDelivery, Rng } from '../../src/sim/outcome-model.js';
import { createSimRepo } from '../../src/sim/repo.js';
import {
  createTestDatabase,
  hasTestDatabase,
  SKIP_REASON,
  type TestDatabase,
} from '../db/harness.js';
import { errors, FakeClaude, reply } from './fake-claude.js';

const logger = pino({ level: 'silent' });
const prompts = loadPrompts();
const GAMES = 5;
type Ended = { game: number; innings: 1 | 2; result: WriteBallResult };

describe.skipIf(!hasTestDatabase)(`innings summaries (${SKIP_REASON})`, () => {
  let t: TestDatabase;
  let repo: SummaryRepo;
  let api: ReturnType<typeof composeApi>;
  const ended: Ended[] = [];
  const claude = new FakeClaude();
  const published: InningsSummaryMessage[] = [];

  const summarizer = () =>
    createSummarizer({
      matchId: 'demo',
      gateway: createGateway({
        client: claude,
        enabled: true,
        models: { commentator: 'm', moderator: 'm', ask: 'm', summary: 'claude-opus-5-5' },
        budget: createBudget({
          limits: { commentator: 1, moderator: 1, ask: 1, summary: 1_000 },
          redis: undefined,
          logger,
        }),
        breaker: createBreaker({ redis: undefined, logger }),
        logger,
      }),
      prompt: prompts.summarizer,
      repo,
      publish: (m) => published.push(m),
      logger,
    });
  const cardReply = (card: { summary: string; highlights: string[] }) =>
    reply({ text: JSON.stringify(card) });

  beforeAll(async () => {
    t = await createTestDatabase();
    await release({ DATABASE_MIGRATE_URL: t.urlFor('krikbuzz_migrate') });
    const db = drizzle(t.app, { schema });
    const sim = createSimRepo(db);
    const roster = await sim.loadRoster('demo');
    const epoch = await sim.takeEpoch('demo');
    for (;;) {
      const r = await writeBall(db, {
        matchId: 'demo',
        epoch,
        roster,
        decide: (state, rngState) => {
          const rng = new Rng(rngState);
          return { delivery: nextDelivery(state, rng, roster), rngState: rng.state };
        },
      });
      if (r.events.some((e) => e.type === 'innings_end')) {
        ended.push({ game: r.ball.gameNo, innings: r.ball.innings as 1 | 2, result: r });
        if (ended.length === GAMES * 2) break;
      }
    }
    repo = createSummaryRepo(db);
    api = composeApi({
      logger,
      db,
      redis: undefined,
      limiter: createMemoryRateLimiter(),
      trustProxyHops: 1,
      jwt: { secret: 'summary-test-secret-at-least-thirty-two-chars', ttlSeconds: 3600 },
      adminEmails: new Set(),
      signupPerMinute: 10_000,
    });
  }, 180_000);
  afterAll(async () => {
    await t?.drop();
  });
  beforeEach(() => {
    claude.requests.length = 0;
    published.length = 0;
  });

  it(`${GAMES} games bowled: ${GAMES * 2} innings ends, in order`, () => {
    expect(ended.map((e) => `${e.game}.${e.innings}`)).toEqual(
      Array.from({ length: GAMES }, (_, g) => [`${g + 1}.1`, `${g + 1}.2`]).flat(),
    );
  });

  it('the facts pack agrees with SQL and the engine', async () => {
    for (const e of ended) {
      const facts = inningsFacts((await repo.innings('demo', e.game, e.innings))!);
      const sqlRow = (
        await t.migrate.query<{ fours: number; sixes: number; runs: number; max_over: number }>(
          `WITH o AS (SELECT over, sum(runs_bat + extra_runs)::int AS r FROM balls
                       WHERE match_id = 'demo' AND game_no = $1 AND innings = $2 GROUP BY over)
           SELECT (SELECT count(*) FILTER (WHERE runs_bat = 4)::int FROM balls
                    WHERE match_id = 'demo' AND game_no = $1 AND innings = $2) AS fours,
                  (SELECT count(*) FILTER (WHERE runs_bat = 6)::int FROM balls
                    WHERE match_id = 'demo' AND game_no = $1 AND innings = $2) AS sixes,
                  (SELECT sum(runs_bat + extra_runs)::int FROM balls
                    WHERE match_id = 'demo' AND game_no = $1 AND innings = $2) AS runs,
                  (SELECT max(r) FROM o) AS max_over`,
          [e.game, e.innings],
        )
      ).rows[0]!;
      expect({ fours: facts.fours, sixes: facts.sixes, runs: facts.total.runs }).toEqual({
        fours: sqlRow.fours,
        sixes: sqlRow.sixes,
        runs: sqlRow.runs,
      });
      expect(facts.total).toMatchObject({ runs: (e.result.ball.score as { runs: number }).runs });
      expect(facts.mostExpensiveOver!.runs).toBe(sqlRow.max_over);
      expect(facts.topBatters.length).toBeLessThanOrEqual(3);
      expect(facts.topBowlers.length).toBeLessThanOrEqual(2);
      if (e.innings === 1) {
        expect(facts.result).toBeNull();
        expect(facts.target).toBe(facts.total.runs + 1);
      } else {
        const end = e.result.events.find((x) => x.type === 'game_end');
        expect(end && end.type === 'game_end').toBe(true);
        const r = end?.type === 'game_end' ? end.result : null;
        expect(facts.result).toMatch(
          r?.winner ? / won by \d+ (wicket|run)s?$/ : /^The match was tied$/,
        );
      }
    }
  });

  it('every innings: the fallback card is schema-valid and passes the verifier', async () => {
    for (const e of ended) {
      const facts = inningsFacts((await repo.innings('demo', e.game, e.innings))!);
      const card = summaryTemplate(facts);
      expect(InningsSummary.safeParse(card).success).toBe(true);
      expect({ at: `${e.game}.${e.innings}`, check: checkCard(card, facts) }).toEqual({
        at: `${e.game}.${e.innings}`,
        check: { ok: true },
      });
    }
  });

  it("Claude's card when it passes: stored as llm and broadcast once; a re-run changes nothing", async () => {
    const facts = inningsFacts((await repo.innings('demo', 1, 1))!);
    const card = summaryTemplate(facts); // a card made only of facts stands in for the model's
    const model = { summary: card.summary, highlights: [...card.highlights].reverse() };
    claude.then({ reply: cardReply(model) });
    const s = summarizer();
    s.enqueue(1, 1);
    s.enqueue(1, 1); // a duplicate while queued is dropped
    await s.drain();
    expect(claude.requests).toHaveLength(1);
    expect(claude.requests[0]!.body.messages[0]!.content).toMatch(/^<facts>\n\{.*\}\n<\/facts>$/s);
    expect(await repo.get('demo', 1, 1)).toMatchObject({
      ...model,
      source: 'llm',
      asOfSeq: ended[0]!.result.ball.seq,
    });
    expect(published).toEqual([
      {
        type: 'innings_summary',
        matchId: 'demo',
        game: 1,
        innings: 1,
        ...model,
        atSeq: ended[0]!.result.ball.seq,
      },
    ]);

    claude.then({ reply: cardReply(model) });
    s.enqueue(1, 1);
    await s.drain();
    expect(published).toHaveLength(1);
    const rows = await t.migrate.query(
      `SELECT 1 FROM innings_summaries WHERE game_no = 1 AND innings = 1`,
    );
    expect(rows.rowCount).toBe(1);
  });

  it('an invented number, a repeated highlight or a failed call → the template card', async () => {
    const s = summarizer();
    const facts = (g: number, i: 1 | 2) => repo.innings('demo', g, i).then((x) => inningsFacts(x!));
    claude.then(
      {
        reply: cardReply({
          summary: 'A record 500 runs were scored.',
          highlights: ['a', 'b', 'c'],
        }),
      },
      { reply: cardReply({ summary: 'Steady.', highlights: ['Steady.', 'steady.', 'Calm.'] }) },
      { error: errors.overloaded },
    );
    for (const [g, i] of [
      [1, 2],
      [2, 1],
      [2, 2],
    ] as const)
      s.enqueue(g, i);
    await s.drain();
    for (const [g, i] of [
      [1, 2],
      [2, 1],
      [2, 2],
    ] as const) {
      const stored = await repo.get('demo', g, i);
      expect(stored).toMatchObject({ source: 'template', ...summaryTemplate(await facts(g, i)) });
    }
    expect(published.map((m) => `${m.game}.${m.innings}`)).toEqual(['1.2', '2.1', '2.2']);
  });

  it('a new leader fills in the finished innings that have no card yet', async () => {
    // Games 1–2 are done above; the current game is 6, so only game 5 is in range.
    expect(await repo.missing('demo')).toEqual([
      { game: 5, innings: 1 },
      { game: 5, innings: 2 },
    ]);
    const s = summarizer();
    claude.then({ error: errors.overloaded }, { error: errors.overloaded });
    await s.catchUp();
    await s.drain();
    expect(await repo.missing('demo')).toEqual([]);
    expect(published.map((m) => `${m.game}.${m.innings}`)).toEqual(['5.1', '5.2']);
  });

  describe('GET /api/matches/:id/summary', () => {
    const get = (q = '', match = 'demo') =>
      request(api.app).get(`/api/matches/${match}/summary${q}`);

    it('defaults to the latest finished innings; explicit innings and game work', async () => {
      const latest = await get();
      expect(latest.status).toBe(200);
      expect(latest.body).toEqual({
        summary: (await repo.get('demo', 5, 2))!.summary,
        highlights: (await repo.get('demo', 5, 2))!.highlights,
      });
      expect(Object.keys(latest.body).sort()).toEqual(['highlights', 'summary']);
      const first = await get('?innings=1&game=1');
      expect(first.body.summary).toBe((await repo.get('demo', 1, 1))!.summary);
      expect(InningsSummary.parse(first.body).highlights).toHaveLength(3);
    });

    it('not finished or not written yet → 404 SUMMARY_NOT_READY', async () => {
      for (const q of ['?innings=1&game=6', '?innings=2&game=6', '?innings=1&game=3', '?game=99']) {
        const res = await get(q);
        expect({ q, status: res.status }).toEqual({ q, status: 404 });
        expect(res.body).toEqual(errorEnvelope('SUMMARY_NOT_READY', res.body.error.message));
      }
    });

    it('400 for a bad innings or game, 404 for an unknown match', async () => {
      expect((await get('?innings=3')).status).toBe(400);
      expect((await get('?game=0')).status).toBe(400);
      expect((await get('', 'nope')).status).toBe(404);
      expect((await get('', 'nope')).body.error.code).toBe('MATCH_NOT_FOUND');
    });
  });
});
