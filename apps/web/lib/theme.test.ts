import { describe, expect, it } from 'vitest';
import { parseChoice, resolveTheme, THEME_SCRIPT } from './theme';

const at = (hour: number, minute = 0) => new Date(2026, 11, 24, hour, minute);

describe('theme', () => {
  it('defaults to day for anything unknown', () => {
    expect(parseChoice(null)).toBe('day');
    expect(parseChoice('dark')).toBe('day');
    expect(parseChoice('night')).toBe('night');
    expect(parseChoice('auto')).toBe('auto');
  });

  it('keeps a fixed choice whatever the time', () => {
    expect(resolveTheme('day', at(22))).toBe('day');
    expect(resolveTheme('night', at(10))).toBe('night');
  });

  it('auto is light from 6 am until 6 pm and dark otherwise', () => {
    expect(resolveTheme('auto', at(5, 59))).toBe('night');
    expect(resolveTheme('auto', at(6))).toBe('day');
    expect(resolveTheme('auto', at(17, 59))).toBe('day');
    expect(resolveTheme('auto', at(18))).toBe('night');
    expect(resolveTheme('auto', at(0))).toBe('night');
  });

  it('the head script follows the same rules', () => {
    for (const [stored, hour, want] of [
      [null, 22, 'day'],
      ['night', 10, 'night'],
      ['auto', 9, 'day'],
      ['auto', 19, 'night'],
      ['auto', 5, 'night'],
    ] as const) {
      const root = { dataset: {} as Record<string, string> };
      const meta = { content: '', setAttribute: (_: string, v: string) => (meta.content = v) };
      const RealDate = Date;
      const run = new Function('localStorage', 'document', 'Date', THEME_SCRIPT);
      run(
        { getItem: () => stored },
        { documentElement: root, querySelector: () => meta },
        class extends RealDate {
          constructor() {
            super(2026, 11, 24, hour);
          }
        },
      );
      expect(root.dataset.theme).toBe(want);
      expect(meta.content).toBe(want === 'night' ? '#0a0b0d' : '#f5f6f8');
    }
  });
});
