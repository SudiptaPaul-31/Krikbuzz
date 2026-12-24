'use client';
// "Continue with Google" (AUTHENTICATION.md §18): a plain link to the server's redirect, shown
// only when the server says Google is set up. The four-colour G is Google's required brand mark
// (their sign-in branding rules), drawn with the brand tokens in styles/tokens.css; it is a logo,
// not one of the app's icons (DESIGN.md Icons).
import { useEffect, useState } from 'react';
import { api } from '@/lib/api';

function GoogleMark() {
  return (
    <svg viewBox="0 0 48 48" className="size-5" aria-hidden="true">
      <path
        fill="var(--brand-google-red)"
        d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
      />
      <path
        fill="var(--brand-google-blue)"
        d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
      />
      <path
        fill="var(--brand-google-yellow)"
        d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
      />
      <path
        fill="var(--brand-google-green)"
        d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
      />
    </svg>
  );
}

export function GoogleButton({ next }: { next: string }) {
  const [enabled, setEnabled] = useState(false);
  useEffect(() => {
    let live = true;
    void api<{ google: boolean }>('/api/auth/providers').then((r) => {
      if (live && r.ok) setEnabled(r.data.google);
    });
    return () => {
      live = false;
    };
  }, []);
  if (!enabled) return null;
  return (
    <div className="flex flex-col gap-4">
      <a
        href={`/api/auth/google/start?next=${encodeURIComponent(next)}`}
        className="type-title flex h-12 items-center justify-center gap-3 rounded-control border border-hairline bg-surface px-5 text-ink hover:bg-surface-2 active:scale-[0.98]"
      >
        <GoogleMark />
        Continue with Google
      </a>
      <div className="flex items-center gap-3" aria-hidden="true">
        <span className="h-px flex-1 bg-hairline" />
        <span className="type-small text-muted">or</span>
        <span className="h-px flex-1 bg-hairline" />
      </div>
    </div>
  );
}
