'use client';
// The one polite live region (DESIGN.md Accessibility): wickets, boundaries and over ends are read
// out as they happen; every other ball stays silent.
import { useEffect, useRef, useState } from 'react';
import { useMatchView } from '@/lib/use-match-feed';
import { plainLine } from '@/lib/delivery';
import type { MatchStore, MatchView } from '@/stores/match-store';

const selectLast = (v: MatchView) => v.balls.at(-1) ?? null;
const selectLastEvent = (v: MatchView) => v.events.at(-1) ?? null;

export function Announcer({ store }: { store: MatchStore }) {
  const ball = useMatchView(store, selectLast);
  const event = useMatchView(store, selectLastEvent);
  const [text, setText] = useState('');
  const seen = useRef({ ball: 0, event: 0 });

  useEffect(() => {
    if (!ball || ball.seq <= seen.current.ball) return;
    const first = seen.current.ball === 0;
    seen.current.ball = ball.seq;
    if (first) return; // the snapshot isn't news
    if (ball.wicket || ball.runsBat === 4 || ball.runsBat === 6) setText(plainLine(ball));
  }, [ball]);

  useEffect(() => {
    if (!event || event.type !== 'over_end' || event.atSeq <= seen.current.event) return;
    seen.current.event = event.atSeq;
    setText(
      `End of over ${event.over + 1}, ${event.runs} ${event.runs === 1 ? 'run' : 'runs'}. ` +
        `Score ${event.score.runs} for ${event.score.wickets}.`,
    );
  }, [event]);

  return (
    <p className="sr-only" aria-live="polite">
      {text}
    </p>
  );
}
