'use client';
// The match centre (DESIGN.md Layout): a sticky scoreboard header and tab bar over one tab panel,
// all fed by one WebSocket. On screens 1024px and wider chat leaves the tabs for a right rail.
import { useEffect, useMemo, useState } from 'react';
import { useMatchFeed, useMatchView } from '@/lib/use-match-feed';
import { useMedia } from '@/lib/use-media';
import { useSession } from '@/lib/session';
import { currentOver, currentScore, type MatchView } from '@/stores/match-store';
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
  const wide = useMedia('(min-width: 1024px)');
  const collapsed = useCollapsed();

  const [tab, setTab] = useState<TabId>('live');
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
        <div className="sticky top-0 z-20">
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
            {active === 'live' ? <LivePanel store={store} /> : null}
            {active === 'scorecard' ? <ScorecardPanel matchId={matchId} store={store} /> : null}
            {active === 'predict' ? (
              <PredictPanel matchId={matchId} store={store} session={session} />
            ) : null}
            {active === 'chat' ? chat : null}
            {active === 'ask' ? (
              <AskPanel matchId={matchId} store={store} session={session} />
            ) : null}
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
