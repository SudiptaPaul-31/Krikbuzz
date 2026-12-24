// Prediction lock (TESTING §6.8): predict → the over starts → locked → the result toast after it.
import { expect, test } from '@playwright/test';
import { isLocal, signInFan, waitForOpenOver } from './helpers';

test('a pick locks when the over starts and is scored when it ends', async ({ page, baseURL }) => {
  test.skip(!isLocal(baseURL), 'creates an account: local servers only');
  test.setTimeout(90_000);
  await signInFan(page);
  await page.goto('/match/demo');
  await page.getByRole('tab', { name: 'Predict' }).click();

  const quiet = page.getByRole('button', { name: /0–5.*Quiet/ });
  await expect(quiet).toBeEnabled({ timeout: 15_000 });
  await waitForOpenOver(page);
  await quiet.click();
  const picked = page.getByText(/You picked 0–5 for over (\d+)\./);
  await expect(picked).toBeVisible();
  const over = (await picked.innerText()).match(/over (\d+)/)![1];

  // Once its first ball is bowled the over is locked, and it says so (the buttons then open for
  // the over after it). If the innings ends before the over starts (a last-over pick, and other
  // tests' forced wickets can bowl the side out), the pick is voided instead and never locks.
  const voided = page
    .getByRole('status')
    .filter({ hasText: new RegExp(`Over ${over} wasn't completed`) });
  const locked = page.getByText(`Locked. Over ${over} is underway, your pick 0–5.`);
  await expect(locked.or(voided)).toBeVisible({ timeout: 30_000 });
  if (await voided.isVisible()) return;

  // When the over ends, the result appears (void if the innings ends first).
  await expect(
    page
      .getByRole('status')
      .filter({ hasText: new RegExp(`Over ${over} (went for \\d+|wasn't completed)`) }),
  ).toBeVisible({
    timeout: 45_000,
  });
});
