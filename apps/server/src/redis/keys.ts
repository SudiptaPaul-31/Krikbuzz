// Every Redis key is built here (ARCHITECTURE.md §6.3), so the keyspace stays documented in one
// place. Ids that come from users are hashed or validated before they reach a key.

export type RateLimitScope =
  | 'login:ip'
  | 'login:email'
  | 'signup:ip'
  | 'sensitive:user'
  | 'chat'
  | 'ask'
  | 'predictions'
  | 'forecast'
  | 'simulate'
  | 'get:ip'
  | 'google:ip'
  | 'pwrange:ip';

export const keys = {
  /** ZSET sliding window, e.g. `rl:login:ip:203.0.113.9`. */
  rateLimit: (scope: RateLimitScope, id: string) => `rl:${scope}:${id}`,
  /** STRING owner instance id, PX 10 s: the simulator leader lock (ARCHITECTURE §3.3). */
  simLeader: (matchId: string) => `sim:leader:${matchId}`,
  /** ZSET userId → points: `lb:demo:all`, or one game's `lb:demo:game:37` (ARCHITECTURE §9). */
  leaderboard: (matchId: string, scope: 'all' | { game: number }) =>
    scope === 'all' ? `lb:${matchId}:all` : `lb:${matchId}:game:${scope.game}`,
  /** STRING, EX 7 days: this over's scores are already in the ZSETs (idempotent apply). */
  leaderboardApplied: (matchId: string, game: number, innings: number, over: number) =>
    `lb:${matchId}:applied:${game}:${innings}:${over}`,
  /** STRING counter, EX 2 days: Claude calls today (IST) for one budget (AGENTS §4). */
  llmBudget: (budget: string, istDate: string) => `llm:budget:${budget}:${istDate}`,
  /** HASH {failures, openedAt}: the Claude circuit breaker shared by every instance. */
  llmBreaker: () => 'llm:breaker:claude',
  /** STRING, PX 30 s: held by the one instance sending the half-open probe. */
  llmBreakerProbe: () => 'llm:breaker:claude:probe',
  /** Open WebSockets per instance: field = instance id, value = "count:updatedAtMs". */
  wsSockets: () => 'ws:sockets',
} as const;

/** Pub/sub channels. Not keys: ioredis does not apply keyPrefix to channels. */
export const channels = {
  /** Balls and match events, published by the simulator leader after commit (ARCHITECTURE §7.1). */
  match: (matchId: string) => `match:${matchId}`,
  /** Admin simulator commands, read by the leader (ARCHITECTURE §8.3). */
  simControl: (matchId: string) => `sim:control:${matchId}`,
  /** Replies to one instance's forwarded commands. */
  simControlReply: (instanceId: string) => `sim:control:reply:${instanceId}`,
} as const;
