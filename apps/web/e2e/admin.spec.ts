// Admin (TESTING §6.8): an admin forces a wicket and a fan's page shows it; a fan gets no controls
// on /admin and 403 from the API.
import { expect, test } from '@playwright/test';
import { adminCredentials, isLocal, signInAdmin, signInFan } from './helpers';

test('admin forces a wicket; the fan page shows it', async ({ browser, baseURL }) => {
  test.skip(!isLocal(baseURL), 'controls the match: local servers only');
  test.skip(
    !adminCredentials(),
    'set E2E_ADMIN_EMAIL and E2E_ADMIN_PASSWORD (an ADMIN_EMAILS address)',
  );
  test.setTimeout(60_000);

  const fanContext = await browser.newContext();
  const fan = await fanContext.newPage();
  await fan.goto('/match/demo');
  await expect(fan.getByRole('list', { name: 'Ball by ball' })).toBeVisible({ timeout: 15_000 });
  const wicketsBefore = await fan.getByRole('img', { name: /^Wicket/ }).count();

  const adminContext = await browser.newContext();
  const admin = await adminContext.newPage();
  await signInAdmin(admin);
  await admin.goto('/admin');
  await admin.getByRole('button', { name: 'Wicket' }).click();

  await expect
    .poll(() => fan.getByRole('img', { name: /^Wicket/ }).count(), { timeout: 20_000 })
    .toBeGreaterThan(wicketsBefore);

  await fanContext.close();
  await adminContext.close();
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
