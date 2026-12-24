'use client';
// The landing page's top three predictors of the current game, from the public leaderboard.
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { api } from '@/lib/api';

interface Entry {
  rank: number;
  userId: string;
  name: string;
  points: number;
}

const PLACE = ['six', 'four', 'accent'] as const;

export function TopPredictors({ matchId }: { matchId: string }) {
  const [top, setTop] = useState<Entry[] | null>(null);
  useEffect(() => {
    const ctrl = new AbortController();
    void api<{ leaderboard: Entry[] }>(`/api/matches/${matchId}/leaderboard?scope=game`, {
      signal: ctrl.signal,
    }).then((r) => {
      if (r.ok && !ctrl.signal.aborted) setTop(r.data.leaderboard.slice(0, 3));
    });
    return () => ctrl.abort();
  }, [matchId]);

  if (!top || top.length === 0) return null;
  return (
    <section aria-labelledby="top-heading" className="flex flex-col gap-4">
      <span className="flex items-baseline justify-between gap-3">
        <h2 id="top-heading" className="type-display">
          Top predictors this game
        </h2>
        <Link href={`/match/${matchId}`} className="type-small text-accent-ink underline">
          Full table
        </Link>
      </span>
      <ol className="grid gap-3 sm:grid-cols-3">
        {top.map((e, i) => (
          <li
            key={e.userId}
            data-tint={PLACE[i]}
            className="flex items-center gap-4 rounded-card p-4"
          >
            <span className="type-display w-8 text-center" aria-label={`Rank ${e.rank}`}>
              {e.rank}
            </span>
            <span className="flex min-w-0 flex-col">
              <span className="truncate font-medium">{e.name}</span>
              <span className="type-small text-muted">{e.points} points</span>
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}
