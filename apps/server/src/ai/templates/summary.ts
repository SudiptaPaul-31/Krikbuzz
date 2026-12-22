// Template innings summary (AGENTS §5.5): the card shown when the summarizer's reply is missing or
// fails the verifier. Always a summary and exactly three distinct highlights, from the facts pack.
import type { InningsFacts } from '../facts.js';

export function summaryTemplate(f: InningsFacts): { summary: string; highlights: string[] } {
  const total = `${f.total.runs}/${f.total.wickets}`;
  const top = f.topBatters[0];
  const bowler = f.topBowlers[0];

  const summary = [
    `${f.battingTeam} made ${total} in ${f.total.overs} overs against ${f.bowlingTeam}.`,
    top ? `${top.name} top-scored with ${top.runs} off ${top.balls} balls.` : '',
    bowler && bowler.wickets > 0
      ? `${bowler.name} led the bowling with ${bowler.wickets} for ${bowler.runs}.`
      : '',
    f.result ? `${f.result}.` : f.target !== null ? `The target was ${f.target}.` : '',
  ]
    .filter(Boolean)
    .join(' ');

  const candidates = [
    top ? `${top.name}: ${top.runs} off ${top.balls} balls` : null,
    bowler ? `${bowler.name}: ${bowler.wickets} for ${bowler.runs} in ${bowler.overs} overs` : null,
    f.mostExpensiveOver
      ? `Over ${f.mostExpensiveOver.over} cost ${f.mostExpensiveOver.runs} runs off ${f.mostExpensiveOver.bowler}`
      : null,
    f.topBatters[1]
      ? `${f.topBatters[1].name}: ${f.topBatters[1].runs} off ${f.topBatters[1].balls} balls`
      : null,
    `${f.fours} fours and ${f.sixes} sixes in the innings`,
    `${f.battingTeam} finished on ${total} in ${f.total.overs} overs`,
    `${f.bowlingTeam} bowled ${f.total.overs} overs`,
  ].filter((h): h is string => h !== null);

  return { summary, highlights: [...new Set(candidates)].slice(0, 3) };
}
