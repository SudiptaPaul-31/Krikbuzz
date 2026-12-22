// Ask the match (API §4.7, AGENTS §5.4, FEATURES F12 step 5): snapshot → cache → planner →
// answerer → verifier, inside one 4 s deadline. The answer is grounded in this match's data as of
// `asOfSeq`, or a refusal, or (Claude down and no single obvious lookup) a 503.
import type { AskResponse } from '@krikbuzz/shared';
import { answer } from '../../ai/agents/ask/answerer.js';
import type { AnswerCache } from '../../ai/agents/ask/cache.js';
import { plan, type Plan } from '../../ai/agents/ask/planner.js';
import type { AskRepo } from '../../ai/agents/ask/repo.js';
import { runTool, toolContext, type ToolContext } from '../../ai/agents/ask/tools.js';
import type { ToolResult } from '../../ai/facts.js';
import type { Gateway } from '../../ai/llm.js';
import type { Prompts } from '../../ai/prompts.js';
import { answerTemplate } from '../../ai/templates/answers.js';
import { REFUSAL } from '../../ai/templates/refusal.js';
import { AppError } from '../../http/errors.js';
import type { Logger } from '../../observability/logger.js';
import type { MatchesService } from '../matches/service.js';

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

export function createAskService(deps: {
  repo: AskRepo;
  matches: Pick<MatchesService, 'directory'>;
  gateway: Pick<Gateway, 'complete'>;
  prompts: Pick<Prompts, 'ask-planner' | 'ask-answerer'>;
  cache: AnswerCache;
  logger: Logger;
  deadlineMs?: number;
}) {
  const log = deps.logger.child({ component: 'ask' });

  return {
    async ask(matchId: string, question: string): Promise<AskResponse> {
      if (!(await deps.matches.directory(matchId))) {
        throw new AppError('MATCH_NOT_FOUND', 'No such match.');
      }
      const data = await deps.repo.load(matchId);
      if (!data) throw new AppError('MATCH_NOT_FOUND', 'No such match.');
      const { asOfSeq } = data.snapshot;

      const cached = deps.cache.get(question, asOfSeq);
      if (cached) {
        log.info({ asOfSeq, outcome: 'cache' }, 'ask');
        return { answer: cached, asOfSeq };
      }

      const ctx = toolContext(data);
      const signal = AbortSignal.timeout(deps.deadlineMs ?? ASK.DEADLINE_MS);
      const planned: Plan = await plan({
        gateway: deps.gateway,
        prompt: deps.prompts['ask-planner'],
        ctx,
        question,
        signal,
      });

      let text: string;
      const logged: Record<string, unknown> = {
        asOfSeq,
        plan: planned.kind,
        rounds: planned.rounds,
      };
      if (planned.kind === 'refuse') {
        text = REFUSAL;
        logged.outcome = 'refused';
        logged.reason = planned.reason;
      } else if (planned.kind === 'facts') {
        const a = await answer({
          gateway: deps.gateway,
          prompt: deps.prompts['ask-answerer'],
          question,
          facts: planned.facts,
          signal,
        });
        text = a.text;
        logged.outcome = a.source === 'llm' ? 'llm' : 'template';
        if (a.source === 'template') Object.assign(logged, { why: a.why, offending: a.offending });
      } else {
        // Claude failed while planning: answer from what was gathered, or from the one lookup the
        // question obviously needs, else 503 (API §4.7).
        const facts =
          planned.facts.length > 0
            ? planned.facts
            : [singleLookup(ctx, question)].filter((f) => f !== null);
        logged.why = planned.reason;
        if (facts.length === 0) {
          log.info({ ...logged, outcome: 'unavailable' }, 'ask');
          throw new AppError('AI_UNAVAILABLE', "Couldn't answer right now. Try again in a moment.");
        }
        text = answerTemplate(facts)!;
        logged.outcome = 'template';
      }

      // The question text is never logged (AGENTS Part B5).
      log.info(logged, 'ask');
      deps.cache.set(question, asOfSeq, text);
      return { answer: text, asOfSeq };
    },
  };
}

export type AskService = ReturnType<typeof createAskService>;
