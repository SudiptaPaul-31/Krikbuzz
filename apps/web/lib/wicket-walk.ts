'use client';
// When the wicket walk plays and who walks (DESIGN.md Motion). A wicket that arrives live sets
// it off once. The out batter's runs come from the last match state seen before the wicket (it
// names both batters and their runs), plus anything they scored off this very ball: 0 is a duck.
import type { MatchState, WireBall } from '@krikbuzz/shared';
import { useEffect, useRef, useState } from 'react';
import type { Moment } from './use-moment';

export const WALK_MS = 3200;

/**
 * Out for 0? `known` is each batter's runs as last seen in the match state. A batter we never
 * saw at the crease is not called a duck: better a plain sad walk than a wrong duck.
 */
export function isDuck(ball: WireBall, known: ReadonlyMap<string, number>): boolean {
  if (!ball.wicket) return false;
  const outId = ball.wicket.playerOut.id;
  const before = known.get(outId);
  if (before === undefined) return false;
  const offThisBall = ball.batter.id === outId ? ball.runsBat : 0;
  return before + offThisBall === 0;
}

/** Batter runs from a match state, keyed by player id. */
export function batterRuns(state: MatchState | null): [string, number][] {
  if (!state) return [];
  return [state.striker, state.nonStriker]
    .filter((b): b is NonNullable<typeof b> => !!b && !!b.id)
    .map((b) => [b.id, b.runs]);
}

export function useWicketWalk(
  moment: Moment | null,
  state: MatchState | null,
): { seq: number; duck: boolean } | null {
  const known = useRef(new Map<string, number>());
  const [walk, setWalk] = useState<{ seq: number; duck: boolean } | null>(null);
  const shown = useRef<number | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Remember runs only for batters still at the crease: the out batter keeps the value from
  // before the wicket, whichever of the ball and the new state arrives first.
  useEffect(() => {
    for (const [id, runs] of batterRuns(state)) known.current.set(id, runs);
  }, [state]);

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  useEffect(() => {
    if (!moment || moment.kind !== 'wicket' || moment.ball.seq === shown.current) return;
    shown.current = moment.ball.seq;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    setWalk({ seq: moment.ball.seq, duck: isDuck(moment.ball, known.current) });
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      timer.current = null;
      setWalk(null);
    }, WALK_MS);
  }, [moment]);

  return walk;
}
