import { describe, expect, it, vi } from 'vitest';
import { ball, matchState } from '@/lib/fixtures';
import {
  CAUGHT_UP_MS,
  createMatchStore,
  currentOver,
  currentScore,
  feedItems,
  MAX_BALLS,
} from './match-store';

const snapshot = (lastSeq: number, recent = [ball(lastSeq)]) => ({
  type: 'snapshot' as const,
  matchId: 'demo',
  state: matchState(lastSeq),
  recentBalls: recent,
  lastSeq,
});

describe('match store', () => {
  it('snapshot then balls; the score follows the newest of state and ball', () => {
    const s = createMatchStore();
    s.handlers.onSnapshot(snapshot(5));
    expect(currentScore(s.getSnapshot())?.runs).toBe(5);
    s.handlers.onBall(ball(6));
    expect(currentScore(s.getSnapshot())?.runs).toBe(6);
  });

  it('a state older than the one held is ignored', () => {
    const s = createMatchStore();
    s.handlers.onSnapshot(snapshot(5));
    s.handlers.onEvent({ type: 'state', matchId: 'demo', state: matchState(7), atSeq: 7 });
    s.handlers.onEvent({ type: 'state', matchId: 'demo', state: matchState(6), atSeq: 6 });
    expect(s.getSnapshot().state?.lastSeq).toBe(7);
  });

  it('keeps at most MAX_BALLS and notifies subscribers once per change', () => {
    const s = createMatchStore();
    const listener = vi.fn();
    s.subscribe(listener);
    for (let seq = 1; seq <= MAX_BALLS + 5; seq++) s.handlers.onBall(ball(seq));
    expect(s.getSnapshot().balls).toHaveLength(MAX_BALLS);
    expect(s.getSnapshot().balls[0]!.seq).toBe(6);
    expect(listener).toHaveBeenCalledTimes(MAX_BALLS + 5);
  });

  it('current over: the deliveries of the newest ball’s over', () => {
    const s = createMatchStore();
    for (let seq = 1; seq <= 8; seq++) s.handlers.onBall(ball(seq, seq <= 6 ? 0 : 1));
    expect(currentOver(s.getSnapshot()).map((b) => b.seq)).toEqual([7, 8]);
  });

  it('feed: newest first, an over end above the ball it follows', () => {
    const s = createMatchStore();
    for (let seq = 1; seq <= 7; seq++) s.handlers.onBall(ball(seq, seq <= 6 ? 0 : 1));
    s.handlers.onEvent({
      type: 'over_end',
      matchId: 'demo',
      game: 1,
      innings: 1,
      over: 0,
      runs: 6,
      wickets: 0,
      bucket: '6-10',
      score: ball(6).score,
      atSeq: 6,
    });
    const order = feedItems(s.getSnapshot()).map((i) =>
      i.kind === 'ball' ? i.ball.seq : i.event.type,
    );
    expect(order.slice(0, 4)).toEqual([7, 'over_end', 6, 5]);
  });

  it('"caught up N" shows for 3 s, then the pill is back to live', () => {
    vi.useFakeTimers();
    const s = createMatchStore();
    s.handlers.onStatus('live', 14);
    expect(s.getSnapshot().connection).toEqual({ status: 'live', caughtUp: 14 });
    vi.advanceTimersByTime(CAUGHT_UP_MS);
    expect(s.getSnapshot().connection).toEqual({ status: 'live', caughtUp: null });
    vi.useRealTimers();
  });

  it('commentary fills its ball row once; a later line for it, or for a gone ball, is ignored', () => {
    const s = createMatchStore();
    s.handlers.onSnapshot(snapshot(5));
    s.handlers.onBall(ball(6));
    s.handlers.onEvent({
      type: 'commentary',
      matchId: 'demo',
      seq: 6,
      text: 'Four!',
      source: 'llm',
    });
    s.handlers.onEvent({
      type: 'commentary',
      matchId: 'demo',
      seq: 6,
      text: 'Again',
      source: 'template',
    });
    s.handlers.onEvent({
      type: 'commentary',
      matchId: 'demo',
      seq: 999,
      text: 'Nope',
      source: 'llm',
    });
    const row = s.getSnapshot().balls.find((b) => b.seq === 6);
    expect(row?.commentary).toBe('Four!');
  });
});

describe('match store: predictions, leaderboard and chat', () => {
  const chat = (id: string) => ({
    type: 'chat' as const,
    matchId: 'demo',
    id,
    user: { name: 'Asha' },
    text: `hello ${id}`,
    ts: 1,
  });

  it('keeps the newest window, results and leaderboard', () => {
    const s = createMatchStore();
    s.handlers.onSnapshot(snapshot(5));
    const base = { matchId: 'demo', game: 1, innings: 1 as const, atSeq: 5 };
    s.handlers.onEvent({ type: 'prediction_window', ...base, over: 2, status: 'open' });
    s.handlers.onEvent({
      type: 'prediction_result',
      ...base,
      over: 1,
      bucket: '6-10',
      status: 'scored',
      points: 10,
      actualRuns: 7,
      actualBucket: '6-10',
    });
    s.handlers.onEvent({
      type: 'leaderboard',
      matchId: 'demo',
      scope: 'all',
      atSeq: 5,
      leaderboard: [{ rank: 1, userId: 'u1', name: 'Asha', points: 10, exact: 1, near: 0 }],
    });
    const v = s.getSnapshot();
    expect(v.window?.over).toBe(2);
    expect(v.results.map((r) => r.points)).toEqual([10]);
    expect(v.leaderboard?.[0]?.name).toBe('Asha');
  });

  it('adds chat once and collapses a removed message, even one removed before it arrived', () => {
    const s = createMatchStore();
    s.handlers.onChat!(chat('a'));
    s.handlers.onChat!(chat('a'));
    s.handlers.onChat!({ type: 'chat_removed', matchId: 'demo', id: 'b' });
    s.handlers.onChat!(chat('b'));
    s.handlers.onChat!({ type: 'chat_removed', matchId: 'demo', id: 'a' });
    const v = s.getSnapshot();
    expect(v.chat.map((c) => [c.id, c.removed])).toEqual([
      ['a', true],
      ['b', true],
    ]);
  });

  it('summary cards join the feed in ball order', () => {
    const s = createMatchStore();
    s.handlers.onSnapshot(snapshot(5));
    s.handlers.onEvent({
      type: 'innings_summary',
      matchId: 'demo',
      game: 1,
      innings: 1,
      summary: 'A steady innings.',
      highlights: ['a', 'b', 'c'],
      atSeq: 5,
    });
    expect(feedItems(s.getSnapshot())[0]).toMatchObject({
      kind: 'event',
      event: { type: 'innings_summary' },
    });
  });
});
