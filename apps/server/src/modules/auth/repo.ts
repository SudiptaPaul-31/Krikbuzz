// Users SQL (AUTHENTICATION.md §6.6). `password_hash` is selected only by the credentials lookups;
// inserts never name `role`, so the column default ('fan') always applies.
import { Role } from '@krikbuzz/shared';
import { eq, sql } from 'drizzle-orm';
import type { Db } from '../../db/client.js';
import { PG, pgErrorOf } from '../../db/errors.js';
import { users } from '../../db/schema.js';

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: Role;
  tokenVersion: number;
}

export interface Credentials extends AuthUser {
  passwordHash: string;
}

const AUTH_COLUMNS = {
  id: users.id,
  email: users.email,
  name: users.name,
  role: users.role,
  tokenVersion: users.tokenVersion,
};

/** The role column is text with a CHECK; parse it so a bad row fails loudly, not silently. */
const toAuthUser = <T extends { role: string }>(row: T): T & { role: Role } => ({
  ...row,
  role: Role.parse(row.role),
});

export interface AuthRepo {
  /** Null when the email is already registered (case-insensitive, users_email_key). */
  insertFan(user: {
    id: string;
    email: string;
    name: string;
    passwordHash: string;
  }): Promise<AuthUser | null>;
  findAuthById(id: string): Promise<AuthUser | null>;
  findCredentialsByEmail(email: string): Promise<Credentials | null>;
  /** Only ever called with a value from configuration (ADMIN_EMAILS), never from a request. */
  promoteToAdmin(id: string): Promise<AuthUser>;
  /** Replaces the hash without revoking tokens (cost upgrade after a successful login). */
  rehashPassword(id: string, passwordHash: string): Promise<void>;
}

export function createAuthRepo(db: Db): AuthRepo {
  return {
    async insertFan(user) {
      try {
        const [row] = await db.insert(users).values(user).returning(AUTH_COLUMNS);
        if (!row) throw new Error('insert returned no row');
        return toAuthUser(row);
      } catch (err) {
        const pgError = pgErrorOf(err);
        if (pgError?.code === PG.UNIQUE_VIOLATION && pgError.constraint === 'users_email_key') {
          return null;
        }
        throw err;
      }
    },

    async findAuthById(id) {
      const [row] = await db.select(AUTH_COLUMNS).from(users).where(eq(users.id, id));
      return row ? toAuthUser(row) : null;
    },

    async findCredentialsByEmail(email) {
      const [row] = await db
        .select({ ...AUTH_COLUMNS, passwordHash: users.passwordHash })
        .from(users)
        .where(eq(users.email, email));
      return row ? toAuthUser(row) : null;
    },

    async promoteToAdmin(id) {
      const [row] = await db
        .update(users)
        .set({ role: 'admin', tokenVersion: sql`${users.tokenVersion} + 1` })
        .where(eq(users.id, id))
        .returning(AUTH_COLUMNS);
      if (!row) throw new Error('user vanished during promotion');
      return toAuthUser(row);
    },

    async rehashPassword(id, passwordHash) {
      await db.update(users).set({ passwordHash }).where(eq(users.id, id));
    },
  };
}
