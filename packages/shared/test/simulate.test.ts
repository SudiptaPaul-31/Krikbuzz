import { describe, expect, it } from 'vitest';
import { SimulateBody } from '../src/schemas/simulate.js';

describe('SimulateBody', () => {
  it.each([
    { action: 'start' },
    { action: 'pause' },
    { action: 'resume' },
    { action: 'step' },
    { action: 'reset' },
    { action: 'speed', intervalMs: 1000 },
    { action: 'speed', intervalMs: 3000 },
    { action: 'force', wicket: true },
    { action: 'force', runs: 0 },
    { action: 'force', runs: 6 },
  ])('accepts %o', (body) => {
    expect(SimulateBody.parse(body)).toEqual(body);
  });

  it.each([
    ['an unknown action', { action: 'explode' }],
    ['no action', {}],
    ['a fast interval', { action: 'speed', intervalMs: 999 }],
    ['a slow interval', { action: 'speed', intervalMs: 3001 }],
    ['a fractional interval', { action: 'speed', intervalMs: 1500.5 }],
    ['force with both', { action: 'force', wicket: true, runs: 4 }],
    ['force with neither', { action: 'force' }],
    ['force runs 5', { action: 'force', runs: 5 }],
    ['force wicket false', { action: 'force', wicket: false }],
    ['extra fields', { action: 'pause', extra: 1 }],
  ])('rejects %s', (_name, body) => {
    expect(SimulateBody.safeParse(body).success).toBe(false);
  });
});
