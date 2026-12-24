// Users SQL (AUTHENTICATION.md §6.6). `password_hash` is selected only by the credentials lookups;
// inserts never name `role`, so the column default ('fan') always applies.
import { Role } from '@krikbuzz/shared';
import { and, desc, eq, ilike, lt, or, sql } from 'drizzle-orm';
import type { Db } from '../../db/client.js';
import { PG, pgErrorOf } from '../../db/errors.js';
import { chatMessages, users } from '../../db/schema.js';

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

/** What a deleted account's chat messages show instead of its name (AUTHENTICATION.md §8.4). */
export const DELETED_FAN_NAME = 'Deleted fan';

export interface AdminUserRow {
  id: string;
  email: string;
  name: string;
  role: Role;
  createdAt: Date;
}

/** `%`, `_` and `\` in a search are literal characters, not patterns. */
const likePrefix = (q: string) => `${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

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
  findCredentialsById(id: string): Promise<Credentials | null>;
  updateName(id: string, name: string): Promise<AuthUser | null>;
  /** New hash and `token_version + 1`: every earlier token stops working. */
  setPassword(id: string, passwordHash: string): Promise<AuthUser | null>;
  /** `token_version + 1` ("sign out everywhere"). False when the user is gone. */
  bumpTokenVersion(id: string): Promise<boolean>;
  /**
   * One transaction: the user's chat messages lose their author (shown as "Deleted fan"), then the
   * row goes and its predictions and push subscriptions cascade. False when it was already gone.
   */
  deleteUser(id: string): Promise<boolean>;
  /** Newest first, keyset-paged by id; `query` is an email or name prefix in any case. */
  listUsers(q: {
    query?: string | undefined;
    cursor?: string | undefined;
    limit: number;
  }): Promise<AdminUserRow[]>;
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

    async findCredentialsById(id) {
      const [row] = await db
        .select({ ...AUTH_COLUMNS, passwordHash: users.passwordHash })
        .from(users)
        .where(eq(users.id, id));
      return row ? toAuthUser(row) : null;
    },

    async updateName(id, name) {
      const [row] = await db
        .update(users)
        .set({ name, updatedAt: sql`now()` })
        .where(eq(users.id, id))
        .returning(AUTH_COLUMNS);
      return row ? toAuthUser(row) : null;
    },

    async setPassword(id, passwordHash) {
      const [row] = await db
        .update(users)
        .set({
          passwordHash,
          tokenVersion: sql`${users.tokenVersion} + 1`,
          updatedAt: sql`now()`,
        })
        .where(eq(users.id, id))
        .returning(AUTH_COLUMNS);
      return row ? toAuthUser(row) : null;
    },

    async bumpTokenVersion(id) {
      const rows = await db
        .update(users)
        .set({ tokenVersion: sql`${users.tokenVersion} + 1`, updatedAt: sql`now()` })
        .where(eq(users.id, id))
        .returning({ id: users.id });
      return rows.length === 1;
    },

    async deleteUser(id) {
      return db.transaction(async (tx) => {
        await tx
          .update(chatMessages)
          .set({ userId: null, authorName: DELETED_FAN_NAME })
          .where(eq(chatMessages.userId, id));
        const rows = await tx.delete(users).where(eq(users.id, id)).returning({ id: users.id });
        return rows.length === 1;
      });
    },

    async listUsers({ query, cursor, limit }) {
      const conditions = [];
      if (cursor) conditions.push(lt(users.id, cursor));
      if (query) {
        const pattern = likePrefix(query);
        conditions.push(or(ilike(users.email, pattern), ilike(users.name, pattern)));
      }
      const rows = await db
        .select({
          id: users.id,
          email: users.email,
          name: users.name,
          role: users.role,
          createdAt: users.createdAt,
        })
        .from(users)
        .where(conditions.length ? and(...conditions) : undefined)
        .orderBy(desc(users.id))
        .limit(limit);
      return rows.map(toAuthUser);
    },
  };
}
