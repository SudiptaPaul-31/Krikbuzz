// Production on Railway (SETUP.md §7, ARCHITECTURE.md §18.3), as Infrastructure as Code.
// `railway config plan` previews changes; `railway config apply` makes them. Railway reads this
// file only when you run those commands, never during a deploy.
//
// No secret is written here: generated values are created by Railway on the first apply, and
// `preserve()` keeps values set with `railway variable set` (SETUP.md §7.5).
import { defineRailway, github, postgres, preserve, project, redis, service } from 'railway/iac';

/** Singapore: nearest Railway region to Indian fans. App and data stay together. */
const REGION = 'asia-southeast1-eqsg3a';

export default defineRailway(() => {
  const db = postgres('postgres', { region: REGION });
  const cache = redis('redis', { region: REGION });

  // App roles from SETUP.md §7.3, reached over Railway's private network.
  const pg = (user: string, passwordVar: string) =>
    `postgres://${user}:\${{${passwordVar}}}@\${{postgres.PGHOST}}:\${{postgres.PGPORT}}/\${{postgres.PGDATABASE}}`;

  const app = service('app', {
    // Deploy a push only after its CI checks pass.
    source: github('SudiptaPaul-31/Krikbuzz', { branch: 'main', checkSuites: true }),
    build: {
      builder: 'DOCKERFILE',
      dockerfilePath: 'infra/Dockerfile',
      // Docs-only commits do not redeploy.
      watchPatterns: [
        'apps/**',
        'packages/**',
        'infra/Dockerfile',
        'package.json',
        'pnpm-lock.yaml',
        'pnpm-workspace.yaml',
      ],
    },
    // Runs in its own container from the new image, before new instances start; a failure stops
    // the deploy and the old version keeps serving.
    // One command: Railway runs it without a shell, so `a && b` would not chain.
    preDeploy: 'node apps/server/dist/release.js',
    start: 'node --enable-source-maps apps/server/dist/main.js',
    healthcheck: '/api/health',
    // The submitted live link: pages, /api and wss://…/ws all come from this one origin.
    networking: { serviceDomains: { 'krikbuzz.up.railway.app': { port: 3000 } } },
    healthcheckTimeout: 120,
    // One replica until PLAN task 4.5 (Redis bus) makes two safe.
    replicas: { [REGION]: 1 },
    deploy: {
      restartPolicyType: 'ALWAYS',
      // Matches the server's 10 s shutdown grace (apps/server/src/main.ts).
      drainingSeconds: 15,
    },
    env: {
      NODE_ENV: 'production',
      // Railway would assign 8080; pin the port the image EXPOSEs and the domain targets.
      PORT: '3000',
      // The domain above, spelled out: RAILWAY_PUBLIC_DOMAIN resolves to Railway's generated
      // domain, so browsers on krikbuzz.up.railway.app had their WebSocket refused (Origin check).
      PUBLIC_ORIGIN: 'https://krikbuzz.up.railway.app',
      TRUST_PROXY_HOPS: '1',
      LOG_LEVEL: 'info',

      // Role passwords: set once with `railway variable set`; the release step applies them to
      // Postgres (apps/server/src/db/roles.ts, SETUP.md §7.3).
      APP_DB_PASSWORD: preserve(),
      AI_RO_DB_PASSWORD: preserve(),
      DATABASE_URL: pg('krikbuzz_app', 'APP_DB_PASSWORD'),
      // Railway Postgres has no pooler in front, so this is already a direct connection.
      DATABASE_LEADER_URL: pg('krikbuzz_app', 'APP_DB_PASSWORD'),
      DATABASE_AI_RO_URL: pg('krikbuzz_ai_ro', 'AI_RO_DB_PASSWORD'),
      // Railway's admin user owns the schema; used only by the pre-deploy command.
      DATABASE_MIGRATE_URL: db.env.DATABASE_URL,
      // family=0 lets ioredis resolve the private network's IPv6 address.
      REDIS_URL: '${{redis.REDIS_URL}}?family=0',

      JWT_SECRET: { generator: '${{secret(64)}}', isSealed: true },
      HEALTH_TOKEN: { generator: '${{secret(40)}}' },
      ADMIN_EMAILS: preserve(),
      DEMO_FAN_EMAIL: 'fan@krikbuzz.demo',
      // Published in the README for graders, so not sealed.
      DEMO_FAN_PASSWORD: { generator: '${{secret(16)}}' },

      // Turned on with the Claude gateway (PLAN 3.1), together with ANTHROPIC_API_KEY.
      AI_ENABLED: 'false',
    },
  });

  return project('krikbuzz', {
    resources: [app, db, cache],
    variables: { ignore: ['RAILWAY_*'] },
  });
});
