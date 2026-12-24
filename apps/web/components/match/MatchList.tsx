'use client';
// The match list: every match with its live score, and who is signed in.
import type { Score, TeamRef } from '@krikbuzz/shared';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { useForcedState } from '@/lib/forced-state';
import { signOut, useSession } from '@/lib/session';
import { Icon } from '../ui/Icon';

export interface MatchSummary {
  id: string;
  title: string;
  teams: [TeamRef, TeamRef];
  status: 'scheduled' | 'live' | 'paused' | 'completed';
  score: Score | null;
}

const STATUS: Record<MatchSummary['status'], string> = {
  scheduled: 'Scheduled',
  live: 'Live',
  paused: 'Paused',
  completed: 'Completed',
};

/** `initial` is the list the server rendered, if it could; the browser refreshes it either way. */
export function MatchList({ initial = null }: { initial?: MatchSummary[] | null }) {
  const session = useSession();
  const [matches, setMatches] = useState<MatchSummary[] | null>(initial);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const forced = useForcedState();

  useEffect(() => {
    const ctrl = new AbortController();
    setFailed(false);
    void api<{ matches: MatchSummary[] }>('/api/matches', { signal: ctrl.signal }).then((r) => {
      if (ctrl.signal.aborted) return;
      if (r.ok) setMatches(r.data.matches);
      else setFailed(true);
    });
    return () => ctrl.abort();
  }, [attempt]);

  return (
    <div className="flex flex-col gap-6">
      {forced === 'error' || (failed && !forced) ? (
        <div className="flex flex-col gap-2">
          <p>Can&apos;t load matches right now.</p>
          <button
            type="button"
            onClick={() => setAttempt((a) => a + 1)}
            className="flex h-11 items-center gap-2 self-start text-ink hover:underline"
          >
            <Icon name="retry" /> Retry
          </button>
        </div>
      ) : forced === 'loading' || (matches === null && !forced) ? (
        <span
          role="status"
          className="h-24 rounded-card bg-surface-2 animate-skeleton"
          aria-label="Loading matches"
        />
      ) : forced === 'empty' || !matches || matches.length === 0 ? (
        <p>No matches right now.</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {matches.map((m) => (
            <li key={m.id}>
              <Link
                href={`/match/${m.id}`}
                className="flex flex-col gap-2 rounded-card border border-hairline bg-surface p-4 hover:bg-surface-2"
              >
                <span className="flex items-center justify-between gap-2">
                  <span className="type-title">{m.title}</span>
                  <span className="type-label flex items-center gap-1.5 text-muted">
                    {m.status === 'live' ? (
                      <span className="size-2 rounded-full bg-wicket animate-breath" aria-hidden />
                    ) : null}
                    {STATUS[m.status]}
                  </span>
                </span>
                {m.score ? (
                  <span className="type-small text-muted">
                    {m.score.runs}/{m.score.wickets} · {m.score.overs} ov
                    {m.score.target !== null ? ` · target ${m.score.target}` : ''}
                  </span>
                ) : null}
              </Link>
            </li>
          ))}
        </ul>
      )}

      <div className="type-small flex flex-wrap items-center gap-x-3 gap-y-1 text-muted">
        {session ? (
          <>
            <span>Signed in as {session.user.name}</span>
            <Link href="/account" className="flex h-11 items-center text-ink underline">
              Account
            </Link>
            {session.user.role === 'admin' ? (
              <Link href="/admin" className="text-ink underline">
                Admin
              </Link>
            ) : null}
            <button type="button" onClick={signOut} className="h-11 text-ink hover:underline">
              Sign out
            </button>
          </>
        ) : (
          <>
            <Link href="/login" className="flex h-11 items-center text-ink underline">
              Sign in
            </Link>
            <Link href="/signup" className="flex h-11 items-center text-ink underline">
              Create an account
            </Link>
          </>
        )}
      </div>
    </div>
  );
}
