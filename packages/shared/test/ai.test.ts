// AI output schemas (AGENTS §5): what Claude's structured replies must match.
import { describe, expect, it } from 'vitest';
import { AskAnswer, InningsSummary, ModerationResult } from '../src/index.js';

describe('ModerationResult', () => {
  it('accepts a verdict in one of the six categories', () => {
    expect(ModerationResult.parse({ allowed: true, category: 'ok' })).toEqual({
      allowed: true,
      category: 'ok',
    });
    expect(ModerationResult.safeParse({ allowed: false, category: 'threat' }).success).toBe(true);
  });
  it.each([
    [{ allowed: 'no', category: 'abuse' }],
    [{ allowed: false, category: 'pii' }],
    [{ allowed: false }],
  ])('rejects %j', (value) => {
    expect(ModerationResult.safeParse(value).success).toBe(false);
  });
});

describe('AskAnswer', () => {
  it('needs a non-empty answer of at most 400 characters', () => {
    expect(AskAnswer.safeParse({ answer: 'As of 14.3 overs, 141/4.' }).success).toBe(true);
    expect(AskAnswer.safeParse({ answer: '' }).success).toBe(false);
    expect(AskAnswer.safeParse({ answer: 'x'.repeat(401) }).success).toBe(false);
  });
});

describe('InningsSummary', () => {
  const ok = { summary: 'Mumbai made 179/6.', highlights: ['a', 'b', 'c'] };
  it('needs a summary and exactly three highlights of at most 140 characters', () => {
    expect(InningsSummary.safeParse(ok).success).toBe(true);
    expect(InningsSummary.safeParse({ ...ok, highlights: ['a', 'b'] }).success).toBe(false);
    expect(InningsSummary.safeParse({ ...ok, highlights: ['a', 'b', 'c', 'd'] }).success).toBe(
      false,
    );
    expect(
      InningsSummary.safeParse({ ...ok, highlights: ['a', 'b', 'x'.repeat(141)] }).success,
    ).toBe(false);
    expect(InningsSummary.safeParse({ ...ok, summary: 'x'.repeat(601) }).success).toBe(false);
  });
});
