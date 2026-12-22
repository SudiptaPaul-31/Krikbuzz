// The Claude gateway (AGENTS.md §3, §4): the only file that imports @anthropic-ai/sdk. Every agent
// calls `complete()`, which in order: checks the kill switch, spends the agent's daily budget,
// asks the shared circuit breaker, sends one request with that agent's fixed settings, classifies
// the reply by stop reason, maps SDK errors by type, and logs one `llm_call` line.
//
// It never throws for a model or provider problem: callers get `{ ok: false, reason }` and use
// their template. Request rules from AGENTS §3: no sampling parameters, no `thinking` field
// (Claude Opus 5.5 always thinks adaptively; depth comes from `output_config.effort`), no prefill,
// no forced tool_choice, and server-side refusal fallbacks where the model supports them.
import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import type { z } from 'zod';
import type { Logger } from '../observability/logger.js';
import type { Breaker } from './breaker.js';
import type { Budget, BudgetName } from './budget.js';

// Types other ai/ files use, re-exported so they never import the SDK themselves.
export type MessageParam = Anthropic.Beta.BetaMessageParam;
export type Tool = Anthropic.Beta.BetaTool;
export type ClaudeMessage = Anthropic.Beta.BetaMessage;
export type ContentBlock = Anthropic.Beta.BetaContentBlock;
/** SDK error classes, for the fake client in tests. */
export const SdkErrors = {
  APIError: Anthropic.APIError,
  APIConnectionError: Anthropic.APIConnectionError,
  APIConnectionTimeoutError: Anthropic.APIConnectionTimeoutError,
  APIUserAbortError: Anthropic.APIUserAbortError,
  RateLimitError: Anthropic.RateLimitError,
  InternalServerError: Anthropic.InternalServerError,
  AuthenticationError: Anthropic.AuthenticationError,
} as const;

export type AgentName =
  'commentator' | 'moderator' | 'rechecker' | 'ask_planner' | 'ask_answerer' | 'summarizer';

type Effort = 'low' | 'medium' | 'high';

interface AgentSettings {
  effort: Effort;
  maxTokens: number;
  timeoutMs: number;
  maxRetries: number;
  /** Which daily allowance the call spends, or null when it rides on another call's (answerer). */
  budget: BudgetName | null;
  /** Which `AI_MODEL_*` setting picks the model. */
  model: ModelGroup;
}

export type ModelGroup = 'commentator' | 'moderator' | 'ask' | 'summary';

/** AGENTS §3 "Per-agent settings". Hot-path agents never retry: the template is faster. */
export const AGENT_SETTINGS: Readonly<Record<AgentName, AgentSettings>> = {
  commentator: {
    effort: 'low',
    maxTokens: 2048,
    timeoutMs: 3000,
    maxRetries: 0,
    budget: 'commentator',
    model: 'commentator',
  },
  moderator: {
    effort: 'low',
    maxTokens: 2048,
    timeoutMs: 1500,
    maxRetries: 0,
    budget: 'moderator',
    model: 'moderator',
  },
  rechecker: {
    effort: 'medium',
    maxTokens: 2048,
    timeoutMs: 10_000,
    maxRetries: 2,
    budget: 'moderator',
    model: 'moderator',
  },
  // The two Ask stages share one 4 s deadline, passed by the caller as `signal`.
  ask_planner: {
    effort: 'low',
    maxTokens: 4096,
    timeoutMs: 4000,
    maxRetries: 0,
    budget: 'ask',
    model: 'ask',
  },
  ask_answerer: {
    effort: 'low',
    maxTokens: 2048,
    timeoutMs: 4000,
    maxRetries: 0,
    budget: null,
    model: 'ask',
  },
  summarizer: {
    effort: 'medium',
    maxTokens: 8192,
    timeoutMs: 20_000,
    maxRetries: 2,
    budget: 'summary',
    model: 'summary',
  },
};

/** Models that accept `fallbacks: "default"` (claude-api skill, Refusal Fallbacks). */
const FALLBACK_MODELS: ReadonlySet<string> = new Set([
  'claude-opus-5-5',
  'claude-opus-5',
  'claude-sonnet-5-5',
  'claude-fable-5-2',
  'claude-fable-5-1',
]);
const FALLBACK_BETA = 'server-side-fallback-2026-07-01';

export interface AgentCall<T> {
  agent: AgentName;
  /** From the prompt file's header, for the log line and eval comparisons. */
  promptVersion: string;
  /** Frozen per prompt version: nothing time-varying, so the prefix can be cached. */
  system: string;
  messages: MessageParam[];
  /** Structured output: the reply must be JSON matching this schema. */
  output?: z.ZodType<T>;
  /** Strict tools (the Ask planner only). */
  tools?: Tool[];
  /** A request-level deadline shared by several calls (Ask). */
  signal?: AbortSignal;
  /**
   * False for the follow-up rounds of one Ask question: the `ask` budget counts questions, not
   * calls (AGENTS §4 step 2). Default true.
   */
  charge?: boolean;
  /** Extra fields for the log line, e.g. `{ seq }`. Never user text. */
  logFields?: Record<string, string | number | boolean | null>;
}

export interface Usage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  /** The model that produced the reply: differs from the request when a fallback served it. */
  servedBy: string;
}

export type FailureReason =
  | 'disabled'
  | 'budget'
  | 'breaker_open'
  | 'timeout'
  | 'refusal'
  | 'max_tokens'
  | 'invalid_output'
  | 'api_error';

export type AgentResult<T> =
  { ok: true; value: T; raw: ClaudeMessage; usage: Usage } | { ok: false; reason: FailureReason };

/** The slice of the SDK client the gateway uses; tests pass a fake with the same shape. */
export interface ClaudeClient {
  beta: {
    messages: {
      create(
        body: Anthropic.Beta.MessageCreateParamsNonStreaming,
        options?: Anthropic.RequestOptions,
      ): Promise<ClaudeMessage>;
    };
  };
}

/**
 * The real client. `new Anthropic()` reads ANTHROPIC_API_KEY (or a local `ant auth login`
 * profile). Retries and timeouts are set per request, never by default.
 */
export function createClaudeClient(): ClaudeClient {
  return new Anthropic({ maxRetries: 0 });
}

export interface Gateway {
  complete<T = string>(call: AgentCall<T>): Promise<AgentResult<T>>;
  /** For `/api/health/details` (API §4.1). */
  status(): Promise<{
    enabled: boolean;
    breaker: 'closed' | 'open' | 'half_open';
    budgetRemaining: Record<BudgetName, number>;
  }>;
}

const OUTCOME: Record<FailureReason, string> = {
  disabled: 'disabled',
  budget: 'budget',
  breaker_open: 'breaker_open',
  timeout: 'timeout',
  refusal: 'refused',
  max_tokens: 'max_tokens',
  invalid_output: 'invalid_output',
  api_error: 'api_error',
};

/** SDK errors by type, most specific first (AGENTS §4 step 6). Never by message text. */
function classifyError(err: unknown): { reason: FailureReason; status?: number } {
  if (err instanceof Anthropic.APIConnectionTimeoutError) return { reason: 'timeout' };
  if (err instanceof Anthropic.APIUserAbortError) return { reason: 'timeout' };
  if (err instanceof Anthropic.RateLimitError) return { reason: 'api_error', status: 429 };
  if (err instanceof Anthropic.APIError) {
    return err.status === undefined
      ? { reason: 'api_error' }
      : { reason: 'api_error', status: err.status };
  }
  return { reason: 'api_error' };
}

const textOf = (msg: ClaudeMessage): string =>
  msg.content
    .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === 'text')
    .map((b) => b.text)
    .join('');

export function createGateway(deps: {
  /** Undefined when AI is off or there is no credential: every call is `disabled`. */
  client: ClaudeClient | undefined;
  enabled: boolean;
  models: Record<ModelGroup, string>;
  budget: Budget;
  breaker: Breaker;
  logger: Logger;
  now?: () => number;
}): Gateway {
  const now = deps.now ?? Date.now;
  const log = deps.logger.child({ component: 'llm' });
  const client = deps.enabled ? deps.client : undefined;

  function record(
    call: AgentCall<unknown>,
    model: string,
    started: number,
    outcome: string,
    extra: Record<string, unknown> = {},
  ) {
    log.info(
      {
        agent: call.agent,
        promptVersion: call.promptVersion,
        model,
        latencyMs: now() - started,
        outcome,
        ...call.logFields,
        ...extra,
      },
      'llm_call',
    );
  }

  async function complete<T>(call: AgentCall<T>): Promise<AgentResult<T>> {
    const settings = AGENT_SETTINGS[call.agent];
    const model = deps.models[settings.model];
    const started = now();
    const fail = (reason: FailureReason, extra?: Record<string, unknown>): AgentResult<T> => {
      record(call, model, started, OUTCOME[reason], extra);
      return { ok: false, reason };
    };

    // 1. Kill switch.
    if (!client) return fail('disabled');
    // 2. Budget.
    if (settings.budget && call.charge !== false && !(await deps.budget.take(settings.budget))) {
      return fail('budget');
    }
    // 3. Breaker.
    const admission = await deps.breaker.admit();
    if (admission === 'open') return fail('breaker_open');

    // 4. Request.
    const fallbacks = FALLBACK_MODELS.has(model);
    const body: Anthropic.Beta.MessageCreateParamsNonStreaming = {
      model,
      max_tokens: settings.maxTokens,
      system: [{ type: 'text', text: call.system, cache_control: { type: 'ephemeral' } }],
      messages: call.messages,
      output_config: {
        effort: settings.effort,
        // The schema goes out as JSON Schema; the reply is validated below, after the stop
        // reason, because the SDK's parse() throws on a refusal or a cut-off reply first.
        ...(call.output ? { format: betaZodOutputFormat(call.output) } : {}),
      },
      ...(call.tools ? { tools: call.tools } : {}),
      ...(fallbacks ? { betas: [FALLBACK_BETA], fallbacks: 'default' as const } : {}),
    };

    let raw: ClaudeMessage;
    try {
      raw = await client.beta.messages.create(body, {
        timeout: settings.timeoutMs,
        maxRetries: settings.maxRetries,
        ...(call.signal ? { signal: call.signal } : {}),
      });
    } catch (err) {
      // A thrown error is the provider failing (timeout, 5xx, 429, connection): it feeds the
      // breaker. The model's own replies (refusal, cut-off, bad JSON) never do.
      const { reason, status } = classifyError(err);
      await deps.breaker.failure();
      return fail(reason, {
        probe: admission === 'probe',
        ...(status === undefined ? {} : { status }),
        errorType: err instanceof Error ? err.constructor.name : typeof err,
      });
    }

    // 5. Classify the reply.
    const usage: Usage = {
      inputTokens: raw.usage.input_tokens,
      outputTokens: raw.usage.output_tokens,
      cacheReadTokens: raw.usage.cache_read_input_tokens ?? 0,
      servedBy: raw.model,
    };
    const fallbackServed = (raw.usage.iterations ?? []).some((i) => i.type === 'fallback_message');
    const logged = {
      servedBy: usage.servedBy,
      fallbackServed,
      stopReason: raw.stop_reason,
      inputTokens: usage.inputTokens,
      outputTokens: usage.outputTokens,
      cacheReadTokens: usage.cacheReadTokens,
    };
    // The provider answered, so it is healthy whatever the answer says.
    await deps.breaker.success();

    if (raw.stop_reason === 'refusal') {
      return fail('refusal', { ...logged, refusalCategory: raw.stop_details?.category ?? null });
    }
    if (raw.stop_reason === 'max_tokens') return fail('max_tokens', logged);
    if (raw.stop_reason !== 'end_turn' && raw.stop_reason !== 'tool_use') {
      return fail('invalid_output', logged);
    }

    let value: T;
    if (call.output) {
      let json: unknown;
      try {
        json = JSON.parse(textOf(raw));
      } catch {
        return fail('invalid_output', logged);
      }
      const parsed = call.output.safeParse(json);
      if (!parsed.success) return fail('invalid_output', logged);
      value = parsed.data;
    } else {
      value = textOf(raw) as T;
    }

    // 7. Record.
    record(call, model, started, 'llm', logged);
    return { ok: true, value, raw, usage };
  }

  return {
    complete,
    async status() {
      return {
        enabled: Boolean(client),
        breaker: await deps.breaker.state(),
        budgetRemaining: await deps.budget.remaining(),
      };
    },
  };
}
