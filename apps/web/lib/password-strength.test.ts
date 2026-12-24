import { describe, expect, it } from 'vitest';
import { passwordStrength } from './password-strength';

describe('passwordStrength', () => {
  it.each([
    ['short', 0],
    ['password', 1],
    ['Cricket123', 1],
    ['aaaaaaaaaaaa', 1],
    ['abcdefgh', 1],
    ['mumbai-wins', 1],
    ['Mumbai-Wins7', 3],
    ['blue harbour lamp', 3],
    ['Blue Harbour Lamp 47', 4],
  ] as const)('%s → %i', (pw, expected) => {
    expect(passwordStrength(pw)).toBe(expected);
  });
});
