// Account management (AUTHENTICATION.md §8, §15.4): rename, change password (other devices signed
// out), sign out everywhere, delete the account. Creates accounts, so local servers only.
import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { expectNoAxeViolations, isLocal } from './helpers';

/** Signs up through the form, so the session lives only in this page's storage. */
async function signUp(page: Page, name: string) {
  const email = `e2e+${randomUUID()}@test.local`;
  const password = `pw-${randomUUID()}`;
  await page.goto('/signup?next=%2Faccount');
  await page.getByLabel('Display name').fill(name);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByRole('heading', { name: 'Display name' })).toBeVisible();
  await expect(page).toHaveTitle('Account · Krikbuzz Live');
  return { email, password };
}

const confirmDialogs = (page: Page) => page.on('dialog', (d) => void d.accept());

test('rename, change password, and the other device is signed out', async ({
  browser,
  baseURL,
}) => {
  test.skip(!isLocal(baseURL), 'creates an account: local servers only');
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  const { email, password } = await signUp(page, 'Account Fan');
  await expectNoAxeViolations(page, '/account (signed in)');

  await page.getByLabel('Shown on the leaderboard and in chat').fill('Renamed Fan');
  await page.getByRole('button', { name: 'Save name' }).click();
  await expect(page.getByText('Name saved.')).toBeVisible();
  await page.goto('/');
  await expect(page.getByText('Signed in as Renamed Fan')).toBeVisible();

  // A second device, signed in with the old password.
  const otherCtx = await browser.newContext();
  const other = await otherCtx.newPage();
  const login = await other.request.post('/api/auth/login', { data: { email, password } });
  const oldToken = (await login.json()).token as string;

  await page.goto('/account');
  await page.getByLabel('Current password').fill('definitely-wrong');
  await page.getByLabel('New password').fill('new-password-123');
  await page.getByRole('button', { name: 'Change password' }).click();
  await expect(page.getByText('That password is incorrect.')).toBeVisible();

  await page.getByLabel('Current password').fill(password);
  await page.getByRole('button', { name: 'Change password' }).click();
  await expect(
    page.getByText('Password changed. Other devices have been signed out.'),
  ).toBeVisible();

  const stale = await other.request.get('/api/auth/me', {
    headers: { Authorization: `Bearer ${oldToken}` },
  });
  expect(stale.status()).toBe(401);
  // This device carries on with its new token.
  await page.reload();
  await expect(page.getByText(`Signed in as ${email}.`)).toBeVisible();

  await ctx.close();
  await otherCtx.close();
});

test('sign out everywhere ends this session too', async ({ page, baseURL }) => {
  test.skip(!isLocal(baseURL), 'creates an account: local servers only');
  confirmDialogs(page);
  await signUp(page, 'Everywhere Fan');
  const token = await page.evaluate(
    () => JSON.parse(window.localStorage.getItem('krikbuzz:session')!).token as string,
  );
  await page.getByRole('button', { name: 'Sign out everywhere' }).click();
  await expect(page).toHaveURL(/\/login/);
  const res = await page.request.get('/api/auth/me', {
    headers: { Authorization: `Bearer ${token}` },
  });
  expect(res.status()).toBe(401);
});

test('delete the account: wrong password first, then gone', async ({ page, baseURL }) => {
  test.skip(!isLocal(baseURL), 'creates an account: local servers only');
  confirmDialogs(page);
  const { password } = await signUp(page, 'Leaving Fan');
  const token = await page.evaluate(
    () => JSON.parse(window.localStorage.getItem('krikbuzz:session')!).token as string,
  );
  await page.getByLabel('Your password').fill('not-the-password');
  await page.getByRole('button', { name: 'Delete my account' }).click();
  await expect(page.getByText('That password is incorrect.')).toBeVisible();

  await page.getByLabel('Your password').fill(password);
  await page.getByRole('button', { name: 'Delete my account' }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole('link', { name: 'Sign in' })).toBeVisible();
  // Checked with the old token rather than a login, to stay clear of the per-IP login limit.
  const me = await page.request.get('/api/auth/me', {
    headers: { Authorization: `Bearer ${token}` },
  });
  expect(me.status()).toBe(401);
});
