// The service worker (PRD bonus "offline PWA scorecard"; FEATURES F16), built by @serwist/next
// into public/sw.js. It precaches the app shell and /offline, caches pages and assets as they are
// used, and answers a page request it can't fetch or find in the cache with /offline, which shows
// the scorecard saved on the device (lib/offline-store.ts).
import { defaultCache } from '@serwist/next/worker';
import type { PrecacheEntry, SerwistGlobalConfig } from 'serwist';
import { Serwist } from 'serwist';

declare global {
  interface WorkerGlobalScope extends SerwistGlobalConfig {
    __SW_MANIFEST: (PrecacheEntry | string)[] | undefined;
  }
}

declare const self: ServiceWorkerGlobalScope;

const serwist = new Serwist({
  precacheEntries: self.__SW_MANIFEST ?? [],
  skipWaiting: true,
  clientsClaim: true,
  navigationPreload: true,
  runtimeCaching: defaultCache,
  fallbacks: {
    entries: [
      {
        url: '/offline',
        matcher({ request }) {
          return request.destination === 'document';
        },
      },
    ],
  },
});

serwist.addEventListeners();

// Wicket push (API §4.10, FEATURES F17): show the server's text; a tap focuses an open match tab or
// opens one.
interface WicketPush {
  title: string;
  body: string;
  url: string;
  tag: string;
}

self.addEventListener('push', (event) => {
  let data: WicketPush | null;
  try {
    data = (event.data?.json() as WicketPush | undefined) ?? null;
  } catch {
    data = null;
  }
  if (!data?.title) return;
  event.waitUntil(
    self.registration.showNotification(data.title, {
      body: data.body,
      tag: data.tag,
      icon: '/icons/icon-192.png',
      badge: '/icons/icon-192.png',
      data: { url: data.url },
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = new URL(
    (event.notification.data as { url?: string } | null)?.url ?? '/',
    self.location.origin,
  ).href;
  event.waitUntil(
    (async () => {
      const open = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const tab = open.find((c) => c.url === url) ?? open[0];
      if (tab) {
        await tab.focus();
        if (tab.url !== url) await tab.navigate(url);
        return;
      }
      await self.clients.openWindow(url);
    })(),
  );
});
