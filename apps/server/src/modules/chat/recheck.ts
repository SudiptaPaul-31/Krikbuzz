// The background re-check (AGENTS §5.3): a message the inline moderator couldn't judge in time was
// published at once (`moderation_source = 'llm_async'`); here it is judged again with more time.
// A block removes it and tells every fan (`chat_removed`). The queue is bounded: past the limit a
// message stays visible and is logged, because the local filter has already passed it.
import type { ChatRemovedMessage } from '@krikbuzz/shared';
import PQueue from 'p-queue';
import type { Moderator } from '../../ai/agents/moderator.js';
import type { Logger } from '../../observability/logger.js';
import type { ChatRepo } from './repo.js';

export const RECHECK = { MAX_QUEUED: 1_000, CONCURRENCY: 2 } as const;

export interface RecheckQueue {
  add(job: { id: string; matchId: string; text: string }): void;
  idle(): Promise<void>;
  readonly size: number;
}

export function createRecheckQueue(deps: {
  moderator: Moderator;
  repo: Pick<ChatRepo, 'remove'>;
  publish?: ((matchId: string, message: ChatRemovedMessage) => void) | undefined;
  logger: Logger;
}): RecheckQueue {
  const log = deps.logger.child({ component: 'chat-recheck' });
  const queue = new PQueue({ concurrency: RECHECK.CONCURRENCY });

  async function run(id: string, matchId: string, text: string) {
    const verdict = await deps.moderator.classify(text, 'recheck');
    if (!verdict.ok) {
      log.warn(
        { id, matchId, reason: verdict.reason },
        'chat re-check failed; message stays visible',
      );
      return;
    }
    if (verdict.allowed) {
      log.info({ id, matchId }, 'chat re-check allowed');
      return;
    }
    const removed = await deps.repo.remove(id, verdict.category);
    log.info({ id, matchId, category: verdict.category, removed }, 'chat re-check blocked');
    if (removed) deps.publish?.(matchId, { type: 'chat_removed', matchId, id });
  }

  return {
    add({ id, matchId, text }) {
      if (queue.size + queue.pending >= RECHECK.MAX_QUEUED) {
        log.warn({ id, matchId }, 'chat re-check queue full; message stays visible');
        return;
      }
      queue
        .add(() => run(id, matchId, text))
        .catch((err: unknown) => log.error({ err, id }, 'chat re-check job failed'));
    },
    idle: () => queue.onIdle(),
    get size() {
      return queue.size + queue.pending;
    },
  };
}
