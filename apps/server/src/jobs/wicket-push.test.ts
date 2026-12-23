// The wicket push job (FEATURES F17) with a fake push service: one send per subscription, gone
// endpoints deleted, failures recorded and never thrown into the simulator.
import type { WireBall } from '@krikbuzz/shared';
import { pino } from 'pino';
import { describe, expect, it, vi } from 'vitest';
import type { StoredSubscription } from '../modules/push/repo.js';
import { createWicketPush, wicketPayload, type PushSender } from './wicket-push.js';

const logger = pino({ level: 'silent' });

function ball(over: Partial<WireBall> = {}): WireBall {
  return {
    type: 'ball',
    seq: 42,
    matchId: 'demo',
    game: 3,
    innings: 1,
    over: 16,
    ball: 3,
    display: '16.3',
    batter: { id: 'p1', name: 'Arjun Rao' },
    bowler: { id: 'p9', name: 'Kabir Sen' },
    runsBat: 0,
    extras: { type: 'none', runs: 0 },
    isLegal: true,
    wicket: {
      kind: 'caught',
      playerOut: { id: 'p1', name: 'Arjun Rao' },
      fielder: { id: 'p7', name: 'Dev Mehta' },
    },
    score: { runs: 141, wickets: 4, overs: '16.3', runRate: 8.55, target: null },
    commentary: null,
    ...over,
  } as WireBall;
}

const subs = (n: number): StoredSubscription[] =>
  Array.from({ length: n }, (_, i) => ({
    id: `s${i}`,
    endpoint: `https://push.example.com/${i}`,
    p256dh: `k${i}`,
    auth: `a${i}`,
  }));

function setup(list: StoredSubscription[], send: PushSender, timeoutMs?: number) {
  const repo = {
    all: vi.fn(async () => list),
    removeIds: vi.fn(async (_ids: string[]) => undefined),
    markFailed: vi.fn(async (_ids: string[]) => undefined),
  };
  const job = createWicketPush({
    repo,
    send,
    logger,
    url: '/match/demo',
    ...(timeoutMs === undefined ? {} : { timeoutMs }),
  });
  return { repo, job };
}

describe('wicket push text', () => {
  it('is a template of the ball: dismissal, score and overs', () => {
    expect(wicketPayload(ball(), '/match/demo')).toEqual({
      title: 'Wicket',
      body: 'Arjun Rao c Mehta b Sen · 141/4 (16.3 ov)',
      url: '/match/demo',
      tag: 'wicket',
    });
  });

  it('has nothing to say for a ball without a wicket', () => {
    expect(wicketPayload(ball({ wicket: null }), '/match/demo')).toBeNull();
  });
});

describe('wicket push job', () => {
  it('sends one push per subscription with a 60 s TTL and the payload', async () => {
    const send = vi.fn<PushSender>(async () => ({}));
    const { job, repo } = setup(subs(45), send);
    job.enqueue(ball());
    await job.idle();
    expect(send).toHaveBeenCalledTimes(45);
    const [sub, payload, opts] = send.mock.calls[0]!;
    expect(sub).toEqual({
      endpoint: 'https://push.example.com/0',
      keys: { p256dh: 'k0', auth: 'a0' },
    });
    expect(JSON.parse(payload)).toMatchObject({
      title: 'Wicket',
      tag: 'wicket',
      url: '/match/demo',
    });
    expect(opts).toEqual({ TTL: 60, timeout: 5_000 });
    expect(new Set(send.mock.calls.map((c) => c[0].endpoint)).size).toBe(45);
    expect(repo.removeIds).toHaveBeenCalledWith([]);
  });

  it('ignores balls without a wicket', async () => {
    const send = vi.fn<PushSender>(async () => ({}));
    const { job, repo } = setup(subs(3), send);
    job.enqueue(ball({ wicket: null }));
    await job.idle();
    expect(repo.all).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it('deletes endpoints the push service says are gone (404, 410) and marks other failures', async () => {
    const send = vi.fn<PushSender>(async (sub) => {
      const status = { '0': 410, '1': 404, '2': 500 }[sub.endpoint.at(-1)!];
      if (status) throw Object.assign(new Error('push failed'), { statusCode: status });
      return {};
    });
    const { job, repo } = setup(subs(4), send);
    job.enqueue(ball());
    await job.idle();
    expect(repo.removeIds.mock.calls[0]![0].sort()).toEqual(['s0', 's1']);
    expect(repo.markFailed).toHaveBeenCalledWith(['s2']);
  });

  it('gives up on a push service that never answers, after the timeout', async () => {
    const send = vi.fn<PushSender>(() => new Promise(() => undefined));
    const { job, repo } = setup(subs(2), send, 50);
    job.enqueue(ball());
    await job.idle();
    expect(repo.markFailed.mock.calls[0]![0].sort()).toEqual(['s0', 's1']);
  });

  it('never throws into the caller, and the next wicket still goes out', async () => {
    const send = vi.fn<PushSender>(async () => ({}));
    const { job, repo } = setup(subs(1), send);
    repo.all.mockRejectedValueOnce(new Error('database down'));
    expect(() => job.enqueue(ball())).not.toThrow();
    await expect(job.idle()).resolves.toBeUndefined();
    job.enqueue(ball({ seq: 43 }));
    await job.idle();
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('sends at most 20 at once', async () => {
    let inFlight = 0;
    let peak = 0;
    const send = vi.fn<PushSender>(async () => {
      peak = Math.max(peak, ++inFlight);
      await new Promise((r) => setTimeout(r, 5));
      inFlight--;
      return {};
    });
    const { job } = setup(subs(60), send);
    job.enqueue(ball());
    await job.idle();
    expect(send).toHaveBeenCalledTimes(60);
    expect(peak).toBe(20);
  });
});
