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
} as const;
