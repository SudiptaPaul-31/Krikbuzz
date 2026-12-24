// Chat emoji picker (DESIGN.md Chat): inserts at the cursor, stays open for more, counts each emoji
// as one character, closes on Escape with focus back on its button, and sends like any text.
import { expect, test } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { expectNoAxeViolations, isLocal, signInFan } from './helpers';

test('adds emoji at the cursor and sends them', async ({ page, baseURL }) => {
  test.skip(!isLocal(baseURL), 'creates an account: local servers only');
  await signInFan(page);
  await page.goto('/match/demo');
  await page.getByRole('tab', { name: 'Chat' }).click();

  const run = randomUUID().slice(0, 6);
  const box = page.getByRole('textbox', { name: 'Message' });
  await box.fill(`What a shot ${run}`);
  await box.evaluate((el: HTMLInputElement) => el.setSelectionRange(4, 4));

  const toggle = page.getByRole('button', { name: 'Add emoji' });
  await toggle.click();
  const panel = page.getByRole('group', { name: 'Emoji' });
  await expect(panel.getByRole('button')).toHaveCount(24);
  await expectNoAxeViolations(page, 'chat with the emoji picker open');

  await panel.getByRole('button', { name: 'fire' }).click();
  await panel.getByRole('button', { name: 'clapping hands' }).click();
  await expect(box).toHaveValue(`What🔥👏 a shot ${run}`);
  await expect(page.getByText(`${`What🔥👏 a shot ${run}`.length - 2}/280`)).toBeVisible();

  await page.keyboard.press('Escape');
  await expect(panel).toHaveCount(0);
  await expect(toggle).toBeFocused();

  await page.getByRole('button', { name: 'Send message' }).click();
  await expect(
    page.getByRole('list', { name: 'Messages' }).getByText(`What🔥👏 a shot ${run}`),
  ).toBeVisible();
});
