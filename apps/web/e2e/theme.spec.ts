// The theme setting (lib/theme.ts): light by default, Dark from the menu, Auto by the clock, and the
// choice survives a reload.
import { expect, test } from '@playwright/test';

test('opens light, switches to dark from the menu, and remembers it', async ({ browser }) => {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    storageState: { cookies: [], origins: [] },
  });
  const page = await context.newPage();
  await page.goto('/match/demo');
  const html = page.locator('html');
  await expect(html).toHaveAttribute('data-theme', 'day');

  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('radio', { name: 'Dark' }).click();
  await expect(html).toHaveAttribute('data-theme', 'night');
  await page.reload();
  await expect(html).toHaveAttribute('data-theme', 'night');
  await context.close();
});

for (const [hour, want] of [
  [9, 'day'],
  [20, 'night'],
] as const) {
  test(`auto is ${want} at ${hour}:00`, async ({ browser }) => {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      storageState: { cookies: [], origins: [] },
    });
    const page = await context.newPage();
    await page.clock.setFixedTime(new Date(2026, 11, 26, hour, 0));
    await page.goto('/match/demo');
    await page.evaluate(() => localStorage.setItem('krik-theme', 'auto'));
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('data-theme', want);
    await context.close();
  });
}
