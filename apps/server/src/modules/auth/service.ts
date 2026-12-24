// Signup, login and account management (API.md §4.2 and §4.11, AUTHENTICATION.md §6.5 and §8).
// Admin comes only from configuration.
import { createHmac, randomBytes, randomInt } from 'node:crypto';
import {
  NAME_MAX,
  stripControlChars,
  type AdminUsersQuery,
  type AdminUsersResponse,
  type AuthResponse,
  type ChangePasswordBody,
  type DeleteMeBody,
  type LoginBody,
  type PublicUser,
  type SecurityResponse,
  type SignupBody,
  type TwoFactorDisableBody,
  type TwoFactorEnableResponse,
  type TwoFactorSetupResponse,
} from '@krikbuzz/shared';
import { uuidv7 } from 'uuidv7';
import { AppError } from '../../http/errors.js';
import type { Logger } from '../../observability/logger.js';
import type { GoogleClaims } from './google.js';
import { hashPassword, needsRehash, verifyPassword } from './passwords.js';
import { generateRecoveryCodes, hashRecoveryCode, isRecoveryCodeShape } from './recovery-codes.js';
import type { AuthRepo, AuthUser } from './repo.js';
import type { SecretBox } from './secret-box.js';
import type { Tokens } from './tokens.js';
import { generateTotpSecret, otpauthUri, verifyTotp } from './totp.js';

/** Guest names read like a fan's handle, never like a code ("Guest Yorker", not "Guest 1d89b2"). */
const GUEST_WORDS = [
  'Yorker',
  'Bouncer',
  'Googly',
  'Doosra',
  'Cover Drive',
  'Square Cut',
  'Pull Shot',
  'Late Cut',
  'Sweep',
  'Flick',
  'Helicopter',
  'Inswinger',
  'Outswinger',
  'Leg Glance',
  'Straight Drive',
  'Hook Shot',
  'Slower Ball',
  'Off Break',
  'Leg Break',
  'Carrom Ball',
  'Upper Cut',
  'Scoop',
  'Lofted Drive',
  'Reverse Sweep',
] as const;
export const guestName = (): string => `Guest ${GUEST_WORDS[randomInt(GUEST_WORDS.length)]}`;

const TOTP_ISSUER = 'Krikbuzz Live';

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
  /**
   * A fan account of the visitor's own with a cricket name and a random password nobody sees:
   * one tap to try predictions, chat and Ask (AUTHENTICATION.md §8.5).
   */
  guest(ip: string): Promise<AuthResponse>;
  login(input: LoginBody, ip: string): Promise<AuthResponse>;
  /** Short keyed hash of an email for logs and rate-limit keys: never the address itself. */
  emailHash(email: string): string;
  updateName(userId: string, name: string): Promise<PublicUser>;
  /** New token for this device; every other token stops working. */
  changePassword(userId: string, input: ChangePasswordBody): Promise<AuthResponse>;
  logoutAll(userId: string): Promise<void>;
  deleteAccount(userId: string, input: DeleteMeBody): Promise<void>;
  /** Finds or creates the Google account; EMAIL_TAKEN when a password account has the email. */
  googleSignIn(claims: GoogleClaims, ip: string): Promise<AuthUser>;
  /** A token for a user the Google hand-over cookie names (null when they've gone since). */
  issueFor(userId: string): Promise<AuthResponse | null>;
  security(userId: string): Promise<SecurityResponse>;
  twoFactorSetup(userId: string, password: string): Promise<TwoFactorSetupResponse>;
  twoFactorEnable(userId: string, code: string): Promise<TwoFactorEnableResponse>;
  twoFactorDisable(userId: string, input: TwoFactorDisableBody): Promise<void>;
  listUsers(query: AdminUsersQuery): Promise<AdminUsersResponse>;
  /** Moderation: never an admin, never the caller. */
  adminDeleteUser(adminId: string, targetId: string): Promise<void>;
}

export function createAuthService(d: {
  repo: AuthRepo;
  tokens: Tokens;
  adminEmails: ReadonlySet<string>;
  /** HMAC key for emailHash (JWT_SECRET): hashes can't be reversed by guessing emails. */
  hashKey: string;
  logger: Logger;
  /** After a deletion commits: drop the user from derived state (the Redis leaderboards). */
  onUserDeleted?: (userId: string) => Promise<void>;
  /** Seals authenticator secrets at rest (AUTHENTICATION.md §19.3). */
  secretBox: SecretBox;
  now?: (() => number) | undefined;
}): AuthService {
  const now = d.now ?? Date.now;
  const issue = (user: AuthUser): AuthResponse => ({
    token: d.tokens.sign(user),
    user: toPublicUser(user),
  });
  const emailHash = (email: string) =>
    createHmac('sha256', d.hashKey).update(email).digest('hex').slice(0, 12);
  const wrongPassword = () =>
    new AppError('INVALID_CREDENTIALS', 'That password is incorrect.', undefined, {
      'WWW-Authenticate': 'Bearer realm="krikbuzz"',
    });
  /** The token was valid a moment ago; the row vanished in between (deleted elsewhere). */
  const gone = () =>
    new AppError('UNAUTHORIZED', 'Sign in to continue.', undefined, {
      'WWW-Authenticate': 'Bearer realm="krikbuzz"',
    });

  const googleOnly = () =>
    new AppError('FORBIDDEN', 'This account signs in with Google, so it has no password.');
  const badCode = () =>
    new AppError('INVALID_TWO_FACTOR_CODE', 'That code is incorrect or has already been used.');

  /**
   * A 6-digit authenticator code (each 30 s step accepted once) or an unused recovery code.
   * Never throws for a wrong code: the caller decides the error.
   */
  async function checkSecondFactor(
    userId: string,
    sealed: string,
    lastStep: number | null,
    code: string,
  ): Promise<boolean> {
    if (/^\d{6}$/.test(code)) {
      const secret = d.secretBox.open(sealed);
      if (!secret) {
        d.logger.error({ msg: 'totp_secret_unreadable', userId });
        return false;
      }
      const step = verifyTotp(secret, code, now(), lastStep);
      return step !== null && (await d.repo.acceptTotpStep(userId, step));
    }
    if (!isRecoveryCodeShape(code)) return false;
    const used = await d.repo.useRecoveryCode(userId, hashRecoveryCode(code));
    if (used) d.logger.info({ msg: 'auth_recovery_code_used', userId });
    return used;
  }

  async function checkPassword(userId: string, password: string) {
    const creds = await d.repo.findCredentialsById(userId);
    if (!creds) throw gone();
    if (creds.passwordHash === null) throw googleOnly();
    if (!(await verifyPassword(password, creds.passwordHash))) {
      d.logger.info({ msg: 'auth_password_check_failed', userId });
      throw wrongPassword();
    }
    return creds;
  }

  async function remove(userId: string): Promise<boolean> {
    const deleted = await d.repo.deleteUser(userId);
    if (deleted && d.onUserDeleted) {
      // Derived state only: Postgres already dropped the user, and readers filter by it.
      await d
        .onUserDeleted(userId)
        .catch((err: unknown) =>
          d.logger.warn({ msg: 'user_cleanup_failed', userId, err: (err as Error).message }),
        );
    }
    return deleted;
  }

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

    async guest(ip) {
      const passwordHash = await hashPassword(randomBytes(32).toString('base64url'));
      for (let attempt = 0; attempt < 3; attempt += 1) {
        const id = uuidv7();
        const user = await d.repo.insertFan({
          id,
          // `.invalid` is reserved (RFC 2606): no mail can ever be sent to it.
          email: `guest-${id}@krikbuzz.invalid`,
          name: guestName(),
          passwordHash,
        });
        if (user) {
          d.logger.info({
            msg: 'auth_signup',
            userId: user.id,
            role: user.role,
            ip,
            method: 'guest',
          });
          return issue(user);
        }
      }
      throw new Error('could not create a guest account');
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
      if (creds.totpSecret !== null) {
        if (input.code === undefined) {
          throw new AppError('TWO_FACTOR_REQUIRED', 'Enter the code from your authenticator app.');
        }
        if (
          !(await checkSecondFactor(creds.id, creds.totpSecret, creds.totpLastStep, input.code))
        ) {
          d.logger.info({ msg: 'auth_second_factor_failed', userId: creds.id, ip });
          throw badCode();
        }
      }
      if (creds.passwordHash !== null && needsRehash(creds.passwordHash)) {
        await d.repo.rehashPassword(creds.id, await hashPassword(input.password));
      }
      d.logger.info({
        msg: 'auth_login',
        userId: creds.id,
        ip,
        twoFactor: creds.totpSecret !== null,
      });
      const { passwordHash: _hash, totpSecret: _secret, totpLastStep: _step, ...user } = creds;
      return issue(user);
    },

    async updateName(userId, name) {
      const user = await d.repo.updateName(userId, name);
      if (!user) throw gone();
      return toPublicUser(user);
    },

    async changePassword(userId, input) {
      await checkPassword(userId, input.currentPassword);
      const user = await d.repo.setPassword(userId, await hashPassword(input.newPassword));
      if (!user) throw gone();
      d.logger.info({ msg: 'auth_password_changed', userId });
      return issue(user);
    },

    async logoutAll(userId) {
      if (!(await d.repo.bumpTokenVersion(userId))) throw gone();
      d.logger.info({ msg: 'auth_logout_all', userId });
    },

    async deleteAccount(userId, input) {
      const creds = await d.repo.findCredentialsById(userId);
      if (!creds) throw gone();
      if (creds.passwordHash === null) {
        // Google-only: typing the account's email confirms (there is no password to check).
        if (input.confirmEmail !== creds.email) {
          throw new AppError('VALIDATION_FAILED', 'Type your email to confirm.', {
            fields: { confirmEmail: "That doesn't match this account's email." },
          });
        }
      } else {
        await checkPassword(userId, input.password ?? '');
      }
      await remove(userId);
      d.logger.info({ msg: 'auth_account_deleted', userId });
    },

    async googleSignIn(claims, ip) {
      const existing = await d.repo.findByGoogleSub(claims.sub);
      if (existing) {
        d.logger.info({ msg: 'auth_login', userId: existing.id, ip, method: 'google' });
        return existing;
      }
      const name =
        stripControlChars(claims.name ?? '')
          .trim()
          .slice(0, NAME_MAX) ||
        claims.email.split('@')[0]!.slice(0, NAME_MAX) ||
        'Fan';
      const created = await d.repo.insertGoogleUser({
        id: uuidv7(),
        email: claims.email,
        name,
        googleSub: claims.sub,
      });
      if (created === 'email_taken') {
        throw new AppError(
          'EMAIL_TAKEN',
          'An account with this email already exists. Sign in with your password.',
        );
      }
      let user = created;
      if (d.adminEmails.has(user.email)) user = await d.repo.promoteToAdmin(user.id);
      d.logger.info({ msg: 'auth_signup', userId: user.id, role: user.role, ip, method: 'google' });
      return user;
    },

    async issueFor(userId) {
      const user = await d.repo.findAuthById(userId);
      return user ? issue(user) : null;
    },

    async security(userId) {
      const row = await d.repo.findSecurity(userId);
      if (!row) throw gone();
      return {
        hasPassword: row.hasPassword,
        google: row.google,
        twoFactor: { enabled: row.totpEnabled, recoveryCodesLeft: row.recoveryCodesLeft },
      };
    },

    async twoFactorSetup(userId, password) {
      const creds = await checkPassword(userId, password);
      if (creds.totpSecret !== null) {
        throw new AppError('FORBIDDEN', 'Two-step sign-in is already on. Turn it off first.');
      }
      const secret = generateTotpSecret();
      await d.repo.setPendingTotp(userId, d.secretBox.seal(secret));
      d.logger.info({ msg: 'auth_2fa_setup_started', userId });
      return { secret, otpauthUri: otpauthUri(TOTP_ISSUER, creds.email, secret) };
    },

    async twoFactorEnable(userId, code) {
      const row = await d.repo.findTotp(userId);
      if (!row) throw gone();
      if (row.totpSecret !== null) {
        throw new AppError('FORBIDDEN', 'Two-step sign-in is already on.');
      }
      const pending = row.totpPendingSecret && d.secretBox.open(row.totpPendingSecret);
      if (!pending) {
        throw new AppError('VALIDATION_FAILED', 'Start the setup again.', {
          fields: { code: 'Start the setup again.' },
        });
      }
      const step = verifyTotp(pending, code, now(), null);
      if (step === null) throw badCode();
      const recoveryCodes = generateRecoveryCodes();
      if (!(await d.repo.enableTotp(userId, step, recoveryCodes.map(hashRecoveryCode)))) {
        throw new AppError('VALIDATION_FAILED', 'Start the setup again.', {
          fields: { code: 'Start the setup again.' },
        });
      }
      d.logger.info({ msg: 'auth_2fa_enabled', userId });
      return { recoveryCodes };
    },

    async twoFactorDisable(userId, input) {
      const creds = await checkPassword(userId, input.password);
      if (creds.totpSecret === null) return;
      if (!(await checkSecondFactor(userId, creds.totpSecret, creds.totpLastStep, input.code))) {
        throw badCode();
      }
      await d.repo.disableTotp(userId);
      d.logger.info({ msg: 'auth_2fa_disabled', userId });
    },

    async listUsers(query) {
      const rows = await d.repo.listUsers({ ...query, limit: query.limit + 1 });
      const page = rows.slice(0, query.limit);
      return {
        users: page.map((u) => ({
          id: u.id,
          email: u.email,
          name: u.name,
          role: u.role,
          createdAt: u.createdAt.toISOString(),
        })),
        nextCursor: rows.length > query.limit ? page[page.length - 1]!.id : null,
      };
    },

    async adminDeleteUser(adminId, targetId) {
      if (targetId === adminId) {
        throw new AppError('FORBIDDEN', 'Use account settings to delete your own account.');
      }
      const target = await d.repo.findAuthById(targetId);
      if (!target) throw new AppError('NOT_FOUND', 'No such user.');
      if (target.role === 'admin')
        throw new AppError('FORBIDDEN', 'Admins cannot be deleted here.');
      if (!(await remove(targetId))) throw new AppError('NOT_FOUND', 'No such user.');
      d.logger.info({ msg: 'admin_user_deleted', adminId, userId: targetId });
    },
  };
}
