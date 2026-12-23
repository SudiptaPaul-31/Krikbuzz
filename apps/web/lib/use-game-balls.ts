'use client';
// Every ball of the current game: fetched once per game, then kept current by the live feed.
// MatchCentre owns it, so the Scorecard tab and the offline save share one fetch.
import type { BallMessage } from '@krikbuzz/shared';
import { useEffect, useMemo, useState } from 'react';
import { api } from '@/lib/api';
import { useMatchView } from '@/lib/use-match-feed';
import type { MatchStore, MatchView } from '@/stores/match-store';

const selectState = (v: MatchView) => v.state;
const selectBalls = (v: MatchView) => v.balls;

/** A 20-over game is about 260 deliveries; this reaches back past its first ball. */
const LOOKBACK = 450;

export interface GameBalls {
  /** This game's balls in seq order; null until the history has loaded or failed. */
  balls: BallMessage[] | null;
  failed: boolean;
}

/**
 * `enabled` holds the history request back (about 190 KB for a full game) so it never competes
 * with the first paint; until then `balls` is null.
 */
export function useGameBalls(matchId: string, store: MatchStore, enabled = true): GameBalls {
  const state = useMatchView(store, selectState);
  const live = useMatchView(store, selectBalls);
  const [history, setHistory] = useState<BallMessage[] | null>(null);
  const [failed, setFailed] = useState(false);
  const game = state?.game;

  useEffect(() => {
    if (!enabled || game === undefined || !state) return;
    const ctrl = new AbortController();
    const since = Math.max(0, state.lastSeq - LOOKBACK);
    setFailed(false);
    void api<{ balls: BallMessage[] }>(
      `/api/matches/${encodeURIComponent(matchId)}/balls?since=${since}&limit=${LOOKBACK + 50}`,
      { signal: ctrl.signal },
    ).then((r) => {
      if (ctrl.signal.aborted) return;
      if (r.ok) setHistory(r.data.balls.filter((b) => b.game === game));
      else setFailed(true);
    });
    return () => ctrl.abort();
    // Only when the game changes: the live feed keeps it current after that.
  }, [matchId, game, enabled]);

  const balls = useMemo(() => {
    // Still loading: null. Failed: what the live feed has, so the tab still shows something.
    if (history === null && !failed) return null;
    const bySeq = new Map<number, BallMessage>();
    for (const b of history ?? []) bySeq.set(b.seq, b);
    for (const b of live) if (b.game === game) bySeq.set(b.seq, b);
    return [...bySeq.values()].sort((a, b) => a.seq - b.seq);
  }, [history, failed, live, game]);

  return { balls, failed };
}
