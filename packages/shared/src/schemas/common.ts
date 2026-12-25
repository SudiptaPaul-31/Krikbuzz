// Building blocks shared by every schema, plus the error envelope and the closed list of error
// codes. Sources: API.md §2.3 (envelope), §3 (objects), §6 (codes); DATABASE.md §4 (CHECKs).
import { z } from 'zod';

// ---------------------------------------------------------------------------
// Identifiers
// ---------------------------------------------------------------------------

/** Match id, e.g. `demo` (DATABASE `matches_id_check`). */
export const MatchId = z.string().regex(/^[a-z0-9-]{1,32}$/, 'Must be a match id like "demo".');
export type MatchId = z.infer<typeof MatchId>;

/** Team id, e.g. `MUM` (DATABASE `teams_id_check`). */
export const TeamId = z.string().regex(/^[A-Z]{2,4}$/, 'Must be a team id like "MUM".');
export type TeamId = z.infer<typeof TeamId>;

/** Player id, e.g. `p7`. */
export const PlayerId = z.string().min(1).max(32);
export type PlayerId = z.infer<typeof PlayerId>;

/** User, prediction, chat message and push subscription ids are UUIDs (v7 in practice). */
export const Uuid = z.uuid();
export type Uuid = z.infer<typeof Uuid>;

export const UserId = Uuid;
export type UserId = Uuid;

// ---------------------------------------------------------------------------
// Numbers
// ---------------------------------------------------------------------------

/** Ball sequence number: unique per match, strictly increasing, starts at 1. */
export const Seq = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER);
export type Seq = z.infer<typeof Seq>;

/** Milliseconds since the Unix epoch (the `ts` field). */
export const TimestampMs = z.number().int().nonnegative();
export type TimestampMs = z.infer<typeof TimestampMs>;

/**
 * Integer query parameter: a base-10, non-negative integer string such as `"42"`.
 * `"1.5"`, `"-1"`, `"abc"`, `""` and `"1e3"` are rejected (API §2.1).
 */
export const QueryInt = z
  .string()
  .regex(/^(0|[1-9]\d*)$/, 'Must be a non-negative whole number.')
  .transform(Number)
  .pipe(z.number().int().min(0).max(Number.MAX_SAFE_INTEGER));

export const Innings = z.union([z.literal(1), z.literal(2)]);
export type Innings = z.infer<typeof Innings>;

/** 0-based over number: ball `3.4` is in over `3`. */
export const OverNumber = z.number().int().min(0);
export type OverNumber = z.infer<typeof OverNumber>;

// ---------------------------------------------------------------------------
// Cricket enums
// ---------------------------------------------------------------------------

/** Run bucket a fan predicts for an over (PRD §9). */
export const Bucket = z.enum(['0-5', '6-10', '11+']);
export type Bucket = z.infer<typeof Bucket>;

/** Extras type of a delivery (DATABASE `balls_extra_type_check`). */
export const ExtraType = z.enum(['none', 'wide', 'no_ball', 'bye', 'leg_bye']);
export type ExtraType = z.infer<typeof ExtraType>;

/** Dismissal kinds (DATABASE `balls_wicket_kind_check`). */
export const WicketKind = z.enum(['bowled', 'caught', 'lbw', 'run_out', 'stumped', 'hit_wicket']);
export type WicketKind = z.infer<typeof WicketKind>;

/** Account roles. Signup always creates `fan` (PRD M1). */
export const Role = z.enum(['fan', 'admin']);
export type Role = z.infer<typeof Role>;

/** `{ id, name }` reference to a player inside other objects. */
export const PlayerRef = z.object({ id: PlayerId, name: z.string().min(1) }).strict();
export type PlayerRef = z.infer<typeof PlayerRef>;

// ---------------------------------------------------------------------------
// Errors (API §2.3, §6)
// ---------------------------------------------------------------------------

/** The closed list of error codes and their HTTP status. Adding one is an API change (API §11). */
export const ERROR_HTTP_STATUS = {
  VALIDATION_FAILED: 400,
  UNAUTHORIZED: 401,
  INVALID_CREDENTIALS: 401,
  TWO_FACTOR_REQUIRED: 401,
  INVALID_TWO_FACTOR_CODE: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  MATCH_NOT_FOUND: 404,
  SUMMARY_NOT_READY: 404,
  PUSH_DISABLED: 404,
  EMAIL_TAKEN: 409,
  PREDICTION_EXISTS: 409,
  OVER_LOCKED: 409,
  FORECAST_CLOSED: 409,
  PAYLOAD_TOO_LARGE: 413,
  UNSUPPORTED_MEDIA_TYPE: 415,
  MESSAGE_BLOCKED: 422,
  RATE_LIMITED: 429,
  INTERNAL: 500,
  SERVICE_UNAVAILABLE: 503,
  SIMULATOR_UNAVAILABLE: 503,
  AI_UNAVAILABLE: 503,
} as const satisfies Record<string, number>;

export type ErrorCode = keyof typeof ERROR_HTTP_STATUS;

const ERROR_CODES = Object.keys(ERROR_HTTP_STATUS) as [ErrorCode, ...ErrorCode[]];

export const ErrorCode = z.enum(ERROR_CODES);

/**
 * Every 4xx/5xx body: `{ "error": { "code", "message", "details"? } }` and nothing else.
 * `details` carries documented extras such as `fields`, `retryAfter`, `category` or `prediction`.
 */
export const ErrorEnvelope = z
  .object({
    error: z
      .object({
        code: ErrorCode,
        message: z.string().min(1),
        details: z.record(z.string(), z.unknown()).optional(),
      })
      .strict(),
  })
  .strict();
export type ErrorEnvelope = z.infer<typeof ErrorEnvelope>;

/** `details` for 400 `VALIDATION_FAILED`: field path → message. */
export const ValidationDetails = z.object({ fields: z.record(z.string(), z.string()) });

/** `details` for 429 `RATE_LIMITED`: whole seconds until a retry can succeed (≥ 1). */
export const RateLimitDetails = z.object({ retryAfter: z.number().int().min(1) });

/** Builds an envelope; used by the server's error handler and by tests. */
export function errorEnvelope(
  code: ErrorCode,
  message: string,
  details?: Record<string, unknown>,
): ErrorEnvelope {
  return { error: details === undefined ? { code, message } : { code, message, details } };
}
