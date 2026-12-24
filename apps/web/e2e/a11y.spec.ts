// Every route, both themes (one Playwright project each): axe finds nothing, the tabs work from
// the keyboard alone, and the focused element shows a ring.
import { expect, test } from '@playwright/test';
import { expectNoAxeViolations, isLocal, signInFan } from './helpers';

const TABS = ['Live', 'Scorecard', 'Predict', 'Chat', 'Ask'];

for (const path of [
  '/',
  '/?state=loading',
  '/?state=empty',
  '/?state=error',
  '/login',
  '/signup',
  '/admin',
  '/account',
]) {
  test(`axe: ${path}`, async ({ page }) => {
    await page.goto(path);
    await expect(page.getByRole('main')).toBeVisible();
    await expectNoAxeViolations(page, path);
  });
}

test('axe: every match tab, signed out', async ({ page }) => {
  await page.goto('/match/demo');
  await expect(page.getByRole('tab', { name: 'Live' })).toBeVisible();
  for (const name of TABS) {
    await page.getByRole('tab', { name }).click();
    await expect(page.getByRole('tab', { name })).toHaveAttribute('aria-selected', 'true');
    await expectNoAxeViolations(page, `/match/demo ${name}`);
  }
});

test('axe: every match tab, signed in', async ({ page, baseURL }) => {
  test.skip(!isLocal(baseURL), 'creates a fan account, so local servers only');
  await signInFan(page);
  await page.goto('/match/demo');
  for (const name of TABS) {
    await page.getByRole('tab', { name }).click();
    await expect(page.getByRole('tabpanel')).toBeVisible();
    await expectNoAxeViolations(page, `/match/demo ${name} (signed in)`);
  }
  await page.getByRole('button', { name: 'Settings' }).click();
  await expect(page.getByRole('switch', { name: 'Announce every ball' })).toBeVisible();
  await expectNoAxeViolations(page, 'settings menu');
});

for (const state of ['loading', 'empty', 'error']) {
  test(`axe: panel ${state} states`, async ({ page }) => {
    await page.goto(`/match/demo?state=${state}`);
    for (const name of TABS) {
      await page.getByRole('tab', { name }).click();
      await expectNoAxeViolations(page, `${name} ${state}`);
    }
  });
}

test('keyboard: arrow keys move through the tabs with a visible focus ring', async ({ page }) => {
  await page.goto('/match/demo');
  const live = page.getByRole('tab', { name: 'Live' });
  await live.focus();
  for (const name of TABS.slice(1)) {
    await page.keyboard.press('ArrowRight');
    const tab = page.getByRole('tab', { name });
    await expect(tab).toBeFocused();
    await expect(tab).toHaveAttribute('aria-selected', 'true');
  }
  await page.keyboard.press('Home');
  await expect(live).toBeFocused();
  const outline = await live.evaluate((el) => getComputedStyle(el).outlineStyle);
  expect(outline).not.toBe('none');
});

test('settings: announce every ball is a labelled switch that persists', async ({ page }) => {
  await page.goto('/match/demo');
  await page.getByRole('button', { name: 'Settings' }).click();
  const toggle = page.getByRole('switch', { name: 'Announce every ball' });
  await expect(toggle).not.toBeChecked();
  await toggle.check();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Settings' })).toBeFocused();
  await page.reload();
  await page.getByRole('button', { name: 'Settings' }).click();
  await expect(page.getByRole('switch', { name: 'Announce every ball' })).toBeChecked();
});

for (const palette of ['stadium', 'pitch', 'pop']) {
  test(`axe: colour preview ${palette}, every match tab`, async ({ page }) => {
    await page.goto(`/match/demo?palette=${palette}`);
    await expect(page.locator('html')).toHaveAttribute('data-palette', palette);
    for (const name of TABS) {
      await page.getByRole('tab', { name }).click();
      await expect(page.getByRole('tab', { name })).toHaveAttribute('aria-selected', 'true');
      await expectNoAxeViolations(page, `/match/demo ${name} (${palette})`);
    }
  });
}
