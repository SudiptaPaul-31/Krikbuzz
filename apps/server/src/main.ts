// Composition root: read config, build every dependency once, start the one http.Server.
import { inspect } from 'node:util';
import { DEFAULT_MATCH_ID } from '@krikbuzz/shared';
import { composeApi } from './compose.js';
import { ConfigError, loadConfig } from './config/env.js';
import { createDatabase, createLeaderClient } from './db/client.js';
import { createLeaderElector } from './jobs/leader.js';
import { warmPasswords } from './modules/auth/passwords.js';
import { createLogger } from './observability/logger.js';
import { createRedis, waitForRedis } from './redis/client.js';
import { createHttpServer } from './server.js';
import { resetGame, writeBall } from './sim/ball-writer.js';
import { createInProcessBus, createRedisBus } from './realtime/bus.js';
import { ballMessages, resetMessages } from './sim/events.js';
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

  // The simulator (ARCHITECTURE §3.3, §8): every instance runs an elector; only the leader bowls.
  const matchId = DEFAULT_MATCH_ID;
  const simRepo = createSimRepo(database.db);
  const roster = await simRepo.loadRoster(matchId);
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
      for (const msg of ballMessages(matchId, roster, r, Date.now())) bus.publish(matchId, msg);
    },
    onReset: (r) => {
      logger.info({ game: r.game, voided: r.voided }, 'game reset by admin');
      for (const msg of resetMessages(matchId, roster, r)) bus.publish(matchId, msg);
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
    onElected: (epoch) => simulator.lead(epoch),
    onDemoted: () => simulator.halt(),
  });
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

  const { app: api } = composeApi({
    logger,
    db: database.db,
    redis,
    trustProxyHops: config.env.TRUST_PROXY_HOPS,
    jwt: {
      secret: config.env.JWT_SECRET,
      previousSecret: config.env.JWT_SECRET_PREVIOUS,
      ttlSeconds: config.env.JWT_TTL_SECONDS,
    },
    adminEmails: config.env.ADMIN_EMAILS,
    signupPerMinute: config.env.SIGNUP_RATE_LIMIT,
    ballIntervalMs: config.env.BALL_INTERVAL_MS,
    healthToken: config.env.HEALTH_TOKEN,
    instanceId: config.instanceId,
    version: config.version,
    simulator: { port: control, matchId },
    leader: () => ({ isLeader: elector.isLeader, status: simulator.status }),
    bus: () => ({ up: bus.up, lastSeq: busLastSeq }),
  });
  const web = await createWebHandlers({
    dev: config.env.NODE_ENV === 'development',
    port: config.env.PORT,
  });
  const server = createHttpServer(api, web.request, web.upgrade);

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
    // instance takes over within one election round. Later tasks add: close sockets with 1001,
    // drain queues.
    watchdog.stop();
    const handover = elector
      .stop()
      .catch((err: unknown) => logger.error({ err }, 'leader handover failed'));
    server.close((err) => {
      if (err) logger.error({ err }, 'error while closing server');
      void handover
        .then(() => Promise.allSettled([control.close(), bus.close()]))
        .then(() => Promise.allSettled([database.close(), redis?.quit()]))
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
