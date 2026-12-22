// Template answers for Ask the match (AGENTS §5.4, §12): used when the answerer's reply fails the
// verifier, is refused or times out, and whenever Claude is unavailable but a tool result exists.
// Blander than the model, never wrong: every number and name comes from the tool results.
import type { ToolResult } from '../facts.js';

const list = (items: string[]) =>
  items.length <= 1 ? (items[0] ?? '') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`;

function sentence(r: ToolResult): string {
  switch (r.tool) {
    case 'get_score':
      return `${r.battingTeam} are ${r.runs}/${r.wickets}, scoring at ${r.runRate} an over${
        r.target !== null && r.requiredRate !== null
          ? `, chasing ${r.target} at a required rate of ${r.requiredRate}`
          : ''
      }`;
    case 'get_top_batters':
      return r.batters.length
        ? `the top scorers are ${list(r.batters.map((b) => `${b.name} with ${b.runs} off ${b.balls}`))}`
        : 'nobody has scored yet';
    case 'get_top_bowlers':
      return r.bowlers.length
        ? `the leading bowlers are ${list(
            r.bowlers.map((b) => `${b.name} with ${b.wickets} for ${b.runs} in ${b.overs} overs`),
          )}`
        : 'nobody has bowled yet';
    case 'get_batter': {
      const b = r.batter;
      if ('didNotBat' in b) return `${b.name} has not batted`;
      const line = `${b.runs} off ${b.balls} balls with ${b.fours} fours and ${b.sixes} sixes`;
      return b.howOut ? `${b.name} made ${line}, out ${b.howOut}` : `${b.name} has ${line}`;
    }
    case 'get_bowler': {
      const b = r.bowler;
      return `${b.name} has figures of ${b.wickets} for ${b.runs} in ${b.overs} overs, economy ${b.economy}, with ${b.wides} wides and ${b.noBalls} no-balls`;
    }
    case 'get_over':
      return `over ${r.over} of innings ${r.innings} went for ${r.runs} runs and ${r.wickets} wickets, with ${r.extras} extras: ${r.deliveries.join(' ')}`;
    case 'get_extras':
      return `there have been ${r.total} extras: ${r.wides} wides, ${r.noBalls} no-balls, ${r.byes} byes and ${r.legByes} leg byes`;
    case 'get_fall_of_wickets':
      return r.wickets.length
        ? `wickets in innings ${r.innings} fell at ${list(
            r.wickets.map((w) => `${w.score} (${w.batter}, ${w.over})`),
          )}`
        : `no wickets have fallen in innings ${r.innings}`;
    case 'get_partnership':
      return `the partnership between ${list(r.batters)} is ${r.runs} off ${r.balls} balls`;
    case 'get_boundaries':
      return `there have been ${r.fours} fours and ${r.sixes} sixes${
        r.byBatter.length
          ? `, including ${list(
              r.byBatter.map((b) => `${b.fours} fours and ${b.sixes} sixes from ${b.name}`),
            )}`
          : ''
      }`;
    case 'get_required_rate':
      return `${r.runsNeeded} runs are needed from ${r.ballsLeft} balls to reach ${r.target}, a required rate of ${r.requiredRate}`;
    case 'get_last_balls':
      return r.balls.length
        ? `the latest deliveries went ${r.balls.map((b) => `${b.display} ${b.outcome}`).join(', ')}`
        : 'no balls have been bowled yet';
  }
}

/** "As of 14.3 overs, …" from the first result, plus a second result's sentence if there is one. */
export function answerTemplate(results: readonly ToolResult[]): string | null {
  const [first, second] = results;
  if (!first) return null;
  const parts = [sentence(first), ...(second ? [sentence(second)] : [])];
  return `As of ${first.overs} overs, ${parts.join('; ')}.`;
}
