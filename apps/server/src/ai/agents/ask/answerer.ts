// The Ask answerer (AGENTS §5.4): a fresh call with no tools that may only word the facts the
// planner gathered. Its answer must pass the verifier against those facts; anything else (a
// refusal, a timeout, an invented number) gets the template built from the same facts.
import { AskAnswer } from '@krikbuzz/shared';
import type { ToolResult } from '../../facts.js';
import type { Gateway } from '../../llm.js';
import type { Prompt } from '../../prompts.js';
import { answerTemplate } from '../../templates/answers.js';
import { verify } from '../../verifier.js';
import { questionBlock } from './planner.js';

export type Answer =
  | { text: string; source: 'llm' }
  | { text: string; source: 'template'; why: string; offending?: string[] };

export async function answer(deps: {
  gateway: Pick<Gateway, 'complete'>;
  prompt: Prompt;
  question: string;
  facts: ToolResult[];
  signal: AbortSignal;
}): Promise<Answer> {
  const fallback = (why: string, offending?: string[]): Answer => ({
    text: answerTemplate(deps.facts)!,
    source: 'template',
    why,
    ...(offending ? { offending } : {}),
  });
  const res = await deps.gateway.complete({
    agent: 'ask_answerer',
    promptVersion: deps.prompt.version,
    system: deps.prompt.text,
    messages: [
      {
        role: 'user',
        content: `${questionBlock(deps.question)}\n<facts>\n${JSON.stringify(deps.facts)}\n</facts>`,
      },
    ],
    output: AskAnswer,
    signal: deps.signal,
  });
  if (!res.ok) return fallback(res.reason);
  const text = res.value.answer.trim();
  const check = verify(text, deps.facts);
  if (!check.ok) return fallback('verifier_fail', check.offending);
  return { text, source: 'llm' };
}
