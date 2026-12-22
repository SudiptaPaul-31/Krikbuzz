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
  | 'simulate'
  | 'get:ip';

export const keys = {
  /** ZSET sliding window, e.g. `rl:login:ip:203.0.113.9`. */
  rateLimit: (scope: RateLimitScope, id: string) => `rl:${scope}:${id}`,
  /** STRING owner instance id, PX 10 s: the simulator leader lock (ARCHITECTURE §3.3). */
  simLeader: (matchId: string) => `sim:leader:${matchId}`,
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
