import { chatLength } from '@krikbuzz/shared';
import { describe, expect, it } from 'vitest';
import { EMOJI } from './emoji';

describe('chat emoji set', () => {
  it('has 24 distinct emoji, each one character long', () => {
    expect(EMOJI).toHaveLength(24);
    expect(new Set(EMOJI.map((e) => e.char)).size).toBe(24);
    for (const e of EMOJI) expect(chatLength(e.char)).toBe(1);
  });

  it('labels every emoji in plain lower-case words', () => {
    for (const e of EMOJI) expect(e.label).toMatch(/^[a-z][a-z ]+$/);
  });
});
