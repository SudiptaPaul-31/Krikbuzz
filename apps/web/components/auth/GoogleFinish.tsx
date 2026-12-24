'use client';
// The last step of Sign in with Google (AUTHENTICATION.md §18.2): the server left a 2-minute,
// HttpOnly hand-over cookie; this swaps it for the normal token and goes where the fan started.
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { setSession, type Session } from '@/lib/session';

export function GoogleFinish() {
  const router = useRouter();
  const [failed, setFailed] = useState(false);
  const started = useRef(false);

  useEffect(() => {
    // Once only: the cookie works a single time (React's dev double-effect would spend it).
    if (started.current) return;
    started.current = true;
    void api<Session & { next: string }>('/api/auth/google/session', {
      method: 'POST',
      body: {},
    }).then((r) => {
      if (!r.ok) {
        setFailed(true);
        return;
      }
      setSession({ token: r.data.token, user: r.data.user });
      router.replace(r.data.next);
    });
  }, [router]);

  if (failed) {
    return (
      <div className="flex flex-col gap-3">
        <p role="alert">Couldn&rsquo;t finish signing in with Google.</p>
        <Link href="/login" className="text-ink underline">
          Back to sign in
        </Link>
      </div>
    );
  }
  return (
    <p className="text-muted" aria-live="polite">
      Signing you in…
    </p>
  );
}
