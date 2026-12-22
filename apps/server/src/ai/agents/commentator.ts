// The commentator (AGENTS §5.1, PRD M6a): one line per committed ball, written off the ball's
// path. The simulator hands each ball over after it has been broadcast and never waits; a bounded
// queue runs at most four jobs at once. Each job asks Claude only while fans are watching and the
// budget allows, checks the line against the ball's facts, and otherwise uses a template. The
// line is stored once (first writer wins) and then sent to fans as a `commentary` message.
import type { CommentaryMessage, WireBall } from '@krikbuzz/shared';
import PQueue from 'p-queue';
import type { Logger } from 'pino';
import { commentaryEvent, type BallFacts } from '../facts.js';
import type { Gateway } from '../llm.js';
import type { Prompt } from '../prompts.js';
import type { AiRepo } from '../repo.js';
import { commentaryTemplate } from '../templates/commentary.js';
import { verify } from '../verifier.js';

export const COMMENTATOR = {
  CONCURRENCY: 4,
  /** Waiting jobs beyond this get a template at once instead of queueing behind a slow API. */
  MAX_WAITING: 16,
  MAX_WORDS: 20,
} as const;

/** The facts the model is given: this one ball, nothing else (AGENTS §5.1). */
export function ballFacts(ball: WireBall): BallFacts {
  const f = {
    display: ball.display,
    batter: ball.batter.name,
    bowler: ball.bowler.name,
    runsBat: ball.runsBat,
    extras: ball.extras.type,
    extraRuns: ball.extras.runs,
    wicket: ball.wicket
      ? {
          kind: ball.wicket.kind,
          playerOut: ball.wicket.playerOut.name,
          fielder: ball.wicket.fielder?.name ?? null,
        }
      : null,
    score: `${ball.score.runs}/${ball.score.wickets}`,
    target: ball.score.target,
  };
  return { ...f, event: commentaryEvent({ ...f, extras: f.extras }) };
}

/** The user message: the facts as JSON inside <ball> tags, as in AGENTS §5.1. */
export const ballMessage = (facts: BallFacts) => `<ball>\n${JSON.stringify(facts)}\n</ball>`;

export type Line = { text: string; source: 'llm' | 'template'; why?: string; offending?: string[] };

/**
 * One ball's line from Claude, checked by the verifier, or the template on any failure. Shared by
 * the queue worker and the eval, so the eval measures exactly what fans get.
 */
export async function modelLine(
  deps: { gateway: Pick<Gateway, 'complete'>; prompt: Prompt },
  ball: WireBall,
  facts: BallFacts = ballFacts(ball),
): Promise<Line> {
  const template = () => commentaryTemplate(facts, ball.seq);
  const res = await deps.gateway.complete<string>({
    agent: 'commentator',
    promptVersion: deps.prompt.version,
    system: deps.prompt.text,
    messages: [{ role: 'user', content: ballMessage(facts) }],
    logFields: { seq: ball.seq },
  });
  if (!res.ok) return { text: template(), source: 'template', why: res.reason };
  const text = res.value.trim().replace(/^["“]|["”]$/g, '');
  const check = verify(text, facts, { maxWords: COMMENTATOR.MAX_WORDS, singleLine: true });
  if (!check.ok || text.length === 0) {
    return {
      text: template(),
      source: 'template',
      why: 'verifier_fail',
      offending: check.ok ? ['(empty)'] : check.offending,
    };
  }
  return { text, source: 'llm' };
}

export interface Commentator {
  /** Queues a committed ball. Returns at once; never throws. */
  enqueue(ball: WireBall): void;
  /** Resolves when every queued job has finished (tests and shutdown). */
  idle(): Promise<void>;
  readonly pending: number;
}

export function createCommentator(deps: {
  gateway: Pick<Gateway, 'complete'>;
  prompt: Prompt;
  repo: Pick<AiRepo, 'setCommentary'>;
  publish: (matchId: string, message: CommentaryMessage) => void;
  /** Fans connected across all instances; 0 means nobody would see the line. */
  fansConnected: () => Promise<number>;
  logger: Logger;
}): Commentator {
  const log = deps.logger.child({ component: 'commentator' });
  const queue = new PQueue({ concurrency: COMMENTATOR.CONCURRENCY });
  /** Template-only jobs run while the queue is backed up. */
  const outside = new Set<Promise<void>>();

  async function line(ball: WireBall, facts: BallFacts, useModel: boolean): Promise<Line> {
    const template = () => commentaryTemplate(facts, ball.seq);
    if (!useModel) return { text: template(), source: 'template', why: 'queue_full' };
    if ((await deps.fansConnected().catch(() => 1)) === 0) {
      return { text: template(), source: 'template', why: 'no_fans' };
    }
    return modelLine(deps, ball, facts);
  }

  async function job(ball: WireBall, useModel: boolean) {
    const facts = ballFacts(ball);
    const { text, source, why, offending } = await line(ball, facts, useModel);
    const written = await deps.repo.setCommentary(ball.matchId, ball.seq, text, source);
    // The model's line is never logged: only why a template was used, and what was invented.
    log.info({ seq: ball.seq, source, why, offending, written }, 'commentary');
    if (written) {
      deps.publish(ball.matchId, {
        type: 'commentary',
        matchId: ball.matchId,
        seq: ball.seq,
        text,
        source,
      });
    }
  }

  return {
    enqueue(ball) {
      // A replayed ball that already has a line needs nothing.
      if (ball.commentary !== null) return;
      const failed = (err: unknown) => log.error({ err, seq: ball.seq }, 'commentary job failed');
      // A backlog means Claude is slow: this ball gets its template now, outside the queue, so it
      // never waits behind calls that are still running.
      if (queue.size >= COMMENTATOR.MAX_WAITING) {
        const direct = job(ball, false).catch(failed);
        outside.add(direct);
        void direct.finally(() => outside.delete(direct));
        return;
      }
      queue.add(() => job(ball, true)).catch(failed);
    },
    idle: async () => {
      await Promise.all([queue.onIdle(), ...outside]);
    },
    get pending() {
      return queue.size + queue.pending + outside.size;
    },
  };
}
