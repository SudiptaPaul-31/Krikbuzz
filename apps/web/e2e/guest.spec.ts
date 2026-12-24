// One tap from signed out to a fan of one's own (API §4.2 POST /api/auth/guest): the Predict tab
// turns into live choices without leaving the page. Creates an account, so local runs only.
import { expect, test } from '@playwright/test';
import { isLocal } from './helpers';

test('Try as a guest signs in on the spot and opens the predictions', async ({ page, baseURL }) => {
  test.skip(!isLocal(baseURL), 'creates an account: local servers only');
  await page.goto('/match/demo');
  await page.getByRole('tab', { name: 'Predict' }).click();
  await page.getByRole('button', { name: 'Try as a guest' }).click();

  // The ranges can be shut between innings, so the session itself is the signal.
  await expect
    .poll(async () => {
      const raw = await page.evaluate(() => localStorage.getItem('krikbuzz:session'));
      return (JSON.parse(raw ?? '{}') as { user?: { name?: string } }).user?.name ?? '';
    })
    .toMatch(/^Guest [A-Z]/);
  await expect(page.getByRole('button', { name: /Try as a guest|Starting/ })).toHaveCount(0);
  await page.getByRole('tab', { name: 'Chat' }).click();
  await expect(page.getByRole('textbox')).toBeVisible();
});
