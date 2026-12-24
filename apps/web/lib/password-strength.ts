// A small, dependency-free strength estimate for the new-password fields (AUTHENTICATION.md
// §4.1). Guidance only: the server's rule stays 8–128 characters, and the breach check
// (lib/breach-check.ts) catches the passwords people actually reuse.
export type Strength = 0 | 1 | 2 | 3 | 4;

export const STRENGTH_LABELS: Record<Strength, string> = {
  0: 'Too short',
  1: 'Weak',
  2: 'Fair',
  3: 'Good',
  4: 'Strong',
};

const COMMON = new Set([
  'password',
  'password1',
  'password123',
  '12345678',
  '123456789',
  '1234567890',
  'qwertyuiop',
  'qwerty123',
  'iloveyou',
  'cricket',
  'cricket123',
  'india123',
  'sachin10',
  'krikbuzz',
  'letmein1',
  'welcome1',
  'admin123',
  'abc12345',
  '11111111',
  '00000000',
]);

const SEQUENCES = ['abcdefghijklmnopqrstuvwxyz', '01234567890', 'qwertyuiopasdfghjklzxcvbnm'];

/** True when 4+ characters run in a row along a sequence ("abcd", "4321", "qwer"). */
function hasRun(lower: string): boolean {
  for (const seq of SEQUENCES) {
    for (let i = 0; i + 4 <= lower.length; i++) {
      const part = lower.slice(i, i + 4);
      if (seq.includes(part) || seq.includes([...part].reverse().join(''))) return true;
    }
  }
  return false;
}

export function passwordStrength(password: string): Strength {
  if (password.length < 8) return 0;
  const lower = password.toLowerCase();
  if (COMMON.has(lower) || /^(.)\1+$/.test(password)) return 1;
  const classes = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((r) => r.test(password)).length;
  let score = 1;
  if (password.length >= 12) score++;
  if (password.length >= 16) score++;
  if (classes >= 3) score++;
  if (classes === 1 && password.length < 16) score--;
  if (hasRun(lower)) score--;
  if (/(.)\1{2,}/.test(password)) score--;
  return Math.max(1, Math.min(4, score)) as Strength;
}
