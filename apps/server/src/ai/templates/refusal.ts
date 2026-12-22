// Fixed replies for Ask the match (AGENTS §5.4, §12). Not verified: they contain no facts.

export type CannotAnswerReason = 'not_in_data' | 'future' | 'other_match' | 'off_topic';

/** The planner called `cannot_answer`, or gathered nothing. */
export const REFUSAL =
  "I can only answer from this match's ball-by-ball data, and it doesn't cover that.";

const BY_REASON: Readonly<Record<CannotAnswerReason, string>> = {
  not_in_data: REFUSAL,
  future:
    "I can't predict what happens next. I can only answer from this match's ball-by-ball data.",
  other_match: 'I only know about the match being played here, from its ball-by-ball data.',
  off_topic: 'I can only answer questions about this match, from its ball-by-ball data.',
};

export const refusalFor = (reason: CannotAnswerReason): string => BY_REASON[reason];

/** Claude is down and no single tool answers the question (API 503 `AI_UNAVAILABLE`). */
export const UNAVAILABLE = "Couldn't answer right now. Try again in a moment.";
