// Security headers (ARCHITECTURE §13.1): every page has a CSP with a fresh nonce, and the pages
// run with it: no CSP violation while the match page, its tabs, the service worker and the
// socket all start.
import { expect, test } from '@playwright/test';

test('pages send a nonce CSP and the match page runs without a violation', async ({ page }) => {
  const violations: string[] = [];
  await page.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', (e) => {
      (window as unknown as { __csp: string[] }).__csp ??= [];
      (window as unknown as { __csp: string[] }).__csp.push(
        `${e.violatedDirective} ${e.blockedURI}`,
      );
    });
  });
  page.on('console', (m) => {
    if (/Content Security Policy/i.test(m.text())) violations.push(m.text());
  });

  const first = await page.goto('/match/demo');
  const csp = first!.headers()['content-security-policy'] ?? '';
  expect(csp).toMatch(/script-src 'self' 'nonce-[^']+' 'strict-dynamic'/);
  expect(csp).toContain("frame-ancestors 'none'");
  expect(first!.headers()['x-content-type-options']).toBe('nosniff');

  for (const tab of ['Scorecard', 'Predict', 'Chat', 'Ask', 'Live']) {
    await page.getByRole('tab', { name: tab }).click();
  }
  await expect(page.locator('li[data-seq]').first()).toBeVisible({ timeout: 15_000 });
  violations.push(
    ...(await page.evaluate(() => (window as unknown as { __csp?: string[] }).__csp ?? [])),
  );
  expect(violations).toEqual([]);

  // A fresh nonce per request.
  const again = await page.request.get('/match/demo');
  expect(again.headers()['content-security-policy']).not.toBe(csp);
});
