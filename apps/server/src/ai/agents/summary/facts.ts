// The summary's facts pack (AGENTS §5.5): built from one finished innings with the shared scoring
// code, so every number in the card is one the scorecard shows. Pure.
import { buildScorecard, gameResult, targetFor } from '@krikbuzz/shared';
import type { InningsFacts } from '../../facts.js';
import type { InningsInput } from './repo.js';

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

export function inningsFacts(input: InningsInput): InningsFacts {
  const { balls, players, teams } = input;
  const name = (id: string) => players.get(id) ?? id;
  const team = (id: string) => teams.get(id) ?? id;
  const card = buildScorecard(balls);
  const last = balls.at(-1)!;
  const battingId = last.battingTeam;
  const bowlingId = [...teams.keys()].find((id) => id !== battingId) ?? '';

  const overs = new Map<number, { runs: number; bowler: string }>();
  for (const b of balls) {
    const o = overs.get(b.over) ?? { runs: 0, bowler: b.bowlerId };
    o.runs += b.runsBat + b.extras.runs;
    overs.set(b.over, o);
  }
  let expensive: InningsFacts['mostExpensiveOver'] = null;
  for (const [over, o] of overs) {
    if (!expensive || o.runs > expensive.runs) {
      expensive = { over: over + 1, runs: o.runs, bowler: name(o.bowler) };
    }
  }

  // Innings 1 sets the chase target; innings 2 chased it.
  const target = input.innings === 1 ? targetFor(last.score.runs) : last.score.target;
  let result: string | null = null;
  if (input.innings === 2 && target !== null) {
    const r = gameResult({
      runs: last.score.runs,
      wickets: last.score.wickets,
      target,
      battingTeam: battingId,
      bowlingTeam: bowlingId,
    });
    result =
      r.winner === null || r.margin === null
        ? 'The match was tied'
        : `${team(r.winner)} won by ${
            'wickets' in r.margin
              ? plural(r.margin.wickets, 'wicket')
              : plural(r.margin.runs, 'run')
          }`;
  }

  return {
    innings: input.innings,
    battingTeam: team(battingId),
    bowlingTeam: team(bowlingId),
    total: { runs: last.score.runs, wickets: last.score.wickets, overs: last.score.overs },
    topBatters: card.batting
      .filter((e) => e.balls > 0 || e.out !== null)
      .sort((a, b) => b.runs - a.runs || a.balls - b.balls)
      .slice(0, 3)
      .map((e) => ({ name: name(e.playerId), runs: e.runs, balls: e.balls })),
    topBowlers: [...card.bowling]
      .sort((a, b) => b.wickets - a.wickets || a.runs - b.runs)
      .slice(0, 2)
      .map((e) => ({ name: name(e.playerId), wickets: e.wickets, runs: e.runs, overs: e.overs })),
    mostExpensiveOver: expensive,
    fallOfWickets: card.fallOfWickets.map((w) => ({
      score: `${w.runs}/${w.wicket}`,
      over: w.overs,
      batter: name(w.playerOutId),
    })),
    fours: card.batting.reduce((n, e) => n + e.fours, 0),
    sixes: card.batting.reduce((n, e) => n + e.sixes, 0),
    target,
    result,
  };
}
