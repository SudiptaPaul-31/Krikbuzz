// Admin (TESTING §6.8): an admin forces a wicket and a fan's page shows it; a fan gets no controls
// on /admin and 403 from the API.
import { expect, test } from '@playwright/test';
import {
  adminCredentials,
  expectNoAxeViolations,
  isLocal,
  signInAdmin,
  signInFan,
} from './helpers';

// The match takes one forced ball at a time, so tests that force balls run one after another in
// a single project; the wicket test opens a fan page in each theme itself.
test.describe('forced balls', () => {
  test.describe.configure({ mode: 'default' });
  test.beforeEach(({ baseURL }, testInfo) => {
    test.skip(!isLocal(baseURL), 'controls the match: local servers only');
    test.skip(testInfo.project.name !== 'day', 'forces the shared match: one project only');
    test.skip(
      !adminCredentials(),
      'set E2E_ADMIN_EMAIL and E2E_ADMIN_PASSWORD (an ADMIN_EMAILS address)',
    );
    test.setTimeout(60_000);
  });

  test('admin forces a wicket; the fan page shows it in both themes', async ({
    browser,
    baseURL,
  }) => {
    const origin = new URL(baseURL!).origin;
    const fans = await Promise.all(
      (['day', 'night'] as const).map(async (theme) => {
        const context = await browser.newContext({
          viewport: { width: 390, height: 844 },
          hasTouch: true,
          storageState: {
            cookies: [],
            origins: [{ origin, localStorage: [{ name: 'krik-theme', value: theme }] }],
          },
        });
        const page = await context.newPage();
        await page.goto('/match/demo');
        await expect(page.getByRole('list', { name: 'Ball by ball' })).toBeVisible({
          timeout: 15_000,
        });
        // Watch for the score's changed digit rolling in (the class only lives for one render).
        await page.evaluate(() => {
          const w = window as unknown as { rolled: boolean };
          w.rolled = false;
          new MutationObserver(() => {
            if (document.querySelector('header .animate-roll-in')) w.rolled = true;
          }).observe(document.body, { subtree: true, childList: true, attributes: true });
        });
        return { theme, context, page };
      }),
    );

    const adminContext = await browser.newContext();
    const admin = await adminContext.newPage();
    await signInAdmin(admin);
    await admin.goto('/admin');
    await admin.getByRole('button', { name: 'Wicket' }).click();

    // Both pages at once: the moment lasts 1.2 s, so checking one after the other would miss it.
    const watch = async ({ theme, page }: (typeof fans)[number]) => {
      // The header's wicket line shows, then clears after 1.2 s even though the ball's
      // commentary arrives in between (it used to stay until the next ball).
      const wicketLine = page.locator('header').getByText('Wicket', { exact: true });
      await expect(wicketLine).toBeVisible({ timeout: 20_000 });
      // The big W rises on the score card with it, and goes with the moment.
      // The feed shows it too (checked now: older wickets scroll off the end as balls arrive).
      await expect(
        page
          .getByRole('list', { name: 'Ball by ball' })
          .locator('li[data-outcome="wicket"]')
          .first(),
      ).toBeVisible();
      const pop = page.locator('[data-moment-pop="wicket"]');
      await expect(pop).toHaveText('W');
      await expect
        .poll(() => page.evaluate(() => (window as unknown as { rolled: boolean }).rolled))
        .toBe(true);
      // The wicket tint must keep text on the team-coloured score card readable.
      await expectNoAxeViolations(page, `header during the wicket wash (${theme})`);
      await expect(wicketLine).toBeHidden({ timeout: 3_000 });
      await expect(pop).toHaveCount(0);
    };
    await Promise.all(fans.map(watch));

    await Promise.all(fans.map((f) => f.context.close()));
    await adminContext.close();
  });

  test('a forced six pops a still 6 under reduced motion', async ({ browser }) => {
    const fanContext = await browser.newContext({ reducedMotion: 'reduce' });
    const fan = await fanContext.newPage();
    await fan.goto('/match/demo');
    await expect(fan.getByRole('list', { name: 'Ball by ball' })).toBeVisible({ timeout: 15_000 });

    const adminContext = await browser.newContext();
    const admin = await adminContext.newPage();
    await signInAdmin(admin);
    await admin.goto('/admin');
    await admin.getByRole('button', { name: '6', exact: true }).click();

    // Still, not animated: fully visible at once, gone when the 1.2 s moment ends.
    const pop = fan.locator('[data-moment-pop="six"]');
    await expect(pop).toHaveText('6', { timeout: 20_000 });
    expect(await pop.evaluate((el) => getComputedStyle(el).animationName)).toBe('none');
    expect(await pop.evaluate((el) => getComputedStyle(el).opacity)).toBe('1');
    await expect(pop).toHaveCount(0, { timeout: 3_000 });

    await fanContext.close();
    await adminContext.close();
  });
});

test('a fan sees no controls on /admin, and the API says 403', async ({ page, baseURL }) => {
  test.skip(!isLocal(baseURL), 'creates an account: local servers only');
  await signInFan(page);
  await page.goto('/admin');
  await expect(
    page.getByText('This page is for admins. You are signed in as a fan.'),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: 'Wicket' })).toHaveCount(0);

  const token = await page.evaluate(
    () =>
      (JSON.parse(localStorage.getItem('krikbuzz:session') ?? '{}') as { token?: string }).token,
  );
  const res = await page.request.post('/api/matches/demo/simulate', {
    headers: { authorization: `Bearer ${token}` },
    data: { action: 'force', wicket: true },
  });
  expect(res.status()).toBe(403);
});

test('an admin finds a fan by name and deletes the account', async ({ page, browser, baseURL }) => {
  test.skip(!isLocal(baseURL), 'creates and deletes accounts: local servers only');
  test.skip(
    !adminCredentials(),
    'set E2E_ADMIN_EMAIL and E2E_ADMIN_PASSWORD (an ADMIN_EMAILS address)',
  );
  const name = `Doomed ${Date.now()}`;
  const fanCtx = await browser.newContext();
  const fan = await fanCtx.newPage();
  const signup = await fan.request.post('/api/auth/signup', {
    data: { name, email: `e2e+doomed-${Date.now()}@test.local`, password: 'pw-doomed-123' },
  });
  const token = (await signup.json()).token as string;

  page.on('dialog', (d) => void d.accept());
  await signInAdmin(page);
  await page.goto('/admin');
  await page.getByRole('searchbox', { name: 'Search by email or name' }).fill(name);
  await page.getByRole('button', { name: 'Search' }).click();
  const users = page.getByRole('list', { name: 'Users' });
  await expect(users.getByText(name)).toBeVisible();
  await expectNoAxeViolations(page, '/admin users (signed in)');
  await page.getByRole('button', { name: `Delete ${name}` }).click();
  await expect(page.getByText(`Deleted ${name}.`)).toBeVisible();
  await expect(users).toHaveCount(0);

  const me = await fan.request.get('/api/auth/me', {
    headers: { Authorization: `Bearer ${token}` },
  });
  expect(me.status()).toBe(401);
  await fanCtx.close();
});
