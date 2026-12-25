// The fan forecast's split (DESIGN.md Fan forecast): each team's share of real votes as whole
// percentages that add up to 100, and the sentence under the bar.
import type { Forecast } from '@krikbuzz/shared';

export function shares(f: Forecast): number[] {
  if (f.total === 0) return f.teams.map(() => 0);
  const raw = f.teams.map((t) => (t.votes / f.total) * 100);
  const floors = raw.map(Math.floor);
  // Largest remainders get the leftover points, so the shares always total 100.
  let left = 100 - floors.reduce((a, b) => a + b, 0);
  const order = raw.map((r, i) => [r - floors[i]!, i] as const).sort((a, b) => b[0] - a[0]);
  for (const [, i] of order) {
    if (left <= 0) break;
    floors[i]! += 1;
    left -= 1;
  }
  return floors;
}

export function forecastLine(f: Forecast): string {
  if (f.total === 0)
    return f.open ? 'No votes yet. Be the first to call it.' : 'Nobody voted this game.';
  const fans = `${f.total} fan${f.total === 1 ? '' : 's'}`;
  if (f.total === 1) {
    const only = f.teams.find((t) => t.votes === 1);
    return only ? `1 fan backs ${only.team.shortName}.` : `${fans} voted.`;
  }
  const [a, b] = f.teams;
  if (!a || !b || a.votes === b.votes) return `${fans} split evenly.`;
  const lead = a.votes > b.votes ? a : b;
  const pct = shares(f)[f.teams.indexOf(lead)];
  return `${pct}% of ${fans} back ${lead.team.shortName}.`;
}
