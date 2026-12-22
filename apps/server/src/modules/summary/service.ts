// GET /api/matches/:id/summary (API §4.8): a stored innings card, defaulting to the most recently
// finished innings. A card that isn't stored yet (innings still going, or being written) is 404
// SUMMARY_NOT_READY, and the `innings_summary` message tells the client when to retry.
import type { SummaryQuery } from '@krikbuzz/shared';
import type { SummaryRepo } from '../../ai/agents/summary/repo.js';
import { AppError } from '../../http/errors.js';
import type { MatchesService } from '../matches/service.js';

export function createSummaryService(deps: {
  repo: Pick<SummaryRepo, 'position' | 'get'>;
  matches: Pick<MatchesService, 'directory'>;
}) {
  return {
    async get(matchId: string, query: SummaryQuery) {
      const notReady = () => new AppError('SUMMARY_NOT_READY', 'That summary is not ready yet.');
      if (!(await deps.matches.directory(matchId))) {
        throw new AppError('MATCH_NOT_FOUND', 'No such match.');
      }
      const now = await deps.repo.position(matchId);
      if (!now) throw new AppError('MATCH_NOT_FOUND', 'No such match.');
      // The current game once its first innings is over, otherwise the previous game.
      const game = query.game ?? (now.innings === 2 ? now.game : now.game - 1);
      // The latest finished innings of that game: in the current game only the first can be.
      const innings = query.innings ?? (game === now.game ? 1 : 2);
      if (game < 1) throw notReady();
      const card = await deps.repo.get(matchId, game, innings);
      if (!card) throw notReady();
      return { summary: card.summary, highlights: card.highlights };
    },
  };
}

export type SummaryService = ReturnType<typeof createSummaryService>;
