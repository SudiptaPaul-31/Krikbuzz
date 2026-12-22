'use client';
// The live match page: scoreboard header over the ball-by-ball feed, both fed by one WebSocket.
// Tabs (scorecard, predict, chat, ask) arrive with the full match centre.
import { useMemo } from 'react';
import { useMatchFeed, useMatchView } from '@/lib/use-match-feed';
import { currentOver, currentScore, feedItems, type MatchView } from '@/stores/match-store';
import { BallRow, EventRow } from './FeedRow';
import { ScoreHeader } from './ScoreHeader';

const selectState = (v: MatchView) => v.state;
const selectBalls = (v: MatchView) => v.balls;
const selectEvents = (v: MatchView) => v.events;
const selectConnection = (v: MatchView) => v.connection;

export function MatchCentre({ matchId }: { matchId: string }) {
  const store = useMatchFeed(matchId);
  const state = useMatchView(store, selectState);
  const balls = useMatchView(store, selectBalls);
  const events = useMatchView(store, selectEvents);
  const connection = useMatchView(store, selectConnection);

  const view = useMemo(
    () => ({ state, balls, events, connection }),
    [state, balls, events, connection],
  );
  const score = currentScore(view);
  const over = useMemo(() => currentOver(view), [view]);
  const items = useMemo(() => feedItems(view), [view]);

  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-[560px] flex-col pb-[env(safe-area-inset-bottom)]">
      <ScoreHeader
        state={state}
        score={score}
        over={over}
        recent={balls.slice(-6)}
        connection={connection}
      />
      <main id="main" className="flex-1 px-4 sm:px-6">
        <h1 className="sr-only">Live match</h1>
        {items.length > 0 ? (
          <ol aria-label="Ball by ball">
            {items.map((item) =>
              item.kind === 'ball' ? (
                <BallRow key={`b${item.ball.seq}`} ball={item.ball} />
              ) : (
                <EventRow key={`e${item.event.type}${item.event.atSeq}`} event={item.event} />
              ),
            )}
          </ol>
        ) : (
          <p className="py-6 text-muted">
            {connection.status === 'live'
              ? 'Waiting for the first ball.'
              : 'Connecting to the match…'}
          </p>
        )}
      </main>
    </div>
  );
}
