// The browser's match feed (ARCHITECTURE §7.6): one WebSocket with a small state machine,
// connecting → replaying → live → reconnecting → offline. It never hands the app a ball twice or
// out of order: balls at or below `lastSeq` are dropped, a jump past `lastSeq + 1` is filled from
// `GET /balls` first, and events wait until the ball they follow has been applied.
import {
  WS_CLOSE,
  type BallMessage,
  type ChatEventMessage,
  type MatchMessage,
  type PredictionResultMessage,
  type ServerMessage,
  type SnapshotMessage,
} from '@krikbuzz/shared';

export type ConnectionStatus = 'connecting' | 'replaying' | 'live' | 'reconnecting' | 'offline';

/** A match event other than a ball (over end, state, innings end …), or this fan's own result. */
export type MatchEvent = Exclude<MatchMessage, BallMessage> | PredictionResultMessage;

/** The ball an event belongs after: commentary carries its ball's `seq`, the rest `atSeq`. */
export const eventSeq = (e: MatchEvent): number => (e.type === 'commentary' ? e.seq : e.atSeq);

export interface FeedHandlers {
  onSnapshot(snapshot: SnapshotMessage): void;
  /** Called once per ball, in seq order, with no gaps. */
  onBall(ball: BallMessage): void;
  onEvent(event: MatchEvent): void;
  /** Chat is not tied to a ball, so it is handed over at once (the chat tab arrives in 4.1). */
  onChat?(message: ChatEventMessage): void;
  /** `caughtUp` is set when a reconnect replayed balls: how many arrived. */
  onStatus(status: ConnectionStatus, caughtUp?: number): void;
}

/** The slice of WebSocket the client uses, so tests can pass a fake. */
export interface SocketLike {
  readonly readyState: number;
  onopen: ((ev: unknown) => void) | null;
  onmessage: ((ev: { data: unknown }) => void) | null;
  onclose: ((ev: { code: number }) => void) | null;
  onerror: ((ev: unknown) => void) | null;
  close(code?: number, reason?: string): void;
}

export interface FeedOptions {
  matchId: string;
  /** e.g. `wss://krikbuzz.up.railway.app/ws`. */
  wsUrl: string;
  /** Origin for REST gap fills, e.g. `https://krikbuzz.up.railway.app`. */
  apiOrigin: string;
  handlers: FeedHandlers;
  /** The fan's JWT, for their own `prediction_result` messages (API §5.1). */
  token?: string | null;
  createSocket?: (url: string) => SocketLike;
  fetch?: typeof fetch;
  storage?: Pick<Storage, 'getItem' | 'setItem'> | null;
  isOnline?: () => boolean;
  random?: () => number;
}

const BACKOFF_START_MS = 500;
const BACKOFF_MAX_MS = 10_000;
/** No ball arrives this soon after the last replayed one, so a quiet gap means replay is over. */
const REPLAY_QUIET_MS = 300;
/** Balls come every 1–3 s; a socket silent this long is presumed dead and replaced. */
const STALE_MS = 30_000;
const GAP_FILL_PAGE = 500;

export const storageKey = (matchId: string) => `krikbuzz:lastSeq:${matchId}`;

/** Exponential backoff 0.5 s → 10 s with ±50% jitter (ARCHITECTURE §7.6). */
export function backoffDelay(attempt: number, random: () => number = Math.random): number {
  const base = Math.min(BACKOFF_MAX_MS, BACKOFF_START_MS * 2 ** attempt);
  return Math.round(base * (0.5 + random()));
}

export class MatchFeed {
  /** Highest ball seq handed to the app. */
  lastSeq = 0;
  status: ConnectionStatus = 'connecting';

  private readonly o: Required<Omit<FeedOptions, 'storage' | 'token'>> & {
    storage: FeedOptions['storage'];
    token: string | null;
  };
  private socket: SocketLike | null = null;
  private stopped = false;
  private hasSnapshot = false;
  private attempt = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | undefined;
  private quietTimer: ReturnType<typeof setTimeout> | undefined;
  private staleTimer: ReturnType<typeof setTimeout> | undefined;
  /** Balls that arrived ahead of `lastSeq + 1`, waiting for a gap fill. */
  private pending = new Map<number, BallMessage>();
  /** Events whose ball hasn't been applied yet. */
  private held: MatchEvent[] = [];
  private filling = false;
  private replayed = 0;

  constructor(options: FeedOptions) {
    this.o = {
      createSocket: (url) => new WebSocket(url) as unknown as SocketLike,
      fetch: (...args) => globalThis.fetch(...args),
      isOnline: () => (typeof navigator === 'undefined' ? true : navigator.onLine),
      random: Math.random,
      ...options,
      storage: options.storage ?? null,
      token: options.token ?? null,
    };
  }

  start(): void {
    this.stopped = false;
    this.connect();
  }

  stop(): void {
    this.stopped = true;
    this.clearTimers();
    const s = this.socket;
    this.socket = null;
    s?.close(1000, 'leaving');
  }

  /** Back online or tab visible again: reconnect now instead of waiting out the backoff. */
  wake(): void {
    if (this.stopped || this.socket) return;
    clearTimeout(this.reconnectTimer);
    this.connect();
  }

  private setStatus(status: ConnectionStatus, caughtUp?: number): void {
    this.status = status;
    this.o.handlers.onStatus(status, caughtUp);
  }

  private connect(): void {
    const qs = new URLSearchParams({ matchId: this.o.matchId });
    if (this.o.token) qs.set('token', this.o.token);
    // The first connection asks for a snapshot; every reconnect resumes from what we have.
    if (this.hasSnapshot) qs.set('since', String(this.lastSeq));
    const socket = this.o.createSocket(`${this.o.wsUrl}?${qs}`);
    this.socket = socket;
    if (this.hasSnapshot) this.setStatus('replaying');
    this.replayed = 0;

    socket.onopen = () => {
      this.touch(socket);
      if (this.hasSnapshot) this.armQuiet();
    };
    socket.onmessage = (ev) => {
      if (this.socket !== socket) return;
      this.touch(socket);
      let msg: ServerMessage;
      try {
        msg = JSON.parse(String(ev.data)) as ServerMessage;
      } catch {
        return;
      }
      this.handle(msg);
    };
    socket.onclose = (ev) => {
      if (this.socket !== socket) return;
      this.socket = null;
      clearTimeout(this.quietTimer);
      clearTimeout(this.staleTimer);
      if (this.stopped) return;
      // Bad parameters or an unknown match won't fix themselves: stop instead of retrying.
      if (ev.code === WS_CLOSE.BAD_REQUEST || ev.code === WS_CLOSE.MATCH_NOT_FOUND) {
        this.stopped = true;
        this.setStatus('offline');
        return;
      }
      this.setStatus(this.o.isOnline() ? 'reconnecting' : 'offline');
      this.reconnectTimer = setTimeout(
        () => this.connect(),
        backoffDelay(this.attempt++, this.o.random),
      );
    };
    socket.onerror = () => undefined; // a close event follows
  }

  private handle(msg: ServerMessage): void {
    switch (msg.type) {
      case 'snapshot':
        this.applySnapshot(msg);
        return;
      case 'ball':
        if (this.status === 'replaying') {
          this.replayed++;
          this.armQuiet();
        }
        this.receiveBall(msg);
        return;
      case 'pong':
        return;
      case 'chat':
      case 'chat_removed':
        this.o.handlers.onChat?.(msg);
        return;
      default:
        if (eventSeq(msg) > this.lastSeq) this.held.push(msg);
        else this.o.handlers.onEvent(msg);
    }
  }

  private applySnapshot(snapshot: SnapshotMessage): void {
    this.hasSnapshot = true;
    this.pending.clear();
    this.held = [];
    this.setLastSeq(snapshot.lastSeq);
    this.o.handlers.onSnapshot(snapshot);
    this.goLive();
  }

  private receiveBall(ball: BallMessage): void {
    if (ball.seq <= this.lastSeq) return; // already have it
    this.pending.set(ball.seq, ball);
    this.drain();
    if (this.pending.size > 0) void this.fillGap();
  }

  /** Applies pending balls while they continue the sequence, then any events they release. */
  private drain(): void {
    let next = this.pending.get(this.lastSeq + 1);
    while (next) {
      this.pending.delete(next.seq);
      this.setLastSeq(next.seq);
      this.o.handlers.onBall(next);
      next = this.pending.get(this.lastSeq + 1);
    }
    for (const seq of this.pending.keys()) if (seq <= this.lastSeq) this.pending.delete(seq);
    if (this.held.length > 0) {
      const ready = this.held.filter((e) => eventSeq(e) <= this.lastSeq);
      this.held = this.held.filter((e) => eventSeq(e) > this.lastSeq);
      for (const e of ready) this.o.handlers.onEvent(e);
    }
  }

  /** Fetches the balls between `lastSeq` and the first pending one over REST. */
  private async fillGap(): Promise<void> {
    if (this.filling) return;
    this.filling = true;
    try {
      while (this.pending.size > 0 && !this.stopped) {
        const target = Math.min(...this.pending.keys()) - 1;
        if (target <= this.lastSeq) {
          this.drain();
          continue;
        }
        const url = `${this.o.apiOrigin}/api/matches/${encodeURIComponent(this.o.matchId)}/balls?since=${this.lastSeq}&limit=${Math.min(GAP_FILL_PAGE, target - this.lastSeq)}`;
        const res = await this.o.fetch(url);
        if (!res.ok) throw new Error(`gap fill ${res.status}`);
        const page = (await res.json()) as { balls: BallMessage[] };
        if (page.balls.length === 0) throw new Error('gap fill returned nothing');
        for (const b of page.balls) if (b.seq > this.lastSeq) this.pending.set(b.seq, b);
        this.drain();
      }
    } catch {
      // Let the replay path do it: reconnecting resumes from lastSeq.
      this.socket?.close(4000, 'gap fill failed');
    } finally {
      this.filling = false;
    }
  }

  private armQuiet(): void {
    clearTimeout(this.quietTimer);
    this.quietTimer = setTimeout(() => {
      if (this.status === 'replaying') this.goLive(this.replayed);
    }, REPLAY_QUIET_MS);
  }

  private goLive(caughtUp?: number): void {
    this.attempt = 0;
    this.setStatus('live', caughtUp && caughtUp > 0 ? caughtUp : undefined);
  }

  private touch(socket: SocketLike): void {
    clearTimeout(this.staleTimer);
    this.staleTimer = setTimeout(() => {
      if (this.socket === socket) socket.close(4000, 'stale');
    }, STALE_MS);
  }

  private setLastSeq(seq: number): void {
    this.lastSeq = seq;
    try {
      this.o.storage?.setItem(storageKey(this.o.matchId), String(seq));
    } catch {
      // Storage full or blocked: memory is enough.
    }
  }

  private clearTimers(): void {
    clearTimeout(this.reconnectTimer);
    clearTimeout(this.quietTimer);
    clearTimeout(this.staleTimer);
  }
}
