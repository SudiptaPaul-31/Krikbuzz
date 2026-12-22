// Signup and login (API.md §4.2, AUTHENTICATION.md §6.5). Admin comes only from configuration.
import { createHmac } from 'node:crypto';
import type { AuthResponse, LoginBody, PublicUser, SignupBody } from '@krikbuzz/shared';
import { uuidv7 } from 'uuidv7';
import { AppError } from '../../http/errors.js';
import type { Logger } from '../../observability/logger.js';
import { hashPassword, needsRehash, verifyPassword } from './passwords.js';
import type { AuthRepo, AuthUser } from './repo.js';
import type { Tokens } from './tokens.js';

/** The only mapper to the public shape: no hash, token version or timestamps (API.md §3.1). */
export const toPublicUser = (u: AuthUser): PublicUser => ({
  id: u.id,
  email: u.email,
  name: u.name,
  role: u.role,
});

export const INVALID_CREDENTIALS_MESSAGE = 'Email or password is incorrect.';

export interface AuthService {
  signup(input: SignupBody, ip: string): Promise<AuthResponse>;
  login(input: LoginBody, ip: string): Promise<AuthResponse>;
  /** Short keyed hash of an email for logs and rate-limit keys: never the address itself. */
  emailHash(email: string): string;
}

export function createAuthService(d: {
  repo: AuthRepo;
  tokens: Tokens;
  adminEmails: ReadonlySet<string>;
  /** HMAC key for emailHash (JWT_SECRET): hashes can't be reversed by guessing emails. */
  hashKey: string;
  logger: Logger;
}): AuthService {
  const issue = (user: AuthUser): AuthResponse => ({
    token: d.tokens.sign(user),
    user: toPublicUser(user),
  });
  const emailHash = (email: string) =>
    createHmac('sha256', d.hashKey).update(email).digest('hex').slice(0, 12);

  return {
    emailHash,

    async signup(input, ip) {
      const passwordHash = await hashPassword(input.password);
      let user = await d.repo.insertFan({
        id: uuidv7(),
        email: input.email,
        name: input.name,
        passwordHash,
      });
      if (!user) throw new AppError('EMAIL_TAKEN', 'That email is already registered.');
      if (d.adminEmails.has(user.email)) user = await d.repo.promoteToAdmin(user.id);
      d.logger.info({ msg: 'auth_signup', userId: user.id, role: user.role, ip });
      return issue(user);
    },

    async login(input, ip) {
      const creds = await d.repo.findCredentialsByEmail(input.email);
      const ok = await verifyPassword(input.password, creds?.passwordHash ?? null);
      if (!ok || !creds) {
        d.logger.info({ msg: 'auth_login_failed', emailHash: emailHash(input.email), ip });
        throw new AppError('INVALID_CREDENTIALS', INVALID_CREDENTIALS_MESSAGE, undefined, {
          'WWW-Authenticate': 'Bearer realm="krikbuzz"',
        });
      }
      if (needsRehash(creds.passwordHash)) {
        await d.repo.rehashPassword(creds.id, await hashPassword(input.password));
      }
      d.logger.info({ msg: 'auth_login', userId: creds.id, ip });
      const { passwordHash: _omit, ...user } = creds;
      return issue(user);
    },
  };
}
