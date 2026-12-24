// Signed out, Predict and Ask show what they do instead of a lone sign-in button (DESIGN.md states
// table): the three ranges disabled with the scoring rule, and example questions. Read-only, so it
// runs against the live site too.
import { expect, test } from '@playwright/test';

test('signed out, Predict shows the ranges and Ask shows example questions', async ({ page }) => {
  await page.goto('/match/demo');

  await page.getByRole('tab', { name: 'Predict' }).click();
  const ranges = page.getByRole('group', { name: 'Runs in the over' }).getByRole('button');
  await expect(ranges).toHaveCount(3);
  for (const range of await ranges.all()) await expect(range).toBeDisabled();
  await expect(page.getByText(/An exact call scores 10 points/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Try as a guest' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'sign in', exact: true })).toHaveAttribute(
    'href',
    '/login?next=%2Fmatch%2Fdemo',
  );

  await page.getByRole('tab', { name: 'Ask' }).click();
  await expect(page.getByRole('heading', { name: 'Ask the scorebook' })).toBeVisible();
  await expect(
    page.getByRole('list', { name: 'Questions you can ask' }).getByRole('listitem'),
  ).toHaveCount(4);
  await expect(page.getByRole('button', { name: 'Try as a guest' })).toBeVisible();
});
