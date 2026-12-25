'use client';
// The Live tab (DESIGN.md Feed row): newest delivery first, over-end rulings and summary cards
// between them.
import { useMemo } from 'react';
import { useForcedState } from '@/lib/forced-state';
import type { GameBalls } from '@/lib/use-game-balls';
import { useMatchView } from '@/lib/use-match-feed';
import { feedItems, type MatchStore, type MatchView } from '@/stores/match-store';
import { Icon } from '../ui/Icon';
import { BallRow, EventRow } from './FeedRow';
import { KeyStats } from './KeyStats';

const selectBalls = (v: MatchView) => v.balls;
const selectEvents = (v: MatchView) => v.events;
const selectStatus = (v: MatchView) => v.connection.status;
const selectState = (v: MatchView) => v.state;

export function LivePanel({ store, game }: { store: MatchStore; game: GameBalls }) {
  const balls = useMatchView(store, selectBalls);
  const events = useMatchView(store, selectEvents);
  const status = useMatchView(store, selectStatus);
  const state = useMatchView(store, selectState);
  const forced = useForcedState();
  const real = useMemo(() => feedItems({ balls, events }), [balls, events]);
  const items = forced ? [] : real;
  const newest = balls.at(-1)?.seq;
  const shownStatus =
    forced === 'loading'
      ? 'connecting'
      : forced === 'error'
        ? 'offline'
        : forced === 'empty'
          ? 'live'
          : status;

  if (items.length === 0) {
    if (shownStatus === 'connecting') {
      return (
        <ol aria-label="Loading the feed" className="px-4 sm:px-6">
          {[0, 1, 2, 3].map((i) => (
            <li
              key={i}
              className="grid grid-cols-[44px_auto_1fr] gap-3 border-b border-hairline py-3"
            >
              <span className="h-4 w-8 rounded-chip bg-surface-2 animate-skeleton" />
              <span className="size-7 rounded-chip bg-surface-2 animate-skeleton" />
              <span className="h-4 w-3/5 rounded-chip bg-surface-2 animate-skeleton" />
            </li>
          ))}
        </ol>
      );
    }
    if (shownStatus === 'offline' || shownStatus === 'reconnecting') {
      return (
        <div className="flex flex-col items-start gap-2 px-4 py-6 sm:px-6">
          <p>Can&apos;t reach the match. Retrying…</p>
          <button
            type="button"
            // The feed already reconnects on the browser's `online` event (use-match-feed.ts).
            onClick={() => window.dispatchEvent(new Event('online'))}
            className="flex h-11 items-center gap-2 text-ink hover:underline"
          >
            <Icon name="retry" /> Retry
          </button>
        </div>
      );
    }
    return <p className="px-4 py-6 sm:px-6">First ball coming up.</p>;
  }

  return (
    <div className="px-4 sm:px-6">
      <KeyStats balls={game.balls} state={state} />
      <ol aria-label="Ball by ball">
        {items.map((item) =>
          item.kind === 'ball' ? (
            <BallRow
              key={`b${item.ball.seq}`}
              ball={item.ball}
              pending={item.ball.seq === newest}
            />
          ) : (
            <EventRow key={`e${item.event.type}${item.event.atSeq}`} event={item.event} />
          ),
        )}
      </ol>
    </div>
  );
}
