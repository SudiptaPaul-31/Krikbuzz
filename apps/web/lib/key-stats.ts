// The Live tab's key stats (DESIGN.md Key stats): the current partnership, the last five overs and,
// in the first innings, the projected total (in the chase, runs needed off balls left). All from
// the shared folds over this innings' balls, so the page and the scorecard always agree.
import {
  CRICKET,
  legalBalls,
  partnership,
  projectedTotal,
  recentOvers,
  type MatchState,
  type WireBall,
} from '@krikbuzz/shared';

export interface KeyStats {
  partnership: { runs: number; balls: number; batters: string } | null;
  recent: { overs: number; runs: number; wickets: number } | null;
  projected: number | null;
  chase: { runs: number; balls: number } | null;
}

const surname = (name: string) => name.split(' ').at(-1) ?? name;

/**
 * Null until `balls` reach back to the innings' first delivery: the figures would be wrong
 * from a partial window (the live snapshot alone carries only the last few balls).
 */
export function keyStats(
  balls: readonly WireBall[] | null,
  state: MatchState | null,
  oversPerInnings: number = CRICKET.DEFAULT_OVERS_PER_INNINGS,
): KeyStats | null {
  if (!balls || !state) return null;
  const inn = balls.filter((b) => b.game === state.game && b.innings === state.innings);
  if (inn.length === 0 || inn[0]!.over !== 0 || !inn[0]!.display.startsWith('0.')) return null;
  const legal = legalBalls(inn);
  const last = inn.at(-1)!.score;
  const p = partnership(inn);
  const target = last.target;
  return {
    partnership: p && {
      ...p,
      batters: `${surname(state.striker.name)} & ${surname(state.nonStriker.name)}`,
    },
    recent: recentOvers(inn, 5),
    projected: state.innings === 1 ? projectedTotal(last.runs, legal, oversPerInnings) : null,
    chase:
      state.innings === 2 && target !== null
        ? {
            runs: Math.max(0, target - last.runs),
            balls: Math.max(0, oversPerInnings * CRICKET.BALLS_PER_OVER - legal),
          }
        : null,
  };
}
