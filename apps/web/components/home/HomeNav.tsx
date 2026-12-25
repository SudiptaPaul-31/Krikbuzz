'use client';
// The landing page's top bar, hero buttons and footer account row.
import Link from 'next/link';
import { signOut, useSession } from '@/lib/session';
import { Logo } from '../ui/Logo';

export function HomeNav() {
  const session = useSession();
  return (
    <header className="flex h-16 items-center justify-between gap-4">
      <Link href="/" className="type-title flex items-center gap-2.5">
        <Logo size={32} />
        Krikbuzz Live
      </Link>
      {session ? (
        <div className="type-small flex items-center gap-4">
          <Link href="/account" className="flex h-11 items-center text-ink underline">
            {session.user.name}
          </Link>
          <button
            type="button"
            onClick={signOut}
            className="flex h-11 items-center rounded-control border border-hairline px-4 font-medium hover:bg-surface-2"
          >
            Sign out
          </button>
        </div>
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

/** Who is signed in, with account and admin links. Sign out sits in the top bar. */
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
    </div>
  );
}
