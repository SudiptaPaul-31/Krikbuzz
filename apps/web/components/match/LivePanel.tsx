'use client';
// The Live tab (DESIGN.md Feed row): newest delivery first, over-end rulings and summary cards
// between them.
import { useMemo } from 'react';
import { useMatchView } from '@/lib/use-match-feed';
import { feedItems, type MatchStore, type MatchView } from '@/stores/match-store';
import { BallRow, EventRow } from './FeedRow';

const selectBalls = (v: MatchView) => v.balls;
const selectEvents = (v: MatchView) => v.events;
const selectStatus = (v: MatchView) => v.connection.status;

export function LivePanel({ store }: { store: MatchStore }) {
  const balls = useMatchView(store, selectBalls);
  const events = useMatchView(store, selectEvents);
  const status = useMatchView(store, selectStatus);
  const items = useMemo(() => feedItems({ balls, events }), [balls, events]);
  const newest = balls.at(-1)?.seq;

  if (items.length === 0) {
    if (status === 'connecting') {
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
    return (
      <p className="px-4 py-6 sm:px-6">
        {status === 'offline' ? "Can't reach the match. Retrying…" : 'First ball coming up.'}
      </p>
    );
  }

  return (
    <ol aria-label="Ball by ball" className="px-4 sm:px-6">
      {items.map((item) =>
        item.kind === 'ball' ? (
          <BallRow key={`b${item.ball.seq}`} ball={item.ball} pending={item.ball.seq === newest} />
        ) : (
          <EventRow key={`e${item.event.type}${item.event.atSeq}`} event={item.event} />
        ),
      )}
    </ol>
  );
}
