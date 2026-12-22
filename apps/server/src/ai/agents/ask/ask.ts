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
import { runTool, type ToolContext } from './tools.js';

export const ASK = { DEADLINE_MS: 4_000 } as const;

/**
 * Questions one lookup answers, for when Claude can't plan (AGENTS §12): the score, the chase,
 * the top scorer or wicket-taker, extras, the partnership, boundaries, the latest balls.
 */
const SINGLE_LOOKUPS: ReadonlyArray<[RegExp, string, Record<string, unknown>]> = [
  [/\b(required|need(ed|s)?|to win|run rate required|asking rate)\b/i, 'get_required_rate', {}],
  [
    /\b(top|highest|leading|most runs|best bat)\w*\b.*\b(scor|bat|run)/i,
    'get_top_batters',
    { n: 3, innings: null },
  ],
  [
    /\b(most wickets|best bowl|leading wicket|top bowl|wicket[- ]taker)/i,
    'get_top_bowlers',
    { n: 3 },
  ],
  [/\b(extras|wides|no[- ]balls|byes)\b/i, 'get_extras', { innings: null }],
  [/\bpartnership\b/i, 'get_partnership', {}],
  [/\b(boundar(y|ies)|fours|sixes)\b/i, 'get_boundaries', { innings: null }],
  [/\blast (\d+ )?(balls?|deliver(y|ies))\b/i, 'get_last_balls', { n: 6 }],
  [/\b(score|how many runs|total|run rate)\b/i, 'get_score', {}],
];

export function singleLookup(ctx: ToolContext, question: string): ToolResult | null {
  for (const [pattern, tool, input] of SINGLE_LOOKUPS) {
    if (!pattern.test(question)) continue;
    const out = runTool(ctx, tool, input);
    return out.kind === 'fact' ? out.fact : null;
  }
  return null;
}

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
  // Claude failed while planning: answer from what was gathered, or from the one lookup the
  // question obviously needs; otherwise the route answers 503 (API §4.7).
  const lookup = planned.facts.length > 0 ? null : singleLookup(deps.ctx, deps.question);
  const facts = planned.facts.length > 0 ? planned.facts : lookup ? [lookup] : [];
  if (facts.length === 0) {
    return { ...base, text: null, outcome: 'unavailable', why: planned.reason, facts };
  }
  return { ...base, text: answerTemplate(facts)!, outcome: 'template', why: planned.reason, facts };
}
