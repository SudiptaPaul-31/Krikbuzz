// Scorebook notation for a dismissal (`c Mehta b Sen`). Display only: it words a wicket the
// scorer already recorded, and is shared so the scorecard, the feed and wicket pushes agree.
import type { WicketKind } from '../schemas/common.js';

/** Surname for scorebook notation ("c Mehta b Sen"). */
// split always returns at least one item, so the last one exists.
const surname = (name: string) => name.trim().split(/\s+/).at(-1)!;

/** How a batter got out, scorebook style: `c Mehta b Sen`, `lbw b Sen`, `run out (Mehta)`. */
export function howOut(kind: WicketKind, bowlerName: string, fielderName: string | null): string {
  const bowler = surname(bowlerName);
  const fielder = fielderName ? surname(fielderName) : null;
  return {
    bowled: `b ${bowler}`,
    caught: fielder && fielder !== bowler ? `c ${fielder} b ${bowler}` : `c & b ${bowler}`,
    lbw: `lbw b ${bowler}`,
    run_out: fielder ? `run out (${fielder})` : 'run out',
    stumped: fielder ? `st ${fielder} b ${bowler}` : `st b ${bowler}`,
    hit_wicket: `hit wicket b ${bowler}`,
  }[kind];
}
