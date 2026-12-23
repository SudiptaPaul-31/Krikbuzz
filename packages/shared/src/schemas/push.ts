// Wicket push notifications (API §4.10).
import { z } from 'zod';

/** A push service URL: `https://` only, at most 1,024 characters (DATABASE push_subscriptions). */
export const PushEndpoint = z
  .string()
  .max(1024, 'At most 1,024 characters.')
  .regex(/^https:\/\//, 'Must be an https:// push endpoint.');

/** `POST /api/push/subscribe`: the browser's `PushSubscription.toJSON()`. */
export const PushSubscribeBody = z.object({
  endpoint: PushEndpoint,
  expirationTime: z.number().nullable().optional(),
  keys: z.object({
    p256dh: z.string().min(1).max(256),
    auth: z.string().min(1).max(64),
  }),
});
export type PushSubscribeBody = z.infer<typeof PushSubscribeBody>;

/** `DELETE /api/push/subscribe`. */
export const PushUnsubscribeBody = z.object({ endpoint: PushEndpoint });
export type PushUnsubscribeBody = z.infer<typeof PushUnsubscribeBody>;

/** What the service worker receives with each wicket. */
export interface WicketPushPayload {
  title: string;
  body: string;
  /** The page a tap opens. */
  url: string;
  tag: 'wicket';
}
