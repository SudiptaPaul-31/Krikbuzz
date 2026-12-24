// Leaderboard (API §4.5, ARCHITECTURE §9). Reads: the Redis ZSET picks the candidates by points
// and Postgres supplies names and tie-breakers; with no board in Redis (or Redis down) the ranked
// list comes straight from Postgres. Writes: only the simulator leader projects scored overs.
import { LEADERBOARD_SIZE, type LeaderboardEntry } from '@krikbuzz/shared';
import { AppError } from '../../http/errors.js';
import type { Logger } from '../../observability/logger.js';
import type { LeaderboardStore, Over } from '../../redis/leaderboard.js';
import type { MatchesService } from '../matches/service.js';
import type { LeaderboardRepo, RankedStanding, Standing } from './repo.js';

export type Scope = 'all' | 'game';

/** Overs resolved this recently are marked applied by a rebuild (see repo `recentlyScoredOvers`). */
const RECENT_OVERS_SECONDS = 600;
/** Redis candidates read at most: everyone tied with the 20th, within reason. */
const CANDIDATE_CAP = 500;

/** points desc, exact desc, first prediction asc; a full tie on all three shares a rank. */
export function rank(standings: Standing[]): RankedStanding[] {
  const sorted = [...standings].sort(
    (a, b) =>
      b.points - a.points ||
      b.exact - a.exact ||
      a.firstAt.getTime() - b.firstAt.getTime() ||
      a.userId.localeCompare(b.userId),
  );
  const out: RankedStanding[] = [];
  for (const [i, s] of sorted.entries()) {
    const prev = out[i - 1];
    const tied =
      prev !== undefined &&
      prev.points === s.points &&
      prev.exact === s.exact &&
      prev.firstAt.getTime() === s.firstAt.getTime();
    out.push({ ...s, rank: tied ? prev.rank : i + 1 });
  }
  return out;
}

const toEntry = (s: RankedStanding): LeaderboardEntry => ({
  rank: s.rank,
  userId: s.userId,
  name: s.name,
  points: s.points,
  exact: s.exact,
  near: s.near,
});

export function createLeaderboardService(deps: {
  repo: LeaderboardRepo;
  /** Undefined without Redis: every read goes to Postgres. */
  store: LeaderboardStore | undefined;
  matches: Pick<MatchesService, 'directory'>;
  logger: Logger;
  cacheMs?: number | undefined;
  now?: () => number;
}) {
  const { repo, store } = deps;
  const log = deps.logger.child({ component: 'leaderboard' });
  const cacheMs = deps.cacheMs ?? 2_000;
  const now = deps.now ?? Date.now;
  const cache = new Map<string, { at: number; entries: Promise<LeaderboardEntry[]> }>();

  async function fromRedis(
    matchId: string,
    scope: 'all' | { game: number },
    game: number | null,
  ): Promise<LeaderboardEntry[] | null> {
    if (!store) return null;
    try {
      if (!(await store.exists(matchId, scope))) return null;
      const candidates = await store.candidates(matchId, scope, LEADERBOARD_SIZE, CANDIDATE_CAP);
      const details = new Map(
        (
          await repo.standings(
            matchId,
            game,
            candidates.map((c) => c.userId),
          )
        ).map((s) => [s.userId, s]),
      );
      const merged: Standing[] = [];
      for (const c of candidates) {
        const d = details.get(c.userId);
        if (d) merged.push({ ...d, points: c.points });
      }
      return rank(merged).slice(0, LEADERBOARD_SIZE).map(toEntry);
    } catch (err) {
      log.warn({ err: (err as Error).message, matchId }, 'leaderboard read from Postgres');
      return null;
    }
  }

  async function compute(matchId: string, scope: Scope, game: number): Promise<LeaderboardEntry[]> {
    const gameArg = scope === 'game' ? game : null;
    const redis = await fromRedis(matchId, scope === 'game' ? { game } : 'all', gameArg);
    if (redis) return redis;
    return (await repo.top(matchId, gameArg, LEADERBOARD_SIZE)).map(toEntry);
  }

  function cached(matchId: string, scope: Scope, game: number): Promise<LeaderboardEntry[]> {
    const key = `${matchId}:${scope}:${game}`;
    const hit = cache.get(key);
    if (hit && now() - hit.at < cacheMs) return hit.entries;
    const entries = compute(matchId, scope, game);
    cache.set(key, { at: now(), entries });
    entries.catch(() => cache.delete(key));
    return entries;
  }

  async function rebuild(matchId: string): Promise<void> {
    if (!store) return;
    const game = await repo.currentGame(matchId);
    if (game === null) return;
    const [all, current, recent] = await Promise.all([
      repo.pointsByUser(matchId, null),
      repo.pointsByUser(matchId, game),
      repo.recentlyScoredOvers(matchId, RECENT_OVERS_SECONDS),
    ]);
    await store.rebuild(matchId, game, all, current, recent);
    log.info({ matchId, game, users: all.length }, 'leaderboard rebuilt');
  }

  return {
    async get(
      matchId: string,
      scope: Scope,
      userId?: string,
    ): Promise<{ leaderboard: LeaderboardEntry[]; me?: LeaderboardEntry }> {
      if (!(await deps.matches.directory(matchId))) {
        throw new AppError('MATCH_NOT_FOUND', 'No such match.');
      }
      const game = (await repo.currentGame(matchId))!;
      const [leaderboard, me] = await Promise.all([
        cached(matchId, scope, game),
        userId ? repo.rankOf(matchId, scope === 'game' ? game : null, userId) : null,
      ]);
      return me ? { leaderboard, me: toEntry(me) } : { leaderboard };
    },

    /** The top 20 of `all`, uncached: what the leader broadcasts after a scored over. */
    async topAll(matchId: string): Promise<LeaderboardEntry[]> {
      const game = (await repo.currentGame(matchId)) ?? 0;
      cache.delete(`${matchId}:all:${game}`);
      return cached(matchId, 'all', game);
    },

    /** Leader only, serially: adds one scored over to the boards (rebuilds a missing board). */
    async projectOver(
      matchId: string,
      over: Over,
      scored: Array<{ userId: string; points: number }>,
    ): Promise<void> {
      if (!store || scored.length === 0) return;
      const result = await store.applyOver(matchId, over, scored);
      if (result === 'missing') await rebuild(matchId);
    },

    /** Leader only: on taking the lead, and whenever the board may have been lost. */
    rebuild,

    /**
     * After an account is deleted: off the Redis boards and out of this instance's cache. Other
     * instances' caches expire within `cacheMs`, and Redis reads skip users Postgres no longer has.
     */
    async forgetUser(matchId: string, userId: string): Promise<void> {
      cache.clear();
      if (!store) return;
      const game = await repo.currentGame(matchId);
      if (game !== null) await store.removeUser(matchId, game, userId);
    },
  };
}

export type LeaderboardService = ReturnType<typeof createLeaderboardService>;
