// Single-use recovery codes for two-step sign-in (AUTHENTICATION.md §19.4): 8 codes of 8
// characters from an alphabet without look-alikes (no 0/o, 1/l/i), shown once as `xxxx-xxxx`.
// Stored as SHA-256: they carry ~41 bits of randomness each, so a fast hash is enough.
import { createHash, randomInt } from 'node:crypto';

const ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';
export const RECOVERY_CODE_COUNT = 8;

export function generateRecoveryCodes(): string[] {
  return Array.from({ length: RECOVERY_CODE_COUNT }, () => {
    let s = '';
    for (let i = 0; i < 8; i++) s += ALPHABET[randomInt(ALPHABET.length)];
    return `${s.slice(0, 4)}-${s.slice(4)}`;
  });
}

/** Lower case, no dash or spaces: "ABCD-EFGH", "abcd efgh" and "abcdefgh" are one code. */
export const normaliseRecoveryCode = (code: string): string =>
  code.toLowerCase().replace(/[\s-]/g, '');

export const hashRecoveryCode = (code: string): string =>
  createHash('sha256').update(normaliseRecoveryCode(code)).digest('hex');

export const isRecoveryCodeShape = (code: string): boolean =>
  /^[a-z0-9]{8}$/.test(normaliseRecoveryCode(code));
