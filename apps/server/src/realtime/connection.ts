// One fan's socket (ARCHITECTURE §7.2–7.3, FEATURES F5). While `replaying`, live messages wait in
// a buffer; the flush then sends only balls the replay didn't, so the feed has no gap and no
// duplicate. `lastSent` is the highest ball seq this socket has been sent.
import { SIZE_LIMITS, WS_CLOSE } from '@krikbuzz/shared';
import type { WebSocket } from 'ws';

export interface Outgoing {
  type: string;
  seq?: number;
}

export interface ConnectionOptions {
  matchId: string;
  userId: string | null;
  /** `types=ball`: only `ball` messages (and `pong`). */
  ballsOnly: boolean;
}

/** How long a socket closed for being slow may take to finish closing before it is cut. */
const CLOSE_GRACE_MS = 5_000;

export class Connection {
  state: 'replaying' | 'live' | 'closed' = 'replaying';
  lastSent = 0;
  /** Heartbeat: set by each pong, cleared by each ping round. */
  alive = true;
  private buffer: Array<{ msg: Outgoing; raw: string }> = [];

  constructor(
    readonly ws: WebSocket,
    readonly opts: ConnectionOptions,
  ) {}

  /** A method, not a field read: the state changes across awaits (the socket can close any time). */
  isClosed(): boolean {
    return this.state === 'closed';
  }

  /** A message for every fan of the match (fan-out). `raw` is stringified once for all of them. */
  deliver(msg: Outgoing, raw: string): void {
    if (this.state === 'closed') return;
    if (this.opts.ballsOnly && msg.type !== 'ball') return;
    if (this.state === 'replaying') {
      this.buffer.push({ msg, raw });
      if (this.buffer.length > SIZE_LIMITS.WS_REPLAY_BUFFER_MAX_MESSAGES) {
        this.close(WS_CLOSE.SLOW_CONSUMER, 'replay buffer full; reconnect with since');
      }
      return;
    }
    this.sendBall(msg, raw);
  }

  /** Sends a ball unless this socket already has it, and moves `lastSent`. */
  sendBall(msg: Outgoing, raw: string): void {
    if (msg.type === 'ball' && msg.seq !== undefined) {
      if (msg.seq <= this.lastSent) return;
      this.lastSent = msg.seq;
    }
    this.send(raw);
  }

  /** Sends now (replay pages, snapshot, pong). Closes with 4008 past 1 MB unsent. */
  send(raw: string): void {
    if (this.state === 'closed' || this.ws.readyState !== this.ws.OPEN) return;
    if (this.ws.bufferedAmount > SIZE_LIMITS.WS_BUFFERED_MAX_BYTES) {
      this.close(WS_CLOSE.SLOW_CONSUMER, 'too slow; reconnect with since');
      return;
    }
    this.ws.send(raw);
  }

  /** Ends replay: send what arrived meanwhile (balls only past `lastSent`), then go live. */
  flush(): void {
    if (this.state !== 'replaying') return;
    const pending = this.buffer;
    this.buffer = [];
    this.state = 'live';
    for (const { msg, raw } of pending) this.sendBall(msg, raw);
  }

  close(code: number, reason: string): void {
    if (this.state === 'closed') return;
    this.state = 'closed';
    this.buffer = [];
    this.ws.close(code, reason);
    // A stalled client may never read the close frame queued behind its backlog.
    setTimeout(() => this.ws.terminate(), CLOSE_GRACE_MS).unref();
  }
}
