// The Express app for /api/* (ARCHITECTURE.md §12.1). Built by main.ts with its dependencies, so
// tests can create it without a network port.
import { SIZE_LIMITS } from '@krikbuzz/shared';
import express, { type Express, type Router } from 'express';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import type { Logger } from '../observability/logger.js';
import { redactUrl, serializeError } from '../observability/logger.js';
import { errorHandler, notFoundHandler } from './errors.js';
import { requestId } from './request-id.js';
import { requireJsonBody } from './validate.js';

export interface ApiAppOptions {
  logger: Logger;
  /** Number of proxies in front of the app, for real client IPs (`TRUST_PROXY_HOPS`). */
  trustProxyHops: number;
  /** Module routers, mounted under /api in order. */
  routers: Router[];
}

export function createApiApp({ logger, trustProxyHops, routers }: ApiAppOptions): Express {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', trustProxyHops);
  app.set('etag', false);

  app.use(
    pinoHttp({
      logger,
      genReqId: requestId,
      customAttributeKeys: { reqId: 'reqId' },
      serializers: {
        req: (req: { id: string; method: string; url: string }) => ({
          id: req.id,
          method: req.method,
          url: redactUrl(req.url),
        }),
        res: (res: { statusCode: number }) => ({ statusCode: res.statusCode }),
        err: (err: unknown) => serializeError(err),
      },
      customLogLevel: (_req, res, err) =>
        err || res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'info',
      // Health checks every few seconds would drown the log.
      autoLogging: { ignore: (req) => req.url === '/api/health' },
    }),
  );
  app.use(
    helmet({
      // JSON only, so no CSP is needed here; pages get theirs from the web app's middleware.
      contentSecurityPolicy: false,
      crossOriginResourcePolicy: { policy: 'same-origin' },
      referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
    }),
  );

  const api = express.Router();
  api.use(requireJsonBody);
  api.use(express.json({ limit: SIZE_LIMITS.BODY_MAX_BYTES, strict: true }));
  for (const router of routers) api.use(router);
  api.use(notFoundHandler);

  app.use('/api', api);
  app.use(errorHandler);
  return app;
}
