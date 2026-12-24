'use client';
// The preview bar shown only with `?palette=` (lib/palette.ts): switch between the colour
// directions on the live page. Temporary, for choosing one (PLAN 5.8).
import { PALETTE_NAMES, PALETTES, usePalettePreview } from '@/lib/palette';

export function PalettePicker() {
  const palette = usePalettePreview();
  if (!palette) return null;
  return (
    <nav
      aria-label="Colour previews"
      className="type-small fixed inset-x-0 bottom-[max(12px,env(safe-area-inset-bottom))] z-40 mx-auto flex w-fit gap-1 rounded-full border border-hairline bg-surface p-1 shadow-raised"
    >
      {PALETTES.map((p) => (
        <a
          key={p}
          href={`?palette=${p}`}
          aria-current={p === palette ? 'true' : undefined}
          className={`flex h-11 items-center rounded-full px-3 ${
            p === palette ? 'bg-accent font-semibold text-on-accent' : 'text-ink hover:bg-surface-2'
          }`}
        >
          {PALETTE_NAMES[p]}
        </a>
      ))}
      <a
        href="?"
        className="flex h-11 items-center rounded-full px-3 text-muted hover:bg-surface-2"
      >
        Current
      </a>
    </nav>
  );
}
