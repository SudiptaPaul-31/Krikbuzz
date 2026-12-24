'use client';
// Rows that change place slide to their new position (DESIGN.md Motion, "Leaderboard change"):
// the classic FLIP. After each render, every child with `data-flip-key` that moved is shifted
// back to where it was and animated to its new place with a transform only. Skipped under
// reduced motion, on the first render, and when `group` changes (another list, not a reorder).
import { useLayoutEffect, useRef, type RefObject } from 'react';

const DURATION_MS = 420;
const EASE = 'cubic-bezier(0.65, 0, 0.35, 1)';

export function useFlip(list: RefObject<HTMLElement | null>, signature: string, group = '') {
  const tops = useRef<Map<string, number> | null>(null);
  const lastGroup = useRef(group);
  useLayoutEffect(() => {
    const root = list.current;
    if (!root) return;
    const rows = [...root.querySelectorAll<HTMLElement>('[data-flip-key]')];
    const next = new Map(rows.map((el) => [el.dataset.flipKey!, el.getBoundingClientRect().top]));
    const prev = lastGroup.current === group ? tops.current : null;
    tops.current = next;
    lastGroup.current = group;
    if (!prev || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    for (const el of rows) {
      const was = prev.get(el.dataset.flipKey!);
      const now = next.get(el.dataset.flipKey!);
      if (was === undefined || now === undefined || was === now) continue;
      el.animate([{ transform: `translateY(${was - now}px)` }, { transform: 'none' }], {
        duration: DURATION_MS,
        easing: EASE,
      });
    }
  }, [list, signature, group]);
}
