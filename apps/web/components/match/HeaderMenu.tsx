'use client';
// The header menu: the theme (lib/theme.ts), "Notify me of wickets" (API §4.10, FEATURES F17) and "Announce every ball"
// (DESIGN.md Accessibility), which makes the live region read out every delivery instead of only
// wickets, boundaries and over ends.
import Link from 'next/link';
import { useEffect, useId, useRef, useState } from 'react';
import { setAnnounceEveryBall, useAnnounceEveryBall } from '@/lib/announcer';
import { disablePush, enablePush, needsHomeScreen, pushState, type PushState } from '@/lib/push';
import { signOut, useSession } from '@/lib/session';
import { setThemeChoice, useThemeChoice, type ThemeChoice } from '@/lib/theme';
import { Segmented } from '../ui/Segmented';
import { Icon } from '../ui/Icon';

const PUSH_NOTES: Record<PushState, string> = {
  on: 'A notification for every wicket, even with the app closed.',
  off: 'A notification for every wicket, even with the app closed.',
  unsupported: "This browser can't show notifications.",
  unavailable: "Wicket alerts aren't available right now.",
  denied: 'Notifications are blocked for this site in your browser settings.',
};

function WicketAlerts() {
  const session = useSession();
  const [state, setState] = useState<PushState | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    void pushState().then((s) => {
      if (live) setState(s);
    });
    return () => {
      live = false;
    };
  }, []);

  if (state === null) return null;
  const iphoneHint = state === 'unsupported' && needsHomeScreen();
  const usable = state === 'on' || state === 'off';

  const toggle = async (on: boolean) => {
    if (!session) return;
    setBusy(true);
    try {
      setState(await (on ? enablePush(session.token) : disablePush(session.token)));
    } catch {
      setState('off');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="border-b border-hairline pb-3">
      <label
        className={`flex min-h-11 items-center justify-between gap-3 ${usable && session ? 'cursor-pointer' : ''}`}
      >
        <span className="flex items-center gap-2">
          <Icon name={state === 'on' ? 'bell' : 'bellOff'} className="text-muted" />
          Notify me of wickets
        </span>
        <input
          type="checkbox"
          role="switch"
          checked={state === 'on'}
          disabled={!session || !usable || busy}
          aria-busy={busy}
          onChange={(e) => void toggle(e.target.checked)}
          className="size-5 accent-[var(--accent)] disabled:opacity-40"
        />
      </label>
      <p className="type-small text-muted">
        {!session && usable ? (
          <>
            <Link href="/login" className="text-ink underline">
              Sign in
            </Link>{' '}
            to get a notification for every wicket.
          </>
        ) : iphoneHint ? (
          'On iPhone, add Krikbuzz to your Home Screen first (Share, then Add to Home Screen).'
        ) : (
          PUSH_NOTES[state]
        )}
      </p>
    </div>
  );
}

const THEME_OPTIONS: Array<{ value: ThemeChoice; label: string }> = [
  { value: 'day', label: 'Light' },
  { value: 'night', label: 'Dark' },
  { value: 'auto', label: 'Auto' },
];

function ThemeSetting() {
  const choice = useThemeChoice();
  return (
    <div className="flex flex-col gap-2 border-b border-hairline pb-3">
      <span className="flex items-center gap-2">
        <Icon name="theme" className="text-muted" />
        Theme
      </span>
      <Segmented
        label="Theme"
        value={choice}
        options={THEME_OPTIONS}
        onChange={(v) => setThemeChoice(v as ThemeChoice)}
      />
      <p className="type-small text-muted">
        {choice === 'auto'
          ? 'Light from 6 am to 6 pm, dark in the evening.'
          : 'Auto follows the time of day.'}
      </p>
    </div>
  );
}

export function HeaderMenu() {
  const session = useSession();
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

          data-page-colors
          className="absolute top-12 right-0 z-30 flex w-72 flex-col gap-3 rounded-card border border-hairline bg-surface p-3 shadow-raised"
        >
          <ThemeSetting />
          <WicketAlerts />
          <div>
            <label className="flex min-h-11 cursor-pointer items-center justify-between gap-3">
              <span className="flex items-center gap-2">
                <Icon name="announce" className="text-muted" />
                Announce every ball
              </span>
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
          {session ? (
            <div className="flex flex-col border-t border-hairline pt-3">
              <p className="type-small text-muted">Signed in as {session.user.name}</p>
              <Link href="/account" className="flex min-h-11 items-center gap-2 text-ink underline">
                <Icon name="account" className="text-muted" />
                Account settings
              </Link>
              <button
                type="button"
                onClick={() => {
                  signOut();
                  setOpen(false);
                  button.current?.focus();
                }}
                className="flex min-h-11 items-center gap-2 text-left text-ink underline"
              >
                <Icon name="signOut" className="text-muted" />
                Sign out
              </button>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
