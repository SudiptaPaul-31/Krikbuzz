// The fan forecast (API §4.12): who fans back to win the current game. Every figure is a count of
// real votes, never an estimate. Votes open with the game and close when the second innings starts.
import type { Forecast } from '@krikbuzz/shared';
import { AppError } from '../../http/errors.js';
import type { MatchesService } from '../matches/service.js';
import type { ForecastRepo } from './repo.js';

export function createForecastService(deps: {
  repo: ForecastRepo;
  matches: Pick<MatchesService, 'directory'>;
}) {
  const notFound = () => new AppError('MATCH_NOT_FOUND', 'No such match.');

  async function get(matchId: string, userId: string | null): Promise<Forecast> {
    const dir = await deps.matches.directory(matchId);
    if (!dir) throw notFound();
    const at = await deps.repo.position(matchId);
    if (!at) throw notFound();
    const [tally, mine] = await Promise.all([
      deps.repo.tally(matchId, at.game),
      userId ? deps.repo.mine(matchId, at.game, userId) : Promise.resolve(null),
    ]);
    const teams = dir.teams.map((team) => ({ team, votes: tally.get(team.id) ?? 0 }));
    return {
      game: at.game,
      open: at.innings === 1,
      teams,
      total: teams.reduce((n, t) => n + t.votes, 0),
      mine,
    };
  }

  return {
    get,
    async vote(userId: string, matchId: string, teamId: string): Promise<Forecast> {
      const dir = await deps.matches.directory(matchId);
      if (!dir) throw notFound();
      if (!dir.teams.some((t) => t.id === teamId)) {
        throw new AppError('VALIDATION_FAILED', 'Pick one of the two teams.', {
          fields: { teamId: 'Not a team in this match.' },
        });
      }
      const at = await deps.repo.position(matchId);
      if (!at) throw notFound();
      const voted = await deps.repo.vote(matchId, at.game, userId, teamId);
      if (voted === null) {
        throw new AppError(
          'FORECAST_CLOSED',
          'Forecasts close when the second innings starts. Back a team next game.',
        );
      }
      return get(matchId, userId);
    },
  };
}

export type ForecastService = ReturnType<typeof createForecastService>;
