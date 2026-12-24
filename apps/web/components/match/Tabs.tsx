'use client';
// The tab bar (DESIGN.md Tabs): five equal tabs, label style, 44px, accent underline on the active
// one, arrow keys move between them (WAI-ARIA tabs pattern). Only Chat carries a badge.
import { useRef, type KeyboardEvent } from 'react';

export const TABS = ['live', 'scorecard', 'predict', 'chat', 'ask'] as const;
export type TabId = (typeof TABS)[number];

const LABELS: Record<TabId, string> = {
  live: 'Live',
  scorecard: 'Scorecard',
  predict: 'Predict',
  chat: 'Chat',
  ask: 'Ask',
};

export const tabId = (t: TabId) => `tab-${t}`;
export const panelId = (t: TabId) => `panel-${t}`;

interface TabsProps {
  active: TabId;
  onChange: (tab: TabId) => void;
  /** Tabs shown; on wide screens chat moves to the side rail. */
  tabs?: readonly TabId[];
  unreadChat?: number;
}

export function Tabs({ active, onChange, tabs = TABS, unreadChat = 0 }: TabsProps) {
  const refs = useRef<Partial<Record<TabId, HTMLButtonElement | null>>>({});

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const i = tabs.indexOf(active);
    let next: TabId | undefined;
    if (e.key === 'ArrowRight') next = tabs[(i + 1) % tabs.length];
    else if (e.key === 'ArrowLeft') next = tabs[(i - 1 + tabs.length) % tabs.length];
    else if (e.key === 'Home') next = tabs[0];
    else if (e.key === 'End') next = tabs[tabs.length - 1];
    if (!next) return;
    e.preventDefault();
    onChange(next);
    refs.current[next]?.focus();
  };

  return (
    <nav aria-label="Match sections" className="border-b border-hairline">
      <div role="tablist" aria-label="Match sections" className="flex" onKeyDown={onKeyDown}>
        {tabs.map((t) => {
          const selected = t === active;
          return (
            <button
              key={t}
              ref={(el) => {
                refs.current[t] = el;
              }}
              id={tabId(t)}
              type="button"
              role="tab"
              aria-selected={selected}
              aria-controls={panelId(t)}
              tabIndex={selected ? 0 : -1}
              onClick={() => onChange(t)}
              // Narrower letters and tracking below 640px: at 375px "SCORECARD" and "PREDICT"
              // otherwise nearly touch.
              className={`type-label flex h-11 min-w-0 flex-1 items-center justify-center gap-1.5 border-b-2 px-1 tracking-[0.03em] [font-variation-settings:'wdth'_88] sm:tracking-[0.08em] sm:[font-variation-settings:'wdth'_110] ${
                selected ? 'border-accent text-ink' : 'border-transparent text-muted hover:text-ink'
              }`}
            >
              {LABELS[t]}
              {t === 'chat' && unreadChat > 0 && !selected ? (
                <span
                  className="rounded-full bg-surface-2 px-1.5 py-0.5 text-ink"
                  aria-label={`, ${unreadChat} unread`}
                >
                  {unreadChat > 99 ? '99+' : unreadChat}
                </span>
              ) : null}
            </button>
          );
        })}
      </div>
    </nav>
  );
}
