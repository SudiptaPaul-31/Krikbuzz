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
  /** Null for a Google-only account. */
  passwordHash: string | null;
  /** Sealed authenticator secret when two-step sign-in is on. */
  totpSecret: string | null;
  totpLastStep: number | null;
}

/** Which sign-in methods an account has (GET /auth/security). */
export interface SecurityRow {
  hasPassword: boolean;
  google: boolean;
  totpEnabled: boolean;
  recoveryCodesLeft: number;
}

export interface TotpRow {
  passwordHash: string | null;
  totpSecret: string | null;
  totpPendingSecret: string | null;
  totpLastStep: number | null;
}

const AUTH_COLUMNS = {
  id: users.id,
  email: users.email,
  name: users.name,
  role: users.role,
  tokenVersion: users.tokenVersion,
};

const CREDENTIAL_COLUMNS = {
  ...AUTH_COLUMNS,
  passwordHash: users.passwordHash,
  totpSecret: users.totpSecret,
  totpLastStep: users.totpLastStep,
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
  /**
   * A Google-only account (no password). 'email_taken' when a password account already has the
   * email: accounts are never linked automatically (AUTHENTICATION.md §18.3).
   */
  insertGoogleUser(user: {
    id: string;
    email: string;
    name: string;
    googleSub: string;
  }): Promise<AuthUser | 'email_taken'>;
  findByGoogleSub(sub: string): Promise<AuthUser | null>;
  findAuthById(id: string): Promise<AuthUser | null>;
  findSecurity(id: string): Promise<SecurityRow | null>;
  findTotp(id: string): Promise<TotpRow | null>;
  /** Stores a sealed secret waiting for its first code; replaces any earlier pending one. */
  setPendingTotp(id: string, sealed: string): Promise<void>;
  /** Pending → active, with the step of the confirming code and the recovery-code hashes. */
  enableTotp(id: string, step: number, recoveryHashes: string[]): Promise<boolean>;
  disableTotp(id: string): Promise<void>;
  /** Records a code's step only if it is newer than the last one: false means a replay. */
  acceptTotpStep(id: string, step: number): Promise<boolean>;
  /** Removes the code's hash if it is still unused; false when it was never there or used. */
  useRecoveryCode(id: string, hash: string): Promise<boolean>;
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

    async insertGoogleUser(user) {
      try {
        const [row] = await db.insert(users).values(user).returning(AUTH_COLUMNS);
        if (!row) throw new Error('insert returned no row');
        return toAuthUser(row);
      } catch (err) {
        const pgError = pgErrorOf(err);
        if (pgError?.code === PG.UNIQUE_VIOLATION && pgError.constraint === 'users_email_key') {
          return 'email_taken';
        }
        if (
          pgError?.code === PG.UNIQUE_VIOLATION &&
          pgError.constraint === 'users_google_sub_key'
        ) {
          // Two sign-ins for one new Google account raced; the other one created it.
          const [row] = await db
            .select(AUTH_COLUMNS)
            .from(users)
            .where(eq(users.googleSub, user.googleSub));
          if (row) return toAuthUser(row);
        }
        throw err;
      }
    },

    async findByGoogleSub(sub) {
      const [row] = await db.select(AUTH_COLUMNS).from(users).where(eq(users.googleSub, sub));
      return row ? toAuthUser(row) : null;
    },

    async findSecurity(id) {
      const [row] = await db
        .select({
          hasPassword: sql<boolean>`${users.passwordHash} IS NOT NULL`,
          google: sql<boolean>`${users.googleSub} IS NOT NULL`,
          totpEnabled: sql<boolean>`${users.totpEnabledAt} IS NOT NULL`,
          recoveryCodesLeft: sql<number>`cardinality(${users.totpRecoveryHashes})::int`,
        })
        .from(users)
        .where(eq(users.id, id));
      return row ?? null;
    },

    async findTotp(id) {
      const [row] = await db
        .select({
          passwordHash: users.passwordHash,
          totpSecret: users.totpSecret,
          totpPendingSecret: users.totpPendingSecret,
          totpLastStep: users.totpLastStep,
        })
        .from(users)
        .where(eq(users.id, id));
      return row ?? null;
    },

    async setPendingTotp(id, sealed) {
      await db.update(users).set({ totpPendingSecret: sealed }).where(eq(users.id, id));
    },

    async enableTotp(id, step, recoveryHashes) {
      const rows = await db
        .update(users)
        .set({
          totpSecret: sql`${users.totpPendingSecret}`,
          totpPendingSecret: null,
          totpEnabledAt: sql`now()`,
          totpLastStep: step,
          totpRecoveryHashes: recoveryHashes,
          updatedAt: sql`now()`,
        })
        .where(
          and(
            eq(users.id, id),
            sql`${users.totpPendingSecret} IS NOT NULL`,
            sql`${users.passwordHash} IS NOT NULL`,
          ),
        )
        .returning({ id: users.id });
      return rows.length === 1;
    },

    async disableTotp(id) {
      await db
        .update(users)
        .set({
          totpSecret: null,
          totpPendingSecret: null,
          totpEnabledAt: null,
          totpLastStep: null,
          totpRecoveryHashes: [],
          updatedAt: sql`now()`,
        })
        .where(eq(users.id, id));
    },

    async acceptTotpStep(id, step) {
      const rows = await db
        .update(users)
        .set({ totpLastStep: step })
        .where(
          and(
            eq(users.id, id),
            or(sql`${users.totpLastStep} IS NULL`, lt(users.totpLastStep, step)),
          ),
        )
        .returning({ id: users.id });
      return rows.length === 1;
    },

    async useRecoveryCode(id, hash) {
      const rows = await db
        .update(users)
        .set({ totpRecoveryHashes: sql`array_remove(${users.totpRecoveryHashes}, ${hash})` })
        .where(and(eq(users.id, id), sql`${hash} = ANY(${users.totpRecoveryHashes})`))
        .returning({ id: users.id });
      return rows.length === 1;
    },

    async findAuthById(id) {
      const [row] = await db.select(AUTH_COLUMNS).from(users).where(eq(users.id, id));
      return row ? toAuthUser(row) : null;
    },

    async findCredentialsByEmail(email) {
      const [row] = await db.select(CREDENTIAL_COLUMNS).from(users).where(eq(users.email, email));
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
      const [row] = await db.select(CREDENTIAL_COLUMNS).from(users).where(eq(users.id, id));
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
