'use client';
// Colour previews (PLAN 5.8): `?palette=stadium|pitch|pop` on the match page repaints this
// browser with that direction (tokens.css). Nothing is stored or sent; without the parameter the
// page keeps its own theme.
import { useEffect, useSyncExternalStore } from 'react';

export const PALETTES = ['stadium', 'pitch', 'pop'] as const;
export type Palette = (typeof PALETTES)[number];

export const PALETTE_NAMES: Record<Palette, string> = {
  stadium: 'Stadium night',
  pitch: 'Floodlit pitch',
  pop: 'Daylight pop',
};

export function parsePalette(search: string): Palette | null {
  const value = new URLSearchParams(search).get('palette');
  return value !== null && (PALETTES as readonly string[]).includes(value)
    ? (value as Palette)
    : null;
}

const noop = () => () => {};

/** Applies the previewed palette to <html> while the page is open. */
export function usePalettePreview(): Palette | null {
  const palette = useSyncExternalStore(
    noop,
    () => parsePalette(window.location.search),
    () => null,
  );
  useEffect(() => {
    if (!palette) return;
    const root = document.documentElement;
    root.dataset.palette = palette;
    return () => {
      delete root.dataset.palette;
    };
  }, [palette]);
  return palette;
}
