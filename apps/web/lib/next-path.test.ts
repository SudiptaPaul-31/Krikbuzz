import { describe, expect, it } from 'vitest';
import { nextPath } from './next-path';

describe('nextPath', () => {
  it('keeps a local path', () => {
    expect(nextPath('?next=%2Fmatch%2Fdemo')).toBe('/match/demo');
  });
  it('refuses other sites and anything odd', () => {
    for (const bad of [
      '?next=%2F%2Fevil.com',
      '?next=%2F%5Cevil.com',
      '?next=https%3A%2F%2Fevil.com',
      '?next=',
      '',
    ]) {
      expect(nextPath(bad)).toBe('/');
    }
  });
});
