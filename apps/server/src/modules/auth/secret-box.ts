// Seals small secrets (authenticator keys) at rest with AES-256-GCM. The key is derived from
// JWT_SECRET with HKDF, and JWT_SECRET_PREVIOUS still opens old values during a rotation
// (AUTHENTICATION.md §19.3). A database dump alone can't produce sign-in codes.
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';

const VERSION = 'v1';
const derive = (secret: string) =>
  Buffer.from(hkdfSync('sha256', secret, 'krikbuzz', 'totp-secret-v1', 32));

export interface SecretBox {
  seal(plain: string): string;
  /** Null when no key opens it (tampered, or sealed under a key that's gone). */
  open(sealed: string): string | null;
}

export function createSecretBox(secret: string, previous?: string): SecretBox {
  const keys = [derive(secret), ...(previous ? [derive(previous)] : [])];
  return {
    seal(plain) {
      const iv = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', keys[0]!, iv);
      const body = Buffer.concat([
        cipher.update(plain, 'utf8'),
        cipher.final(),
        cipher.getAuthTag(),
      ]);
      return `${VERSION}.${iv.toString('base64url')}.${body.toString('base64url')}`;
    },
    open(sealed) {
      const [version, ivPart, bodyPart] = sealed.split('.');
      if (version !== VERSION || !ivPart || !bodyPart) return null;
      const iv = Buffer.from(ivPart, 'base64url');
      const body = Buffer.from(bodyPart, 'base64url');
      if (body.length < 17) return null;
      for (const key of keys) {
        try {
          const decipher = createDecipheriv('aes-256-gcm', key, iv);
          decipher.setAuthTag(body.subarray(body.length - 16));
          return Buffer.concat([
            decipher.update(body.subarray(0, body.length - 16)),
            decipher.final(),
          ]).toString('utf8');
        } catch {
          // Wrong key or tampered: try the next key.
        }
      }
      return null;
    },
  };
}
