// Data for the Graphs section (DESIGN.md Graphs): each innings' overs from the shared fold, and
// the scales the two charts draw on. Pure, so the shapes are unit-tested.
import { overSummaries, type OverSummary, type TeamRef, type WireBall } from '@krikbuzz/shared';

export interface InningsOvers {
  innings: 1 | 2;
  team: TeamRef | null;
  overs: OverSummary[];
}

/** This game's innings that have started, with their batting team. */
export function inningsOvers(
  balls: readonly WireBall[],
  game: number,
  teams: { 1: TeamRef | null; 2: TeamRef | null },
): InningsOvers[] {
  const out: InningsOvers[] = [];
  for (const innings of [1, 2] as const) {
    const inn = balls.filter((b) => b.game === game && b.innings === innings);
    if (inn.length > 0) out.push({ innings, team: teams[innings], overs: overSummaries(inn) });
  }
  return out;
}

/** A round axis top: a multiple of `step` at or above `max`, never below `floor`. */
export function niceMax(max: number, step: number, floor: number): number {
  return Math.max(floor, Math.ceil(max / step) * step);
}

/** The chart colour for a team: its token, or ink for a team without one. */
export function teamColour(team: TeamRef | null): string {
  if (team?.id === 'MUM') return 'var(--chart-mum)';
  if (team?.id === 'KOL') return 'var(--chart-kol)';
  return 'var(--muted)';
}
