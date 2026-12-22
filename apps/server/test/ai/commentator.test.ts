// The commentator (AGENTS §5.1, PRD M6a): off the ball's path, verified, template on any failure.
import type { CommentaryMessage, WireBall } from '@krikbuzz/shared';
import { pino } from 'pino';
import { describe, expect, it } from 'vitest';
import { ballFacts, COMMENTATOR, createCommentator } from '../../src/ai/agents/commentator.js';
import { createBreaker } from '../../src/ai/breaker.js';
import { createBudget } from '../../src/ai/budget.js';
import { createGateway } from '../../src/ai/llm.js';
import { loadPrompts } from '../../src/ai/prompts.js';
import { createInProcessBus } from '../../src/realtime/bus.js';
import type { BusMessage } from '../../src/realtime/messages.js';
import { FakeClaude, reply } from './fake-claude.js';

const logger = pino({ level: 'silent' });
const prompts = loadPrompts();
const MODELS = {
  commentator: 'claude-opus-5-5',
  moderator: 'claude-opus-5-5',
  ask: 'claude-opus-5-5',
  summary: 'claude-opus-5-5',
};

function wireBall(seq: number, over: Partial<WireBall> = {}): WireBall {
  return {
    type: 'ball',
    seq,
    matchId: 'demo',
    game: 1,
    innings: 1,
    over: 16,
    ball: 3,
    display: '16.3',
    batter: { id: 'p1', name: 'Arjun Rao' },
    bowler: { id: 'p2', name: 'Kabir Sen' },
    runsBat: 4,
    extras: { type: 'none', runs: 0 },
    isLegal: true,
    wicket: null,
    score: { runs: 141, wickets: 4, overs: '16.3', runRate: 8.55, target: null },
    commentary: null,
    ...over,
  };
}

function setup(opts: { enabled?: boolean; budget?: number; fans?: number } = {}) {
  const claude = new FakeClaude();
  const gateway = createGateway({
    client: claude,
    enabled: opts.enabled ?? true,
    models: MODELS,
    budget: createBudget({
      limits: { commentator: opts.budget ?? 100, moderator: 1, ask: 1, summary: 1 },
      redis: undefined,
      logger,
    }),
    breaker: createBreaker({ redis: undefined, logger }),
    logger,
  });
  const stored = new Map<number, { text: string; source: string }>();
  const published: CommentaryMessage[] = [];
  let fans = opts.fans ?? 3;
  const commentator = createCommentator({
    gateway,
    prompt: prompts.commentator,
    repo: {
      async setCommentary(_m, seq, text, source) {
        if (stored.has(seq)) return false; // first writer wins, as in SQL
        stored.set(seq, { text, source });
        return true;
      },
    },
    publish: (_id, m) => void published.push(m),
    fansConnected: async () => fans,
    logger,
  });
  return { claude, commentator, stored, published, setFans: (n: number) => void (fans = n) };
}

describe('commentator', () => {
  it('a grounded line is stored and sent as llm', async () => {
    const t = setup();
    t.claude.then({
      reply: reply({ text: 'Rao leans into it and drives Sen through cover for four.' }),
    });
    t.commentator.enqueue(wireBall(1842));
    await t.commentator.idle();
    expect(t.stored.get(1842)).toEqual({
      text: 'Rao leans into it and drives Sen through cover for four.',
      source: 'llm',
    });
    expect(t.published).toEqual([
      {
        type: 'commentary',
        matchId: 'demo',
        seq: 1842,
        text: 'Rao leans into it and drives Sen through cover for four.',
        source: 'llm',
      },
    ]);
  });

  it('sends exactly this ball as facts, inside <ball> tags, with the v1 prompt', async () => {
    const t = setup();
    t.claude.then({ reply: reply({ text: 'Four for Rao.' }) });
    t.commentator.enqueue(wireBall(7));
    await t.commentator.idle();
    const { body } = t.claude.requests[0]!;
    expect(body.system).toEqual([expect.objectContaining({ text: prompts.commentator.text })]);
    expect(body.messages).toEqual([
      {
        role: 'user',
        content: `<ball>\n${JSON.stringify(ballFacts(wireBall(7)))}\n</ball>`,
      },
    ]);
    expect(ballFacts(wireBall(7))).toEqual({
      display: '16.3',
      batter: 'Arjun Rao',
      bowler: 'Kabir Sen',
      runsBat: 4,
      extras: 'none',
      extraRuns: 0,
      wicket: null,
      score: '141/4',
      target: null,
      event: 'four',
    });
  });

  it.each([
    ['an invented number', 'Rao hits his 50th boundary of the season.'],
    ['an invented player', 'Kohli would have loved that four from Rao.'],
    ['more than 20 words', Array.from({ length: 21 }, () => 'Rao').join(' ')],
    ['two lines', 'Four!\nRao again.'],
  ])('%s → template', async (_name, text) => {
    const t = setup();
    t.claude.then({ reply: reply({ text }) });
    t.commentator.enqueue(wireBall(3));
    await t.commentator.idle();
    expect(t.stored.get(3)?.source).toBe('template');
    expect(t.stored.get(3)?.text).not.toBe(text);
    expect(t.published[0]).toMatchObject({ seq: 3, source: 'template' });
  });

  it.each([
    ['budget spent', { budget: 0 }],
    ['AI disabled', { enabled: false }],
    ['no fans connected', { fans: 0 }],
  ])('%s → template without a request', async (_name, opts) => {
    const t = setup(opts);
    t.commentator.enqueue(wireBall(4));
    await t.commentator.idle();
    expect(t.claude.requests).toHaveLength(0);
    expect(t.stored.get(4)?.source).toBe('template');
    expect(t.published).toHaveLength(1);
  });

  it('a refusal or API error → template', async () => {
    const t = setup();
    t.claude.then({ reply: reply({ stopReason: 'refusal' }) }, { error: () => new Error('boom') });
    t.commentator.enqueue(wireBall(5));
    t.commentator.enqueue(wireBall(6));
    await t.commentator.idle();
    expect([t.stored.get(5)?.source, t.stored.get(6)?.source]).toEqual(['template', 'template']);
  });

  it('a ball that already has a line is skipped; a line that lost the write is not sent', async () => {
    const t = setup({ enabled: false });
    t.commentator.enqueue(wireBall(8, { commentary: 'Already there.' }));
    t.stored.set(9, { text: 'Written by the previous leader.', source: 'llm' });
    t.commentator.enqueue(wireBall(9));
    await t.commentator.idle();
    expect(t.stored.has(8)).toBe(false);
    expect(t.stored.get(9)?.text).toBe('Written by the previous leader.');
    expect(t.published).toHaveLength(0);
  });

  it('runs at most 4 model calls at once; a backlog gets templates at once', async () => {
    const t = setup();
    for (let i = 0; i < 40; i++) t.claude.then({ hang: true });
    for (let seq = 1; seq <= 40; seq++) t.commentator.enqueue(wireBall(seq));
    await new Promise((r) => setTimeout(r, 20));
    // 4 running, 16 waiting; the other 20 were written from templates without queueing.
    expect(t.claude.requests).toHaveLength(COMMENTATOR.CONCURRENCY);
    expect(t.published.filter((m) => m.source === 'template')).toHaveLength(40 - 4 - 16);
    expect(t.commentator.pending).toBe(COMMENTATOR.CONCURRENCY + COMMENTATOR.MAX_WAITING);
  });
});

describe('feed isolation (PRD M6a)', () => {
  /** Publishes N balls the way the leader does, timing publish → delivery to a subscriber. */
  async function fanOutLatencies(hang: boolean, n = 200) {
    const t = setup({ enabled: hang });
    if (hang) for (let i = 0; i < n; i++) t.claude.then({ hang: true });
    const bus = createInProcessBus({ logger });
    await bus.start();
    const sentAt = new Map<number, number>();
    const latencies: number[] = [];
    let received = 0;
    bus.subscribe((_id, msg: BusMessage) => {
      if (msg.type !== 'ball') return;
      latencies.push(performance.now() - sentAt.get(msg.seq)!);
      received++;
    });
    for (let seq = 1; seq <= n; seq++) {
      const ball = { ...wireBall(seq), ts: Date.now() };
      sentAt.set(seq, performance.now());
      bus.publish('demo', ball); // what main.ts's onBall does: publish first …
      t.commentator.enqueue(ball); // … then hand the ball over, without waiting
      await new Promise((r) => setImmediate(r));
    }
    while (received < n) await new Promise((r) => setImmediate(r));
    await bus.close();
    latencies.sort((a, b) => a - b);
    return { p99: latencies[Math.floor(n * 0.99)]!, received, inFlight: t.claude.requests.length };
  }

  it('with Claude hanging, every ball still arrives and p99 fan-out is unchanged', async () => {
    const baseline = await fanOutLatencies(false);
    const hung = await fanOutLatencies(true);
    expect(hung.received).toBe(200);
    expect(hung.inFlight).toBe(COMMENTATOR.CONCURRENCY); // the calls really are stuck
    expect(hung.p99).toBeLessThan(baseline.p99 + 5);
  });
});
