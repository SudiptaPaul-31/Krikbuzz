// Fixed numbers from the contract. Values that operators can change (ball interval, signup limit,
// AI budgets) live in server config; the defaults here only document them.
// Sources: PRD §8–§10, API.md §2, §4, §5, §7, AUTHENTICATION.md §10.
import type { Bucket } from './schemas/common.js';

export const DEFAULT_MATCH_ID = 'demo';

export const CRICKET = {
  BALLS_PER_OVER: 6,
  MAX_WICKETS: 10,
  DEFAULT_OVERS_PER_INNINGS: 20,
  /** Runs off the bat on one delivery (7 covers overthrows). */
  MAX_RUNS_BAT: 7,
} as const;

export const SIMULATOR = {
  DEFAULT_BALL_INTERVAL_MS: 2500,
  MIN_BALL_INTERVAL_MS: 1000,
  MAX_BALL_INTERVAL_MS: 3000,
  /** An admin pause resumes on its own after this long. */
  PAUSE_AUTO_RESUME_MS: 60_000,
} as const;

/** Inclusive run ranges for each prediction bucket (PRD §9). `max: null` means no upper bound. */
export const BUCKET_RANGES: Readonly<Record<Bucket, { min: number; max: number | null }>> = {
  '0-5': { min: 0, max: 5 },
  '6-10': { min: 6, max: 10 },
  '11+': { min: 11, max: null },
};

/** Points for a prediction: exact bucket, adjacent bucket, anything else. */
export const PREDICTION_POINTS = { EXACT: 10, ADJACENT: 3, MISS: 0 } as const;

export const TEXT_LIMITS = {
  CHAT_MAX: 280,
  ASK_MAX: 300,
  NAME_MAX: 50,
  EMAIL_MAX: 254,
  PASSWORD_MIN: 8,
  PASSWORD_MAX: 128,
} as const;

export const SIZE_LIMITS = {
  /** HTTP request bodies; larger → 413. */
  BODY_MAX_BYTES: 10 * 1024,
  /** Frames from a WebSocket client; larger → close 1009. */
  WS_INBOUND_MAX_BYTES: 1024,
  /** Server closes a socket with 4008 when more than this is waiting to be sent. */
  WS_BUFFERED_MAX_BYTES: 1024 * 1024,
  /** Live messages held for a socket while it replays; overflow → close 4008 (ARCHITECTURE §7.3). */
  WS_REPLAY_BUFFER_MAX_MESSAGES: 2000,
} as const;

export const PAGE_LIMITS = {
  BALLS_DEFAULT: 1000,
  BALLS_MAX: 5000,
  CHAT_DEFAULT: 50,
  CHAT_MAX: 100,
  ADMIN_USERS_DEFAULT: 50,
  ADMIN_USERS_MAX: 100,
  /** Balls per page when replaying over a WebSocket. */
  WS_REPLAY_PAGE: 500,
  /** Recent balls included in a WebSocket `snapshot`. */
  SNAPSHOT_BALLS: 12,
} as const;

export interface RateLimitRule {
  readonly limit: number;
  readonly windowMs: number;
}

const MINUTE = 60_000;

/** Sliding-window limits (API §7). Signup's limit comes from `SIGNUP_RATE_LIMIT` (default 30). */
export const RATE_LIMITS = {
  LOGIN_PER_IP: { limit: 10, windowMs: MINUTE },
  LOGIN_PER_ACCOUNT: { limit: 20, windowMs: 15 * MINUTE },
  SIGNUP_PER_IP_DEFAULT: { limit: 30, windowMs: MINUTE },
  SENSITIVE_PER_USER: { limit: 5, windowMs: 15 * MINUTE },
  PASSWORD_RANGE_PER_IP: { limit: 60, windowMs: MINUTE },
  GOOGLE_PER_IP: { limit: 20, windowMs: MINUTE },
  CHAT_PER_USER: { limit: 5, windowMs: 10_000 },
  ASK_PER_USER: { limit: 10, windowMs: MINUTE },
  PREDICTIONS_PER_USER: { limit: 30, windowMs: MINUTE },
  FORECAST_PER_USER: { limit: 10, windowMs: MINUTE },
  SIMULATE_PER_USER: { limit: 60, windowMs: MINUTE },
  GET_PER_IP: { limit: 3000, windowMs: MINUTE },
} as const satisfies Record<string, RateLimitRule>;

/** Concurrent WebSocket connections per IP (`WS_MAX_PER_IP`). */
export const WS_MAX_PER_IP_DEFAULT = 2000;

/** WebSocket close codes (API §5). */
export const WS_CLOSE = {
  GOING_AWAY: 1001,
  MESSAGE_TOO_BIG: 1009,
  SLOW_CONSUMER: 4008,
  BAD_REQUEST: 4400,
  MATCH_NOT_FOUND: 4404,
} as const;

/** Server heartbeat ping interval. */
export const WS_HEARTBEAT_MS = 25_000;
