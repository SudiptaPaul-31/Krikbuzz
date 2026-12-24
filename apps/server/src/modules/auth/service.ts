// Signup, login and account management (API.md §4.2 and §4.11, AUTHENTICATION.md §6.5 and §8).
// Admin comes only from configuration.
import { createHmac } from 'node:crypto';
import type {
  AdminUsersQuery,
  AdminUsersResponse,
  AuthResponse,
  ChangePasswordBody,
  LoginBody,
  PublicUser,
  SignupBody,
} from '@krikbuzz/shared';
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
  updateName(userId: string, name: string): Promise<PublicUser>;
  /** New token for this device; every other token stops working. */
  changePassword(userId: string, input: ChangePasswordBody): Promise<AuthResponse>;
  logoutAll(userId: string): Promise<void>;
  deleteAccount(userId: string, password: string): Promise<void>;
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
}): AuthService {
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

  async function checkPassword(userId: string, password: string) {
    const creds = await d.repo.findCredentialsById(userId);
    if (!creds) throw gone();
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

    async deleteAccount(userId, password) {
      await checkPassword(userId, password);
      await remove(userId);
      d.logger.info({ msg: 'auth_account_deleted', userId });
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
