'use client';
// The header's cricket moments (DESIGN.md Motion): a new wicket, four or six that arrived live
// (never one already on screen when the page opened) is held for 1.2 s so the header can mark it.
import type { WireBall } from '@krikbuzz/shared';
import { useEffect, useRef, useState } from 'react';

export type MomentKind = 'wicket' | 'four' | 'six';

export interface Moment {
  kind: MomentKind;
  ball: WireBall;
}

export const MOMENT_MS = 1200;

export function momentOf(ball: WireBall): MomentKind | null {
  if (ball.wicket) return 'wicket';
  if (ball.runsBat === 6) return 'six';
  if (ball.runsBat === 4) return 'four';
  return null;
}

export function useMoment(latest: WireBall | undefined): Moment | null {
  const [moment, setMoment] = useState<Moment | null>(null);
  const seen = useRef<number | null>(null);

  useEffect(() => {
    if (!latest) return;
    const first = seen.current === null;
    if (!first && latest.seq <= (seen.current ?? 0)) return;
    seen.current = latest.seq;
    if (first) return;
    const kind = momentOf(latest);
    if (!kind) return;
    setMoment({ kind, ball: latest });
    // A short buzz on a wicket where the phone supports it, never under reduced motion.
    if (
      kind === 'wicket' &&
      typeof navigator.vibrate === 'function' &&
      !window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ) {
      navigator.vibrate(60);
    }
    const t = setTimeout(() => setMoment(null), MOMENT_MS);
    return () => clearTimeout(t);
  }, [latest]);

  return moment;
}
