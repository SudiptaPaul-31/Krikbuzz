// What the AI agents write (DATABASE §5.6). Only this file and Ask's read-only tools touch SQL.
import { and, eq, isNull } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { balls } from '../db/schema.js';

export function createAiRepo(db: Db) {
  return {
    /**
     * Stores a ball's commentary once. `commentary IS NULL` makes it first-writer-wins, so a job
     * retried after a leader change never overwrites a line fans already saw. True if written.
     */
    async setCommentary(
      matchId: string,
      seq: number,
      text: string,
      source: 'llm' | 'template',
    ): Promise<boolean> {
      const rows = await db
        .update(balls)
        .set({ commentary: text, commentarySource: source })
        .where(and(eq(balls.matchId, matchId), eq(balls.seq, seq), isNull(balls.commentary)))
        .returning({ seq: balls.seq });
      return rows.length === 1;
    },
  };
}

export type AiRepo = ReturnType<typeof createAiRepo>;
