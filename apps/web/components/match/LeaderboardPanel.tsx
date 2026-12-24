'use client';
// The leaderboard (DESIGN.md Leaderboard): 48px rows, rank 1 in ink, the rest muted, no medals.
// Your row is pinned to the bottom when you are outside the top 20. Refreshes after each over.
import type { LeaderboardEntry } from '@krikbuzz/shared';
import { useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { useForcedState } from '@/lib/forced-state';
import type { Session } from '@/lib/session';
import { useFlip } from '@/lib/use-flip';
import { useMatchView } from '@/lib/use-match-feed';
import type { MatchStore, MatchView } from '@/stores/match-store';
import { Icon } from '../ui/Icon';
import { RollingNumber } from '../ui/RollingNumber';
import { Segmented } from '../ui/Segmented';

type Scope = 'all' | 'game';
interface Board {
  leaderboard: LeaderboardEntry[];
  me?: LeaderboardEntry;
}

const selectPush = (v: MatchView) => v.leaderboard;

export function LeaderboardPanel({
  matchId,
  store,
  session,
}: {
  matchId: string;
  store: MatchStore;
  session: Session | null;
}) {
  const pushed = useMatchView(store, selectPush);
  const [scope, setScope] = useState<Scope>('all');
  const [board, setBoard] = useState<Board | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const token = session?.token ?? null;

  useEffect(() => {
    const ctrl = new AbortController();
    void api<Board>(`/api/matches/${encodeURIComponent(matchId)}/leaderboard?scope=${scope}`, {
      token,
      signal: ctrl.signal,
    }).then((r) => {
      if (ctrl.signal.aborted) return;
      if (r.ok) {
        setBoard(r.data);
        setFailed(false);
      } else setFailed(true);
    });
    return () => ctrl.abort();
  }, [matchId, scope, token, pushed, attempt]);

  const forced = useForcedState();
  const shownBoard =
    forced === 'loading' || forced === 'error'
      ? null
      : forced === 'empty'
        ? ({ leaderboard: [] } satisfies Board)
        : board;
  const shownFailed = forced === 'error' || (failed && !forced);
  const meId = session?.user.id;
  const meInTop = shownBoard?.leaderboard.some((e) => e.userId === meId) ?? false;
  // Rows slide to their new rank when an over is scored; switching scope just swaps the list.
  const listRef = useRef<HTMLOListElement>(null);
  useFlip(
    listRef,
    shownBoard?.leaderboard.map((e) => `${e.userId}:${e.rank}`).join(',') ?? '',
    scope,
  );

  return (
    <section aria-labelledby="board-title" className="flex flex-col gap-3">
      <h2 id="board-title" className="type-title">
        Leaderboard
      </h2>
      <Segmented
        label="Leaderboard scope"
        value={scope}
        options={[
          { value: 'all', label: 'All games' },
          { value: 'game', label: 'This game' },
        ]}
        onChange={(v) => setScope(v as Scope)}
      />
      {shownFailed && !shownBoard ? (
        <button
          type="button"
          onClick={() => setAttempt((a) => a + 1)}
          className="flex h-11 items-center gap-2 self-start text-ink hover:underline"
        >
          <Icon name="retry" /> Retry
        </button>
      ) : shownBoard === null ? (
        <ol aria-label="Loading the leaderboard">
          {[0, 1, 2, 3, 4].map((i) => (
            <li key={i} className="flex h-12 items-center border-b border-hairline">
              <span className="h-4 w-full rounded-chip bg-surface-2 animate-skeleton" />
            </li>
          ))}
        </ol>
      ) : shownBoard.leaderboard.length === 0 ? (
        <p>No predictions yet. Be first.</p>
      ) : (
        <ol ref={listRef} aria-label="Top fans">
          {shownBoard.leaderboard.map((e) => (
            <Row key={e.userId} entry={e} me={e.userId === meId} />
          ))}
          {shownBoard.me && !meInTop ? (
            <li className="sticky bottom-0" aria-label="Your rank">
              <ol>
                <Row entry={shownBoard.me} me />
              </ol>
            </li>
          ) : null}
        </ol>
      )}
    </section>
  );
}

function Row({ entry, me }: { entry: LeaderboardEntry; me: boolean }) {
  return (
    <li
      data-flip-key={entry.userId}
      className={`flex h-12 items-center gap-3 border-b border-hairline ${
        me ? 'border-l-2 border-l-accent bg-surface pl-3' : ''
      }`}
    >
      <span className={`type-title w-8 ${entry.rank === 1 ? 'text-ink' : 'text-muted'}`}>
        <RollingNumber value={entry.rank} />
      </span>
      <span className="min-w-0 flex-1 truncate">
        {entry.name}
        {me ? <span className="type-small text-muted"> · you</span> : null}
      </span>
      <span className="type-title">
        <span aria-hidden="true">
          <RollingNumber value={entry.points} />
        </span>
        <span className="sr-only">{entry.points} points</span>
      </span>
    </li>
  );
}
