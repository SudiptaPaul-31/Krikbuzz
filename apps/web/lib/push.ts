'use client';
// Wicket push in the browser (API §4.10, FEATURES F17): ask permission, subscribe through the
// service worker with the server's VAPID key, and register the subscription with the server.
import { api } from '@/lib/api';

export type PushState =
  /** No service worker or Push API: most iPhone browsers outside a Home Screen app. */
  | 'unsupported'
  /** The server has no VAPID keys (404 PUSH_DISABLED). */
  | 'unavailable'
  /** The browser has blocked notifications for this site. */
  | 'denied'
  | 'off'
  | 'on';

export function pushSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window
  );
}

/** An iPhone or iPad Safari tab that isn't the Home Screen app, where Push needs installing first. */
export function needsHomeScreen(): boolean {
  if (typeof window === 'undefined') return false;
  const ios = /iP(hone|ad|od)/.test(navigator.userAgent);
  const standalone = window.matchMedia?.('(display-mode: standalone)').matches;
  return ios && !standalone;
}

/** The active worker registration, or null if none takes over within 3 s (e.g. `next dev`). */
async function registration(): Promise<ServiceWorkerRegistration | null> {
  return Promise.race([
    navigator.serviceWorker.ready,
    new Promise<null>((resolve) => setTimeout(() => resolve(null), 3_000)),
  ]);
}

/** Notification permission, from the Permissions API where it exists (it can be more current). */
async function permission(): Promise<NotificationPermission> {
  try {
    const q = await navigator.permissions.query({ name: 'notifications' });
    return q.state === 'prompt' ? 'default' : q.state;
  } catch {
    return Notification.permission;
  }
}

function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const pad = '='.repeat((4 - (base64url.length % 4)) % 4);
  const raw = atob((base64url + pad).replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

export async function pushState(): Promise<PushState> {
  if (!pushSupported()) return 'unsupported';
  const perm = await permission();
  if (perm === 'denied') return 'denied';
  const key = await api<{ publicKey: string }>('/api/push/public-key');
  if (!key.ok && key.status === 404) return 'unavailable';
  const reg = await registration();
  if (!reg) return 'unsupported';
  const sub = await reg.pushManager.getSubscription();
  return sub && perm === 'granted' ? 'on' : 'off';
}

/** Turns wicket alerts on. Resolves to the resulting state. */
export async function enablePush(token: string): Promise<PushState> {
  if (!pushSupported()) return 'unsupported';
  const key = await api<{ publicKey: string }>('/api/push/public-key');
  if (!key.ok) return key.status === 404 ? 'unavailable' : 'off';
  const granted =
    (await permission()) === 'granted' ? 'granted' : await Notification.requestPermission();
  if (granted !== 'granted') return granted === 'denied' ? 'denied' : 'off';
  const reg = await registration();
  if (!reg) return 'unsupported';
  const sub =
    (await reg.pushManager.getSubscription()) ??
    (await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: keyBytes(key.data.publicKey),
    }));
  const saved = await api('/api/push/subscribe', {
    method: 'POST',
    token,
    body: sub.toJSON(),
  });
  if (saved.ok) return 'on';
  await sub.unsubscribe();
  return saved.status === 404 ? 'unavailable' : 'off';
}

/** Turns wicket alerts off: the browser forgets the subscription and so does the server. */
export async function disablePush(token: string): Promise<PushState> {
  const reg = await registration();
  const sub = await reg?.pushManager.getSubscription();
  if (sub) {
    await api('/api/push/subscribe', {
      method: 'DELETE',
      token,
      body: { endpoint: sub.endpoint },
    });
    await sub.unsubscribe();
  }
  return 'off';
}
