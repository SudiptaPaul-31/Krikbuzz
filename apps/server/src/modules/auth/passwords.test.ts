import bcrypt from 'bcrypt';
import { describe, expect, it } from 'vitest';
import { BCRYPT_COST, hashPassword, needsRehash, verifyPassword } from './passwords.js';

describe('passwords', () => {
  it('round-trips and rejects a wrong password', async () => {
    const hash = await hashPassword('correct-horse-9');
    expect(hash).toMatch(/^\$2b\$12\$/);
    expect(hash).toHaveLength(60);
    expect(await verifyPassword('correct-horse-9', hash)).toBe(true);
    expect(await verifyPassword('correct-horse-8', hash)).toBe(false);
  });

  it('does not truncate at bcrypt’s 72 bytes', async () => {
    const prefix = 'x'.repeat(80);
    const hash = await hashPassword(`${prefix}A`);
    expect(await verifyPassword(`${prefix}B`, hash)).toBe(false);
    expect(await verifyPassword(`${prefix}A`, hash)).toBe(true);
  });

  it('matches composed and decomposed forms of the same character (NFKC)', async () => {
    const hash = await hashPassword('caf\u00e9-password');
    expect(await verifyPassword('cafe\u0301-password', hash)).toBe(true);
  });

  it('keeps surrounding spaces as part of the secret', async () => {
    const hash = await hashPassword(' padded password ');
    expect(await verifyPassword('padded password', hash)).toBe(false);
  });

  it('returns false for a missing hash but still spends a bcrypt comparison', async () => {
    await verifyPassword('warm-up-password', null);
    const real = await hashPassword('some-password');
    const t0 = performance.now();
    await verifyPassword('some-password', real);
    const withHash = performance.now() - t0;
    const t1 = performance.now();
    expect(await verifyPassword('some-password', null)).toBe(false);
    const withoutHash = performance.now() - t1;
    expect(withoutHash).toBeGreaterThan(withHash * 0.5);
  });

  it('flags hashes below the current cost for rehashing', async () => {
    const weak = await bcrypt.hash('x', 4);
    expect(needsRehash(weak)).toBe(true);
    expect(needsRehash(await hashPassword('x'))).toBe(false);
    expect(BCRYPT_COST).toBe(12);
  });
});
