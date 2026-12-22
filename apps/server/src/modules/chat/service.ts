// The chat pipeline (API §4.6, FEATURES F9 step 4). Routes have already authenticated, validated
// and rate-limited (blocked attempts count); this runs the moderation gates, stores, then
// publishes. Cheapest first: local filter, then the Claude moderator (task 3.5), then the write.
import type { BlockCategory, ChatEventMessage, ChatMessage, PublicUser } from '@krikbuzz/shared';
import { uuidv7 } from 'uuidv7';
import { AppError } from '../../http/errors.js';
import type { Logger } from '../../observability/logger.js';
import type { MatchesService } from '../matches/service.js';
import type { Moderator } from '../../ai/agents/moderator.js';
import { localFilter } from './moderation/local-filter.js';
import type { RecheckQueue } from './recheck.js';
import type { ChatRepo, ChatRow, ModerationSource } from './repo.js';

export type { Moderator } from '../../ai/agents/moderator.js';

const notFound = () => new AppError('MATCH_NOT_FOUND', 'No such match.');

export const toChatMessage = (row: ChatRow): ChatMessage => ({
  id: row.id,
  user: { name: row.authorName },
  text: row.text,
  ts: row.createdAt.getTime(),
});

export function createChatService(deps: {
  repo: ChatRepo;
  matches: Pick<MatchesService, 'directory'>;
  logger: Logger;
  /** Sends a chat event to every instance's hub; absent in tests that don't need it. */
  publish?: ((matchId: string, message: ChatEventMessage) => void) | undefined;
  /** The Claude gate (AGENTS §5.2); without it, messages that pass the local filter are 'local'. */
  moderator?: Moderator | undefined;
  /** Where messages the moderator couldn't judge in time go for a second look (AGENTS §5.3). */
  recheck?: Pick<RecheckQueue, 'add'> | undefined;
  newId?: () => string;
}) {
  const log = deps.logger.child({ component: 'chat' });
  const newId = deps.newId ?? uuidv7;

  async function block(
    user: PublicUser,
    matchId: string,
    text: string,
    category: BlockCategory,
    source: ModerationSource,
  ): Promise<never> {
    // Stored for the 30-day audit window (DATABASE §11), never shown or paged.
    await deps.repo.insert({
      id: newId(),
      matchId,
      userId: user.id,
      authorName: user.name,
      text,
      status: 'blocked',
      category,
      source,
    });
    log.info({ matchId, userId: user.id, category, source }, 'chat message blocked');
    throw new AppError('MESSAGE_BLOCKED', 'This message breaks the chat rules.', { category });
  }

  return {
    async send(user: PublicUser, matchId: string, text: string): Promise<ChatMessage> {
      if (!(await deps.matches.directory(matchId))) throw notFound();

      const local = localFilter(text);
      if (!local.allowed) return block(user, matchId, text, local.category, 'local');

      // Claude's verdict, or none: AI off or out of budget leaves the local filter's pass
      // ('local'); a timeout, error or open breaker publishes now and re-checks later.
      let source: ModerationSource = 'local';
      if (deps.moderator) {
        const ai = await deps.moderator.classify(text);
        if (ai.ok && !ai.allowed) return block(user, matchId, text, ai.category, 'llm');
        if (ai.ok) source = 'llm';
        else if (ai.retry && deps.recheck) source = 'llm_async';
      }

      const row = await deps.repo.insert({
        id: newId(),
        matchId,
        userId: user.id,
        authorName: user.name,
        text,
        status: 'visible',
        category: 'ok',
        source,
      });
      const message = toChatMessage(row);
      deps.publish?.(matchId, { type: 'chat', matchId, ...message });
      if (source === 'llm_async') deps.recheck?.add({ id: row.id, matchId, text });
      return message;
    },

    async page(
      matchId: string,
      before: string | undefined,
      limit: number,
    ): Promise<{ messages: ChatMessage[]; nextBefore?: string }> {
      if (!(await deps.matches.directory(matchId))) throw notFound();
      const rows = await deps.repo.page(matchId, before ?? null, limit + 1);
      const messages = rows.slice(0, limit).map(toChatMessage);
      return rows.length > limit ? { messages, nextBefore: messages.at(-1)!.id } : { messages };
    },
  };
}

export type ChatService = ReturnType<typeof createChatService>;
