// Unit tests for the two-step, sealing, cookie and Google claim helpers (AUTHENTICATION.md
// §18–§19). TOTP is checked against RFC 6238 Appendix B (SHA-1 rows, last 6 digits).
import { describe, expect, it } from 'vitest';
import { claimsFromIdToken, GoogleError, pkceChallenge } from './google.js';
import { generateRecoveryCodes, hashRecoveryCode, isRecoveryCodeShape } from './recovery-codes.js';
import { safeNext } from './routes.js';
import { createSecretBox } from './secret-box.js';
import { createSignedCookies, readCookie } from './signed-cookie.js';
import {
  base32Decode,
  base32Encode,
  generateTotpSecret,
  hotp,
  otpauthUri,
  stepAt,
  verifyTotp,
} from './totp.js';

const RFC_SECRET = base32Encode(Buffer.from('12345678901234567890'));

describe('totp', () => {
  it.each([
    [59, '287082'],
    [1111111109, '081804'],
    [1111111111, '050471'],
    [1234567890, '005924'],
    [2000000000, '279037'],
  ])('RFC 6238 vector at %i s', (seconds, code) => {
    expect(hotp(base32Decode(RFC_SECRET), stepAt(seconds * 1000))).toBe(code);
    expect(verifyTotp(RFC_SECRET, code, seconds * 1000, null)).toBe(stepAt(seconds * 1000));
  });

  it('accepts one step of clock drift either way, not two', () => {
    const t = 1111111109 * 1000;
    expect(verifyTotp(RFC_SECRET, '081804', t + 30_000, null)).not.toBeNull();
    expect(verifyTotp(RFC_SECRET, '081804', t - 30_000, null)).not.toBeNull();
    expect(verifyTotp(RFC_SECRET, '081804', t + 61_000, null)).toBeNull();
  });

  it('refuses a step already used (replay)', () => {
    const t = 1111111109 * 1000;
    const step = verifyTotp(RFC_SECRET, '081804', t, null)!;
    expect(verifyTotp(RFC_SECRET, '081804', t, step)).toBeNull();
    expect(verifyTotp(RFC_SECRET, 'abcdef', t, null)).toBeNull();
  });

  it('base32 round-trips and secrets are 32 characters', () => {
    const buf = Buffer.from([0, 1, 2, 250, 255, 7, 9]);
    expect(base32Decode(base32Encode(buf))).toEqual(buf);
    expect(generateTotpSecret()).toMatch(/^[A-Z2-7]{32}$/);
  });

  it('builds an otpauth URI authenticator apps read', () => {
    const uri = otpauthUri('Krikbuzz Live', 'fan@example.com', 'JBSWY3DPEHPK3PXP');
    expect(uri).toBe(
      'otpauth://totp/Krikbuzz%20Live%3Afan%40example.com?secret=JBSWY3DPEHPK3PXP&issuer=Krikbuzz+Live&algorithm=SHA1&digits=6&period=30',
    );
  });
});

describe('secret box', () => {
  it('seals with a fresh IV and opens with the current or previous key', () => {
    const old = createSecretBox('old-secret-that-is-at-least-32-chars!!');
    const sealed = old.seal('JBSWY3DPEHPK3PXP');
    expect(sealed).not.toContain('JBSWY3DPEHPK3PXP');
    expect(old.seal('JBSWY3DPEHPK3PXP')).not.toBe(sealed);
    const rotated = createSecretBox(
      'new-secret-that-is-at-least-32-chars!!',
      'old-secret-that-is-at-least-32-chars!!',
    );
    expect(rotated.open(sealed)).toBe('JBSWY3DPEHPK3PXP');
    expect(createSecretBox('new-secret-that-is-at-least-32-chars!!').open(sealed)).toBeNull();
  });

  it('refuses a tampered value', () => {
    const box = createSecretBox('a-secret-that-is-at-least-32-characters');
    const sealed = box.seal('JBSWY3DPEHPK3PXP');
    // Change the second-to-last character (fully data, unlike the last one's padding bits) to a
    // different one: comparing it with itself, not the last character, so it always changes.
    const at = sealed.length - 2;
    const flipped = sealed.slice(0, at) + (sealed[at] === 'A' ? 'B' : 'A') + sealed.slice(at + 1);
    expect(flipped).not.toBe(sealed);
    expect(box.open(flipped)).toBeNull();
    expect(box.open('garbage')).toBeNull();
  });
});

describe('recovery codes', () => {
  it('makes 8 distinct xxxx-xxxx codes without look-alike characters', () => {
    const codes = generateRecoveryCodes();
    expect(codes).toHaveLength(8);
    expect(new Set(codes).size).toBe(8);
    for (const c of codes) expect(c).toMatch(/^[a-hj-km-np-z2-9]{4}-[a-hj-km-np-z2-9]{4}$/);
  });

  it('hashes case, dash and spaces away', () => {
    expect(hashRecoveryCode('ABCD-EFGH')).toBe(hashRecoveryCode('abcd efgh'));
    expect(isRecoveryCodeShape('abcdefgh')).toBe(true);
    expect(isRecoveryCodeShape('123456')).toBe(false);
  });
});

describe('signed cookies', () => {
  const cookies = createSignedCookies('a-secret-that-is-at-least-32-characters', 'test');

  it('round-trips until it expires', () => {
    const v = cookies.sign({ u: 'abc' }, 60, 1_000_000);
    expect(cookies.verify(v, 1_000_000)).toMatchObject({ u: 'abc' });
    expect(cookies.verify(v, 1_061_000)).toBeNull();
  });

  it('refuses another purpose, another key or an edit', () => {
    const v = cookies.sign({ u: 'abc' }, 60);
    expect(
      createSignedCookies('a-secret-that-is-at-least-32-characters', 'other').verify(v),
    ).toBeNull();
    expect(
      createSignedCookies('another-secret-at-least-32-characters!', 'test').verify(v),
    ).toBeNull();
    const [, sig] = v.split('.');
    const forged = `${Buffer.from(JSON.stringify({ u: 'admin', exp: 9e9 })).toString('base64url')}.${sig}`;
    expect(cookies.verify(forged)).toBeNull();
  });

  it('reads one cookie from a header', () => {
    expect(readCookie('a=1; kb_google_state=x%2Ey; b=2', 'kb_google_state')).toBe('x.y');
    expect(readCookie(undefined, 'a')).toBeUndefined();
  });
});

describe('Google ID token claims', () => {
  const NOW = 1_800_000_000_000;
  const token = (claims: Record<string, unknown>) =>
    `h.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.s`;
  const good = {
    iss: 'https://accounts.google.com',
    aud: 'client-1',
    exp: NOW / 1000 + 300,
    sub: '1234567890',
    email: 'Fan@Gmail.com',
    email_verified: true,
    name: 'Riya Sen',
  };

  it('reads a valid token, lower-casing the email', () => {
    expect(claimsFromIdToken(token(good), 'client-1', NOW)).toEqual({
      sub: '1234567890',
      email: 'fan@gmail.com',
      name: 'Riya Sen',
    });
  });

  it.each([
    ['another audience', { aud: 'client-2' }],
    ['another issuer', { iss: 'https://evil.example' }],
    ['an expired token', { exp: NOW / 1000 - 1 }],
    ['no subject', { sub: '' }],
  ])('rejects %s', (_n, change) => {
    expect(() => claimsFromIdToken(token({ ...good, ...change }), 'client-1', NOW)).toThrow(
      GoogleError,
    );
  });

  it('rejects an unverified email as its own reason', () => {
    try {
      claimsFromIdToken(token({ ...good, email_verified: false }), 'client-1', NOW);
      expect.unreachable();
    } catch (err) {
      expect((err as GoogleError).reason).toBe('unverified_email');
    }
  });

  it('PKCE S256 matches RFC 7636 Appendix B', () => {
    expect(pkceChallenge('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk')).toBe(
      'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
    );
  });
});

describe('safeNext', () => {
  it.each([
    ['/match/demo', '/match/demo'],
    ['//evil.example', '/'],
    ['/\\evil.example', '/'],
    ['https://evil.example', '/'],
    [undefined, '/'],
  ])('%s → %s', (input, out) => {
    expect(safeNext(input)).toBe(out);
  });
});
