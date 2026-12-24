'use client';
// The tab bar (DESIGN.md Tabs): five equal tabs, an icon above each label, the active one filled
// with the accent (styles/fills.css), arrow keys move between them (WAI-ARIA tabs pattern). Only Chat carries a
// badge.
import { useRef, type KeyboardEvent } from 'react';
import { Icon } from '../ui/Icon';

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
    <nav aria-label="Match sections" data-tabbar className="border-b border-hairline">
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
              className={`type-small flex h-[52px] min-w-0 flex-1 flex-col items-center justify-center gap-0.5 border-b-2 px-1 font-medium transition-transform active:scale-[0.97] ${
                selected ? 'border-accent text-ink' : 'border-transparent text-muted hover:text-ink'
              }`}
            >
              <span className="relative">
                <Icon name={t} />
                {t === 'chat' && unreadChat > 0 && !selected ? (
                  <span
                    className="absolute -top-1.5 left-3.5 rounded-full bg-accent px-1.5 text-[11px] leading-4 font-semibold text-on-accent"
                    aria-label={`, ${unreadChat} unread`}
                  >
                    {unreadChat > 99 ? '99+' : unreadChat}
                  </span>
                ) : null}
              </span>
              <span className="truncate">{LABELS[t]}</span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}
