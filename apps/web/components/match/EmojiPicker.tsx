'use client';
// The chat composer's emoji picker (DESIGN.md Chat): a smiley button that opens a small grid of
// emoji suited to cricket chat. Choosing one inserts it at the cursor and keeps the panel open so
// fans can add several. Arrow keys move through the grid; Escape or a tap outside closes it.
import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { EMOJI } from '@/lib/emoji';
import { Icon } from '../ui/Icon';

const COLUMNS = 6;

interface EmojiPickerProps {
  onPick: (emoji: string) => void;
  disabled?: boolean;
}

export function EmojiPicker({ onPick, disabled = false }: EmojiPickerProps) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const cells = useRef<Array<HTMLButtonElement | null>>([]);

  useEffect(() => {
    if (!open) return;
    cells.current[0]?.focus();
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!panel.current?.contains(t) && !button.current?.contains(t)) setOpen(false);
    };
    document.addEventListener('pointerdown', onDown);
    return () => document.removeEventListener('pointerdown', onDown);
  }, [open]);

  const close = () => {
    setOpen(false);
    button.current?.focus();
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      close();
      return;
    }
    const i = cells.current.findIndex((c) => c === document.activeElement);
    if (i < 0) return;
    const moves: Record<string, number> = {
      ArrowRight: 1,
      ArrowLeft: -1,
      ArrowDown: COLUMNS,
      ArrowUp: -COLUMNS,
    };
    const step = moves[e.key];
    if (step === undefined) return;
    e.preventDefault();
    const next = (i + step + EMOJI.length) % EMOJI.length;
    cells.current[next]?.focus();
  };

  return (
    <div className="relative">
      <button
        ref={button}
        type="button"
        aria-label="Add emoji"
        title="Add emoji"
        aria-expanded={open}
        aria-controls={id}
        disabled={disabled}
        onClick={() => setOpen((o) => !o)}
        className={`grid size-12 place-items-center rounded-control transition-transform active:scale-[0.94] disabled:opacity-40 ${
          open ? 'bg-surface-2 text-ink' : 'text-muted hover:text-ink'
        }`}
      >
        <Icon name="emoji" />
      </button>
      {open ? (
        <div
          ref={panel}
          id={id}
          role="group"
          aria-label="Emoji"
          onKeyDown={onKeyDown}
          className="absolute right-0 bottom-14 z-30 grid w-[17rem] grid-cols-6 gap-1 rounded-card border border-hairline bg-surface p-2 shadow-raised"
        >
          {EMOJI.map((e, i) => (
            <button
              key={e.char}
              ref={(el) => {
                cells.current[i] = el;
              }}
              type="button"
              aria-label={e.label}
              title={e.label}
              onClick={() => onPick(e.char)}
              className="grid size-10 place-items-center rounded-control text-[22px] leading-none transition-transform hover:bg-surface-2 focus-visible:bg-surface-2 active:scale-[0.9]"
            >
              <span aria-hidden="true">{e.char}</span>
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
