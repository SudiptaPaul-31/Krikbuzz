// Composition root: read config, build every dependency once, start the one http.Server.
import { ConfigError, loadConfig } from './config/env.js';
import { createApiApp } from './http/app.js';
import { healthRoutes } from './modules/health/routes.js';
import { createLogger } from './observability/logger.js';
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

  const api = createApiApp({
    logger,
    trustProxyHops: config.env.TRUST_PROXY_HOPS,
    routers: [healthRoutes()],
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
      process.exit(err ? 1 : 0);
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
  process.stderr.write(`Failed to start: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
