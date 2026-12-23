// Wicket alerts in the header menu (API §4.10, FEATURES F17): the switch's states, and turning it
// on and off against a server with push enabled.
import { expect, test } from '@playwright/test';
import { expectNoAxeViolations, isLocal, signInFan } from './helpers';

test.describe('wicket alerts', () => {
  test.use({ serviceWorkers: 'allow' });

  test('signed out: the switch is off and says why', async ({ page, context, baseURL }) => {
    await context.grantPermissions(['notifications'], { origin: baseURL! });
    const configured = (await page.request.get('/api/push/public-key')).ok();
    await page.goto('/match/demo');
    await page.getByRole('button', { name: 'Settings' }).click();
    const toggle = page.getByRole('switch', { name: 'Notify me of wickets' });
    await expect(toggle).toBeVisible();
    await expect(toggle).not.toBeChecked();
    await expect(toggle).toBeDisabled();
    if (configured) {
      await expect(page.getByRole('link', { name: 'Sign in' })).toBeVisible();
    } else {
      // The live site until VAPID keys are set.
      await expect(page.getByText("Wicket alerts aren't available right now.")).toBeVisible();
    }
    await expectNoAxeViolations(page, 'settings menu with wicket alerts');
  });

  test('signed in: turns on and off', async ({ page, context, baseURL }) => {
    test.skip(!isLocal(baseURL), 'creates an account: local servers only');
    const key = await page.request.get('/api/push/public-key');
    test.skip(!key.ok(), 'push is not configured on this server');
    await context.grantPermissions(['notifications'], { origin: baseURL! });
    // Playwright's Chromium can't register with a real push service ("Registration failed -
    // permission denied"), so the browser's PushManager is replaced by a fake that hands out an
    // https endpoint. The switch, the permission check and both API calls are real.
    await page.addInitScript(() => {
      let current: PushSubscription | null = null;
      PushManager.prototype.getSubscription = async () => current;
      PushManager.prototype.subscribe = async () => {
        const endpoint = `https://push.example.com/e2e-${crypto.randomUUID()}`;
        current = {
          endpoint,
          toJSON: () => ({
            endpoint,
            expirationTime: null,
            keys: {
              p256dh: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA',
              auth: 'tBHItJI5svbpez7KI4CCXg',
            },
          }),
          unsubscribe: async () => {
            current = null;
            return true;
          },
        } as unknown as PushSubscription;
        return current;
      };
    });
    await signInFan(page);
    await page.goto('/match/demo');
    await page.waitForFunction(() => navigator.serviceWorker?.controller !== null);
    await page.getByRole('button', { name: 'Settings' }).click();
    const toggle = page.getByRole('switch', { name: 'Notify me of wickets' });
    await expect(toggle).toBeEnabled();

    const saved = page.waitForResponse(
      (r) => r.url().endsWith('/api/push/subscribe') && r.request().method() === 'POST',
    );
    // The switch flips once the server has the subscription, not on the click itself.
    await toggle.click();
    expect((await saved).status()).toBe(201);
    await expect(toggle).toBeChecked();

    const removed = page.waitForResponse(
      (r) => r.url().endsWith('/api/push/subscribe') && r.request().method() === 'DELETE',
    );
    await toggle.click();
    expect((await removed).status()).toBe(204);
    await expect(toggle).not.toBeChecked();
  });
});
