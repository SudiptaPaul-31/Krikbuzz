// prefers-reduced-motion turns every animation and transition into an instant swap (DESIGN.md
// Motion); the LIVE dot stops breathing.
import { expect, test } from '@playwright/test';

const seconds = (v: string) => Math.max(...v.split(',').map((s) => parseFloat(s) || 0));

test('no animation or transition runs longer than an instant', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/match/demo');
  await expect(page.getByRole('tab', { name: 'Live' })).toBeVisible();
  await expect(page.locator('ol[aria-label="Ball by ball"] li').first()).toBeVisible({
    timeout: 15_000,
  });
  const longest = await page.evaluate(() =>
    [...document.querySelectorAll('*')].map((el) => {
      const s = getComputedStyle(el);
      return [s.animationDuration, s.transitionDuration, s.animationName];
    }),
  );
  for (const [animation, transition, name] of longest) {
    if (name !== 'none') expect(seconds(animation!)).toBeLessThan(0.001);
    expect(seconds(transition!)).toBeLessThan(0.001);
  }
});

test('with motion allowed, the LIVE dot breathes', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/match/demo');
  const breathing = page.locator('.animate-breath').first();
  await expect(breathing).toBeVisible({ timeout: 15_000 });
  expect(await breathing.evaluate((el) => getComputedStyle(el).animationName)).not.toBe('none');
});
