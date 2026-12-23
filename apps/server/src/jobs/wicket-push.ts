// Wicket push (PRD bonus, API §4.10, FEATURES F17): on the leader, after a wicket ball is
// committed and published, every subscribed browser gets one notification. The text is a template
// of the ball's facts (no model call: it must be instant). Never blocks the feed: jobs run in the
// background one wicket at a time, each send has a 5 s timeout, and failures are logged, not thrown.
import { howOut, type WicketPushPayload, type WireBall } from '@krikbuzz/shared';
import type { Logger } from 'pino';
import type { PushRepo, StoredSubscription } from '../modules/push/repo.js';

/** Sends one push; rejects with an error carrying the push service's `statusCode` when it has one. */
export type PushSender = (
  sub: { endpoint: string; keys: { p256dh: string; auth: string } },
  payload: string,
  opts: { TTL: number; timeout: number },
) => Promise<unknown>;

/** "Arjun Rao c Mehta b Sen · 141/4 (16.3 ov)". */
export function wicketPayload(ball: WireBall, url: string): WicketPushPayload | null {
  const w = ball.wicket;
  if (!w) return null;
  const how = howOut(w.kind, ball.bowler.name, w.fielder?.name ?? null);
  const s = ball.score;
  return {
    title: 'Wicket',
    body: `${w.playerOut.name} ${how} · ${s.runs}/${s.wickets} (${s.overs} ov)`,
    url,
    tag: 'wicket',
  };
}

export function createWicketPush(deps: {
  repo: Pick<PushRepo, 'all' | 'removeIds' | 'markFailed'>;
  send: PushSender;
  logger: Logger;
  /** The page a tap opens, e.g. `/match/demo`. */
  url: string;
  concurrency?: number;
  timeoutMs?: number;
}) {
  const concurrency = deps.concurrency ?? 20;
  const timeoutMs = deps.timeoutMs ?? 5_000;
  let chain: Promise<void> = Promise.resolve();

  async function sendOne(
    sub: StoredSubscription,
    payload: string,
  ): Promise<'ok' | 'gone' | 'failed'> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        deps.send(
          { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
          payload,
          { TTL: 60, timeout: timeoutMs },
        ),
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error('push timed out')), timeoutMs);
        }),
      ]);
      return 'ok';
    } catch (err) {
      const status = (err as { statusCode?: unknown }).statusCode;
      return status === 404 || status === 410 ? 'gone' : 'failed';
    } finally {
      clearTimeout(timer);
    }
  }

  async function run(ball: WireBall): Promise<void> {
    const payload = wicketPayload(ball, deps.url);
    if (!payload) return;
    const started = Date.now();
    const subs = await deps.repo.all();
    if (subs.length === 0) return;
    const text = JSON.stringify(payload);
    const gone: string[] = [];
    const failed: string[] = [];
    let next = 0;
    const worker = async () => {
      while (next < subs.length) {
        const sub = subs[next++]!;
        const result = await sendOne(sub, text);
        if (result === 'gone') gone.push(sub.id);
        else if (result === 'failed') failed.push(sub.id);
      }
    };
    await Promise.all(Array.from({ length: Math.min(concurrency, subs.length) }, worker));
    await deps.repo.removeIds(gone);
    await deps.repo.markFailed(failed);
    deps.logger.info(
      {
        seq: ball.seq,
        sent: subs.length - gone.length - failed.length,
        removed: gone.length,
        failed: failed.length,
        ms: Date.now() - started,
      },
      'wicket push',
    );
  }

  return {
    /** Queues the pushes for a ball; balls without a wicket are ignored. */
    enqueue(ball: WireBall): void {
      if (!ball.wicket) return;
      chain = chain
        .then(() => run(ball))
        .catch((err: unknown) => deps.logger.error({ err, seq: ball.seq }, 'wicket push failed'));
    },
    /** Resolves when every queued wicket has been sent. */
    idle(): Promise<void> {
      return chain;
    },
  };
}

export type WicketPush = ReturnType<typeof createWicketPush>;
