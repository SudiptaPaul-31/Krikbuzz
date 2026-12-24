import { describe, expect, it } from 'vitest';
import { parsePalette } from './palette';

describe('parsePalette', () => {
  it('reads the three previews', () => {
    expect(parsePalette('?palette=stadium')).toBe('stadium');
    expect(parsePalette('?state=empty&palette=pitch')).toBe('pitch');
    expect(parsePalette('?palette=pop')).toBe('pop');
  });

  it('ignores anything else', () => {
    expect(parsePalette('')).toBeNull();
    expect(parsePalette('?palette=')).toBeNull();
    expect(parsePalette('?palette=neon')).toBeNull();
    expect(parsePalette('?palette=POP')).toBeNull();
  });
});
