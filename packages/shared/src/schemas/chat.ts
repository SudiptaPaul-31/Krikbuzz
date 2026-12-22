// Fan chat (API.md §3.8, §4.6; PRD M5).
import { z } from 'zod';
import { PAGE_LIMITS, TEXT_LIMITS } from '../constants.js';
import { Uuid } from './common.js';

/** Line breaks and tabs become spaces; every other control or format character is dropped. */
export function sanitizeChatText(raw: string): string {
  return raw
    .replace(/[\r\n\t\u2028\u2029]+/g, ' ')
    .replace(/[\p{Cc}\p{Cf}]/gu, '')
    .trim();
}

/** Characters as Postgres counts them (code points), not UTF-16 units. */
export const chatLength = (text: string): number => [...text].length;

/** `POST /api/matches/:id/chat`: 1–280 characters after sanitising. */
export const ChatBody = z.object({
  text: z
    .string()
    .max(TEXT_LIMITS.CHAT_MAX * 8) // cheap bound before any work; the body is ≤ 10 KB anyway
    .transform(sanitizeChatText)
    .refine((t) => t.length > 0, 'Message is empty.')
    .refine((t) => chatLength(t) <= TEXT_LIMITS.CHAT_MAX, {
      message: `At most ${TEXT_LIMITS.CHAT_MAX} characters.`,
    }),
});
export type ChatBody = z.output<typeof ChatBody>;

/** `GET /api/matches/:id/chat?before=<id>&limit=<n>`. */
export const ChatPageQuery = z.object({
  before: Uuid.optional(),
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(PAGE_LIMITS.CHAT_MAX)
    .optional()
    .transform((v) => v ?? PAGE_LIMITS.CHAT_DEFAULT),
});
export type ChatPageQuery = z.output<typeof ChatPageQuery>;

/** API §3.8. `ts` is the server's receive time in epoch milliseconds. */
export const ChatMessage = z.strictObject({
  id: Uuid,
  user: z.strictObject({ name: z.string() }),
  text: z.string(),
  ts: z.number().int(),
});
export type ChatMessage = z.infer<typeof ChatMessage>;

/** `details.category` of 422 `MESSAGE_BLOCKED`. */
export const BlockCategory = z.enum(['abuse', 'hate', 'sexual', 'threat', 'spam', 'pii', 'link']);
export type BlockCategory = z.infer<typeof BlockCategory>;
