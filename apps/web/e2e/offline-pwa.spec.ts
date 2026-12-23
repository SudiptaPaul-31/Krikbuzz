// The offline scorecard (TESTING.md §6.8 `offline-pwa`, FEATURES F16): with the service worker in
// control and a scorecard saved on the device, going offline and reloading still shows the card.
import { expect, test } from '@playwright/test';
import { expectNoAxeViolations } from './helpers';

async function savedCardExists(): Promise<boolean> {
  const dbs = await indexedDB.databases();
  if (!dbs.some((d) => d.name === 'krikbuzz')) return false;
  return new Promise<boolean>((resolve) => {
    const req = indexedDB.open('krikbuzz');
    req.onsuccess = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('scorecards')) {
        db.close();
        return resolve(false);
      }
      const get = db.transaction('scorecards').objectStore('scorecards').get('demo');
      get.onsuccess = () => {
        db.close();
        resolve(get.result !== undefined);
      };
      get.onerror = () => {
        db.close();
        resolve(false);
      };
    };
    req.onerror = () => resolve(false);
  });
}

test.describe('offline PWA', () => {
  // A worker registered in one test must not leak into another: each test gets a fresh context.
  test.use({ serviceWorkers: 'allow' });

  test('manifest and icons are served', async ({ request }) => {
    const res = await request.get('/manifest.webmanifest');
    expect(res.ok()).toBe(true);
    const manifest = (await res.json()) as { start_url: string; icons: { src: string }[] };
    expect(manifest.start_url).toBe('/match/demo');
    for (const icon of manifest.icons) {
      expect((await request.get(icon.src)).ok(), icon.src).toBe(true);
    }
  });

  test('reload offline: the saved scorecard, marked offline', async ({ page, context }) => {
    await page.goto('/match/demo');
    // The worker takes control (clientsClaim) and the scorecard is saved once the balls load.
    await page.waitForFunction(() => navigator.serviceWorker?.controller !== null, null, {
      timeout: 20_000,
    });
    // The app saves the card a few seconds after load. Read-only probe: never open (and so
    // create) the database before the app has.
    await expect
      .poll(() => page.evaluate(savedCardExists), { timeout: 20_000, intervals: [500] })
      .toBe(true);

    // One more online load with the worker in control caches the match page itself, as any return
    // visit would (the very first load happened before the worker existed).
    await page.reload();
    await expect(page.getByRole('tab', { name: 'Scorecard' })).toBeVisible();

    await context.setOffline(true);
    await page.reload();
    // The header and feed come from the saved card too, marked offline.
    await expect(page.getByText(/Offline · \d+\.\d ov/i)).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole('list', { name: 'Ball by ball' })).toBeVisible();
    await page.getByRole('tab', { name: 'Scorecard' }).click();
    await expect(page.getByText(/Offline, as of \d+\.\d ov/)).toBeVisible();
    await expect(page.getByRole('table').first()).toBeVisible();

    // Back online: the live match replaces the saved one.
    await context.setOffline(false);
    await expect(page.getByText(/Offline · \d+\.\d ov/i)).toBeHidden({ timeout: 20_000 });
    await context.setOffline(true);

    // A page never visited: the worker answers with /offline, which shows the same saved card.
    await page.goto('/signup?never-cached=1');
    await expect(page.getByRole('heading', { name: "You're offline" })).toBeVisible();
    await expect(page.getByText(/Offline, as of \d+\.\d ov/)).toBeVisible();
    await expectNoAxeViolations(page, 'offline page with a saved scorecard');
    await context.setOffline(false);
  });
});
