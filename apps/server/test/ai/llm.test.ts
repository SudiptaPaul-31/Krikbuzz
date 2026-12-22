// The Claude gateway (AGENTS §3–§4, TESTING §6.6): request policy, every failure reason, the
// breaker's open / half-open / close cycle, budgets and the log line. Fake client, fake clock.
import { Writable } from 'node:stream';
import { AskAnswer, InningsSummary, ModerationResult } from '@krikbuzz/shared';
import { pino } from 'pino';
import { beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { BREAKER, createBreaker } from '../../src/ai/breaker.js';
import { createBudget, istDate, type BudgetLimits } from '../../src/ai/budget.js';
import {
  AGENT_SETTINGS,
  createGateway,
  type AgentCall,
  type AgentName,
  type ModelGroup,
} from '../../src/ai/llm.js';
import { errors, FakeClaude, reply } from './fake-claude.js';

const MODELS: Record<ModelGroup, string> = {
  commentator: 'claude-opus-5-5',
  moderator: 'claude-opus-5-5',
  ask: 'claude-opus-5-5',
  summary: 'claude-opus-5-5',
};
const LIMITS: BudgetLimits = { commentator: 100, moderator: 100, ask: 100, summary: 100 };

function setup(
  opts: { limits?: Partial<BudgetLimits>; models?: Partial<Record<ModelGroup, string>> } = {},
) {
  let clock = 1_766_400_000_000;
  const now = () => clock;
  const lines: Array<Record<string, unknown>> = [];
  const logger = pino(
    { level: 'info' },
    new Writable({
      write(chunk, _enc, done) {
        lines.push(JSON.parse(String(chunk)));
        done();
      },
    }),
  );
  const claude = new FakeClaude();
  const gateway = createGateway({
    client: claude,
    enabled: true,
    models: { ...MODELS, ...opts.models },
    budget: createBudget({ limits: { ...LIMITS, ...opts.limits }, redis: undefined, logger, now }),
    breaker: createBreaker({ redis: undefined, logger, now }),
    logger,
    now,
  });
  const calls = () => lines.filter((l) => l.msg === 'llm_call');
  return {
    claude,
    gateway,
    calls,
    advance: (ms: number) => void (clock += ms),
  };
}

const call = (agent: AgentName = 'commentator', extra: Partial<AgentCall<string>> = {}) => ({
  agent,
  promptVersion: 'v1',
  system: 'You write one line of cricket commentary.',
  messages: [{ role: 'user' as const, content: '<ball>{"display":"16.3"}</ball>' }],
  ...extra,
});

describe('Claude gateway', () => {
  let t: ReturnType<typeof setup>;
  beforeEach(() => {
    t = setup();
  });

  describe('request policy (AGENTS §3)', () => {
    it.each(Object.keys(AGENT_SETTINGS) as AgentName[])(
      '%s: its settings, nothing forbidden',
      async (agent) => {
        t.claude.then({ reply: reply({ text: 'ok' }) });
        await t.gateway.complete(call(agent));
        const { body, options } = t.claude.requests[0]!;
        const s = AGENT_SETTINGS[agent];
        expect(body).toMatchObject({
          model: 'claude-opus-5-5',
          max_tokens: s.maxTokens,
          output_config: { effort: s.effort },
          betas: ['server-side-fallback-2026-07-01'],
          fallbacks: 'default',
          system: [
            {
              type: 'text',
              text: 'You write one line of cricket commentary.',
              cache_control: { type: 'ephemeral' },
            },
          ],
        });
        expect(body.max_tokens).toBeGreaterThanOrEqual(2048);
        for (const forbidden of ['temperature', 'top_p', 'top_k', 'thinking', 'tool_choice']) {
          expect(body).not.toHaveProperty(forbidden);
        }
        // No prefilled assistant turn.
        expect(body.messages.at(-1)!.role).toBe('user');
        expect(options).toMatchObject({ timeout: s.timeoutMs, maxRetries: s.maxRetries });
      },
    );

    it('hot-path agents never retry; background agents retry twice', () => {
      expect(AGENT_SETTINGS.commentator.maxRetries).toBe(0);
      expect(AGENT_SETTINGS.moderator.maxRetries).toBe(0);
      expect(AGENT_SETTINGS.ask_planner.maxRetries).toBe(0);
      expect(AGENT_SETTINGS.rechecker.maxRetries).toBe(2);
      expect(AGENT_SETTINGS.summarizer.maxRetries).toBe(2);
    });

    it('a model without server-side fallbacks gets no fallback fields', async () => {
      t = setup({ models: { commentator: 'claude-haiku-5-5' } });
      t.claude.then({ reply: reply({ text: 'ok' }) });
      await t.gateway.complete(call());
      expect(t.claude.requests[0]!.body.model).toBe('claude-haiku-5-5');
      expect(t.claude.requests[0]!.body).not.toHaveProperty('fallbacks');
      expect(t.claude.requests[0]!.body).not.toHaveProperty('betas');
    });

    it('a structured call sends the schema as JSON Schema; tools and the signal pass through', async () => {
      const signal = new AbortController().signal;
      t.claude.then({ reply: reply({ text: '{"answer":"As of 14.3 overs, 141/4."}' }) });
      const tools = [
        {
          name: 'get_score',
          description: 'Score now',
          strict: true,
          input_schema: { type: 'object' as const, properties: {}, additionalProperties: false },
        },
      ];
      const r = await t.gateway.complete({
        ...call('ask_answerer'),
        output: z.object({ answer: z.string() }),
        tools,
        signal,
      });
      expect(r).toMatchObject({ ok: true, value: { answer: 'As of 14.3 overs, 141/4.' } });
      const { body, options } = t.claude.requests[0]!;
      expect(body.output_config?.format).toMatchObject({ type: 'json_schema' });
      expect(body.tools).toEqual(tools);
      expect(options?.signal).toBe(signal);
    });
  });

  describe('the shared output schemas', () => {
    it.each([
      ['moderator', ModerationResult, '{"allowed":false,"category":"spam"}'],
      ['ask_answerer', AskAnswer, '{"answer":"As of 14.3 overs, 141/4."}'],
      ['summarizer', InningsSummary, '{"summary":"s","highlights":["a","b","c"]}'],
    ] as const)('%s: sent as a JSON schema, reply validated', async (agent, output, text) => {
      t.claude.then({ reply: reply({ text }) });
      const r = await t.gateway.complete({ ...call(agent), output: output as z.ZodType<unknown> });
      expect(r).toMatchObject({ ok: true, value: JSON.parse(text) });
      expect(t.claude.requests[0]!.body.output_config?.format).toMatchObject({
        type: 'json_schema',
      });
    });

    it('a summary with two highlights is invalid_output, though the API schema cannot say "exactly 3"', async () => {
      t.claude.then({ reply: reply({ text: '{"summary":"s","highlights":["a","b"]}' }) });
      expect(await t.gateway.complete({ ...call('summarizer'), output: InningsSummary })).toEqual({
        ok: false,
        reason: 'invalid_output',
      });
    });
  });

  describe('outcomes', () => {
    it('success: the text, usage, and one llm_call line', async () => {
      t.claude.then({ reply: reply({ text: 'Rao drives for four.', cacheRead: 512 }) });
      const r = await t.gateway.complete(call('commentator', { logFields: { seq: 1842 } }));
      expect(r).toMatchObject({
        ok: true,
        value: 'Rao drives for four.',
        usage: {
          inputTokens: 600,
          outputTokens: 120,
          cacheReadTokens: 512,
          servedBy: 'claude-opus-5-5',
        },
      });
      expect(t.calls()).toEqual([
        expect.objectContaining({
          msg: 'llm_call',
          agent: 'commentator',
          promptVersion: 'v1',
          model: 'claude-opus-5-5',
          servedBy: 'claude-opus-5-5',
          fallbackServed: false,
          outcome: 'llm',
          stopReason: 'end_turn',
          inputTokens: 600,
          outputTokens: 120,
          cacheReadTokens: 512,
          seq: 1842,
          latencyMs: 0,
        }),
      ]);
      // The prompt and the user's text are never logged.
      expect(JSON.stringify(t.calls())).not.toContain('16.3');
      expect(JSON.stringify(t.calls())).not.toContain('cricket commentary');
    });

    it('a reply served by a fallback model is logged as such', async () => {
      t.claude.then({
        reply: reply({ text: 'ok', model: 'claude-opus-4-8', fallbackServed: true }),
      });
      const r = await t.gateway.complete(call());
      expect(r).toMatchObject({ ok: true, usage: { servedBy: 'claude-opus-4-8' } });
      expect(t.calls()[0]).toMatchObject({ servedBy: 'claude-opus-4-8', fallbackServed: true });
    });

    it.each([
      ['refusal', reply({ stopReason: 'refusal', refusalCategory: 'cyber' }), 'refused'],
      ['max_tokens', reply({ text: '{"answer":"As of', stopReason: 'max_tokens' }), 'max_tokens'],
      ['invalid_output', reply({ text: 'x', stopReason: 'pause_turn' }), 'invalid_output'],
    ] as const)('%s', async (reason, message, outcome) => {
      t.claude.then({ reply: message });
      expect(await t.gateway.complete(call())).toEqual({ ok: false, reason });
      expect(t.calls()[0]).toMatchObject({ outcome });
    });

    it('invalid_output: not JSON, or JSON of the wrong shape', async () => {
      const output = z.object({ allowed: z.boolean(), category: z.enum(['ok', 'abuse']) });
      t.claude.then(
        { reply: reply({ text: 'allowed: yes' }) },
        { reply: reply({ text: '{"allowed":"yes","category":"ok"}' }) },
        { reply: reply({ text: '{"allowed":false,"category":"abuse"}' }) },
      );
      expect(await t.gateway.complete({ ...call('moderator'), output })).toEqual({
        ok: false,
        reason: 'invalid_output',
      });
      expect(await t.gateway.complete({ ...call('moderator'), output })).toEqual({
        ok: false,
        reason: 'invalid_output',
      });
      expect(await t.gateway.complete({ ...call('moderator'), output })).toMatchObject({
        ok: true,
        value: { allowed: false, category: 'abuse' },
      });
    });

    it.each([
      ['a timeout', errors.timeout, 'timeout'],
      ['a 429', errors.rateLimited, 'api_error'],
      ['a 529', errors.overloaded, 'api_error'],
      ['a dropped connection', errors.connection, 'api_error'],
      ['an unexpected error', errors.unexpected, 'api_error'],
    ] as const)('%s → %s, logged with the error type', async (_name, error, reason) => {
      t.claude.then({ error });
      expect(await t.gateway.complete(call())).toEqual({ ok: false, reason });
      expect(t.calls()[0]).toMatchObject({ outcome: reason, errorType: error().constructor.name });
    });

    it('a request deadline (signal) that passes → timeout', async () => {
      const deadline = new AbortController();
      t.claude.then({ hang: true });
      const pending = t.gateway.complete({ ...call('ask_planner'), signal: deadline.signal });
      deadline.abort();
      expect(await pending).toEqual({ ok: false, reason: 'timeout' });
    });

    it('disabled: no client, or AI_ENABLED=false → no request at all', async () => {
      for (const deps of [
        { client: undefined, enabled: true },
        { client: t.claude, enabled: false },
      ]) {
        const logger = pino({ level: 'silent' });
        const g = createGateway({
          ...deps,
          models: MODELS,
          budget: createBudget({ limits: LIMITS, redis: undefined, logger }),
          breaker: createBreaker({ redis: undefined, logger }),
          logger,
        });
        expect(await g.complete(call())).toEqual({ ok: false, reason: 'disabled' });
        expect((await g.status()).enabled).toBe(false);
      }
      expect(t.claude.requests).toHaveLength(0);
    });
  });

  describe('budgets', () => {
    it('the call past the daily allowance gets budget, without a request', async () => {
      t = setup({ limits: { commentator: 2 } });
      t.claude.then({ reply: reply({ text: 'a' }) }, { reply: reply({ text: 'b' }) });
      expect((await t.gateway.complete(call())).ok).toBe(true);
      expect((await t.gateway.complete(call())).ok).toBe(true);
      expect(await t.gateway.complete(call())).toEqual({ ok: false, reason: 'budget' });
      expect(t.claude.requests).toHaveLength(2);
      expect((await t.gateway.status()).budgetRemaining.commentator).toBe(0);
    });

    it('the re-checker spends the moderator budget; the answerer rides on its question', async () => {
      t = setup({ limits: { moderator: 1, ask: 1 } });
      t.claude.then(
        { reply: reply({ text: '{}' }) },
        { reply: reply({ text: 'planned' }) },
        { reply: reply({ text: 'answer' }) },
      );
      await t.gateway.complete(call('moderator'));
      expect(await t.gateway.complete(call('rechecker'))).toEqual({ ok: false, reason: 'budget' });
      expect((await t.gateway.complete(call('ask_planner'))).ok).toBe(true);
      expect((await t.gateway.complete(call('ask_answerer'))).ok).toBe(true);
    });

    it('the allowance resets at midnight IST', async () => {
      t = setup({ limits: { summary: 1 } });
      t.claude.then({ reply: reply({ text: 'a' }) }, { reply: reply({ text: 'b' }) });
      expect((await t.gateway.complete(call('summarizer'))).ok).toBe(true);
      expect(await t.gateway.complete(call('summarizer'))).toEqual({ ok: false, reason: 'budget' });
      t.advance(24 * 60 * 60 * 1000);
      expect((await t.gateway.complete(call('summarizer'))).ok).toBe(true);
    });

    it('IST date: 18:29 UTC is still today, 18:30 UTC is tomorrow', () => {
      expect(istDate(Date.UTC(2026, 11, 22, 18, 29))).toBe('2026-12-22');
      expect(istDate(Date.UTC(2026, 11, 22, 18, 30))).toBe('2026-12-23');
    });
  });

  describe('circuit breaker', () => {
    it('opens after 5 consecutive failures; no requests while open', async () => {
      for (let i = 0; i < BREAKER.FAILURES_TO_OPEN; i++)
        t.claude.then({ error: errors.overloaded });
      for (let i = 0; i < BREAKER.FAILURES_TO_OPEN; i++) {
        expect(await t.gateway.complete(call())).toEqual({ ok: false, reason: 'api_error' });
      }
      expect(await t.gateway.complete(call())).toEqual({ ok: false, reason: 'breaker_open' });
      t.advance(BREAKER.COOLDOWN_MS - 1);
      expect(await t.gateway.complete(call())).toEqual({ ok: false, reason: 'breaker_open' });
      expect(t.claude.requests).toHaveLength(5);
      expect((await t.gateway.status()).breaker).toBe('open');
    });

    it('a success in between resets the count: only consecutive failures open it', async () => {
      for (let i = 0; i < 4; i++) t.claude.then({ error: errors.timeout });
      t.claude.then({ reply: reply({ text: 'ok' }) });
      for (let i = 0; i < 4; i++) t.claude.then({ error: errors.timeout });
      for (let i = 0; i < 9; i++) await t.gateway.complete(call());
      expect((await t.gateway.status()).breaker).toBe('closed');
      t.claude.then({ reply: reply({ text: 'still calling' }) });
      expect((await t.gateway.complete(call())).ok).toBe(true);
    });

    it('refusals and bad output do not count as provider failures', async () => {
      for (let i = 0; i < 6; i++) {
        t.claude.then({ reply: reply({ stopReason: 'refusal' }) });
      }
      for (let i = 0; i < 6; i++) await t.gateway.complete(call());
      expect((await t.gateway.status()).breaker).toBe('closed');
    });

    it('half-opens after 30 s: one probe; its failure re-opens, its success closes', async () => {
      for (let i = 0; i < 5; i++) t.claude.then({ error: errors.timeout });
      for (let i = 0; i < 5; i++) await t.gateway.complete(call());
      t.advance(BREAKER.COOLDOWN_MS);
      expect((await t.gateway.status()).breaker).toBe('half_open');

      // The probe hangs: meanwhile everyone else is still refused.
      const deadline = new AbortController();
      t.claude.then({ hang: true });
      const probe = t.gateway.complete(call('commentator', { signal: deadline.signal }));
      expect(await t.gateway.complete(call())).toEqual({ ok: false, reason: 'breaker_open' });
      deadline.abort();
      expect(await probe).toEqual({ ok: false, reason: 'timeout' });
      expect(t.calls().find((c) => c.outcome === 'timeout' && c.probe === true)).toBeTruthy();
      expect(await t.gateway.complete(call())).toEqual({ ok: false, reason: 'breaker_open' });

      t.advance(BREAKER.COOLDOWN_MS);
      t.claude.then({ reply: reply({ text: 'back' }) }, { reply: reply({ text: 'again' }) });
      expect((await t.gateway.complete(call())).ok).toBe(true);
      expect((await t.gateway.status()).breaker).toBe('closed');
      expect((await t.gateway.complete(call())).ok).toBe(true);
    });
  });
});
