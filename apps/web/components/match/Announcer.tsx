'use client';
// The one polite live region (DESIGN.md Accessibility). What it says comes from lib/announcer.ts:
// wickets, boundaries and over ends by default, every ball when the fan turns that on.
import { useEffect, useRef, useState } from 'react';
import { ballAnnouncement, overEndAnnouncement, useAnnounceEveryBall } from '@/lib/announcer';
import { useMatchView } from '@/lib/use-match-feed';
import type { MatchStore, MatchView } from '@/stores/match-store';

const selectLast = (v: MatchView) => v.balls.at(-1) ?? null;
const selectLastEvent = (v: MatchView) => v.events.at(-1) ?? null;

export function Announcer({ store }: { store: MatchStore }) {
  const ball = useMatchView(store, selectLast);
  const event = useMatchView(store, selectLastEvent);
  const everyBall = useAnnounceEveryBall();
  const [text, setText] = useState('');
  const seen = useRef({ ball: 0, event: 0 });

  useEffect(() => {
    if (!ball || ball.seq <= seen.current.ball) return;
    const first = seen.current.ball === 0;
    seen.current.ball = ball.seq;
    if (first) return; // the snapshot isn't news
    const line = ballAnnouncement(ball, everyBall);
    if (line) setText(line);
  }, [ball, everyBall]);

  useEffect(() => {
    if (!event || event.type !== 'over_end' || event.atSeq <= seen.current.event) return;
    seen.current.event = event.atSeq;
    setText(overEndAnnouncement(event));
  }, [event]);

  return (
    <p className="sr-only" aria-live="polite" aria-atomic="true">
      {text}
    </p>
  );
}
