import { describe, expect, it } from 'vitest';
import { RAIN_MS, rainFor } from './boundary-rain';

describe('boundary rain', () => {
  it('is the same for the same ball and different for the next', () => {
    expect(rainFor(1842)).toEqual(rainFor(1842));
    expect(rainFor(1843)).not.toEqual(rainFor(1842));
  });

  it('spreads 24 drops across the width, each finished before the rain is removed', () => {
    const drops = rainFor(77);
    expect(drops).toHaveLength(24);
    for (const d of drops) {
      expect(d.left).toBeGreaterThanOrEqual(0);
      expect(d.left).toBeLessThan(100);
      expect(d.delay + d.duration).toBeLessThan(RAIN_MS);
      expect(d.fill).toMatch(/^var\(--[a-z-]+\)$/);
    }
    // Every quarter of the screen gets some.
    for (let q = 0; q < 4; q += 1) {
      expect(drops.some((d) => d.left >= q * 25 && d.left < (q + 1) * 25)).toBe(true);
    }
  });

  it('uses several colours in one rain', () => {
    expect(new Set(rainFor(5).map((d) => d.fill)).size).toBeGreaterThanOrEqual(3);
  });
});
