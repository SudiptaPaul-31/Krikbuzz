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

test('admin forces a wicket; the fan page shows it', async ({ browser, baseURL }) => {
  test.skip(!isLocal(baseURL), 'controls the match: local servers only');
  test.skip(
    !adminCredentials(),
    'set E2E_ADMIN_EMAIL and E2E_ADMIN_PASSWORD (an ADMIN_EMAILS address)',
  );
  test.setTimeout(60_000);

  const fanContext = await browser.newContext();
  const fan = await fanContext.newPage();
  // The wicket tint must keep text on the team-coloured score card readable.
  await fan.goto('/match/demo');
  await expect(fan.getByRole('list', { name: 'Ball by ball' })).toBeVisible({ timeout: 15_000 });
  const wicketsBefore = await fan.getByRole('img', { name: /^Wicket/ }).count();

  const adminContext = await browser.newContext();
  const admin = await adminContext.newPage();
  await signInAdmin(admin);
  await admin.goto('/admin');
  await admin.getByRole('button', { name: 'Wicket' }).click();

  // The header's wicket line shows, then clears after 1.2 s even though the ball's commentary
  // arrives in between (it used to stay until the next ball).
  const wicketLine = fan.locator('header').getByText('Wicket', { exact: true });
  await expect(wicketLine).toBeVisible({ timeout: 20_000 });
  // The big W rises behind the score card with it, and goes with the moment.
  const pop = fan.locator('[data-moment-pop="wicket"]');
  await expect(pop).toHaveText('W');
  await expectNoAxeViolations(fan, 'header during the wicket wash');
  await expect(wicketLine).toBeHidden({ timeout: 3_000 });
  await expect(pop).toHaveCount(0);
  await expect
    .poll(() => fan.getByRole('img', { name: /^Wicket/ }).count(), { timeout: 20_000 })
    .toBeGreaterThan(wicketsBefore);

  await fanContext.close();
  await adminContext.close();
});

test('a forced six pops a still 6 under reduced motion', async ({ browser, baseURL }) => {
  test.skip(!isLocal(baseURL), 'controls the match: local servers only');
  test.skip(
    !adminCredentials(),
    'set E2E_ADMIN_EMAIL and E2E_ADMIN_PASSWORD (an ADMIN_EMAILS address)',
  );
  test.setTimeout(60_000);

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
