'use client';
// What the one polite live region says (DESIGN.md Accessibility). By default only wickets,
// boundaries and over ends are read out, so a screen reader isn't flooded with dot balls; the
// header menu's "Announce every ball" setting reads every delivery. The setting is kept in this
// browser only.
import type { WireBall } from '@krikbuzz/shared';
import { useSyncExternalStore } from 'react';
import { dismissalLine, plainLine } from './delivery';

export interface OverEndLike {
  over: number;
  runs: number;
  score: { runs: number; wickets: number };
}

/** True for the deliveries read out by default: a wicket, a four or a six. */
export function isHeadline(ball: WireBall): boolean {
  return ball.wicket !== null || ball.runsBat === 4 || ball.runsBat === 6;
}

/** The line for one delivery, or null when it stays silent. */
export function ballAnnouncement(ball: WireBall, everyBall: boolean): string | null {
  if (!everyBall && !isHeadline(ball)) return null;
  const line = `${ball.display}. ${plainLine(ball)}`;
  const out = ball.wicket ? dismissalLine(ball) : null;
  const score = `${ball.score.runs} for ${ball.score.wickets}.`;
  return [line, out ? `${out}.` : null, ball.wicket || everyBall ? score : null]
    .filter(Boolean)
    .join(' ');
}

export function overEndAnnouncement(e: OverEndLike): string {
  return (
    `End of over ${e.over + 1}, ${e.runs} ${e.runs === 1 ? 'run' : 'runs'}. ` +
    `Score ${e.score.runs} for ${e.score.wickets}.`
  );
}

const KEY = 'krikbuzz:announce-every-ball';
const listeners = new Set<() => void>();

function subscribe(fn: () => void) {
  listeners.add(fn);
  const onStorage = (e: StorageEvent) => {
    if (e.key === KEY) fn();
  };
  window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(fn);
    window.removeEventListener('storage', onStorage);
  };
}

function read(): boolean {
  try {
    return window.localStorage.getItem(KEY) === '1';
  } catch {
    return false;
  }
}

export function setAnnounceEveryBall(on: boolean): void {
  try {
    if (on) window.localStorage.setItem(KEY, '1');
    else window.localStorage.removeItem(KEY);
  } catch {
    // Storage blocked (private mode): the setting lasts for this page only.
  }
  for (const fn of listeners) fn();
}

export function useAnnounceEveryBall(): boolean {
  return useSyncExternalStore(subscribe, read, () => false);
}
