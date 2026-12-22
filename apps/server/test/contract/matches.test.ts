// GET /api/matches, /api/matches/:id and /api/matches/:id/balls (API.md §4.3) on a real database,
// with balls written by the real ball writer.
import { drizzle } from 'drizzle-orm/node-postgres';
import { pino } from 'pino';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { composeApi } from '../../src/compose.js';
import * as schema from '../../src/db/schema.js';
import { createMemoryRateLimiter } from '../../src/redis/rate-limit.js';
import { release } from '../../src/release.js';
import { writeBall, type Decide } from '../../src/sim/ball-writer.js';
import { nextDelivery, Rng } from '../../src/sim/outcome-model.js';
import { createSimRepo } from '../../src/sim/repo.js';
import type { Roster } from '../../src/sim/roster.js';
import {
  createTestDatabase,
  hasTestDatabase,
  SKIP_REASON,
  type TestDatabase,
} from '../db/harness.js';

const logger = pino({ level: 'silent' });
const keysOf = (o: object) => Object.keys(o).sort();

describe.skipIf(!hasTestDatabase)(`matches and balls routes (${SKIP_REASON})`, () => {
  let t: TestDatabase;
  let app: ReturnType<typeof composeApi>['app'];
  let bowl: (n: number) => Promise<void>;
  let simRepo: ReturnType<typeof createSimRepo>;
  let epoch = 0;

  const get = (path: string) => request(app).get(`/api${path}`);
  const one = async <T>(text: string): Promise<T> => (await t.migrate.query(text)).rows[0] as T;

  beforeAll(async () => {
    t = await createTestDatabase();
    await release({ DATABASE_MIGRATE_URL: t.urlFor('krikbuzz_migrate') });
    const db = drizzle(t.app, { schema });
    simRepo = createSimRepo(db);
    const roster: Roster = await simRepo.loadRoster('demo');
    epoch = await simRepo.takeEpoch('demo');
    const decide: Decide = (state, rngState) => {
      const rng = new Rng(rngState);
      return { delivery: nextDelivery(state, rng, roster), rngState: rng.state };
    };
    bowl = async (n) => {
      for (let i = 0; i < n; i++) await writeBall(db, { matchId: 'demo', epoch, roster, decide });
    };
    app = composeApi({
      logger,
      db,
      redis: undefined,
      trustProxyHops: 1,
      jwt: { secret: 'matches-test-secret-at-least-thirty-two-chars', ttlSeconds: 3600 },
      adminEmails: new Set(),
      signupPerMinute: 30,
      ballIntervalMs: 2_500,
      limiter: createMemoryRateLimiter(),
    }).app;
  }, 60_000);

  afterAll(async () => {
    await t?.drop();
  });

  describe('before the first ball', () => {
    it('GET /matches: the demo match, exact keys, no score yet', async () => {
      const res = await get('/matches');
      expect(res.status).toBe(200);
      expect(res.headers['cache-control']).toBe('public, max-age=1');
      expect(keysOf(res.body)).toEqual(['matches']);
      expect(res.body.matches).toHaveLength(1);
      const m = res.body.matches[0];
      expect(keysOf(m)).toEqual(['id', 'lastSeq', 'score', 'status', 'teams', 'title']);
      expect(m).toMatchObject({ id: 'demo', status: 'live', score: null, lastSeq: 0 });
      expect(m.teams.map((x: { id: string }) => x.id).sort()).toEqual(['KOL', 'MUM']);
      expect(keysOf(m.teams[0])).toEqual(['id', 'name', 'shortName']);
    });

    it('GET /matches/demo: openers on 0 (0), no bowler, every over open', async () => {
      const res = await get('/matches/demo');
      expect(res.status).toBe(200);
      const { state, predictableOvers } = res.body;
      expect(state.bowler).toBeNull();
      expect(state.striker).toMatchObject({ runs: 0, balls: 0 });
      expect(state.score).toEqual({ runs: 0, wickets: 0, overs: '0.0', runRate: 0, target: null });
      expect(predictableOvers[0]).toEqual({ innings: 1, over: 0 });
      expect(predictableOvers).toHaveLength(21);
      expect(predictableOvers.at(-1)).toEqual({ innings: 2, over: 0 });
    });

    it('GET /matches/demo/balls: an empty page', async () => {
      const res = await get('/matches/demo/balls');
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ balls: [] });
    });
  });

  describe('after 40 balls', () => {
    beforeAll(() => bowl(40), 30_000);

    it('GET /matches/demo: exact keys, and the live state agrees with the ledger', async () => {
      const res = await get('/matches/demo');
      expect(res.status).toBe(200);
      expect(res.headers['cache-control']).toBe('public, max-age=1');
      const body = res.body;
      expect(keysOf(body)).toEqual(['match', 'predictableOvers', 'state']);
      expect(keysOf(body.match)).toEqual([
        'ballIntervalMs',
        'id',
        'oversPerInnings',
        'status',
        'teams',
        'title',
      ]);
      expect(body.match).toMatchObject({
        id: 'demo',
        status: 'live',
        oversPerInnings: 20,
        ballIntervalMs: 2_500,
      });
      expect(keysOf(body.state)).toEqual([
        'battingTeam',
        'bowler',
        'bowlingTeam',
        'game',
        'innings',
        'lastSeq',
        'nonStriker',
        'requiredRate',
        'score',
        'simulator',
        'striker',
      ]);

      const s = await one<{
        runs: number;
        wickets: number;
        legal_balls: number;
        last_seq: string;
        last_ball_over: number;
        striker_id: string;
        bowler_id: string;
        batting_team_id: string;
      }>('SELECT * FROM match_state');
      const st = body.state;
      expect(st).toMatchObject({
        game: 1,
        innings: 1,
        requiredRate: null,
        simulator: 'running',
        lastSeq: Number(s.last_seq),
        battingTeam: { id: s.batting_team_id },
      });
      expect(st.score).toMatchObject({ runs: s.runs, wickets: s.wickets, target: null });
      expect(keysOf(st.striker)).toEqual(['balls', 'id', 'name', 'runs']);
      expect(keysOf(st.bowler)).toEqual(['id', 'name', 'overs', 'runs', 'wickets']);
      expect(st.striker.id).toBe(s.striker_id);
      expect(st.bowler.id).toBe(s.bowler_id);
      // Cross-check the striker's runs with a plain sum over the ledger.
      const striker = await one<{ runs: number }>(
        `SELECT COALESCE(sum(runs_bat), 0)::int AS runs FROM balls
          WHERE game_no = 1 AND innings = 1 AND striker_id = '${s.striker_id}'`,
      );
      expect(st.striker.runs).toBe(striker.runs);
      // The next over is the first predictable one; the first innings ends with {2, 0}.
      expect(body.predictableOvers[0]).toEqual({ innings: 1, over: s.last_ball_over + 1 });
      expect(body.predictableOvers.at(-1)).toEqual({ innings: 2, over: 0 });
    });

    it('GET /matches: the score now, and the stored pause shows everywhere', async () => {
      const list = await get('/matches');
      expect(list.body.matches[0].score).toMatchObject({ overs: expect.any(String) });
      expect(list.body.matches[0].lastSeq).toBe(40);
      await simRepo.setStatus('demo', epoch, 'paused');
      expect((await get('/matches')).body.matches[0].status).toBe('paused');
      const detail = await get('/matches/demo');
      expect(detail.body.match.status).toBe('paused');
      expect(detail.body.state.simulator).toBe('paused');
      // A deposed leader can't change it.
      await simRepo.setStatus('demo', epoch - 1, 'live');
      expect((await get('/matches/demo')).body.state.simulator).toBe('paused');
      await simRepo.setStatus('demo', epoch, 'live');
    });

    it('GET /balls: since defaults to 0; every ball, ascending and contiguous, with ts', async () => {
      const res = await get('/matches/demo/balls');
      expect(res.status).toBe(200);
      expect(res.headers['cache-control']).toBe('public, max-age=1');
      expect(keysOf(res.body)).toEqual(['balls']); // no nextSince on the last page
      const seqs = res.body.balls.map((b: { seq: number }) => b.seq);
      expect(seqs).toEqual(Array.from({ length: 40 }, (_, i) => i + 1));
      const b = res.body.balls[0];
      expect(keysOf(b)).toEqual([
        'ball',
        'batter',
        'bowler',
        'commentary',
        'display',
        'extras',
        'game',
        'innings',
        'isLegal',
        'matchId',
        'over',
        'runsBat',
        'score',
        'seq',
        'ts',
        'type',
        'wicket',
      ]);
      expect(keysOf(b.batter)).toEqual(['id', 'name']);
      expect(b.ts).toBeGreaterThan(Date.now() - 60_000);
    });

    it('pages with limit and nextSince until the end', async () => {
      const seen: number[] = [];
      let since = 0;
      for (let page = 0; page < 10; page++) {
        const res = await get(`/matches/demo/balls?since=${since}&limit=15`);
        expect(res.status).toBe(200);
        seen.push(...res.body.balls.map((b: { seq: number }) => b.seq));
        if (res.body.nextSince === undefined) break;
        expect(res.body.nextSince).toBe(seen.at(-1));
        since = res.body.nextSince;
      }
      expect(seen).toEqual(Array.from({ length: 40 }, (_, i) => i + 1));
      // A page that ends exactly at the last ball has no nextSince.
      expect((await get('/matches/demo/balls?since=30&limit=10')).body.nextSince).toBeUndefined();
      expect((await get('/matches/demo/balls?since=29&limit=10')).body.nextSince).toBe(39);
    });

    it('since at or beyond the latest ball → { balls: [] }', async () => {
      for (const since of [40, 41, 9_007_199_254_740_991]) {
        const res = await get(`/matches/demo/balls?since=${since}`);
        expect(res.status).toBe(200);
        expect(res.body).toEqual({ balls: [] });
      }
    });

    it.each([
      ['since=-1', 'query.since'],
      ['since=abc', 'query.since'],
      ['since=1.5', 'query.since'],
      ['since=', 'query.since'],
      ['limit=0', 'query.limit'],
      ['limit=5001', 'query.limit'],
      ['since=1&since=2', 'query.since'],
    ])('400 VALIDATION_FAILED for %s', async (qs, field) => {
      const res = await get(`/matches/demo/balls?${qs}`);
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_FAILED');
      expect(res.body.error.details.fields).toHaveProperty([field]);
    });

    it.each(['/matches/nope', '/matches/nope/balls', '/matches/nope/balls?since=3'])(
      '404 MATCH_NOT_FOUND for %s',
      async (path) => {
        const res = await get(path);
        expect(res.status).toBe(404);
        expect(res.body.error.code).toBe('MATCH_NOT_FOUND');
      },
    );

    it('400 for a malformed match id', async () => {
      const res = await get('/matches/NOT_AN_ID/balls');
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_FAILED');
    });

    it('truncatedBefore when older balls were removed (retention)', async () => {
      await t.migrate.query('DELETE FROM balls WHERE seq <= 5');
      const res = await get('/matches/demo/balls?since=0&limit=3');
      expect(res.body.truncatedBefore).toBe(6);
      expect(res.body.balls.map((b: { seq: number }) => b.seq)).toEqual([6, 7, 8]);
      expect(res.body.nextSince).toBe(8);
      expect((await get('/matches/demo/balls?since=6')).body.truncatedBefore).toBeUndefined();
    });
  });
});
