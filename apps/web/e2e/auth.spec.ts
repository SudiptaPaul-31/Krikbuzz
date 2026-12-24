// Auth (TESTING §6.8): login errors, staying signed in across a reload, and signing out in one tab
// signs out the other.
import { expect, test } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { isLocal } from './helpers';

test('a wrong password says so without saying which part was wrong', async ({ page }) => {
  await page.goto('/login');
  await page.getByLabel('Email').fill(`nobody+${randomUUID()}@test.local`);
  await page.getByLabel('Password').fill('not-the-password');
  await page.getByRole('button', { name: /^sign in$/i }).click();
  await expect(page.getByText(/incorrect|wrong|invalid/i)).toBeVisible();
  await expect(page).toHaveURL(/\/login/);
});

test('stays signed in after a reload; signing out in one tab signs out the other', async ({
  page,
  context,
  baseURL,
}) => {
  test.skip(!isLocal(baseURL), 'creates an account: local servers only');
  const email = `auth+${randomUUID()}@test.local`;
  const password = `pw-${randomUUID()}`;
  await page.goto('/signup');
  await page.getByLabel('Name').fill('Two Tabs');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: /create account/i }).click();
  await page.waitForURL((u) => !u.pathname.startsWith('/signup'));

  await page.goto('/');
  await expect(page.getByText('Signed in as Two Tabs')).toBeVisible();
  await page.reload();
  await expect(page.getByText('Signed in as Two Tabs')).toBeVisible();

  const other = await context.newPage();
  await other.goto('/');
  await expect(other.getByText('Signed in as Two Tabs')).toBeVisible();

  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByText('Signed in as Two Tabs')).toBeHidden();
  await expect(other.getByText('Signed in as Two Tabs')).toBeHidden();
  await expect(other.getByRole('link', { name: /sign in/i }).first()).toBeVisible();
});

test('signs out from the match page menu', async ({ page, baseURL }) => {
  test.skip(!isLocal(baseURL), 'creates an account: local servers only');
  await page.goto('/signup?next=%2Fmatch%2Fdemo');
  await page.getByLabel('Name').fill('Menu Fan');
  await page.getByLabel('Email').fill(`menu+${randomUUID()}@test.local`);
  await page.getByLabel('Password').fill(`pw-${randomUUID()}`);
  await page.getByRole('button', { name: /create account/i }).click();
  await page.waitForURL(/\/match\/demo/);

  await page.getByRole('button', { name: 'Settings' }).click();
  await expect(page.getByText('Signed in as Menu Fan')).toBeVisible();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('button', { name: 'Settings' })).toBeFocused();
  await page.getByRole('button', { name: 'Settings' }).click();
  await expect(page.getByText('Signed in as Menu Fan')).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem('krikbuzz:session'))).toBeNull();
});
