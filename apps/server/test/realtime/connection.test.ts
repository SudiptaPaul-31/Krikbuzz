// Connection rules that need a socket in a state real clients rarely reach (API §5.5).
import { WS_CLOSE } from '@krikbuzz/shared';
import { describe, expect, it, vi } from 'vitest';
import type { WebSocket } from 'ws';
import { Connection } from '../../src/realtime/connection.js';

function fakeSocket(bufferedAmount = 0) {
  return {
    OPEN: 1,
    readyState: 1,
    bufferedAmount,
    send: vi.fn(),
    close: vi.fn(),
    terminate: vi.fn(),
  };
}
const make = (ws: ReturnType<typeof fakeSocket>, ballsOnly = false) =>
  new Connection(ws as unknown as WebSocket, { matchId: 'demo', userId: null, ballsOnly });
const ball = (seq: number) => ({ msg: { type: 'ball', seq }, raw: `{"seq":${seq}}` });

describe('Connection', () => {
  it('buffers while replaying; the flush sends only balls past lastSent, and every event', () => {
    const ws = fakeSocket();
    const c = make(ws);
    for (const seq of [4, 5, 6]) c.deliver(ball(seq).msg, ball(seq).raw);
    c.deliver({ type: 'over_end' }, 'E');
    expect(ws.send).not.toHaveBeenCalled();
    c.sendBall(ball(5).msg, ball(5).raw); // the replay reached 5
    c.flush();
    expect(ws.send.mock.calls.map((x) => x[0])).toEqual(['{"seq":5}', '{"seq":6}', 'E']);
    c.deliver(ball(6).msg, ball(6).raw); // a duplicate after going live
    expect(ws.send).toHaveBeenCalledTimes(3);
  });

  it('more than 1 MB waiting to be sent → close 4008', () => {
    const ws = fakeSocket(1024 * 1024 + 1);
    const c = make(ws);
    c.flush();
    c.deliver(ball(1).msg, ball(1).raw);
    expect(ws.send).not.toHaveBeenCalled();
    expect(ws.close).toHaveBeenCalledWith(WS_CLOSE.SLOW_CONSUMER, expect.any(String));
    expect(c.isClosed()).toBe(true);
  });

  it('more than 2,000 live messages during replay → close 4008', () => {
    const ws = fakeSocket();
    const c = make(ws);
    for (let seq = 1; seq <= 2_001; seq++) c.deliver(ball(seq).msg, ball(seq).raw);
    expect(ws.close).toHaveBeenCalledWith(WS_CLOSE.SLOW_CONSUMER, expect.any(String));
    c.flush();
    expect(ws.send).not.toHaveBeenCalled();
  });

  it('types=ball drops every non-ball message', () => {
    const ws = fakeSocket();
    const c = make(ws, true);
    c.flush();
    c.deliver({ type: 'over_end' }, 'E');
    c.deliver(ball(1).msg, ball(1).raw);
    expect(ws.send.mock.calls.map((x) => x[0])).toEqual(['{"seq":1}']);
  });
});
