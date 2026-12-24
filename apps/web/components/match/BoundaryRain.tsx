'use client';
// Boundary rain (DESIGN.md Motion): on a four or a six that arrives live, small 4 or 6 tiles in
// the match's colours fall once from the top of the screen, like the ball chips raining down.
// About 2 s, transform and opacity only, never over anything a fan has to press (it ignores the
// pointer), hidden from screen readers (the feed announces the ball) and skipped entirely under
// reduced motion. The layout of the drops comes from the ball's seq, so it is the same on every
// render of that ball.
import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { RAIN_MS, rainFor } from '@/lib/boundary-rain';
import type { Moment } from '@/lib/use-moment';

export function BoundaryRain({ moment }: { moment: Moment | null }) {
  const [rain, setRain] = useState<{ seq: number; glyph: '4' | '6' } | null>(null);
  const shown = useRef<number | null>(null);
  // Outside the effect, as in useMoment: the same ball re-arrives when its commentary lands.
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  useEffect(() => {
    if (!moment || moment.kind === 'wicket' || moment.ball.seq === shown.current) return;
    shown.current = moment.ball.seq;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    setRain({ seq: moment.ball.seq, glyph: moment.kind === 'six' ? '6' : '4' });
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      timer.current = null;
      setRain(null);
    }, RAIN_MS);
  }, [moment]);

  if (!rain) return null;
  return createPortal(
    <div
      key={`rain-${rain.seq}`}
      aria-hidden="true"
      data-boundary-rain={rain.glyph}
      className="pointer-events-none fixed inset-0 z-40 overflow-hidden"
    >
      {rainFor(rain.seq).map((d, i) => (
        <span
          key={i}
          className="animate-rain absolute top-0 grid place-items-center rounded-control font-bold text-on-outcome shadow-raised"
          style={
            {
              left: `${d.left}%`,
              width: d.size,
              height: d.size,
              fontSize: Math.round(d.size * 0.55),
              background: d.fill,
              animationDelay: `${d.delay}ms`,
              animationDuration: `${d.duration}ms`,
              '--rain-drift': `${d.drift}px`,
              '--rain-spin': `${d.spin}deg`,
            } as CSSProperties
          }
        >
          {rain.glyph}
        </span>
      ))}
    </div>,
    document.body,
  );
}
