'use client';
// The /offline page's content: the scorecard saved on this device (lib/offline-store.ts), which
// the service worker shows when a page can't be fetched or found in its cache.
import { DEFAULT_MATCH_ID } from '@krikbuzz/shared';
import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { InningsTables } from '@/components/match/ScorecardPanel';
import { loadScorecard, type SavedScorecard as Saved } from '@/lib/offline-store';
import { inningsCards } from '@/lib/scorecard';

export function SavedScorecard() {
  const [saved, setSaved] = useState<Saved | null | undefined>(undefined);
  useEffect(() => {
    void loadScorecard(DEFAULT_MATCH_ID).then(setSaved);
  }, []);
  // The latest innings with balls: the saved state can be a ball behind the saved balls.
  const card = useMemo(() => {
    if (!saved) return null;
    return inningsCards(saved.balls, saved.state).at(-1) ?? null;
  }, [saved]);

  if (saved === undefined) {
    return (
      <span
        role="status"
        aria-label="Loading the saved scorecard"
        className="block h-24 rounded-card bg-surface-2 animate-skeleton"
      />
    );
  }
  if (!saved || !card || card.score === null) {
    return (
      <p className="text-muted">
        No scorecard saved on this device yet. Open the match once while online and the latest
        scorecard will be kept here.
      </p>
    );
  }
  return (
    <div className="flex flex-col gap-4">
      <p className="type-small text-muted">Offline, as of {card.score.overs} ov</p>
      <InningsTables card={card} />
      <Link href={`/match/${DEFAULT_MATCH_ID}`} className="type-small text-ink underline">
        Try the live match again
      </Link>
    </div>
  );
}
