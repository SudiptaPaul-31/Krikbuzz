'use client';
// The prediction result toast (DESIGN.md Predict card): level 2, `+10` in display, one line of
// what the over went for. Zero is shown plainly; no sad faces.
import { useEffect, useRef, useState } from 'react';
import type { PredictionResultMessage } from '@krikbuzz/shared';
import { useMatchView } from '@/lib/use-match-feed';
import type { MatchStore, MatchView } from '@/stores/match-store';
import { Icon } from '../ui/Icon';

const SHOW_MS = 6_000;
const selectLatest = (v: MatchView) => v.results.at(-1) ?? null;

export function ResultToast({ store }: { store: MatchStore }) {
  const latest = useMatchView(store, selectLatest);
  const [shown, setShown] = useState<PredictionResultMessage | null>(null);
  // Results already here when the tab opened are old news; only newer ones get a toast.
  const since = useRef(latest?.atSeq ?? 0);

  useEffect(() => {
    if (!latest || latest.atSeq <= since.current) return;
    since.current = latest.atSeq;
    setShown(latest);
    const t = setTimeout(() => setShown(null), SHOW_MS);
    return () => clearTimeout(t);
  }, [latest]);

  if (!shown) return null;
  const over = shown.over + 1;
  const big = shown.status === 'void' ? 'Void' : shown.points ? `+${shown.points}` : '0';
  const line =
    shown.status === 'void'
      ? `Over ${over} wasn't completed`
      : `Over ${over} went for ${shown.actualRuns}`;
  return (
    <div
      role="status"
      className="fixed inset-x-4 bottom-[calc(16px+env(safe-area-inset-bottom))] z-30 mx-auto flex max-w-[528px] items-center gap-4 rounded-card bg-surface p-4 shadow-raised"
    >
      <span className="type-display">{big}</span>
      <span className="flex-1 text-muted">{line}</span>
      <button
        type="button"
        aria-label="Close"
        title="Close"
        onClick={() => setShown(null)}
        className="-m-2 grid size-11 place-items-center rounded-control text-muted hover:text-ink"
      >
        <Icon name="close" />
      </button>
    </div>
  );
}
