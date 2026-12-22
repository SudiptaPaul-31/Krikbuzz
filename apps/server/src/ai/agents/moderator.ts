// The moderator and re-checker (AGENTS §5.2–5.3, PRD M5): Claude's verdict on a chat message that
// already passed the local filter. The message goes to Claude as data inside <chat_message> tags;
// the reply is a ModerationResult (structured output, validated). Inline calls have 1.5 s and no
// retries; the background re-check uses the same prompt with more effort, 10 s and two retries.
import { ModerationResult, type BlockCategory } from '@krikbuzz/shared';
import type { Logger } from 'pino';
import type { FailureReason, Gateway } from '../llm.js';
import type { Prompt } from '../prompts.js';

export type Verdict =
  | { ok: true; allowed: true }
  | { ok: true; allowed: false; category: BlockCategory }
  /**
   * No verdict. `retry` says whether a background re-check could still give one: not when AI is
   * off or the moderator budget is spent, since the re-check would hit the same wall.
   */
  | { ok: false; reason: FailureReason; retry: boolean };

export interface Moderator {
  classify(text: string, mode?: 'inline' | 'recheck'): Promise<Verdict>;
}

/**
 * The user message. A message that writes the closing tag itself cannot end the data early: tag
 * look-alikes are defused before wrapping (AGENTS §7 prompt injection).
 */
export function chatMessage(text: string): string {
  const safe = text.replace(/<\s*\/?\s*chat_message\s*>/gi, (tag) =>
    tag.replace(/</g, '‹').replace(/>/g, '›'),
  );
  return `<chat_message>\n${safe}\n</chat_message>`;
}

const NO_RETRY: ReadonlySet<FailureReason> = new Set(['disabled', 'budget']);

export function createModerator(deps: {
  gateway: Pick<Gateway, 'complete'>;
  prompt: Prompt;
  logger: Logger;
}): Moderator {
  const log = deps.logger.child({ component: 'moderator' });
  return {
    async classify(text, mode = 'inline') {
      const res = await deps.gateway.complete({
        agent: mode === 'inline' ? 'moderator' : 'rechecker',
        promptVersion: deps.prompt.version,
        system: deps.prompt.text,
        messages: [{ role: 'user', content: chatMessage(text) }],
        output: ModerationResult,
      });
      if (!res.ok) return { ok: false, reason: res.reason, retry: !NO_RETRY.has(res.reason) };
      const { allowed, category } = res.value;
      if (allowed && category === 'ok') return { ok: true, allowed: true };
      // A contradictory verdict ("not allowed, ok", or "allowed, abuse") is treated as a block:
      // the cost of a wrong block is one retyped message, the cost of a wrong allow is abuse on
      // screen. It is logged so the eval can catch a prompt that produces it.
      if (allowed || category === 'ok')
        log.warn({ allowed, category, mode }, 'contradictory moderation verdict');
      return { ok: true, allowed: false, category: category === 'ok' ? 'abuse' : category };
    },
  };
}
