// What the AI agents must return (AGENTS §5). The server sends these schemas to Claude as
// structured-output formats and validates every reply with them; the web app reads the same shapes
// in `innings_summary` messages and Ask answers.
import { z } from 'zod';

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
