import type { WireBall } from '@krikbuzz/shared';
import { describe, expect, it } from 'vitest';
import { signalOf } from './umpire-signal';

const ball = (type: WireBall['extras']['type'], runs = 1) =>
  ({ extras: { type, runs }, runsBat: 0, wicket: null }) as unknown as WireBall;

describe('umpire signal', () => {
  it('signals a wide and a no-ball', () => {
    expect(signalOf(ball('wide'))).toBe('wide');
    expect(signalOf(ball('no_ball'))).toBe('no_ball');
  });

  it('stays down for legal balls, byes and leg byes', () => {
    expect(signalOf(ball('none', 0))).toBeNull();
    expect(signalOf(ball('bye'))).toBeNull();
    expect(signalOf(ball('leg_bye'))).toBeNull();
  });
});
