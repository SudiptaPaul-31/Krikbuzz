// Password hashing (AUTHENTICATION.md §4.2). bcrypt cost 12 over a SHA-256 pre-hash: no 72-byte
// truncation, no NUL bytes reaching bcrypt, and every login does exactly one bcrypt comparison
// whether or not the email exists, so timing doesn't reveal which accounts exist.
import { createHash } from 'node:crypto';
import bcrypt from 'bcrypt';

export const BCRYPT_COST = 12;

/** SHA-256 → base64: 44 ASCII characters, whatever the password's length or script. */
const prehash = (password: string) =>
  createHash('sha256').update(password.normalize('NFKC'), 'utf8').digest('base64');

let dummyHash: Promise<string> | undefined;
/** A real hash of a throwaway value, compared against when the email is unknown. */
const getDummyHash = () =>
  (dummyHash ??= bcrypt.hash(prehash('timing-equaliser-not-a-password'), BCRYPT_COST));

export const hashPassword = (password: string): Promise<string> =>
  bcrypt.hash(prehash(password), BCRYPT_COST);

/** Always runs one bcrypt comparison; false when `hash` is null. */
export async function verifyPassword(password: string, hash: string | null): Promise<boolean> {
  const ok = await bcrypt.compare(prehash(password), hash ?? (await getDummyHash()));
  return hash !== null && ok;
}

/** Computes the dummy hash at boot so the first unknown-email login isn't slower than others. */
export async function warmPasswords(): Promise<void> {
  await getDummyHash();
}

export const needsRehash = (hash: string): boolean => bcrypt.getRounds(hash) < BCRYPT_COST;
