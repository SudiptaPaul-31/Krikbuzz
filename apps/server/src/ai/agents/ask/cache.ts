// Ask answers cached for 10 s per normalised question and snapshot (AGENTS §5.4): the same
// question about the same ball is answered once. Per instance; a miss only costs a fresh answer.
export const ASK_CACHE = { TTL_MS: 10_000, MAX_ENTRIES: 500 } as const;

/** Case, spacing and trailing punctuation don't make a different question. */
export const normaliseQuestion = (q: string) =>
  q
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/[?.!\s]+$/, '')
    .trim();

export function createAnswerCache(now: () => number = Date.now) {
  const entries = new Map<string, { answer: string; expires: number }>();
  const key = (question: string, asOfSeq: number) => `${asOfSeq}|${normaliseQuestion(question)}`;
  return {
    get(question: string, asOfSeq: number): string | null {
      const k = key(question, asOfSeq);
      const hit = entries.get(k);
      if (!hit) return null;
      if (hit.expires <= now()) {
        entries.delete(k);
        return null;
      }
      return hit.answer;
    },
    set(question: string, asOfSeq: number, answer: string) {
      if (entries.size >= ASK_CACHE.MAX_ENTRIES) {
        for (const [k, v] of entries) if (v.expires <= now()) entries.delete(k);
        if (entries.size >= ASK_CACHE.MAX_ENTRIES) entries.delete(entries.keys().next().value!);
      }
      entries.set(key(question, asOfSeq), { answer, expires: now() + ASK_CACHE.TTL_MS });
    },
  };
}
export type AnswerCache = ReturnType<typeof createAnswerCache>;
