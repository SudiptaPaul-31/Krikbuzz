'use client';
// Connects a match page to the live feed: one MatchFeed and one store per mounted page, wired to
// the browser's `online` and `visibilitychange` events so a returning fan catches up at once.
import { useEffect, useState, useSyncExternalStore } from 'react';
import { createMatchStore, type MatchStore, type MatchView } from '@/stores/match-store';
import { MatchFeed } from './ws-client';

/** `token` signs the socket in, so the fan's own prediction results arrive; changing it reconnects. */
export function useMatchFeed(matchId: string, token: string | null = null): MatchStore {
  const [store] = useState(() => createMatchStore());

  useEffect(() => {
    const { protocol, host, origin } = window.location;
    const feed = new MatchFeed({
      matchId,
      wsUrl: `${protocol === 'https:' ? 'wss:' : 'ws:'}//${host}/ws`,
      apiOrigin: origin,
      handlers: store.handlers,
      token,
      storage: window.localStorage,
    });
    const wake = () => feed.wake();
    const onVisible = () => {
      if (document.visibilityState === 'visible') feed.wake();
    };
    window.addEventListener('online', wake);
    document.addEventListener('visibilitychange', onVisible);
    feed.start();
    return () => {
      window.removeEventListener('online', wake);
      document.removeEventListener('visibilitychange', onVisible);
      feed.stop();
    };
  }, [matchId, store, token]);

  return store;
}

/** Subscribes to one slice of the match view; re-renders only when that slice changes. */
export function useMatchView<T>(store: MatchStore, select: (v: MatchView) => T): T {
  return useSyncExternalStore(
    store.subscribe,
    () => select(store.getSnapshot()),
    () => select(store.getSnapshot()),
  );
}
