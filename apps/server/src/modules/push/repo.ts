// push_subscriptions (DATABASE.md): one row per browser endpoint, bound to the fan who last
// registered it.
import { and, eq, inArray, sql } from 'drizzle-orm';
import type { Db } from '../../db/client.js';
import { pushSubscriptions } from '../../db/schema.js';

export interface StoredSubscription {
  id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
}

export function createPushRepo(db: Db) {
  return {
    /**
     * Saves a subscription. An endpoint already registered (by anyone) is re-bound to this user
     * with the new keys; `created` says whether the row is new.
     */
    async upsert(s: {
      id: string;
      userId: string;
      endpoint: string;
      p256dh: string;
      auth: string;
    }): Promise<{ id: string; createdAt: Date; created: boolean }> {
      const res = await db.execute<{ id: string; created_at: Date | string; created: boolean }>(sql`
        INSERT INTO push_subscriptions (id, user_id, endpoint, p256dh, auth)
        VALUES (${s.id}, ${s.userId}, ${s.endpoint}, ${s.p256dh}, ${s.auth})
        ON CONFLICT (endpoint) DO UPDATE
          SET user_id = EXCLUDED.user_id, p256dh = EXCLUDED.p256dh, auth = EXCLUDED.auth,
              last_error_at = NULL
        RETURNING id, created_at, (xmax = 0) AS created`);
      const row = res.rows[0]!;
      return { id: row.id, createdAt: new Date(row.created_at), created: row.created };
    },

    /** Removes the caller's own subscription for this endpoint, if there is one. */
    async remove(userId: string, endpoint: string): Promise<void> {
      await db
        .delete(pushSubscriptions)
        .where(and(eq(pushSubscriptions.userId, userId), eq(pushSubscriptions.endpoint, endpoint)));
    },

    async all(): Promise<StoredSubscription[]> {
      return db
        .select({
          id: pushSubscriptions.id,
          endpoint: pushSubscriptions.endpoint,
          p256dh: pushSubscriptions.p256dh,
          auth: pushSubscriptions.auth,
        })
        .from(pushSubscriptions);
    },

    /** Endpoints the push service says are gone (404/410). */
    async removeIds(ids: string[]): Promise<void> {
      if (ids.length === 0) return;
      await db.delete(pushSubscriptions).where(inArray(pushSubscriptions.id, ids));
    },

    async markFailed(ids: string[]): Promise<void> {
      if (ids.length === 0) return;
      await db
        .update(pushSubscriptions)
        .set({ lastErrorAt: sql`now()` })
        .where(inArray(pushSubscriptions.id, ids));
    },
  };
}

export type PushRepo = ReturnType<typeof createPushRepo>;
