// The fan journey (TESTING §6.8): sign up → live score moves → predict the next over → chat →
// ask "who is the top scorer?" → the answer says "As of".
import { expect, test } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { feedSeqs, isLocal, waitForOpenOver } from './helpers';

test('sign up, watch, predict, chat and ask', async ({ page, baseURL }) => {
  test.skip(!isLocal(baseURL), 'creates an account: local servers only');
  test.setTimeout(60_000);

  // Sign up through the form, as a fan would.
  await page.goto('/signup?next=/match/demo');
  await page.getByLabel('Name').fill('Journey Fan');
  await page.getByLabel('Email').fill(`journey+${randomUUID()}@test.local`);
  await page.getByLabel('Password').fill(`pw-${randomUUID()}`);
  await page.getByRole('button', { name: /create account/i }).click();
  await page.waitForURL('**/match/demo');

  // The live score moves: a newer ball arrives in the feed.
  await expect
    .poll(async () => (await feedSeqs(page)).length, { timeout: 15_000 })
    .toBeGreaterThan(0);
  const first = Math.max(...(await feedSeqs(page)));
  await expect
    .poll(async () => Math.max(...(await feedSeqs(page))), { timeout: 15_000 })
    .toBeGreaterThan(first);

  // Predict the next over.
  await page.getByRole('tab', { name: 'Predict' }).click();
  const steady = page.getByRole('button', { name: /6–10.*Steady/ });
  await expect(steady).toBeEnabled({ timeout: 15_000 });
  await waitForOpenOver(page);
  await steady.click();
  // At one ball a second the over may already have started: then it shows as locked.
  await expect(
    page
      .getByText(/You picked 6–10 for over \d+\./)
      .or(page.getByText(/Locked\. Over \d+ is underway, your pick 6–10\./)),
  ).toBeVisible();

  // Chat.
  await page.getByRole('tab', { name: 'Chat' }).click();
  const text = `What a chase ${randomUUID().slice(0, 6)}`;
  await page.getByRole('textbox', { name: 'Message' }).fill(text);
  await page.getByRole('button', { name: 'Send message' }).click();
  await expect(page.getByRole('list', { name: 'Messages' }).getByText(text)).toBeVisible();

  // Ask.
  await page.getByRole('tab', { name: 'Ask' }).click();
  await page.getByRole('textbox', { name: 'Ask about this match' }).fill('Who is the top scorer?');
  await page.getByRole('button', { name: 'Ask', exact: true }).click();
  const answer = page.getByRole('article').filter({ hasText: 'Who is the top scorer?' });
  await expect(answer).toBeVisible({ timeout: 15_000 });
  await expect(answer).toContainText(/As of \d+\.\d overs/);
});
