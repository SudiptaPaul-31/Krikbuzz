'use client';
// The umpire's signal (DESIGN.md Motion): a wide or no-ball that arrives live (never one already
// on screen when the page opened) brings the umpire up over the over track for 2.4 s, giving the
// signal: one arm out for a no-ball, both arms out for a wide.
import type { WireBall } from '@krikbuzz/shared';
import { useEffect, useRef, useState } from 'react';

export type UmpireSignal = 'wide' | 'no_ball';

export const UMPIRE_MS = 2400;

export function signalOf(ball: WireBall): UmpireSignal | null {
  if (ball.extras.type === 'wide') return 'wide';
  if (ball.extras.type === 'no_ball') return 'no_ball';
  return null;
}

export function useUmpireSignal(
  latest: WireBall | undefined,
): { seq: number; signal: UmpireSignal } | null {
  const [shown, setShown] = useState<{ seq: number; signal: UmpireSignal } | null>(null);
  const seen = useRef<number | null>(null);
  // Outside the effect, like useMoment: the same ball comes back as a new object when its
  // commentary lands, and an effect cleanup would cancel the timer.
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  useEffect(() => {
    if (!latest) return;
    const first = seen.current === null;
    if (!first && latest.seq <= (seen.current ?? 0)) return;
    seen.current = latest.seq;
    if (first) return;
    const signal = signalOf(latest);
    if (!signal || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    setShown({ seq: latest.seq, signal });
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      timer.current = null;
      setShown(null);
    }, UMPIRE_MS);
  }, [latest]);

  return shown;
}
