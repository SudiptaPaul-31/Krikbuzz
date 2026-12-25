'use client';
// Earlier games (DESIGN.md Earlier games): the results of the last five games before this one,
// newest first, in a row of small cards that scrolls sideways. Shows the match has been live all
// along; every figure is the last ball of each innings as stored. A card opens that game's full
// scorecard (PastGameScorecard).
import type { GameResultCard } from '@krikbuzz/shared';
import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { teamColour } from '@/lib/over-charts';
import { PastGameScorecard } from './PastGameScorecard';

export function EarlierGames({ matchId, game }: { matchId: string; game: number }) {
  const [results, setResults] = useState<GameResultCard[] | null>(null);
  const [open, setOpen] = useState<GameResultCard | null>(null);
  useEffect(() => {
    const ctrl = new AbortController();
    void api<{ results: GameResultCard[] }>(
      `/api/matches/${encodeURIComponent(matchId)}/results?limit=5`,
      { signal: ctrl.signal },
    ).then((r) => {
      if (!ctrl.signal.aborted && r.ok) setResults(r.data.results);
    });
    return () => ctrl.abort();
  }, [matchId, game]);

  if (!results || results.length === 0) return null;
  return (
    <section aria-labelledby="earlier-heading" className="flex flex-col gap-3">
      <h2 id="earlier-heading" className="type-title">
        Earlier games
      </h2>
      <ol
        aria-labelledby="earlier-heading"
        className="-mx-4 flex snap-x gap-2 overflow-x-auto px-4 pb-1 sm:-mx-6 sm:px-6"
      >
        {results.map((g) => (
          <li key={g.game} className="flex w-56 shrink-0 snap-start">
            <button
              type="button"
              data-game={g.game}
              onClick={() => setOpen(g)}
              className="flex w-full flex-col gap-2 rounded-card border border-hairline bg-surface-2 p-3 text-left transition-colors duration-150 hover:border-faint"
            >
              <span className="flex items-center justify-between type-label text-muted">
                Game {g.game}
                <span className="normal-case">
                  Full scorecard<span aria-hidden="true"> ›</span>
                </span>
              </span>
              {g.innings.map((i) => (
                <span key={i.team.id} className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-2 font-semibold">
                    <span
                      aria-hidden="true"
                      className="size-2.5 rounded-full"
                      style={{ background: teamColour(i.team) }}
                    />
                    {i.team.shortName}
                  </span>
                  <span className="tabular-nums">
                    {i.runs}/{i.wickets} <span className="type-small text-muted">({i.overs})</span>
                  </span>
                </span>
              ))}
              <span className="type-small text-accent-ink">{g.result}</span>
            </button>
          </li>
        ))}
      </ol>
      {open ? (
        <PastGameScorecard
          matchId={matchId}
          result={open}
          onClose={() => {
            setOpen(null);
            // Back to the card that opened it, for keyboard and screen reader users.
            document.querySelector<HTMLButtonElement>(`button[data-game="${open.game}"]`)?.focus();
          }}
        />
      ) : null}
    </section>
  );
}
