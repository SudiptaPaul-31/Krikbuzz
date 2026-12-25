// GET /api/matches/:id/results (API §4.13): the games finished before the current one, newest
// first, each from its innings' final scoreboards. The winner and margin come from the engine's
// own gameResult, so the wording matches the innings summary.
import { gameResult, type GameResultCard } from '@krikbuzz/shared';
import { AppError } from '../../http/errors.js';
import type { MatchesService } from '../matches/service.js';
import type { ResultsRepo } from './repo.js';

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

export function createResultsService(deps: {
  repo: ResultsRepo;
  matches: Pick<MatchesService, 'directory'>;
}) {
  return {
    async list(matchId: string, limit: number): Promise<GameResultCard[]> {
      const dir = await deps.matches.directory(matchId);
      const current = dir ? await deps.repo.currentGame(matchId) : null;
      if (!dir || current === null) throw new AppError('MATCH_NOT_FOUND', 'No such match.');
      const ends = await deps.repo.inningsEnds(matchId, current, limit);
      const cards: GameResultCard[] = [];
      for (const game of [...new Set(ends.map((e) => e.game))]) {
        const first = ends.find((e) => e.game === game && e.innings === 1);
        const second = ends.find((e) => e.game === game && e.innings === 2);
        // A game pruned mid-way by retention has no complete record: leave it out.
        if (!first || !second || second.score.target === null) continue;
        const r = gameResult({
          runs: second.score.runs,
          wickets: second.score.wickets,
          target: second.score.target,
          battingTeam: second.battingTeamId,
          bowlingTeam: first.battingTeamId,
        });
        cards.push({
          game,
          seqs: { from: first.firstSeq, to: second.lastSeq },
          innings: [first, second].map((e) => ({
            team: dir.team(e.battingTeamId),
            runs: e.score.runs,
            wickets: e.score.wickets,
            overs: e.score.overs,
          })),
          result:
            r.winner === null || r.margin === null
              ? 'The match was tied'
              : `${dir.team(r.winner).shortName} won by ${
                  'wickets' in r.margin
                    ? plural(r.margin.wickets, 'wicket')
                    : plural(r.margin.runs, 'run')
                }`,
        });
      }
      return cards;
    },
  };
}

export type ResultsService = ReturnType<typeof createResultsService>;
