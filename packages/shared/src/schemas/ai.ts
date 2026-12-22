// What the AI agents must return (AGENTS §5). The server sends these schemas to Claude as
// structured-output formats and validates every reply with them; the web app reads the same shapes
// in `innings_summary` messages and Ask answers.
import { z } from 'zod';
import { TEXT_LIMITS } from '../constants.js';
import { chatLength } from '../text.js';
import { sanitizeChatText } from './chat.js';

/** The moderator's and re-checker's verdict on one chat message (AGENTS §5.2). */
export const ModerationResult = z.object({
  allowed: z.boolean(),
  category: z.enum(['ok', 'abuse', 'hate', 'sexual', 'threat', 'spam']),
});
export type ModerationResult = z.infer<typeof ModerationResult>;

/** The Ask answerer's reply (AGENTS §5.4); at most 50 words is asked for in the prompt. */
export const AskAnswer = z.object({ answer: z.string().min(1).max(400) });
export type AskAnswer = z.infer<typeof AskAnswer>;

/** The innings summary card (AGENTS §5.5). */
export const InningsSummary = z.object({
  summary: z.string().min(1).max(600),
  highlights: z.array(z.string().min(1).max(140)).length(3),
});
export type InningsSummary = z.infer<typeof InningsSummary>;

/** `POST /api/matches/:id/ask` body (API §4.7): 1–300 characters, sanitised like chat. */
export const AskBody = z.object({
  question: z
    .string()
    .max(TEXT_LIMITS.ASK_MAX * 8)
    .transform(sanitizeChatText)
    .refine((t) => t.length > 0, 'Question is empty.')
    .refine((t) => chatLength(t) <= TEXT_LIMITS.ASK_MAX, {
      message: `At most ${TEXT_LIMITS.ASK_MAX} characters.`,
    }),
});
export type AskBody = z.output<typeof AskBody>;

/** The 200 body: the answer, and the ball it describes the match as of. */
export const AskResponse = z.object({
  answer: z.string().min(1),
  asOfSeq: z.number().int().min(0),
});
export type AskResponse = z.infer<typeof AskResponse>;

/** `GET /api/matches/:id/summary?innings=1|2&game=<n>` (API §4.8); both optional. */
export const SummaryQuery = z.object({
  innings: z.coerce
    .number()
    .int()
    .pipe(z.union([z.literal(1), z.literal(2)]))
    .optional(),
  game: z.coerce.number().int().min(1).max(1_000_000).optional(),
});
export type SummaryQuery = z.infer<typeof SummaryQuery>;
