// Wicket push subscriptions (API §4.10). Push is optional: without VAPID keys every route answers
// 404 PUSH_DISABLED.
import type { PushSubscribeBody } from '@krikbuzz/shared';
import { uuidv7 } from 'uuidv7';
import { AppError } from '../../http/errors.js';
import type { PushRepo } from './repo.js';

export function createPushService(deps: { repo: PushRepo; publicKey: string | null }) {
  const enabled = (): string => {
    if (!deps.publicKey) throw new AppError('PUSH_DISABLED', 'Push notifications are not set up.');
    return deps.publicKey;
  };
  return {
    publicKey: enabled,

    async subscribe(userId: string, body: PushSubscribeBody) {
      enabled();
      const row = await deps.repo.upsert({
        id: uuidv7(),
        userId,
        endpoint: body.endpoint,
        p256dh: body.keys.p256dh,
        auth: body.keys.auth,
      });
      return {
        created: row.created,
        subscription: { id: row.id, createdAt: row.createdAt.toISOString() },
      };
    },

    async unsubscribe(userId: string, endpoint: string): Promise<void> {
      enabled();
      await deps.repo.remove(userId, endpoint);
    },
  };
}

export type PushService = ReturnType<typeof createPushService>;
