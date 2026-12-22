import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';

/** WCAG 2.1 A and AA, the target in DESIGN.md Accessibility. */
export async function expectNoAxeViolations(page: Page, what: string) {
  // Settled colours only: a 150 ms colour transition caught halfway reads as low contrast.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const { violations } = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  const summary = violations.map(
    (v) => `${v.id} (${v.impact}): ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`,
  );
  expect(summary, `axe on ${what}`).toEqual([]);
}

/** Signed-in specs create a throwaway fan, so they only run against a local server. */
export function isLocal(baseURL: string | undefined): boolean {
  if (!baseURL) return false;
  const host = new URL(baseURL).hostname;
  return host === 'localhost' || host === '127.0.0.1' || host.endsWith('.localhost');
}

/** Signs a new fan up through the API and stores the session the way the app does. */
export async function signInFan(page: Page) {
  const email = `e2e+${randomUUID()}@test.local`;
  const res = await page.request.post('/api/auth/signup', {
    data: { name: 'E2E Fan', email, password: `pw-${randomUUID()}` },
  });
  expect(res.status()).toBe(201);
  const session = await res.json();
  await page.addInitScript(
    (value) => {
      window.localStorage.setItem('krikbuzz:session', value);
    },
    JSON.stringify({ token: session.token, user: session.user }),
  );
}
