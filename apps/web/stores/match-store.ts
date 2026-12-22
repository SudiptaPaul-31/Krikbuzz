// The match page's state (ARCHITECTURE §14.2): what the feed has delivered, kept immutable so
// React can subscribe to narrow slices with useSyncExternalStore. No cricket rule lives here:
// the score comes from the latest ball, batter and bowler figures from the server's `state`.
import type {
  BallMessage,
  ChatEventMessage,
  ChatWireMessage,
  GameStartMessage,
  InningsEndMessage,
  InningsSummaryMessage,
  LeaderboardEntry,
  MatchState,
  OverEndMessage,
  PredictionResultMessage,
  PredictionWindowMessage,
  Score,
  SnapshotMessage,
} from '@krikbuzz/shared';
import type { ConnectionStatus, FeedHandlers, MatchEvent } from '@/lib/ws-client';

/** Balls kept in memory: enough for the feed and the current over. */
export const MAX_BALLS = 300;
/** How long "Caught up N balls" shows before the pill returns to Live (DESIGN.md). */
export const CAUGHT_UP_MS = 3_000;
/** Chat messages kept in memory. */
export const MAX_CHAT = 200;

export type FeedEvent =
  OverEndMessage | InningsEndMessage | InningsSummaryMessage | GameStartMessage;

/** A chat row: visible, or collapsed after moderation removed it. */
export type ChatRow = ChatWireMessage & { removed?: boolean };

export interface MatchView {
  connection: { status: ConnectionStatus; caughtUp: number | null };
  /** Latest live state from the server; null until the snapshot arrives. */
  state: MatchState | null;
  /** Ascending by seq, newest last, at most MAX_BALLS. */
  balls: readonly BallMessage[];
  /** Over ends, innings ends, summaries and game starts, ascending by atSeq. */
  events: readonly FeedEvent[];
  /** The newest prediction window message (open or locked). */
  window: PredictionWindowMessage | null;
  /** This fan's settled predictions, newest last. */
  results: readonly PredictionResultMessage[];
  /** Top 20 of the all-games board, from the latest `leaderboard` message. */
  leaderboard: readonly LeaderboardEntry[] | null;
  /** Chat that arrived live, oldest first, at most MAX_CHAT. */
  chat: readonly ChatRow[];
  /** Ids removed by moderation (also applies to rows loaded over REST later). */
  removed: ReadonlySet<string>;
}

const initial: MatchView = {
  connection: { status: 'connecting', caughtUp: null },
  state: null,
  balls: [],
  events: [],
  window: null,
  results: [],
  leaderboard: null,
  chat: [],
  removed: new Set(),
};

export function createMatchStore(opts: { setTimeout?: typeof setTimeout } = {}) {
  const later = opts.setTimeout ?? setTimeout;
  let view = initial;
  const listeners = new Set<() => void>();
  let caughtUpTimer: ReturnType<typeof setTimeout> | undefined;

  const set = (next: Partial<MatchView>) => {
    view = { ...view, ...next };
    for (const l of listeners) l();
  };

  const handlers: FeedHandlers = {
    onSnapshot(s: SnapshotMessage) {
      set({ state: s.state, balls: s.recentBalls.slice(-MAX_BALLS), events: [] });
    },
    onBall(ball) {
      const balls = view.balls.length >= MAX_BALLS ? view.balls.slice(1) : view.balls.slice();
      balls.push(ball);
      set({ balls });
    },
    onEvent(e: MatchEvent) {
      if (e.type === 'commentary') {
        // The line arrives after its ball (API §5.3): fill that row once, if it is still shown.
        const at = view.balls.findIndex((b) => b.seq === e.seq);
        if (at >= 0 && view.balls[at]!.commentary === null) {
          const balls = view.balls.slice();
          balls[at] = { ...balls[at]!, commentary: e.text };
          set({ balls });
        }
        return;
      }
      if (e.type === 'state') {
        if (!view.state || e.state.lastSeq >= view.state.lastSeq) set({ state: e.state });
        return;
      }
      if (e.type === 'prediction_window') {
        set({ window: e });
        return;
      }
      if (e.type === 'prediction_result') {
        set({ results: [...view.results.slice(-19), e] });
        return;
      }
      if (e.type === 'leaderboard') {
        set({ leaderboard: e.leaderboard });
        return;
      }
      if (
        e.type === 'over_end' ||
        e.type === 'innings_end' ||
        e.type === 'innings_summary' ||
        e.type === 'game_start'
      ) {
        const oldest = view.balls[0]?.seq ?? 0;
        set({ events: [...view.events.filter((x) => x.atSeq >= oldest), e] });
      }
    },
    onChat(m: ChatEventMessage) {
      if (m.type === 'chat_removed') {
        const removed = new Set(view.removed).add(m.id);
        set({ removed, chat: view.chat.map((c) => (c.id === m.id ? { ...c, removed: true } : c)) });
        return;
      }
      if (view.chat.some((c) => c.id === m.id)) return;
      const chat = view.chat.length >= MAX_CHAT ? view.chat.slice(1) : view.chat.slice();
      chat.push({ ...m, removed: view.removed.has(m.id) });
      set({ chat });
    },
    onStatus(status, caughtUp) {
      clearTimeout(caughtUpTimer);
      set({ connection: { status, caughtUp: caughtUp ?? null } });
      if (caughtUp) {
        caughtUpTimer = later(() => {
          if (view.connection.status === 'live') {
            set({ connection: { status: 'live', caughtUp: null } });
          }
        }, CAUGHT_UP_MS);
      }
    },
  };

  return {
    handlers,
    getSnapshot: () => view,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

export type MatchStore = ReturnType<typeof createMatchStore>;

/** The newest ball, or null before any. */
export const latestBall = (v: Pick<MatchView, 'balls'>): BallMessage | null =>
  v.balls.at(-1) ?? null;

/** The scoreboard now: the latest ball's score if it is newer than the state, else the state's. */
export function currentScore(v: Pick<MatchView, 'balls' | 'state'>): Score | null {
  const ball = latestBall(v);
  if (ball && (!v.state || ball.seq > v.state.lastSeq)) return ball.score;
  return v.state?.score ?? null;
}

/** Deliveries of the over in progress (or just finished), oldest first. */
export function currentOver(v: Pick<MatchView, 'balls'>): BallMessage[] {
  const last = latestBall(v);
  if (!last) return [];
  return v.balls.filter(
    (b) => b.game === last.game && b.innings === last.innings && b.over === last.over,
  );
}

export type FeedItem = { kind: 'ball'; ball: BallMessage } | { kind: 'event'; event: FeedEvent };

/** Newest first; an event sits above the ball it follows. */
export function feedItems(v: Pick<MatchView, 'balls' | 'events'>, limit = 60): FeedItem[] {
  const items: FeedItem[] = [];
  let e = v.events.length - 1;
  for (let i = v.balls.length - 1; i >= 0 && items.length < limit; i--) {
    const ball = v.balls[i]!;
    while (e >= 0 && v.events[e]!.atSeq >= ball.seq)
      items.push({ kind: 'event', event: v.events[e--]! });
    items.push({ kind: 'ball', ball });
  }
  return items.slice(0, limit);
}
