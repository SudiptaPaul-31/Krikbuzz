'use client';
// The header menu (DESIGN.md Accessibility): for now one setting, "Announce every ball", which
// makes the live region read out every delivery instead of only wickets, boundaries and over ends.
import { useEffect, useId, useRef, useState } from 'react';
import { setAnnounceEveryBall, useAnnounceEveryBall } from '@/lib/announcer';
import { Icon } from '../ui/Icon';

export function HeaderMenu() {
  const [open, setOpen] = useState(false);
  const everyBall = useAnnounceEveryBall();
  const id = useId();
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        button.current?.focus();
      }
    };
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!panel.current?.contains(t) && !button.current?.contains(t)) setOpen(false);
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onDown);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onDown);
    };
  }, [open]);

  return (
    <div className="relative">
      <button
        ref={button}
        type="button"
        aria-label="Settings"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((o) => !o)}
        className="grid size-11 place-items-center rounded-control text-muted hover:text-ink"
      >
        <Icon name="menu" />
      </button>
      {open ? (
        <div
          ref={panel}
          id={id}
          className="absolute top-12 right-0 z-30 w-64 rounded-card border border-hairline bg-surface p-3 shadow-raised"
        >
          <label className="flex min-h-11 cursor-pointer items-center justify-between gap-3">
            <span>Announce every ball</span>
            <input
              type="checkbox"
              role="switch"
              checked={everyBall}
              onChange={(e) => setAnnounceEveryBall(e.target.checked)}
              className="size-5 accent-[var(--accent)]"
            />
          </label>
          <p className="type-small text-muted">
            For screen readers. Off: only wickets, boundaries and over ends.
          </p>
        </div>
      ) : null}
    </div>
  );
}
