'use client';
// The landing page's top bar, hero buttons and footer account row.
import Link from 'next/link';
import { signOut, useSession } from '@/lib/session';

export function HomeNav() {
  const session = useSession();
  return (
    <header className="flex h-16 items-center justify-between gap-4">
      <Link href="/" className="type-title">
        Krikbuzz Live
      </Link>
      {session ? (
        <Link href="/account" className="type-small flex h-11 items-center text-ink underline">
          {session.user.name}
        </Link>
      ) : (
        <Link
          href="/login"
          className="type-small flex h-11 items-center rounded-control border border-hairline px-4 font-medium hover:bg-surface-2"
        >
          Sign in
        </Link>
      )}
    </header>
  );
}

export function HeroActions({ matchId }: { matchId: string }) {
  const session = useSession();
  return (
    <div className="flex flex-wrap gap-3">
      <Link
        href={`/match/${matchId}`}
        className="flex h-12 items-center rounded-control bg-accent px-6 font-medium text-on-accent transition-transform active:scale-[0.98]"
      >
        Watch live
      </Link>
      {session ? null : (
        <Link
          href="/signup"
          className="flex h-12 items-center rounded-control border border-hairline px-6 font-medium hover:bg-surface-2"
        >
          Create an account
        </Link>
      )}
    </div>
  );
}

/** Who is signed in, with account, admin and sign-out links (moved here from the match list). */
export function HomeAccount() {
  const session = useSession();
  if (!session) return null;
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <span>Signed in as {session.user.name}</span>
      <Link href="/account" className="flex h-11 items-center text-ink underline">
        Account
      </Link>
      {session.user.role === 'admin' ? (
        <Link href="/admin" className="flex h-11 items-center text-ink underline">
          Admin
        </Link>
      ) : null}
      <button type="button" onClick={signOut} className="h-11 text-ink hover:underline">
        Sign out
      </button>
    </div>
  );
}
