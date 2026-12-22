// Ask the match (API §4.7, AGENTS §5.4, FEATURES F12 step 5): snapshot → cache → the shared Ask
// flow (`askQuestion`). The answer is grounded in this match's data as of `asOfSeq`, or a
// refusal, or (Claude down and no single obvious lookup) a 503.
import type { AskResponse } from '@krikbuzz/shared';
import { askQuestion } from '../../ai/agents/ask/ask.js';
import type { AnswerCache } from '../../ai/agents/ask/cache.js';
import type { AskRepo } from '../../ai/agents/ask/repo.js';
import { toolContext } from '../../ai/agents/ask/tools.js';
import type { Gateway } from '../../ai/llm.js';
import type { Prompts } from '../../ai/prompts.js';
import { AppError } from '../../http/errors.js';
import type { Logger } from '../../observability/logger.js';
import type { MatchesService } from '../matches/service.js';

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

      const out = await askQuestion({
        gateway: deps.gateway,
        prompts: deps.prompts,
        ctx: toolContext(data),
        question,
        ...(deps.deadlineMs ? { deadlineMs: deps.deadlineMs } : {}),
      });
      // The question text is never logged (AGENTS Part B5).
      log.info(
        {
          asOfSeq,
          outcome: out.outcome,
          why: out.why,
          offending: out.offending,
          rounds: out.rounds,
        },
        'ask',
      );
      if (out.text === null) {
        throw new AppError('AI_UNAVAILABLE', "Couldn't answer right now. Try again in a moment.");
      }
      deps.cache.set(question, asOfSeq, out.text);
      return { answer: out.text, asOfSeq };
    },
  };
}

export type AskService = ReturnType<typeof createAskService>;
