// One Ask question end to end (AGENTS §5.4), shared by the route and the eval: planner →
// answerer → verifier, inside one deadline, with the refusal and template fallbacks. The caller
// supplies the snapshot's tool context; nothing here touches HTTP or the cache.
import type { ToolResult } from '../../facts.js';
import type { Gateway } from '../../llm.js';
import type { Prompts } from '../../prompts.js';
import { answerTemplate } from '../../templates/answers.js';
import { REFUSAL } from '../../templates/refusal.js';
import { answer } from './answerer.js';
import { plan } from './planner.js';
import { rulePlan } from './rules.js';
import type { ToolContext } from './tools.js';

export const ASK = { DEADLINE_MS: 4_000 } as const;

export interface AskOutcome {
  /** Null only when `outcome` is 'unavailable' (the route's 503). */
  text: string | null;
  outcome: 'llm' | 'template' | 'refused' | 'unavailable';
  /** Why a template, refusal or 503 was used. */
  why?: string;
  /** Tokens the model's answer invented, when the verifier rejected it. */
  offending?: string[];
  /** Facts the planner gathered (the answer may use only these). */
  facts: ToolResult[];
  rounds: number;
}

export async function askQuestion(deps: {
  gateway: Pick<Gateway, 'complete'>;
  prompts: Pick<Prompts, 'ask-planner' | 'ask-answerer'>;
  ctx: ToolContext;
  question: string;
  deadlineMs?: number;
}): Promise<AskOutcome> {
  const signal = AbortSignal.timeout(deps.deadlineMs ?? ASK.DEADLINE_MS);
  const planned = await plan({
    gateway: deps.gateway,
    prompt: deps.prompts['ask-planner'],
    ctx: deps.ctx,
    question: deps.question,
    signal,
  });
  const base = { rounds: planned.rounds };

  if (planned.kind === 'refuse') {
    return { ...base, text: REFUSAL, outcome: 'refused', why: planned.reason, facts: [] };
  }
  if (planned.kind === 'facts') {
    const a = await answer({
      gateway: deps.gateway,
      prompt: deps.prompts['ask-answerer'],
      question: deps.question,
      facts: planned.facts,
      signal,
    });
    return a.source === 'llm'
      ? { ...base, text: a.text, outcome: 'llm', facts: planned.facts }
      : {
          ...base,
          text: a.text,
          outcome: 'template',
          why: a.why,
          facts: planned.facts,
          ...(a.offending ? { offending: a.offending } : {}),
        };
  }
  // Claude failed while planning: answer from what was gathered, or plan by rule (refuse what the
  // data can't answer, else the tools the question names); otherwise the route answers 503.
  if (planned.facts.length > 0) {
    return {
      ...base,
      text: answerTemplate(planned.facts)!,
      outcome: 'template',
      why: planned.reason,
      facts: planned.facts,
    };
  }
  const rule = rulePlan(deps.ctx, deps.question);
  if (rule?.kind === 'refuse') {
    return { ...base, text: REFUSAL, outcome: 'refused', why: rule.reason, facts: [] };
  }
  if (!rule) return { ...base, text: null, outcome: 'unavailable', why: planned.reason, facts: [] };
  return {
    ...base,
    text: answerTemplate(rule.facts)!,
    outcome: 'template',
    why: planned.reason,
    facts: rule.facts,
  };
}
