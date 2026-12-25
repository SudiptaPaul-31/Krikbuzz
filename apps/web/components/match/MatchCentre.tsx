'use client';
// The match centre (DESIGN.md Layout): a sticky scoreboard header and tab bar over one tab panel,
// all fed by one WebSocket. On screens 1024px and wider chat leaves the tabs for a right rail.
import { useEffect, useMemo, useRef, useState } from 'react';
import { loadScorecard, saveScorecard } from '@/lib/offline-store';
import { useGameBalls, type GameBalls } from '@/lib/use-game-balls';
import { useMatchFeed, useMatchView } from '@/lib/use-match-feed';
import { useMedia } from '@/lib/use-media';
import { useSession } from '@/lib/session';
import {
  currentOver,
  currentScore,
  MAX_BALLS,
  type MatchStore,
  type MatchView,
} from '@/stores/match-store';
import { Announcer } from './Announcer';
import { AskPanel } from './AskPanel';
import { ChatPanel } from './ChatPanel';
import { LivePanel } from './LivePanel';
import { PredictPanel } from './PredictPanel';
import { ResultToast } from './ResultToast';
import { ScoreHeader } from './ScoreHeader';
import { ScorecardPanel } from './ScorecardPanel';
import { panelId, tabId, TABS, Tabs, type TabId } from './Tabs';

const selectState = (v: MatchView) => v.state;
const selectBalls = (v: MatchView) => v.balls;
const selectConnection = (v: MatchView) => v.connection;
const selectChatCount = (v: MatchView) => v.chat.length;
const selectEvents = (v: MatchView) => v.events;

/**
 * Saves the scorecard on the device for offline use (FEATURES F16): once this game's balls have
 * loaded, then at every over end and innings end.
 */
function useOfflineSave(matchId: string, store: MatchStore, game: GameBalls): void {
  const { balls } = game;
  const events = useMatchView(store, selectEvents);
  const last = events.findLast((e) => e.type === 'over_end' || e.type === 'innings_end');
  const savedAt = useRef<string | null>(null);
  const loaded = balls !== null;
  useEffect(() => {
    const state = store.getSnapshot().state;
    // A failed history request leaves only the live tail: never let it replace a full card.
    if (!loaded || !balls || !state || game.failed) return;
    const key = last ? `${last.type}:${last.atSeq}` : 'loaded';
    if (savedAt.current === key) return;
    savedAt.current = key;
    void saveScorecard({ matchId, state, balls, savedAt: Date.now() });
    // Only when a new over or innings ends (or the balls first load), not on every ball.
  }, [matchId, loaded, last?.type, last?.atSeq]);
}

/**
 * Opened offline with nothing from the server yet: show the card saved on the device (header,
 * feed and scorecard). The first snapshot after reconnecting replaces it.
 */
function useOfflineSeed(matchId: string, store: MatchStore, offlineEmpty: boolean): void {
  useEffect(() => {
    if (!offlineEmpty) return;
    let live = true;
    void loadScorecard(matchId).then((c) => {
      if (!live || !c || store.getSnapshot().state) return;
      store.handlers.onSnapshot({
        type: 'snapshot',
        matchId,
        state: c.state,
        recentBalls: c.balls.slice(-MAX_BALLS),
        lastSeq: c.state.lastSeq,
      });
    });
    return () => {
      live = false;
    };
  }, [matchId, store, offlineEmpty]);
}

/** Scroll past this to collapse the header, back above COLLAPSE_EXIT to expand it again. */
const COLLAPSE_AT = 80;
const COLLAPSE_EXIT = 24;

function useCollapsed(): boolean {
  const [collapsed, setCollapsed] = useState(false);
  useEffect(() => {
    const onScroll = () =>
      setCollapsed((c) => (c ? window.scrollY > COLLAPSE_EXIT : window.scrollY > COLLAPSE_AT));
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);
  return collapsed;
}

export function MatchCentre({ matchId }: { matchId: string }) {
  const session = useSession();
  const store = useMatchFeed(matchId, session?.token ?? null);
  const state = useMatchView(store, selectState);
  const balls = useMatchView(store, selectBalls);
  const connection = useMatchView(store, selectConnection);
  const chatCount = useMatchView(store, selectChatCount);
  const [tab, setTab] = useState<TabId>('live');
  // The game's ball history waits for the Scorecard tab or 5 s after load, off the first paint.
  const [historyDue, setHistoryDue] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setHistoryDue(true), 5_000);
    return () => clearTimeout(t);
  }, []);
  const game = useGameBalls(matchId, store, historyDue || tab === 'scorecard');
  useOfflineSave(matchId, store, game);
  useOfflineSeed(matchId, store, state === null && connection.status === 'offline');
  const wide = useMedia('(min-width: 1024px)');
  const collapsed = useCollapsed();

  const tabs = wide ? TABS.filter((t) => t !== 'chat') : TABS;
  const active = wide && tab === 'chat' ? 'live' : tab;

  // Unread chat: messages that arrived while the chat was out of sight.
  const chatVisible = wide || active === 'chat';
  const [seenChat, setSeenChat] = useState(0);
  useEffect(() => {
    if (chatVisible) setSeenChat(chatCount);
  }, [chatVisible, chatCount]);

  const score = currentScore({ balls, state });
  const over = useMemo(() => currentOver({ balls }), [balls]);

  const changeTab = (t: TabId) => {
    setTab(t);
    if (window.scrollY > COLLAPSE_AT) window.scrollTo({ top: COLLAPSE_AT + 1 });
  };

  const chat = <ChatPanel matchId={matchId} store={store} session={session} />;

  return (
    <div className="mx-auto flex w-full justify-center gap-6 lg:max-w-[944px]">
      <div className="flex min-h-dvh w-full max-w-[560px] flex-col pb-[env(safe-area-inset-bottom)]">
        <div className="sticky top-0 z-20 bg-surface">
          <ScoreHeader
            state={state}
            score={score}
            over={over}
            recent={balls.slice(-6)}
            connection={connection}
            collapsed={collapsed}
          />
          <Tabs
            active={active}
            onChange={changeTab}
            tabs={tabs}
            unreadChat={chatVisible ? 0 : chatCount - seenChat}
          />
        </div>
        <main id="main" className="flex flex-1 flex-col">
          <h1 className="sr-only">Live match</h1>
          <Announcer store={store} />
          {session ? <ResultToast store={store} /> : null}
          <div
            id={panelId(active)}
            role="tabpanel"
            aria-labelledby={tabId(active)}
            className="flex flex-1 flex-col"
          >
            <div key={active} className="animate-tab-in flex flex-1 flex-col">
              {active === 'live' ? <LivePanel store={store} game={game} /> : null}
              {active === 'scorecard' ? (
                <ScorecardPanel matchId={matchId} store={store} game={game} />
              ) : null}
              {active === 'predict' ? (
                <PredictPanel matchId={matchId} store={store} session={session} />
              ) : null}
              {active === 'chat' ? chat : null}
              {active === 'ask' ? (
                <AskPanel matchId={matchId} store={store} session={session} />
              ) : null}
            </div>
          </div>
        </main>
      </div>
      {wide ? (
        <aside
          aria-label="Chat"
          className="sticky top-0 flex h-dvh w-[360px] shrink-0 flex-col border-x border-hairline"
        >
          {chat}
        </aside>
      ) : null}
    </div>
  );
}
