// GET /api/matches/:id/balls (API §4.3). Also what the WebSocket hub will use for replay.
import type { MatchesService } from '../matches/service.js';
import { toWireBall, type WireBall } from './mapper.js';
import type { BallsRepo } from './repo.js';

export type TimedBall = WireBall & { ts: number };

export interface BallsPage {
  balls: TimedBall[];
  /** Present only when more balls exist after this page. */
  nextSince?: number;
  /** Present only when balls after `since` were deleted (retention); the page starts here. */
  truncatedBefore?: number;
}

export function createBallsService(deps: {
  repo: BallsRepo;
  matches: Pick<MatchesService, 'directory'>;
  now?: () => number;
}) {
  const now = deps.now ?? Date.now;
  return {
    /** The newest `n` balls, ascending, stamped now; null for an unknown match. */
    async latest(matchId: string, n: number): Promise<TimedBall[] | null> {
      const dir = await deps.matches.directory(matchId);
      if (!dir) return null;
      const ts = now();
      return (await deps.repo.latest(matchId, n)).map((r) => ({
        ...toWireBall(r, dir.player),
        ts,
      }));
    },

    /** Null for an unknown match. */
    async since(matchId: string, since: number, limit: number): Promise<BallsPage | null> {
      const dir = await deps.matches.directory(matchId);
      if (!dir) return null;
      // One extra row says whether another page exists without a count query.
      const rows = await deps.repo.since(matchId, since, limit + 1);
      const page = rows.slice(0, limit);
      // REST replay is stamped when the response is sent (API §3.4).
      const ts = now();
      const out: BallsPage = { balls: page.map((r) => ({ ...toWireBall(r, dir.player), ts })) };
      if (rows.length > limit) out.nextSince = page.at(-1)!.seq;
      // seq has no gaps, so a first ball later than since + 1 means older ones were removed.
      const first = page[0];
      if (first && first.seq > since + 1) out.truncatedBefore = first.seq;
      return out;
    },
  };
}

export type BallsService = ReturnType<typeof createBallsService>;
