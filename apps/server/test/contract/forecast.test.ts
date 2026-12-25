// The fan forecast (API §4.11) and earlier games' results (API §4.12) on a real database, with
// balls from the real ball writer.
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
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
import {
  createTestDatabase,
  hasTestDatabase,
  SKIP_REASON,
  teardownSafe,
  type TestDatabase,
} from '../db/harness.js';

const logger = pino({ level: 'silent' });
const keysOf = (o: object) => Object.keys(o).sort();

describe.skipIf(!hasTestDatabase)(`forecast and results routes (${SKIP_REASON})`, () => {
  let t: TestDatabase;
  let pool: pg.Pool;
  let app: ReturnType<typeof composeApi>['app'];
  let bowl: (n?: number) => Promise<void>;
  let users = 0;

  const signup = async (): Promise<string> => {
    const n = ++users;
    const res = await request(app)
      .post('/api/auth/signup')
      .send({
        email: `voter${n}@example.com`,
        password: 'correct horse battery',
        name: `Voter ${n}`,
      });
    expect(res.status).toBe(201);
    return res.body.token as string;
  };
  const vote = (token: string | null, teamId: string) => {
    const req = request(app).post('/api/matches/demo/forecast');
    return (token ? req.set('Authorization', `Bearer ${token}`) : req).send({ teamId });
  };
  const forecast = (token?: string) => {
    const req = request(app).get('/api/matches/demo/forecast');
    return token ? req.set('Authorization', `Bearer ${token}`) : req;
  };
  const position = async () =>
    (
      await t.migrate.query<{ game_no: number; innings: number }>(
        `SELECT game_no, innings FROM match_state WHERE match_id = 'demo'`,
      )
    ).rows[0]!;
  const bowlUntil = async (done: (p: { game_no: number; innings: number }) => boolean) => {
    for (let i = 0; i < 400 && !done(await position()); i++) await bowl();
  };
  const votes = (body: { teams: Array<{ team: { id: string }; votes: number }> }) =>
    Object.fromEntries(body.teams.map((t) => [t.team.id, t.votes]));

  beforeAll(async () => {
    t = await createTestDatabase();
    await release({ DATABASE_MIGRATE_URL: t.urlFor('krikbuzz_migrate') });
    // Enough connections for the concurrent inserts to really run at once.
    pool = teardownSafe(new pg.Pool({ connectionString: t.urlFor('krikbuzz_app'), max: 30 }));
    const db = drizzle(pool, { schema });
    const simRepo = createSimRepo(db);
    const roster = await simRepo.loadRoster('demo');
    const epoch = await simRepo.takeEpoch('demo');
    const decide: Decide = (state, rngState) => {
      const rng = new Rng(rngState);
      return { delivery: nextDelivery(state, rng, roster), rngState: rng.state };
    };
    bowl = async (n = 1) => {
      for (let i = 0; i < n; i++) await writeBall(db, { matchId: 'demo', epoch, roster, decide });
    };
    app = composeApi({
      logger,
      db,
      redis: undefined,
      trustProxyHops: 1,
      jwt: { secret: 'forecast-test-secret-xx-at-least-thirty-two', ttlSeconds: 3600 },
      adminEmails: new Set(),
      signupPerMinute: 10_000,
      limiter: createMemoryRateLimiter(),
    }).app;
  }, 60_000);

  afterAll(async () => {
    await pool?.end();
    await t?.drop();
  });

  it('GET is public: both teams at 0 votes, open in the first innings', async () => {
    const res = await forecast();
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(keysOf(res.body)).toEqual(['game', 'mine', 'open', 'teams', 'total']);
    expect(res.body).toMatchObject({ game: 1, open: true, total: 0, mine: null });
    expect(res.body.teams).toHaveLength(2);
    expect(res.body.teams.every((x: { votes: number }) => x.votes === 0)).toBe(true);
  });

  it('POST needs a signed-in fan and one of the two teams', async () => {
    expect((await vote(null, 'MUM')).status).toBe(401);
    const token = await signup();
    const bad = await vote(token, 'XYZ');
    expect(bad.status).toBe(400);
    expect(bad.body.error.code).toBe('VALIDATION_FAILED');
    const extra = await request(app)
      .post('/api/matches/demo/forecast')
      .set('Authorization', `Bearer ${token}`)
      .send({ teamId: 'MUM', weight: 5 });
    expect(extra.status).toBe(400);
    expect((await request(app).get('/api/matches/nope/forecast')).status).toBe(404);
  });

  it('counts real votes; a fan can change their pick but never vote twice', async () => {
    const [a, b, c] = [await signup(), await signup(), await signup()];
    expect((await vote(a, 'MUM')).status).toBe(200);
    await vote(b, 'MUM');
    const res = await vote(c, 'KOL');
    expect(votes(res.body)).toEqual({ MUM: 2, KOL: 1 });
    expect(res.body).toMatchObject({ total: 3, mine: 'KOL' });

    const changed = await vote(a, 'KOL');
    expect(votes(changed.body)).toEqual({ MUM: 1, KOL: 2 });
    expect(changed.body.total).toBe(3);
    expect((await forecast(a)).body.mine).toBe('KOL');
    expect((await forecast()).body.mine).toBeNull();
  });

  it('closes when the second innings starts: 409 FORECAST_CLOSED, tally kept', async () => {
    await bowlUntil((p) => p.innings === 2);
    const late = await vote(await signup(), 'MUM');
    expect(late.status).toBe(409);
    expect(late.body.error.code).toBe('FORECAST_CLOSED');
    const res = await forecast();
    expect(res.body).toMatchObject({ open: false, total: 3 });
  });

  it('results: none before a game ends, then the finished game with its result', async () => {
    const before = await request(app).get('/api/matches/demo/results');
    expect(before.status).toBe(200);
    expect(before.body).toEqual({ results: [] });

    await bowlUntil((p) => p.game_no === 2);
    const res = await request(app).get('/api/matches/demo/results?limit=3');
    expect(res.status).toBe(200);
    expect(res.body.results).toHaveLength(1);
    const card = res.body.results[0];
    expect(keysOf(card)).toEqual(['game', 'innings', 'result', 'seqs']);
    expect(card.game).toBe(1);
    expect(card.result).toMatch(/^(MUM|KOL) won by \d+ (wicket|run)s?$|^The match was tied$/);

    // The figures are the last ball of each innings, exactly.
    const ends = await t.migrate.query<{
      innings: number;
      score: { runs: number; wickets: number };
    }>(
      `SELECT DISTINCT ON (innings) innings, score FROM balls
        WHERE match_id = 'demo' AND game_no = 1 ORDER BY innings, seq DESC`,
    );
    expect(card.innings.map((i: { runs: number; wickets: number }) => [i.runs, i.wickets])).toEqual(
      ends.rows.map((r) => [r.score.runs, r.score.wickets]),
    );

    // The ball range replays exactly game 1, first ball to last.
    const range = await t.migrate.query<{ lo: string; hi: string }>(
      `SELECT min(seq) AS lo, max(seq) AS hi FROM balls WHERE match_id = 'demo' AND game_no = 1`,
    );
    expect(card.seqs).toEqual({ from: Number(range.rows[0]!.lo), to: Number(range.rows[0]!.hi) });

    // The new game starts a fresh forecast.
    expect((await forecast()).body).toMatchObject({ game: 2, open: true, total: 0 });
    expect((await request(app).get('/api/matches/demo/results?limit=11')).status).toBe(400);
  }, 120_000);
});
