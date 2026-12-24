// All configuration, parsed once at boot (ARCHITECTURE.md §15). Nothing else reads process.env.
import { hostname } from 'node:os';
import { CRICKET, RATE_LIMITS, SIMULATOR, WS_MAX_PER_IP_DEFAULT } from '@krikbuzz/shared';
import { z } from 'zod';

const bool = z.enum(['true', 'false', '1', '0']).transform((v) => v === 'true' || v === '1');

const int = (min: number, max: number) => z.coerce.number().int().min(min).max(max);

/** Empty strings in .env files mean "not set". */
const optional = <T extends z.ZodType>(schema: T) =>
  z.preprocess((v) => (v === '' ? undefined : v), schema.optional());

const postgresUrl = z
  .string()
  .regex(/^postgres(ql)?:\/\//, 'Must be a postgres:// connection URL.');

const EnvSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']),
    PORT: int(1, 65535).default(3000),
    PUBLIC_ORIGIN: z.url(),
    INSTANCE_ID: optional(z.string().min(1).max(64)),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),
    /** Proxies in front of the app (Railway edge = 1). Used for real client IPs in rate limits. */
    TRUST_PROXY_HOPS: int(0, 5).default(0),

    DATABASE_URL: postgresUrl,
    DATABASE_AI_RO_URL: postgresUrl,
    DATABASE_LEADER_URL: postgresUrl,
    DATABASE_MIGRATE_URL: optional(postgresUrl),
    REDIS_URL: optional(z.string().regex(/^rediss?:\/\//, 'Must be a redis:// URL.')),

    JWT_SECRET: z.string().min(32, 'Must be at least 32 characters (openssl rand -base64 48).'),
    JWT_SECRET_PREVIOUS: optional(z.string().min(32)),
    JWT_TTL_SECONDS: int(300, 86_400).default(86_400),
    ADMIN_EMAILS: z
      .string()
      .default('')
      .transform(
        (s) =>
          new Set(
            s
              .split(',')
              .map((e) => e.trim().toLowerCase())
              .filter(Boolean),
          ),
      ),
    SIGNUP_RATE_LIMIT: int(1, 1000).default(RATE_LIMITS.SIGNUP_PER_IP_DEFAULT.limit),
    /** Sign in with Google (AUTHENTICATION.md §18): both set, or the button stays hidden. */
    GOOGLE_CLIENT_ID: optional(z.string().min(1)),
    GOOGLE_CLIENT_SECRET: optional(z.string().min(1)),
    /** Breached-password warning via Pwned Passwords ranges (AUTHENTICATION.md §4.4). */
    PASSWORD_BREACH_CHECK: bool.default(true),
    DEMO_FAN_EMAIL: optional(z.email()),
    DEMO_FAN_PASSWORD: optional(z.string().min(8)),

    BALL_INTERVAL_MS: int(SIMULATOR.MIN_BALL_INTERVAL_MS, SIMULATOR.MAX_BALL_INTERVAL_MS).default(
      SIMULATOR.DEFAULT_BALL_INTERVAL_MS,
    ),
    OVERS_PER_INNINGS: int(1, 50).default(CRICKET.DEFAULT_OVERS_PER_INNINGS),

    ANTHROPIC_API_KEY: optional(z.string().min(1)),
    AI_ENABLED: bool.default(true),
    AI_MODEL_COMMENTATOR: z.string().min(1).default('claude-opus-5-5'),
    AI_MODEL_MODERATOR: z.string().min(1).default('claude-opus-5-5'),
    AI_MODEL_ASK: z.string().min(1).default('claude-opus-5-5'),
    AI_MODEL_SUMMARY: z.string().min(1).default('claude-opus-5-5'),
    AI_BUDGET_COMMENTATOR: int(0, 1_000_000).default(3000),
    AI_BUDGET_MODERATOR: int(0, 1_000_000).default(5000),
    AI_BUDGET_ASK: int(0, 1_000_000).default(2000),
    AI_BUDGET_SUMMARY: int(0, 1_000_000).default(400),

    VAPID_PUBLIC_KEY: optional(z.string().min(1)),
    VAPID_PRIVATE_KEY: optional(z.string().min(1)),
    VAPID_SUBJECT: optional(
      z.string().regex(/^(mailto:|https:\/\/)/, 'Must start with mailto: or https://'),
    ),

    HEALTH_TOKEN: optional(z.string().min(16)),
    /** Set by Railway on every deploy; shown as `version` on /api/health/details. */
    RAILWAY_GIT_COMMIT_SHA: optional(z.string().regex(/^[0-9a-f]{7,40}$/)),
    WS_MAX_PER_IP: int(1, 100_000).default(WS_MAX_PER_IP_DEFAULT),
    /** DATABASE.md §9.3: hourly pruning of old chat and old games' balls, on the leader. */
    RETENTION_ENABLED: bool.default(false),
    RETENTION_BALL_HOURS: int(24, 24 * 365).default(72),
    RETENTION_CHAT_DAYS: int(1, 3650).default(30),
  })
  .superRefine((env, ctx) => {
    if (env.NODE_ENV === 'production' && !env.REDIS_URL) {
      ctx.addIssue({ code: 'custom', path: ['REDIS_URL'], message: 'Required in production.' });
    }
    if (Boolean(env.GOOGLE_CLIENT_ID) !== Boolean(env.GOOGLE_CLIENT_SECRET)) {
      ctx.addIssue({
        code: 'custom',
        path: ['GOOGLE_CLIENT_SECRET'],
        message: 'Set both Google values or neither.',
      });
    }
    if (Boolean(env.VAPID_PUBLIC_KEY) !== Boolean(env.VAPID_PRIVATE_KEY)) {
      ctx.addIssue({
        code: 'custom',
        path: ['VAPID_PRIVATE_KEY'],
        message: 'Set both VAPID keys or neither.',
      });
    }
  });

export type Env = z.output<typeof EnvSchema>;

export interface Config {
  env: Env;
  instanceId: string;
  /** Short commit of this build, or `dev`. */
  version: string;
  isProduction: boolean;
  /** Both VAPID keys are set, so wicket push can be offered. */
  pushEnabled: boolean;
}

export class ConfigError extends Error {
  constructor(readonly problems: string[]) {
    super(`Invalid environment:\n${problems.map((p) => `  - ${p}`).join('\n')}`);
  }
}

/** Parses a plain object (process.env in production, a literal in tests). Never logs values. */
export function loadConfig(source: Record<string, string | undefined>): Config {
  const parsed = EnvSchema.safeParse(source);
  if (!parsed.success) {
    throw new ConfigError(
      parsed.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`),
    );
  }
  const env = parsed.data;
  return {
    env,
    instanceId: env.INSTANCE_ID ?? hostname(),
    version: env.RAILWAY_GIT_COMMIT_SHA?.slice(0, 7) ?? 'dev',
    isProduction: env.NODE_ENV === 'production',
    pushEnabled: Boolean(env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY),
  };
}

// ---------------------------------------------------------------------------
// Database scripts (`pnpm db:migrate`, `pnpm seed`): only the variables they use, so a migration
// never needs app secrets such as JWT_SECRET.
// ---------------------------------------------------------------------------

const adminEmails = z
  .string()
  .default('')
  .transform((s) => [
    ...new Set(
      s
        .split(',')
        .map((e) => e.trim().toLowerCase())
        .filter(Boolean),
    ),
  ]);

const DbScriptSchema = z.object({
  /** Schema owner (krikbuzz_migrate locally, the host's admin user in production). */
  DATABASE_MIGRATE_URL: postgresUrl,
  ADMIN_EMAILS: adminEmails,
  DEMO_FAN_EMAIL: optional(z.email()),
  DEMO_FAN_PASSWORD: optional(z.string().min(8)),
  OVERS_PER_INNINGS: int(1, 50).default(CRICKET.DEFAULT_OVERS_PER_INNINGS),
});

export type DbScriptConfig = z.output<typeof DbScriptSchema>;

export function loadDbScriptConfig(source: Record<string, string | undefined>): DbScriptConfig {
  const parsed = DbScriptSchema.safeParse(source);
  if (!parsed.success) {
    throw new ConfigError(
      parsed.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`),
    );
  }
  return parsed.data;
}

// ---------------------------------------------------------------------------
// Production role setup (`node dist/db/roles.js`, SETUP.md §7.3). Both passwords or neither.
// ---------------------------------------------------------------------------

const rolePassword = z
  .string()
  .min(24, 'Must be at least 24 characters (openssl rand -hex 24).')
  .max(200);

const RolesSchema = z.object({
  DATABASE_MIGRATE_URL: postgresUrl,
  APP_DB_PASSWORD: optional(rolePassword),
  AI_RO_DB_PASSWORD: optional(rolePassword),
});

export interface RolesConfig {
  DATABASE_MIGRATE_URL: string;
  APP_DB_PASSWORD: string;
  AI_RO_DB_PASSWORD: string;
}

/** null when neither password is set (local: infra/postgres/init.sql made the roles). */
export function loadRolesConfig(source: Record<string, string | undefined>): RolesConfig | null {
  const parsed = RolesSchema.safeParse(source);
  if (!parsed.success) {
    throw new ConfigError(
      parsed.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`),
    );
  }
  const { DATABASE_MIGRATE_URL, APP_DB_PASSWORD, AI_RO_DB_PASSWORD } = parsed.data;
  if (!APP_DB_PASSWORD && !AI_RO_DB_PASSWORD) return null;
  if (!APP_DB_PASSWORD || !AI_RO_DB_PASSWORD) {
    throw new ConfigError(['APP_DB_PASSWORD, AI_RO_DB_PASSWORD: set both or neither.']);
  }
  return { DATABASE_MIGRATE_URL, APP_DB_PASSWORD, AI_RO_DB_PASSWORD };
}
