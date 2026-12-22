'use client';
// Segmented control (DESIGN.md Buttons, Leaderboard): 12px radius, hairline, the chosen segment
// filled with surface-2 and ink text. A radio group, so arrow keys move between segments.
interface SegmentedProps {
  label: string;
  value: string;
  options: Array<{ value: string; label: string }>;
  onChange: (value: string) => void;
}

export function Segmented({ label, value, options, onChange }: SegmentedProps) {
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className="grid rounded-control border border-hairline p-0.5"
      style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}
      onKeyDown={(e) => {
        const i = options.findIndex((o) => o.value === value);
        const step =
          e.key === 'ArrowRight' || e.key === 'ArrowDown'
            ? 1
            : e.key === 'ArrowLeft' || e.key === 'ArrowUp'
              ? -1
              : 0;
        if (!step) return;
        e.preventDefault();
        const next = options[(i + step + options.length) % options.length]!;
        onChange(next.value);
        (
          e.currentTarget.querySelector(`[data-value="${next.value}"]`) as HTMLElement | null
        )?.focus();
      }}
    >
      {options.map((o) => {
        const checked = o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            role="radio"
            data-value={o.value}
            aria-checked={checked}
            tabIndex={checked ? 0 : -1}
            onClick={() => onChange(o.value)}
            className={`type-label h-10 rounded-[10px] ${checked ? 'bg-surface-2 text-ink' : 'text-muted hover:text-ink'}`}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}
