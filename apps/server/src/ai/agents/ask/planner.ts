// The Ask planner (AGENTS §5.4): a manual Messages loop in which Claude may only gather facts
// through the read-only tools. At most three rounds; every tool requested in a round runs, and all
// results go back in one user message. It ends when Claude stops calling tools, calls
// `cannot_answer`, hits the round cap, or the request's deadline passes.
import type { ToolResult } from '../../facts.js';
import type { ContentBlock, FailureReason, Gateway, MessageParam } from '../../llm.js';
import type { Prompt } from '../../prompts.js';
import type { CannotAnswerReason } from '../../templates/refusal.js';
import { runTool, TOOL_DEFINITIONS, type ToolContext } from './tools.js';

export const PLANNER = { MAX_ROUNDS: 3 } as const;

export type Plan =
  | { kind: 'facts'; facts: ToolResult[]; rounds: number }
  | { kind: 'refuse'; reason: CannotAnswerReason; rounds: number }
  /** Claude failed before the facts were complete; `facts` holds whatever was gathered. */
  | { kind: 'failed'; reason: FailureReason; facts: ToolResult[]; rounds: number };

/** The question as data (AGENTS §7): tag look-alikes inside it are defused first. */
export function questionBlock(question: string): string {
  const safe = question.replace(/<\s*\/?\s*(question|facts)\s*>/gi, (t) =>
    t.replace(/</g, '‹').replace(/>/g, '›'),
  );
  return `<question>\n${safe}\n</question>`;
}

type ToolUse = Extract<ContentBlock, { type: 'tool_use' }>;
const isToolUse = (b: ContentBlock): b is ToolUse => b.type === 'tool_use';

export async function plan(deps: {
  gateway: Pick<Gateway, 'complete'>;
  prompt: Prompt;
  ctx: ToolContext;
  question: string;
  signal: AbortSignal;
}): Promise<Plan> {
  const messages: MessageParam[] = [{ role: 'user', content: questionBlock(deps.question) }];
  const facts: ToolResult[] = [];

  for (let round = 1; round <= PLANNER.MAX_ROUNDS; round++) {
    const res = await deps.gateway.complete<string>({
      agent: 'ask_planner',
      promptVersion: deps.prompt.version,
      system: deps.prompt.text,
      messages,
      tools: [...TOOL_DEFINITIONS],
      signal: deps.signal,
      charge: round === 1, // the ask budget counts questions
      logFields: { round, asOfSeq: deps.ctx.data.snapshot.asOfSeq },
    });
    if (!res.ok) return { kind: 'failed', reason: res.reason, facts, rounds: round };

    const calls = res.raw.content.filter(isToolUse);
    if (calls.length === 0) {
      return facts.length > 0
        ? { kind: 'facts', facts, rounds: round }
        : { kind: 'refuse', reason: 'not_in_data', rounds: round };
    }

    const outcomes = calls.map((c) => ({ call: c, out: runTool(deps.ctx, c.name, c.input) }));
    const refusal = outcomes.find((o) => o.out.kind === 'cannot_answer');
    if (refusal && refusal.out.kind === 'cannot_answer') {
      return { kind: 'refuse', reason: refusal.out.reason, rounds: round };
    }
    for (const { out } of outcomes) if (out.kind === 'fact') facts.push(out.fact);

    // The assistant turn goes back unchanged (thinking blocks included), as the API expects.
    messages.push({ role: 'assistant', content: res.raw.content } as MessageParam);
    messages.push({
      role: 'user',
      content: outcomes.map(({ call, out }) =>
        out.kind === 'fact'
          ? {
              type: 'tool_result' as const,
              tool_use_id: call.id,
              content: JSON.stringify(out.fact),
            }
          : {
              type: 'tool_result' as const,
              tool_use_id: call.id,
              content: JSON.stringify({ error: out.kind === 'error' ? out.error : 'invalid' }),
              is_error: true,
            },
      ),
    });
  }
  return facts.length > 0
    ? { kind: 'facts', facts, rounds: PLANNER.MAX_ROUNDS }
    : { kind: 'refuse', reason: 'not_in_data', rounds: PLANNER.MAX_ROUNDS };
}
