import { describe, expect, it } from 'vitest';
import { parseForcedState } from './forced-state';

describe('parseForcedState', () => {
  it('reads the three states', () => {
    expect(parseForcedState('?state=loading')).toBe('loading');
    expect(parseForcedState('?state=empty')).toBe('empty');
    expect(parseForcedState('?tab=chat&state=error')).toBe('error');
  });

  it('ignores anything else', () => {
    expect(parseForcedState('')).toBeNull();
    expect(parseForcedState('?state=broken')).toBeNull();
    expect(parseForcedState('?state=')).toBeNull();
  });
});
