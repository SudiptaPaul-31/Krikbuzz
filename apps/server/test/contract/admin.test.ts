// POST /api/matches/:id/simulate (API.md §4.9) end to end: the route, the simulator and the ball
// writer on a real database. The simulator leads in-process (no Redis needed for this suite).
import { drizzle } from 'drizzle-orm/node-postgres';
import { pino } from 'pino';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { composeApi } from '../../src/compose.js';
import * as schema from '../../src/db/schema.js';
import { SimulatorUnavailableError } from '../../src/modules/admin/port.js';
import { createMemoryRateLimiter } from '../../src/redis/rate-limit.js';
import { release } from '../../src/release.js';
import { createInProcessBus } from '../../src/realtime/bus.js';
import type { MatchMessage } from '../../src/realtime/messages.js';
import { resetGame, writeBall } from '../../src/sim/ball-writer.js';
import { ballMessages, resetMessages } from '../../src/sim/events.js';
import { createSimControl } from '../../src/sim/control.js';
import { createSimRepo } from '../../src/sim/repo.js';
import { createSimulator, type Simulator } from '../../src/sim/simulator.js';
import {
  createTestDatabase,
  hasTestDatabase,
  SKIP_REASON,
  type TestDatabase,
} from '../db/harness.js';

const logger = pino({ level: 'silent' });
const ADMIN_EMAIL = 'ops@example.com';
const JWT = { secret: 'admin-test-secret-at-least-thirty-two-chars', ttlSeconds: 3600 };

describe.skipIf(!hasTestDatabase)(`simulate route (${SKIP_REASON})`, () => {
  let t: TestDatabase;
  let simulator: Simulator;
  let app: ReturnType<typeof composeApi>['app'];
  let admin = '';
  let fan = '';
  let ip = 0;
  /** Bus traffic, with whether each ball was already committed when its message arrived. */
  const published: Array<{ msg: MatchMessage; committed: Promise<boolean> | undefined }> = [];

  const one = async <T>(text: string): Promise<T> => (await t.migrate.query(text)).rows[0] as T;
  const simulate = (body: unknown, token = admin, match = 'demo') =>
    request(app)
      .post(`/api/matches/${match}/simulate`)
      .set('Authorization', `Bearer ${token}`)
      .send(body as object);

  beforeAll(async () => {
    t = await createTestDatabase();
    await release({ DATABASE_MIGRATE_URL: t.urlFor('krikbuzz_migrate') });
    const db = drizzle(t.app, { schema });
    const repo = createSimRepo(db);
    const roster = await repo.loadRoster('demo');
    // Wired as in main.ts: publish after commit.
    const bus = createInProcessBus({ logger });
    bus.subscribe((_id, msg) => {
      // Ask Postgres from another connection the moment the message arrives.
      const committed =
        msg.type === 'ball'
          ? t.migrate
              .query('SELECT 1 FROM balls WHERE seq = $1', [msg.seq])
              .then((r) => r.rowCount === 1)
          : undefined;
      published.push({ msg, committed });
    });
    simulator = createSimulator({
      matchId: 'demo',
      instanceId: 'app-test',
      logger,
      roster,
      intervalMs: 3_000,
      write: (decide, epoch) => writeBall(db, { matchId: 'demo', epoch, roster, decide }),
      reset: (epoch) => resetGame(db, { matchId: 'demo', epoch, roster }),
      loadHead: async () => ({
        lastSeq: (await repo.head('demo'))?.lastSeq ?? 0,
        lastBallAt: null,
      }),
      onBall: (r) => {
        for (const m of ballMessages('demo', roster, r, Date.now())) bus.publish('demo', m);
      },
      onReset: (r) => {
        for (const m of resetMessages('demo', roster, r)) bus.publish('demo', m);
      },
    });
    await simulator.lead(await repo.takeEpoch('demo'));
    const control = createSimControl({
      matchId: 'demo',
      instanceId: 'app-test',
      logger,
      simulator,
    });
    app = composeApi({
      logger,
      db,
      redis: undefined,
      trustProxyHops: 1,
      jwt: JWT,
      adminEmails: new Set([ADMIN_EMAIL]),
      signupPerMinute: 30,
      limiter: createMemoryRateLimiter(),
      healthToken: 'health-token-0123456789abcdef',
      instanceId: 'app-test',
      simulator: { port: control, matchId: 'demo' },
      leader: () => ({ isLeader: simulator.isLeading, status: simulator.status }),
    }).app;

    const signup = async (email: string) => {
      const res = await request(app)
        .post('/api/auth/signup')
        .set('X-Forwarded-For', `198.51.100.${++ip}`)
        .send({ email, password: 'correct-horse-9', name: 'Ops' });
      expect(res.status).toBe(201);
      return res.body.token as string;
    };
    admin = await signup(ADMIN_EMAIL);
    fan = await signup('fan@example.com');
  }, 60_000);

  afterAll(async () => {
    await simulator?.halt();
    await t?.drop();
  });

  it('needs a signed-in admin: 401 anonymous, 403 for a fan', async () => {
    const anon = await request(app).post('/api/matches/demo/simulate').send({ action: 'pause' });
    expect(anon.status).toBe(401);
    expect(anon.headers['www-authenticate']).toMatch(/^Bearer/);
    const asFan = await simulate({ action: 'pause' }, fan);
    expect(asFan.status).toBe(403);
    expect(asFan.body.error.code).toBe('FORBIDDEN');
  });

  it('pause → paused with an auto-resume time 60 s out', async () => {
    const res = await simulate({ action: 'pause' });
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body.simulator).toMatchObject({
      status: 'paused',
      intervalMs: 3_000,
      leader: 'app-test',
    });
    const resumeIn = Date.parse(res.body.simulator.autoResumeAt) - Date.now();
    expect(resumeIn).toBeGreaterThan(55_000);
    expect(resumeIn).toBeLessThanOrEqual(60_000);
  });

  it('step while paused writes exactly one ball', async () => {
    const before = await one<{ n: number }>('SELECT count(*)::int AS n FROM balls');
    const res = await simulate({ action: 'step' });
    expect(res.status).toBe(200);
    const after = await one<{ n: number; seq: number }>(
      'SELECT count(*)::int AS n, max(seq)::int AS seq FROM balls',
    );
    expect(after.n).toBe(before.n + 1);
    expect(res.body.simulator).toMatchObject({ status: 'paused', lastSeq: after.seq });
  });

  it('force wicket: the next ball is a wicket', async () => {
    expect((await simulate({ action: 'force', wicket: true })).status).toBe(200);
    expect((await simulate({ action: 'step' })).status).toBe(200);
    const last = await one<{ wicket_kind: string; player_out_id: string; striker_id: string }>(
      'SELECT wicket_kind, player_out_id, striker_id FROM balls ORDER BY seq DESC LIMIT 1',
    );
    expect(last.wicket_kind).toBe('bowled');
    expect(last.player_out_id).toBe(last.striker_id);
  });

  it('force runs 6, then step: a six', async () => {
    await simulate({ action: 'force', runs: 6 });
    await simulate({ action: 'step' });
    expect(await one('SELECT runs_bat, extra_type FROM balls ORDER BY seq DESC LIMIT 1')).toEqual({
      runs_bat: 6,
      extra_type: 'none',
    });
  });

  it('reset starts the next game, voids open predictions, and seq keeps counting', async () => {
    const { id: userId } = await one<{ id: string }>(
      `SELECT id FROM users WHERE email = 'fan@example.com'`,
    );
    await t.migrate.query(
      `INSERT INTO predictions (id, user_id, match_id, game_no, innings, over, bucket)
       VALUES (gen_random_uuid(), $1, 'demo', 1, 1, 3, '6-10')`,
      [userId],
    );
    const before = await one<{ seq: number }>('SELECT max(seq)::int AS seq FROM balls');
    expect((await simulate({ action: 'reset' })).status).toBe(200);
    expect(await one('SELECT game_no FROM matches')).toEqual({ game_no: 2 });
    expect(
      await one('SELECT game_no, innings, runs, legal_balls, batting_team_id FROM match_state'),
    ).toEqual({ game_no: 2, innings: 1, runs: 0, legal_balls: 0, batting_team_id: 'MUM' });
    expect(await one('SELECT status FROM predictions')).toEqual({ status: 'void' });
    await simulate({ action: 'step' });
    expect(await one('SELECT seq::int, game_no FROM balls ORDER BY seq DESC LIMIT 1')).toEqual({
      seq: before.seq + 1,
      game_no: 2,
    });
  });

  it('every ball reached the bus after its commit, in seq order, and reset announced the game', async () => {
    await new Promise((r) => setTimeout(r, 20)); // in-process delivery is asynchronous
    const balls = published.filter((p) => p.msg.type === 'ball');
    const { n } = await one<{ n: number }>('SELECT count(*)::int AS n FROM balls');
    expect(balls).toHaveLength(n);
    expect(await Promise.all(balls.map((b) => b.committed))).toEqual(balls.map(() => true));
    const seqs = balls.map((b) => (b.msg as { seq: number }).seq);
    expect(seqs).toEqual([...seqs].sort((a, b) => a - b));
    // The first step of each game opened over 1; the reset announced game 2 after the last ball.
    expect(published.map((p) => p.msg)).toContainEqual(
      expect.objectContaining({ type: 'prediction_window', over: 1, status: 'open' }),
    );
    const at = published.findIndex((p) => p.msg.type === 'game_start');
    const before = seqs.filter((_, i) => published.indexOf(balls[i]!) < at);
    expect(published[at]!.msg).toMatchObject({
      game: 2,
      battingTeam: { id: 'MUM' },
      bowlingTeam: { id: 'KOL' },
      atSeq: Math.max(...before),
    });
  });

  it('speed and resume', async () => {
    const speed = await simulate({ action: 'speed', intervalMs: 1_500 });
    expect(speed.body.simulator).toMatchObject({ intervalMs: 1_500, status: 'paused' });
    const resumed = await simulate({ action: 'resume' });
    expect(resumed.body.simulator).toMatchObject({ status: 'running', autoResumeAt: null });
    await simulate({ action: 'pause' });
  });

  it.each([
    ['an unknown action', { action: 'explode' }],
    ['a fast interval', { action: 'speed', intervalMs: 500 }],
    ['force with both fields', { action: 'force', wicket: true, runs: 4 }],
    ['force with neither', { action: 'force' }],
  ])('400 for %s', async (_name, body) => {
    const res = await simulate(body);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_FAILED');
  });

  it('404 for another match', async () => {
    const res = await simulate({ action: 'pause' }, admin, 'other');
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('MATCH_NOT_FOUND');
  });

  it('503 when no leader answers', async () => {
    const offline = composeApi({
      logger,
      db: drizzle(t.app, { schema }),
      redis: undefined,
      trustProxyHops: 1,
      jwt: JWT,
      adminEmails: new Set([ADMIN_EMAIL]),
      signupPerMinute: 30,
      limiter: createMemoryRateLimiter(),
      simulator: {
        port: {
          apply: async () => {
            throw new SimulatorUnavailableError();
          },
        },
        matchId: 'demo',
      },
    }).app;
    const res = await request(offline)
      .post('/api/matches/demo/simulate')
      .set('Authorization', `Bearer ${admin}`)
      .send({ action: 'pause' });
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('SIMULATOR_UNAVAILABLE');
    expect(res.headers['retry-after']).toBe('2');
  });

  it('health details report the match head and this instance’s simulator', async () => {
    const res = await request(app)
      .get('/api/health/details')
      .set('X-Health-Token', 'health-token-0123456789abcdef');
    expect(res.status).toBe(200);
    const head = await one<{ seq: number }>('SELECT max(seq)::int AS seq FROM balls');
    expect(res.body.match).toMatchObject({ id: 'demo', lastSeq: head.seq });
    expect(res.body.match.lastBallAgeMs).toBeGreaterThanOrEqual(0);
    const { epoch } = await one<{ epoch: string }>('SELECT leader_epoch AS epoch FROM matches');
    expect(res.body.leader).toEqual({ instanceId: 'app-test', epoch: Number(epoch) });
    expect(res.body.simulator).toEqual({ isLeader: true, status: 'paused' });
  });
});
