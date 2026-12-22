// Chat storage (DATABASE §4.6, §5.5): one insert per message (blocked ones too, for the audit
// window) and keyset pages on the partial feed index.
import { and, desc, eq, lt, sql } from 'drizzle-orm';
import type { Db } from '../../db/client.js';
import { chatMessages } from '../../db/schema.js';

export type ChatStatus = 'visible' | 'blocked' | 'removed';
export type ModerationSource = 'local' | 'llm' | 'llm_async';

export interface NewChatMessage {
  id: string;
  matchId: string;
  userId: string;
  authorName: string;
  text: string;
  status: ChatStatus;
  category: string | null;
  source: ModerationSource;
}

export interface ChatRow {
  id: string;
  authorName: string;
  text: string;
  createdAt: Date;
}

export function createChatRepo(db: Db) {
  return {
    async insert(m: NewChatMessage): Promise<ChatRow> {
      const [row] = await db
        .insert(chatMessages)
        .values({
          id: m.id,
          matchId: m.matchId,
          userId: m.userId,
          authorName: m.authorName,
          text: m.text,
          status: m.status,
          moderationCategory: m.category,
          moderationSource: m.source,
        })
        .returning({
          id: chatMessages.id,
          authorName: chatMessages.authorName,
          text: chatMessages.text,
          createdAt: chatMessages.createdAt,
        });
      return row!;
    },

    /**
     * The re-checker's block (AGENTS §5.3): a visible message becomes `removed`. Only a visible
     * row changes, so a repeat is harmless. True if this call removed it.
     */
    async remove(id: string, category: string): Promise<boolean> {
      const rows = await db
        .update(chatMessages)
        .set({ status: 'removed', moderationCategory: category })
        .where(and(eq(chatMessages.id, id), eq(chatMessages.status, 'visible')))
        .returning({ id: chatMessages.id });
      return rows.length === 1;
    },

    /** Visible messages, newest first, older than `before` (DATABASE §5.5): one index range scan. */
    async page(matchId: string, before: string | null, limit: number): Promise<ChatRow[]> {
      return db
        .select({
          id: chatMessages.id,
          authorName: chatMessages.authorName,
          text: chatMessages.text,
          createdAt: chatMessages.createdAt,
        })
        .from(chatMessages)
        .where(
          and(
            eq(chatMessages.matchId, matchId),
            sql`${chatMessages.status} = 'visible'`,
            before === null ? undefined : lt(chatMessages.id, before),
          ),
        )
        .orderBy(desc(chatMessages.id))
        .limit(limit);
    },
  };
}

export type ChatRepo = ReturnType<typeof createChatRepo>;
