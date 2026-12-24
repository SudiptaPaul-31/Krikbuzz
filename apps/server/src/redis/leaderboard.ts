// The leaderboard projection in Redis (ARCHITECTURE §9, DATABASE §7): ZSETs of userId → points,
// one for the whole match and one per game. Only the simulator leader writes, serially; Postgres
// stays the source of truth and can rebuild these keys at any time.
import type { Redis } from './client.js';
import { keys } from './keys.js';

/**
 * KEYS[1] applied marker, KEYS[2] `all` ZSET, KEYS[3] game ZSET. ARGV: ttl, then userId, points…
 * Returns 1 applied, 0 already applied, -1 the `all` board is missing (caller rebuilds instead,
 * since incrementing an empty key would leave a board of one over).
 */
export const LB_APPLY_OVER_LUA = `
if redis.call('EXISTS', KEYS[1]) == 1 then return 0 end
if redis.call('EXISTS', KEYS[2]) == 0 then return -1 end
redis.call('SET', KEYS[1], '1', 'EX', ARGV[1])
for i = 2, #ARGV, 2 do
  redis.call('ZINCRBY', KEYS[2], ARGV[i + 1], ARGV[i])
  redis.call('ZINCRBY', KEYS[3], ARGV[i + 1], ARGV[i])
end
redis.call('EXPIRE', KEYS[3], ARGV[1])
return 1
`;

/** Applied markers and per-game boards outlive their use by a comfortable margin. */
const TTL_SECONDS = 7 * 24 * 3600;

interface LbCommands {
  krikbuzzLbApplyOver(
    applied: string,
    all: string,
    game: string,
    ttl: number,
    ...pairs: Array<string | number>
  ): Promise<number>;
}

export type ApplyResult = 'applied' | 'duplicate' | 'missing';

export interface Over {
  game: number;
  innings: number;
  over: number;
}

export function createLeaderboardStore(redis: Redis) {
  redis.defineCommand('krikbuzzLbApplyOver', { numberOfKeys: 3, lua: LB_APPLY_OVER_LUA });
  const cmd = redis as unknown as LbCommands;
  const keyFor = (matchId: string, scope: 'all' | { game: number }) =>
    keys.leaderboard(matchId, scope);

  return {
    async applyOver(
      matchId: string,
      over: Over,
      scored: Array<{ userId: string; points: number }>,
    ): Promise<ApplyResult> {
      const pairs = scored.flatMap((s) => [s.userId, s.points]);
      const r = await cmd.krikbuzzLbApplyOver(
        keys.leaderboardApplied(matchId, over.game, over.innings, over.over),
        keyFor(matchId, 'all'),
        keyFor(matchId, { game: over.game }),
        TTL_SECONDS,
        ...pairs,
      );
      return r === 1 ? 'applied' : r === 0 ? 'duplicate' : 'missing';
    },

    /** Replaces both boards in one MULTI and marks the given overs applied. */
    async rebuild(
      matchId: string,
      game: number,
      all: Array<{ userId: string; points: number }>,
      current: Array<{ userId: string; points: number }>,
      applied: Over[],
    ): Promise<void> {
      const allKey = keyFor(matchId, 'all');
      const gameKey = keyFor(matchId, { game });
      const m = redis.multi().del(allKey, gameKey);
      if (all.length) m.zadd(allKey, ...all.flatMap((s) => [s.points, s.userId]));
      if (current.length) {
        m.zadd(gameKey, ...current.flatMap((s) => [s.points, s.userId]));
        m.expire(gameKey, TTL_SECONDS);
      }
      for (const o of applied) {
        m.set(keys.leaderboardApplied(matchId, o.game, o.innings, o.over), '1', 'EX', TTL_SECONDS);
      }
      const res = await m.exec();
      const failed = res?.find(([err]) => err);
      if (!res || failed) throw failed?.[0] ?? new Error('leaderboard rebuild aborted');
    },

    /** A deleted account leaves the match board and the given game's board. */
    async removeUser(matchId: string, game: number, userId: string): Promise<void> {
      await redis
        .multi()
        .zrem(keyFor(matchId, 'all'), userId)
        .zrem(keyFor(matchId, { game }), userId)
        .exec();
    },

    async exists(matchId: string, scope: 'all' | { game: number }): Promise<boolean> {
      return (await redis.exists(keyFor(matchId, scope))) === 1;
    },

    /**
     * Everyone who could be in the top `n`: all members scoring at least the n-th score, so
     * tie-breaks below Redis's precision are settled by the caller. At most `cap` returned.
     */
    async candidates(
      matchId: string,
      scope: 'all' | { game: number },
      n: number,
      cap: number,
    ): Promise<Array<{ userId: string; points: number }>> {
      const key = keyFor(matchId, scope);
      const nth = await redis.zrevrange(key, n - 1, n - 1, 'WITHSCORES');
      const min = nth.length === 2 ? nth[1]! : '-inf';
      const flat = await redis.zrevrangebyscore(key, '+inf', min, 'WITHSCORES', 'LIMIT', 0, cap);
      const out: Array<{ userId: string; points: number }> = [];
      for (let i = 0; i < flat.length; i += 2) {
        out.push({ userId: flat[i]!, points: Number(flat[i + 1]) });
      }
      return out;
    },
  };
}

export type LeaderboardStore = ReturnType<typeof createLeaderboardStore>;
