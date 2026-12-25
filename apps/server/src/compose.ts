// Wires modules into the /api app. main.ts calls it with real connections; contract tests call it
// with a test database and Redis, so both run exactly the same routes and middleware.
import { DEFAULT_MATCH_ID, SIMULATOR, type ChatEventMessage } from '@krikbuzz/shared';
import type { Router } from 'express';
import type { Db } from './db/client.js';
import { createApiApp } from './http/app.js';
import { createAuthMiddleware, type AuthMiddleware } from './http/middleware/require-auth.js';
import type { SimulatorPort } from './modules/admin/port.js';
import { adminRoutes } from './modules/admin/routes.js';
import { adminUsersRoutes } from './modules/admin/users-routes.js';
import { createBallsRepo } from './modules/balls/repo.js';
import { ballsRoutes } from './modules/balls/routes.js';
import { createBallsService } from './modules/balls/service.js';
import { createMatchesRepo } from './modules/matches/repo.js';
import { matchesRoutes } from './modules/matches/routes.js';
import { createMatchesService } from './modules/matches/service.js';
import { createAuthRepo } from './modules/auth/repo.js';
import { authRoutes } from './modules/auth/routes.js';
import { createAuthService } from './modules/auth/service.js';
import { createTokens } from './modules/auth/tokens.js';
import type { GoogleOAuth } from './modules/auth/google.js';
import type { PasswordRange } from './modules/auth/password-range.js';
import { createSecretBox } from './modules/auth/secret-box.js';
import { createSignedCookies } from './modules/auth/signed-cookie.js';
import { createChatRepo } from './modules/chat/repo.js';
import { chatRoutes } from './modules/chat/routes.js';
import { createAnswerCache } from './ai/agents/ask/cache.js';
import { createAskRepo } from './ai/agents/ask/repo.js';
import type { Gateway } from './ai/llm.js';
import type { Prompts } from './ai/prompts.js';
import { createSummaryRepo } from './ai/agents/summary/repo.js';
import { askRoutes } from './modules/ask/routes.js';
import { createPushRepo } from './modules/push/repo.js';
import { pushRoutes } from './modules/push/routes.js';
import { createPushService } from './modules/push/service.js';
import { summaryRoutes } from './modules/summary/routes.js';
import { createSummaryService } from './modules/summary/service.js';
import { createAskService } from './modules/ask/service.js';
import { createRecheckQueue } from './modules/chat/recheck.js';
import { createChatService, type Moderator } from './modules/chat/service.js';
import { createPredictionsRepo } from './modules/predictions/repo.js';
import { predictionsRoutes } from './modules/predictions/routes.js';
import { createForecastRepo } from './modules/forecast/repo.js';
import { forecastRoutes } from './modules/forecast/routes.js';
import { createForecastService } from './modules/forecast/service.js';
import { createResultsRepo } from './modules/results/repo.js';
import { resultsRoutes } from './modules/results/routes.js';
import { createResultsService } from './modules/results/service.js';
import { createPredictionsService } from './modules/predictions/service.js';
import { createLeaderboardRepo } from './modules/leaderboard/repo.js';
import { leaderboardRoutes } from './modules/leaderboard/routes.js';
import { createLeaderboardService } from './modules/leaderboard/service.js';
import { createLeaderboardStore } from './redis/leaderboard.js';
import { createHealthRepo } from './modules/health/repo.js';
import { healthRoutes } from './modules/health/routes.js';
import { openApiRoutes } from './modules/openapi/routes.js';
import { createHealthService } from './modules/health/service.js';
import type { Logger } from './observability/logger.js';
import type { Redis } from './redis/client.js';
import { createRedisRateLimiter, type RateLimiter } from './redis/rate-limit.js';

export interface ApiDeps {
  logger: Logger;
  db: Db;
  redis: Redis | undefined;
  trustProxyHops: number;
  jwt: { secret: string; previousSecret?: string | undefined; ttlSeconds: number };
  adminEmails: ReadonlySet<string>;
  signupPerMinute: number;
  /** Sign in with Google (AUTHENTICATION.md §18); absent → hidden, routes 404. */
  google?: { oauth: GoogleOAuth; secureCookies: boolean } | undefined;
  /** Breached-password range lookups (AUTHENTICATION.md §4.4); absent → 503, warning skipped. */
  passwordRange?: PasswordRange | undefined;
  /** Clock for two-step codes (tests). */
  now?: (() => number) | undefined;
  /** Shown as `match.ballIntervalMs` (the configured tick; admin speed changes aren't stored). */
  ballIntervalMs?: number;
  /** For /api/health/details. */
  healthToken?: string | undefined;
  instanceId?: string;
  version?: string;
  /** Admin simulator controls; the route is mounted only when given. */
  simulator?: { port: SimulatorPort; matchId: string };
  /** Leader status for /api/health/details. */
  leader?: () => { isLeader: boolean; status: string };
  /** This instance's bus: connected, and the last ball seq it received. */
  bus?: () => { up: boolean; lastSeq: number | null };
  /** Open WebSockets on this instance. */
  sockets?: () => number;
  /** The Claude gateway's status for /health/details. */
  llm?: () => Promise<unknown>;
  /**
   * Ask the match (AGENTS §5.4): the read-only pool, the gateway and the prompts. Without it the
   * route is not mounted (tests that don't need it).
   */
  ask?: { aiDb: Db; gateway: Pick<Gateway, 'complete'>; prompts: Prompts };
  /** The VAPID public key; without it the push routes answer 404 PUSH_DISABLED (API §4.10). */
  pushPublicKey?: string | null;
  /** Claude's chat moderator (AGENTS §5.2); without it chat uses the local filter only. */
  moderator?: Moderator;
  /** Publishes chat events on the bus (main.ts); tests without sockets leave it out. */
  publishChat?: (matchId: string, message: ChatEventMessage) => void;
  /** How long a ranked leaderboard is reused (default 2 s); tests use 0. */
  leaderboardCacheMs?: number;
  /** Tests inject a limiter (e.g. a fresh in-memory one); default is Redis with fallback. */
  limiter?: RateLimiter;
  /** Extra routers after the module routers (tests mount guarded probe routes here). */
  extraRouters?: (auth: AuthMiddleware) => Router[];
}

export function composeApi(deps: ApiDeps) {
  const limiter =
    deps.limiter ?? createRedisRateLimiter({ redis: deps.redis, logger: deps.logger });
  const tokens = createTokens(deps.jwt);
  const authRepo = createAuthRepo(deps.db);
  const auth = createAuthMiddleware({ tokens, repo: authRepo });
  const authService = createAuthService({
    repo: authRepo,
    tokens,
    adminEmails: deps.adminEmails,
    hashKey: deps.jwt.secret,
    logger: deps.logger,
    onUserDeleted: (userId) =>
      leaderboard.forgetUser(deps.simulator?.matchId ?? DEFAULT_MATCH_ID, userId),
    secretBox: createSecretBox(deps.jwt.secret, deps.jwt.previousSecret),
    now: deps.now,
  });

  const matches = createMatchesService({
    repo: createMatchesRepo(deps.db),
    ballIntervalMs: deps.ballIntervalMs ?? SIMULATOR.DEFAULT_BALL_INTERVAL_MS,
  });
  const ballsService = createBallsService({ repo: createBallsRepo(deps.db), matches });
  const leaderboard = createLeaderboardService({
    repo: createLeaderboardRepo(deps.db),
    store: deps.redis ? createLeaderboardStore(deps.redis) : undefined,
    matches,
    logger: deps.logger,
    cacheMs: deps.leaderboardCacheMs,
  });
  const predictions = createPredictionsService({
    repo: createPredictionsRepo(deps.db),
    matches,
  });

  const chatRepo = createChatRepo(deps.db);
  const recheck = deps.moderator
    ? createRecheckQueue({
        moderator: deps.moderator,
        repo: chatRepo,
        publish: deps.publishChat,
        logger: deps.logger,
      })
    : undefined;
  const chat = createChatService({
    repo: chatRepo,
    matches,
    logger: deps.logger,
    publish: deps.publishChat,
    moderator: deps.moderator,
    recheck,
  });

  const app = createApiApp({
    logger: deps.logger,
    trustProxyHops: deps.trustProxyHops,
    routers: [
      healthRoutes({
        auth,
        service: createHealthService({ repo: createHealthRepo(deps.db), redis: deps.redis }),
        leader: deps.leader,
        bus: deps.bus,
        llm: deps.llm,
        sockets: deps.sockets,
        healthToken: deps.healthToken,
        instanceId: deps.instanceId ?? 'local',
        version: deps.version ?? 'dev',
      }),
      authRoutes({
        service: authService,
        auth,
        limiter,
        signupPerMinute: deps.signupPerMinute,
        google: deps.google && {
          ...deps.google,
          cookies: createSignedCookies(deps.jwt.secret, 'google-oauth'),
        },
        passwordRange: deps.passwordRange,
      }),
      adminUsersRoutes({ service: authService, auth }),
      matchesRoutes({ service: matches, limiter }),
      ballsRoutes({ service: ballsService, limiter }),
      predictionsRoutes({ service: predictions, auth, limiter }),
      forecastRoutes({
        service: createForecastService({ repo: createForecastRepo(deps.db), matches }),
        auth,
        limiter,
      }),
      resultsRoutes({
        service: createResultsService({ repo: createResultsRepo(deps.db), matches }),
        limiter,
      }),
      leaderboardRoutes({ service: leaderboard, auth, limiter }),
      chatRoutes({ service: chat, auth, limiter }),
      summaryRoutes({
        service: createSummaryService({ repo: createSummaryRepo(deps.db), matches }),
        limiter,
      }),
      openApiRoutes({ version: deps.version ?? 'dev' }),
      pushRoutes({
        service: createPushService({
          repo: createPushRepo(deps.db),
          publicKey: deps.pushPublicKey ?? null,
        }),
        auth,
        limiter,
      }),
      ...(deps.ask
        ? [
            askRoutes({
              service: createAskService({
                repo: createAskRepo(deps.ask.aiDb),
                matches,
                gateway: deps.ask.gateway,
                prompts: deps.ask.prompts,
                cache: createAnswerCache(),
                logger: deps.logger,
              }),
              auth,
              limiter,
            }),
          ]
        : []),
      ...(deps.simulator
        ? [
            adminRoutes({
              auth,
              limiter,
              simulator: deps.simulator.port,
              matchId: deps.simulator.matchId,
            }),
          ]
        : []),
      ...(deps.extraRouters?.(auth) ?? []),
    ],
  });
  return { app, auth, tokens, matches, balls: ballsService, leaderboard, recheck };
}
