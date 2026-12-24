// Composition root: read config, build every dependency once, start the one http.Server.
import { createGoogleOAuth } from './modules/auth/google.js';
import { createPasswordRange } from './modules/auth/password-range.js';
import { inspect } from 'node:util';
import { DEFAULT_MATCH_ID } from '@krikbuzz/shared';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createBreaker } from './ai/breaker.js';
import { createBudget } from './ai/budget.js';
import { createClaudeClient, createGateway } from './ai/llm.js';
import { loadPrompts } from './ai/prompts.js';
import { createAiRepo } from './ai/repo.js';
import { createCommentator } from './ai/agents/commentator.js';
import { createSummarizer } from './ai/agents/summarizer.js';
import { createSummaryRepo } from './ai/agents/summary/repo.js';
import { createModerator } from './ai/agents/moderator.js';
import { createPresence } from './redis/presence.js';
import { composeApi } from './compose.js';
import { ConfigError, loadConfig } from './config/env.js';
import { createDatabase, createLeaderClient } from './db/client.js';
import { createLeaderElector } from './jobs/leader.js';
import { createRetention } from './db/retention.js';
import { createWicketPush } from './jobs/wicket-push.js';
import { createPushRepo } from './modules/push/repo.js';
import webpush from 'web-push';
import { warmPasswords } from './modules/auth/passwords.js';
import { createLogger } from './observability/logger.js';
import { createRedis, waitForRedis } from './redis/client.js';
import { createHttpServer } from './server.js';
import { resetGame, writeBall, type WriteBallResult } from './sim/ball-writer.js';
import { createInProcessBus, createRedisBus } from './realtime/bus.js';
import { createHub, type Hub } from './realtime/hub.js';
import { createWsUpgrade } from './realtime/upgrade.js';
import { ballMessages, resetMessages, stateMessage } from './sim/events.js';
import { createSimControl } from './sim/control.js';
import { createSimRepo } from './sim/repo.js';
import { createSimulator } from './sim/simulator.js';
import { createWatchdog } from './sim/watchdog.js';
import { createWebHandlers } from './web.js';

const SHUTDOWN_GRACE_MS = 10_000;

function readConfig() {
  try {
    return loadConfig(process.env);
  } catch (err) {
    if (err instanceof ConfigError) {
      // Logger is not built yet (it needs config); this message lists names only, never values.
      process.stderr.write(`${err.message}\nSee .env.example and SETUP.md §5.\n`);
      process.exit(1);
    }
    throw err;
  }
}

async function main(): Promise<void> {
  const config = readConfig();
  const logger = createLogger({ level: config.env.LOG_LEVEL, instanceId: config.instanceId });

  const database = createDatabase({
    url: config.env.DATABASE_URL,
    max: 10,
    applicationName: `krikbuzz-app:${config.instanceId}`,
  });
  // Ask's tools read through the read-only role (DATABASE §8.1–8.2): no access to users, chat or
  // predictions, read-only transactions, a 2 s statement timeout.
  const aiDatabase = createDatabase({
    url: config.env.DATABASE_AI_RO_URL,
    max: 3,
    applicationName: `krikbuzz-ai:${config.instanceId}`,
  });
  const redis = config.env.REDIS_URL
    ? createRedis({ url: config.env.REDIS_URL, logger })
    : undefined;
  if (redis && !(await waitForRedis(redis))) {
    logger.warn('redis not ready after 3 s; starting with per-instance fallbacks');
  }
  await warmPasswords();

  // The bus (ARCHITECTURE §7.1): Redis pub/sub across instances, or in-process without Redis.
  const bus = redis
    ? createRedisBus({ logger, publisher: redis, subscriber: redis.duplicate() })
    : createInProcessBus({ logger });
  await bus.start().catch((err: unknown) => logger.warn({ err }, 'bus not subscribed yet'));
  // What this instance has received, for /api/health/details (the hub in a later task fans it out).
  let busLastSeq: number | null = null;
  bus.subscribe((_id, msg) => {
    if (msg.type === 'ball') busLastSeq = msg.seq;
  });

  // The Claude gateway (AGENTS §4). Off without AI_ENABLED or a credential: an API key, an
  // ANTHROPIC_AUTH_TOKEN, or locally an `ant auth login` profile. Every agent then uses templates.
  const env = config.env;
  // Every agent's newest prompt, read once; a missing or malformed file stops the boot here.
  const prompts = loadPrompts();
  const hasCredential = Boolean(
    env.ANTHROPIC_API_KEY ||
    process.env.ANTHROPIC_AUTH_TOKEN ||
    (!config.isProduction && existsSync(join(homedir(), '.config', 'anthropic'))),
  );
  const aiOn = env.AI_ENABLED && hasCredential;
  const gateway = createGateway({
    client: aiOn ? createClaudeClient() : undefined,
    enabled: aiOn,
    models: {
      commentator: env.AI_MODEL_COMMENTATOR,
      moderator: env.AI_MODEL_MODERATOR,
      ask: env.AI_MODEL_ASK,
      summary: env.AI_MODEL_SUMMARY,
    },
    budget: createBudget({
      redis,
      logger,
      limits: {
        commentator: env.AI_BUDGET_COMMENTATOR,
        moderator: env.AI_BUDGET_MODERATOR,
        ask: env.AI_BUDGET_ASK,
        summary: env.AI_BUDGET_SUMMARY,
      },
    }),
    breaker: createBreaker({ redis, logger }),
    logger,
  });
  logger.info(
    {
      aiEnabled: aiOn,
      reason: aiOn ? undefined : env.AI_ENABLED ? 'no credential' : 'AI_ENABLED=false',
      prompts: Object.fromEntries(Object.values(prompts).map((p) => [p.agent, p.version])),
    },
    'claude gateway ready',
  );

  // Fans connected on every instance (the commentator's gate), and the commentator itself: the
  // leader queues each ball after publishing it and never waits for the line (AGENTS §5.1).
  const hubRef: { current?: Hub } = {};
  const presence = createPresence({
    redis,
    instanceId: config.instanceId,
    local: () => hubRef.current?.size ?? 0,
    logger,
  });
  const commentator = createCommentator({
    gateway,
    prompt: prompts.commentator,
    repo: createAiRepo(database.db),
    publish: (id, message) => bus.publish(id, message),
    fansConnected: () => presence.total(),
    logger,
  });

  // Innings summaries (AGENTS §5.5): written by the leader after each innings, off the ball's path.
  const summarizer = createSummarizer({
    matchId: DEFAULT_MATCH_ID,
    gateway,
    prompt: prompts.summarizer,
    repo: createSummaryRepo(database.db),
    publish: (msg) => bus.publish(DEFAULT_MATCH_ID, msg),
    logger,
  });

  // Wicket push (API §4.10): optional, on when both VAPID keys are set. The leader sends after the
  // wicket is committed and published, in the background.
  const vapid =
    env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY
      ? {
          subject: env.VAPID_SUBJECT ?? 'mailto:admin@krikbuzz.invalid',
          publicKey: env.VAPID_PUBLIC_KEY,
          privateKey: env.VAPID_PRIVATE_KEY,
        }
      : null;
  const wicketPush = vapid
    ? createWicketPush({
        repo: createPushRepo(database.db),
        send: (sub, payload, opts) =>
          webpush.sendNotification(sub, payload, { ...opts, vapidDetails: vapid }),
        logger,
        url: `/match/${DEFAULT_MATCH_ID}`,
      })
    : null;
  logger.info({ enabled: vapid !== null }, 'wicket push');

  // The simulator (ARCHITECTURE §3.3, §8): every instance runs an elector; only the leader bowls.
  const matchId = DEFAULT_MATCH_ID;
  const simRepo = createSimRepo(database.db);
  const roster = await simRepo.loadRoster(matchId);
  // After each ball the leader also publishes the live state (batter and bowler figures) for the
  // scoreboard header; the matches service is built further down, so it is reached by a ref.
  const stateRef: { publish?: () => void } = {};
  // The leader's leaderboard projection, also built further down (ARCHITECTURE §9).
  const lbRef: { scored?: (r: WriteBallResult) => void; rebuild?: () => void } = {};
  const simulator = createSimulator({
    matchId,
    instanceId: config.instanceId,
    logger,
    roster,
    intervalMs: config.env.BALL_INTERVAL_MS,
    write: (decide, epoch) => writeBall(database.db, { matchId, epoch, roster, decide }),
    reset: (epoch) => resetGame(database.db, { matchId, epoch, roster }),
    loadHead: async () => {
      const head = await simRepo.head(matchId);
      return { lastSeq: head?.lastSeq ?? 0, lastBallAt: head?.updatedAt.getTime() ?? null };
    },
    // Called after the ball's transaction committed: persist, then publish (ARCHITECTURE §7.1).
    onBall: (r) => {
      const messages = ballMessages(matchId, roster, r, Date.now());
      for (const msg of messages) bus.publish(matchId, msg);
      stateRef.publish?.();
      if (messages[0]?.type === 'ball') {
        commentator.enqueue(messages[0]);
        wicketPush?.enqueue(messages[0]);
      }
      if (r.scored.length > 0) lbRef.scored?.(r);
      if (r.events.some((e) => e.type === 'innings_end')) {
        summarizer.enqueue(r.ball.gameNo, r.ball.innings as 1 | 2);
      }
    },
    onReset: (r) => {
      logger.info({ game: r.game, voided: r.voided.length }, 'game reset by admin');
      for (const msg of resetMessages(matchId, roster, r)) bus.publish(matchId, msg);
      stateRef.publish?.();
    },
    onStatus: (status, epoch) => {
      simRepo
        .setStatus(matchId, epoch, status === 'paused' ? 'paused' : 'live')
        .catch((err: unknown) => logger.warn({ err, status }, 'could not record simulator status'));
    },
    onNotLeader: () => void elector.relinquish('fenced out by a newer leader'),
  });
  const elector = createLeaderElector({
    matchId,
    instanceId: config.instanceId,
    logger,
    redis,
    advisoryClient: () =>
      createLeaderClient(config.env.DATABASE_LEADER_URL, `krikbuzz-leader:${config.instanceId}`),
    takeEpoch: () => simRepo.takeEpoch(matchId),
    onElected: (epoch) => {
      lbRef.rebuild?.();
      void summarizer.catchUp();
      return simulator.lead(epoch);
    },
    onDemoted: () => simulator.halt(),
  });
  // Retention (DATABASE §9.3): off unless RETENTION_ENABLED; prunes on the leader only.
  const retention = config.env.RETENTION_ENABLED
    ? createRetention({
        db: database.db as never,
        matchId,
        logger,
        isLeader: () => elector.isLeader,
        ballHours: config.env.RETENTION_BALL_HOURS,
        chatDays: config.env.RETENTION_CHAT_DAYS,
      })
    : undefined;
  retention?.start();
  const watchdog = createWatchdog({
    target: simulator,
    logger,
    giveUp: () => elector.relinquish('simulator stalled'),
  });
  const control = createSimControl({
    matchId,
    instanceId: config.instanceId,
    logger,
    simulator,
    publisher: redis,
    subscriber: redis?.duplicate(),
  });
  await control
    .start()
    .catch((err: unknown) =>
      logger.warn(
        { err },
        'simulator control channel unavailable; admin commands work on the leader only',
      ),
    );

  // The hub needs the services composeApi builds; health reads its socket count lazily.
  const {
    app: api,
    auth,
    matches,
    balls,
    leaderboard,
  } = composeApi({
    logger,
    db: database.db,
    redis,
    publishChat: (matchId, message) => bus.publish(matchId, message),
    llm: () => gateway.status(),
    moderator: createModerator({ gateway, prompt: prompts.moderator, logger }),
    ask: { aiDb: aiDatabase.db, gateway, prompts },
    trustProxyHops: config.env.TRUST_PROXY_HOPS,
    jwt: {
      secret: config.env.JWT_SECRET,
      previousSecret: config.env.JWT_SECRET_PREVIOUS,
      ttlSeconds: config.env.JWT_TTL_SECONDS,
    },
    adminEmails: config.env.ADMIN_EMAILS,
    signupPerMinute: config.env.SIGNUP_RATE_LIMIT,
    google:
      config.env.GOOGLE_CLIENT_ID && config.env.GOOGLE_CLIENT_SECRET
        ? {
            oauth: createGoogleOAuth({
              clientId: config.env.GOOGLE_CLIENT_ID,
              clientSecret: config.env.GOOGLE_CLIENT_SECRET,
              redirectUri: new URL('/api/auth/google/callback', config.env.PUBLIC_ORIGIN).href,
            }),
            secureCookies: config.env.PUBLIC_ORIGIN.startsWith('https://'),
          }
        : undefined,
    passwordRange: config.env.PASSWORD_BREACH_CHECK ? createPasswordRange() : undefined,
    ballIntervalMs: config.env.BALL_INTERVAL_MS,
    healthToken: config.env.HEALTH_TOKEN,
    instanceId: config.instanceId,
    version: config.version,
    simulator: { port: control, matchId },
    leader: () => ({ isLeader: elector.isLeader, status: simulator.status }),
    pushPublicKey: vapid?.publicKey ?? null,
    bus: () => ({ up: bus.up, lastSeq: busLastSeq }),
    sockets: () => hubRef.current?.size ?? 0,
  });

  // Reads are serialised so states go out in order; a read that finishes behind a newer one is
  // dropped, so fans never see the header step backwards.
  let lastStateSeq = -1;
  let stateChain = Promise.resolve();
  stateRef.publish = () => {
    stateChain = stateChain
      .then(async () => {
        const detail = await matches.detail(matchId);
        if (!detail || detail.state.lastSeq < lastStateSeq) return;
        lastStateSeq = detail.state.lastSeq;
        bus.publish(matchId, stateMessage(matchId, detail.state));
      })
      .catch((err: unknown) => logger.warn({ err }, 'could not publish match state'));
  };

  // Leader only, one step at a time so a rebuild and an over's increments never interleave. After
  // each scored over: add it to the Redis boards, then broadcast the top 20.
  let lbChain = Promise.resolve();
  const lbStep = (what: string, step: () => Promise<void>) => {
    lbChain = lbChain
      .then(step)
      .catch((err: unknown) => logger.warn({ err }, `leaderboard ${what} failed`));
  };
  lbRef.rebuild = () => lbStep('rebuild', () => leaderboard.rebuild(matchId));
  lbRef.scored = (r) =>
    lbStep('update', async () => {
      const over = { game: r.ball.gameNo, innings: r.ball.innings, over: r.ball.over };
      await leaderboard.projectOver(matchId, over, r.scored);
      bus.publish(matchId, {
        type: 'leaderboard',
        matchId,
        scope: 'all',
        leaderboard: await leaderboard.topAll(matchId),
        atSeq: r.ball.seq,
      });
    });

  // The WebSocket hub (ARCHITECTURE §7): subscribe, then replay, then flush.
  const hub = createHub({
    logger,
    bus,
    balls,
    state: async (id) => (await matches.detail(id))?.state ?? null,
  });
  const ws = createWsUpgrade({
    logger,
    hub,
    allowedOrigins: new Set([new URL(config.env.PUBLIC_ORIGIN).origin]),
    anyOrigin: config.env.NODE_ENV === 'development',
    maxPerIp: config.env.WS_MAX_PER_IP,
    trustProxyHops: config.env.TRUST_PROXY_HOPS,
    matchExists: async (id) => (await matches.directory(id)) !== null,
    userIdFor: async (token) => (await auth.resolve(`Bearer ${token}`))?.id ?? null,
  });
  hubRef.current = hub;
  const stopPresence = presence.start();
  const web = await createWebHandlers({
    dev: config.env.NODE_ENV === 'development',
    port: config.env.PORT,
  });
  const server = createHttpServer(api, web.request, web.upgrade, ws.handle);

  server.on('error', (err: NodeJS.ErrnoException) => {
    const hint = err.code === 'EADDRINUSE' ? `port ${config.env.PORT} is already in use` : err.code;
    logger.fatal({ err, hint }, 'server failed to start');
    process.exit(1);
  });
  server.listen(config.env.PORT, () => {
    logger.info({ port: config.env.PORT, env: config.env.NODE_ENV }, 'server listening');
    elector.start();
    watchdog.start();
  });

  let shuttingDown = false;
  const shutdown = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info({ signal }, 'shutting down');
    // Stop bowling first: finish the write in flight and release the leader lock, so another
    // instance takes over within one election round. Then close every socket with 1001, so fans
    // reconnect to another instance with their `since` and miss nothing.
    watchdog.stop();
    retention?.stop();
    stopPresence();
    hub.close();
    ws.close();
    const handover = elector
      .stop()
      .catch((err: unknown) => logger.error({ err }, 'leader handover failed'));
    server.close((err) => {
      if (err) logger.error({ err }, 'error while closing server');
      void handover
        // Let queued commentary finish (each job is bounded by its 3 s timeout) before the bus closes.
        .then(() =>
          Promise.race([
            Promise.all([commentator.idle(), summarizer.drain(), wicketPush?.idle()]),
            new Promise((r) => setTimeout(r, 4_000)),
          ]),
        )
        .then(() => Promise.allSettled([control.close(), bus.close()]))
        .then(() => Promise.allSettled([database.close(), aiDatabase.close(), redis?.quit()]))
        .then(() => process.exit(err ? 1 : 0));
    });
    server.closeIdleConnections();
    setTimeout(() => {
      logger.warn('shutdown grace period over, exiting');
      process.exit(1);
    }, SHUTDOWN_GRACE_MS).unref();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('unhandledRejection', (reason) =>
    logger.error({ err: reason }, 'unhandled rejection'),
  );
}

main().catch((err: unknown) => {
  // Some libraries reject with plain objects; inspect them instead of printing [object Object].
  const detail = err instanceof Error ? err.message : inspect(err, { depth: 3 });
  process.stderr.write(`Failed to start: ${detail}\n`);
  process.exit(1);
});
