// Earlier games: a result card opens that game's full scorecard in a dialog that passes axe,
// switches innings, closes on Escape and hands focus back to the card.
import { expect, test } from '@playwright/test';
import { expectNoAxeViolations } from './helpers';

test('an earlier game opens its full scorecard', async ({ page }) => {
  await page.goto('/match/demo');
  await page.getByRole('tab', { name: 'Scorecard' }).click();
  const cards = page.getByRole('button', { name: /Full scorecard/ });
  // A brand-new database has no finished game yet.
  await page.waitForTimeout(1500);
  test.skip((await cards.count()) === 0, 'no finished game on this server yet');

  const first = cards.first();
  const game = await first.getAttribute('data-game');
  await first.click();

  const dialog = page.getByRole('dialog', { name: `Game ${game}` });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('table', { name: 'Batting' })).toBeVisible();
  await expect(dialog.getByRole('table', { name: 'Bowling' })).toBeVisible();
  await expectNoAxeViolations(page, `earlier game ${game}`);

  await dialog.getByRole('radio', { name: /2nd/ }).click();
  await expect(dialog.getByRole('radio', { name: /2nd/ })).toHaveAttribute('aria-checked', 'true');

  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(first).toBeFocused();
});
