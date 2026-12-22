// A stand-in for the Claude client (TESTING §6.6): replays scripted replies and errors in order and
// records every request. No network, no cost. Recorded live responses (task 3.8) use the same
// `reply()` shape.
import type { ClaudeClient, ClaudeMessage } from '../../src/ai/llm.js';
import { SdkErrors } from '../../src/ai/llm.js';

type Body = Parameters<ClaudeClient['beta']['messages']['create']>[0];
type Options = Parameters<ClaudeClient['beta']['messages']['create']>[1];

export type Step =
  | { reply: ClaudeMessage }
  | { error: () => Error }
  /** Never answers; rejects as the SDK does when the request's signal aborts. */
  | { hang: true };

/** A reply in the API's shape. */
export function reply(
  over: Partial<{
    text: string;
    stopReason: ClaudeMessage['stop_reason'];
    model: string;
    fallbackServed: boolean;
    input: number;
    output: number;
    cacheRead: number;
    refusalCategory: string;
  }> = {},
): ClaudeMessage {
  const model = over.model ?? 'claude-opus-5-5';
  return {
    id: 'msg_test',
    type: 'message',
    role: 'assistant',
    model,
    content: over.text === undefined ? [] : [{ type: 'text', text: over.text, citations: null }],
    stop_reason: over.stopReason ?? 'end_turn',
    stop_sequence: null,
    stop_details:
      over.stopReason === 'refusal'
        ? { type: 'refusal', category: over.refusalCategory ?? null, explanation: null }
        : null,
    container: null,
    context_management: null,
    usage: {
      input_tokens: over.input ?? 600,
      output_tokens: over.output ?? 120,
      cache_read_input_tokens: over.cacheRead ?? 0,
      cache_creation_input_tokens: 0,
      iterations: over.fallbackServed
        ? [{ type: 'fallback_message', model, input_tokens: 600, output_tokens: 120 }]
        : null,
    },
  } as unknown as ClaudeMessage;
}

export const errors = {
  timeout: () => new SdkErrors.APIConnectionTimeoutError(),
  rateLimited: () => new SdkErrors.RateLimitError(429, {}, 'rate limited', new Headers()),
  overloaded: () => new SdkErrors.InternalServerError(529, {}, 'overloaded', new Headers()),
  connection: () => new SdkErrors.APIConnectionError({ message: 'socket hang up' }),
  unexpected: () => new Error('something else'),
};

export class FakeClaude implements ClaudeClient {
  readonly requests: Array<{ body: Body; options: Options }> = [];
  private readonly steps: Step[] = [];

  /** Queues the next responses, in order. */
  then(...steps: Step[]): this {
    this.steps.push(...steps);
    return this;
  }

  readonly beta = {
    messages: {
      create: async (body: Body, options?: Options): Promise<ClaudeMessage> => {
        this.requests.push({ body, options });
        const step = this.steps.shift();
        if (!step) throw new Error('FakeClaude: no scripted response left');
        if ('reply' in step) return step.reply;
        if ('error' in step) throw step.error();
        return new Promise((_resolve, reject) => {
          const signal = options?.signal;
          const abort = () => reject(new SdkErrors.APIUserAbortError());
          if (signal?.aborted) abort();
          signal?.addEventListener('abort', abort, { once: true });
        });
      },
    },
  };
}

/** A planner turn that asks for tools: `[name, input]` pairs, each with its own id. */
export function toolUse(...calls: Array<[string, Record<string, unknown>]>): ClaudeMessage {
  const base = reply({ stopReason: 'tool_use' });
  return {
    ...base,
    content: calls.map(([name, input], i) => ({
      type: 'tool_use',
      id: `toolu_${name}_${i}`,
      name,
      input,
      caller: { type: 'direct' },
    })),
  } as unknown as ClaudeMessage;
}

/** A structured Ask answer. */
export const answerReply = (answer: string) => reply({ text: JSON.stringify({ answer }) });
