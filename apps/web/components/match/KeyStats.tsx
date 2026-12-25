'use client';
// Key stats (DESIGN.md Key stats): a row of three figures at the top of the Live tab, the
// partnership, the last five overs and the projected total (in the chase, runs needed off balls
// left). Built from this game's balls, so it waits for the history; until then a quiet skeleton.
import type { MatchState, WireBall } from '@krikbuzz/shared';
import { useMemo } from 'react';
import { keyStats } from '@/lib/key-stats';

function Cell({ label, value, note }: { label: string; value: string; note: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5 px-3 py-2.5 first:pl-0">
      <dt className="type-label text-muted">{label}</dt>
      <dd className="type-title font-semibold">{value}</dd>
      <dd className="type-small truncate text-muted">{note}</dd>
    </div>
  );
}

export function KeyStats({
  balls,
  state,
}: {
  balls: readonly WireBall[] | null;
  state: MatchState | null;
}) {
  const stats = useMemo(() => keyStats(balls, state), [balls, state]);
  if (!state) return null;
  if (!stats) {
    return (
      <div aria-hidden="true" className="grid grid-cols-3 gap-3 border-b border-hairline py-3">
        {[0, 1, 2].map((i) => (
          <span key={i} className="h-12 rounded-chip bg-surface-2 animate-skeleton" />
        ))}
      </div>
    );
  }
  const { partnership: p, recent, projected, chase } = stats;
  return (
    <dl
      aria-label="Key stats"
      className="grid grid-cols-3 divide-x divide-hairline border-b border-hairline"
    >
      <Cell
        label="Partnership"
        value={p ? `${p.runs} (${p.balls})` : '0 (0)'}
        note={p ? p.batters : '—'}
      />
      <Cell
        label={recent && recent.overs < 5 ? `Last ${recent.overs} ov` : 'Last 5 ov'}
        value={recent ? `${recent.runs}/${recent.wickets}` : '0/0'}
        note={recent ? `${(recent.runs / recent.overs).toFixed(1)} an over` : '—'}
      />
      {chase ? (
        <Cell
          label="To win"
          value={`${chase.runs}`}
          note={`off ${chase.balls} ball${chase.balls === 1 ? '' : 's'}`}
        />
      ) : (
        <Cell
          label="Projected"
          value={projected === null ? '—' : `${projected}`}
          note={projected === null ? 'after the first over' : 'at this run rate'}
        />
      )}
    </dl>
  );
}
