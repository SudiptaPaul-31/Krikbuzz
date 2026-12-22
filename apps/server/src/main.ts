// Composition root: read config, build every dependency once, start the one http.Server.
import { inspect } from 'node:util';
import { composeApi } from './compose.js';
import { ConfigError, loadConfig } from './config/env.js';
import { createDatabase } from './db/client.js';
import { warmPasswords } from './modules/auth/passwords.js';
import { createLogger } from './observability/logger.js';
import { createRedis, waitForRedis } from './redis/client.js';
import { createHttpServer } from './server.js';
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
    healthToken: config.env.HEALTH_TOKEN,
    instanceId: config.instanceId,
    version: config.version,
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
  });

  let shuttingDown = false;
  const shutdown = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info({ signal }, 'shutting down');
    // Later tasks add: hand over the leader lock, close sockets with 1001, drain queues, close pools.
    server.close((err) => {
      if (err) logger.error({ err }, 'error while closing server');
      void Promise.allSettled([database.close(), redis?.quit()]).then(() =>
        process.exit(err ? 1 : 0),
      );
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
