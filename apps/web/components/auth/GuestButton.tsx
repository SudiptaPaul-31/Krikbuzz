'use client';
// One tap to a fan account of the visitor's own (API §4.2 `POST /api/auth/guest`), so trying
// predictions, chat or Ask needs no form. The page stays where it is and re-renders signed in.
import { useState } from 'react';
import { api } from '@/lib/api';
import { setSession, type Session } from '@/lib/session';

const PRIMARY =
  'type-title grid h-12 place-items-center rounded-control bg-accent px-5 font-semibold text-on-accent transition-transform hover:brightness-95 active:scale-[0.98] disabled:bg-surface-2 disabled:text-muted';
const LINK = 'text-ink underline disabled:text-muted';

export function GuestButton({
  variant = 'primary',
  className = '',
  label = 'Try as a guest',
  onSignedIn,
}: {
  variant?: 'primary' | 'link';
  className?: string;
  label?: string;
  /** Where the page goes next, such as the sign-in page's `?next=`; default: stay. */
  onSignedIn?: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const start = async () => {
    setBusy(true);
    setError(null);
    const r = await api<Session>('/api/auth/guest', { method: 'POST', body: {} });
    setBusy(false);
    if (r.ok) {
      setSession({ token: r.data.token, user: r.data.user });
      onSignedIn?.();
      return;
    }
    setError(
      r.code === 'RATE_LIMITED'
        ? `Too many guests from here. Try again in ${r.retryAfter ?? 60} s.`
        : "Couldn't start a guest session. Try again.",
    );
  };

  return (
    <>
      <button
        type="button"
        onClick={() => void start()}
        disabled={busy}
        aria-busy={busy || undefined}
        className={`${variant === 'primary' ? PRIMARY : LINK} ${className}`}
      >
        {busy ? 'Starting…' : label}
      </button>
      {error ? (
        // A span, not a <p>: the link form sits inside a sentence.
        <span role="alert" className="type-small block basis-full border-l-2 border-wicket pl-2">
          {error}
        </span>
      ) : null}
    </>
  );
}
