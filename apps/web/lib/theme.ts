'use client';
// The fan's theme (DESIGN.md Colors): Day (Daylight blue, the default), Dark (Black & ocean), or
// Auto, which follows the time of day on the fan's own clock, so a morning match is light and an
// evening match dark. The choice lives in localStorage; THEME_SCRIPT applies it before the first
// paint so the page never flashes the wrong theme.
import { useEffect, useSyncExternalStore } from 'react';

export type ThemeChoice = 'day' | 'night' | 'auto';
export type Theme = 'day' | 'night';

export const THEME_KEY = 'krik-theme';
/** Auto is light from 6 am until 6 pm. */
export const DAY_STARTS = 6;
export const NIGHT_STARTS = 18;
/** The browser bar's colour for each theme: the page canvas. */
export const THEME_COLOR: Record<Theme, string> = { day: '#f5f6f8', night: '#0a0b0d' };

export function parseChoice(value: string | null): ThemeChoice {
  return value === 'night' || value === 'auto' ? value : 'day';
}

export function resolveTheme(choice: ThemeChoice, now: Date): Theme {
  if (choice !== 'auto') return choice;
  const hour = now.getHours();
  return hour >= DAY_STARTS && hour < NIGHT_STARTS ? 'day' : 'night';
}

/** Runs in <head> before the page paints: the same rules as resolveTheme, in plain script. */
export const THEME_SCRIPT = `(function(){try{var c=localStorage.getItem('${THEME_KEY}');var h=new Date().getHours();var t=c==='night'||(c==='auto'&&(h<${DAY_STARTS}||h>=${NIGHT_STARTS}))?'night':'day';document.documentElement.dataset.theme=t;var m=document.querySelector('meta[name="theme-color"]');if(m)m.setAttribute('content',t==='night'?'${THEME_COLOR.night}':'${THEME_COLOR.day}');}catch(e){}})();`;

function apply(choice: ThemeChoice) {
  const theme = resolveTheme(choice, new Date());
  document.documentElement.dataset.theme = theme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', THEME_COLOR[theme]);
}

const listeners = new Set<() => void>();
function subscribe(fn: () => void) {
  listeners.add(fn);
  const onStorage = (e: StorageEvent) => {
    if (e.key === THEME_KEY) {
      apply(parseChoice(e.newValue));
      fn();
    }
  };
  window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(fn);
    window.removeEventListener('storage', onStorage);
  };
}
function read(): ThemeChoice {
  try {
    return parseChoice(localStorage.getItem(THEME_KEY));
  } catch {
    return 'day';
  }
}

export function setThemeChoice(choice: ThemeChoice) {
  try {
    localStorage.setItem(THEME_KEY, choice);
  } catch {
    // Private mode without storage: the choice holds for this page only.
  }
  apply(choice);
  for (const fn of listeners) fn();
}

/** The fan's choice; on Auto it also re-checks the clock every minute, so 6 pm flips the page. */
export function useThemeChoice(): ThemeChoice {
  const choice = useSyncExternalStore(subscribe, read, () => 'day' as ThemeChoice);
  useEffect(() => {
    if (choice !== 'auto') return;
    apply(choice);
    const timer = setInterval(() => apply('auto'), 60_000);
    return () => clearInterval(timer);
  }, [choice]);
  return choice;
}
