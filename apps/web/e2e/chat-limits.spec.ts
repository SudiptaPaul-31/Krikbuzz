// Chat limits (TESTING §6.8): the sixth message in 10 s gets an inline countdown; a blocked message
// says why and keeps the text so the fan can fix it.
import { expect, test } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { isLocal, signInFan } from './helpers';

test.beforeEach(async ({ page, baseURL }) => {
  test.skip(!isLocal(baseURL), 'creates an account: local servers only');
  await signInFan(page);
  await page.goto('/match/demo');
  await page.getByRole('tab', { name: 'Chat' }).click();
});

test('six quick messages: the sixth waits, with a countdown', async ({ page }) => {
  const run = randomUUID().slice(0, 6); // other tests post in parallel: match only ours
  const box = page.getByRole('textbox', { name: 'Message' });
  const send = page.getByRole('button', { name: 'Send message' });
  const slow = page.getByText(/Slow down, try again in \d+ s/);
  const messages = page.getByRole('list', { name: 'Messages' });
  let limitedAt = 0;
  for (let i = 1; i <= 6 && !limitedAt; i++) {
    const text = `quick ${run} ${i}`;
    await box.fill(text);
    await expect(send).toBeEnabled();
    await send.click();
    await expect(messages.getByText(text).or(slow)).toBeVisible();
    if (await slow.isVisible()) limitedAt = i;
  }
  expect(limitedAt).toBe(6);
  await expect(box).toHaveValue(`quick ${run} 6`);
  await expect(send).toBeDisabled();
});

test('a blocked message says why and keeps the text', async ({ page }) => {
  const box = page.getByRole('textbox', { name: 'Message' });
  await box.fill('join my tips group at http://example.com/tips');
  await page.getByRole('button', { name: 'Send message' }).click();
  await expect(page.getByText(/^Message blocked:/)).toBeVisible();
  await expect(box).toHaveValue('join my tips group at http://example.com/tips');
});
