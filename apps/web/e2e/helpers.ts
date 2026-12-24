import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';

/** WCAG 2.1 A and AA, the target in DESIGN.md Accessibility. */
export async function expectNoAxeViolations(page: Page, what: string) {
  // Settled colours only: a 150 ms colour transition caught halfway reads as low contrast.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  // After a client-side navigation Next.js sets the new page's <title> just after its content
  // renders; checking in that gap reports a missing title that no settled page has.
  await expect(page).toHaveTitle(/\S/);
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

/** The admin account for the admin spec: an email in the server's ADMIN_EMAILS (TESTING §6.8). */
export const adminCredentials = () => {
  const email = process.env.E2E_ADMIN_EMAIL;
  const password = process.env.E2E_ADMIN_PASSWORD;
  return email && password ? { email, password } : null;
};

let adminSession: { token: string; user: { role: string } } | null = null;

/**
 * Signs in as the admin, creating the account on first use (signup promotes an ADMIN_EMAILS
 * address). Returns false when no admin credentials are configured.
 */
export async function signInAdmin(page: Page): Promise<boolean> {
  const creds = adminCredentials();
  if (!creds) return false;
  // One sign-in per worker: login is rate limited per account.
  if (!adminSession) {
    let res = await page.request.post('/api/auth/login', { data: creds });
    if (res.status() === 401) {
      res = await page.request.post('/api/auth/signup', { data: { ...creds, name: 'E2E Admin' } });
    }
    expect(res.ok(), `admin sign-in: ${res.status()}`).toBe(true);
    adminSession = await res.json();
  }
  const session = adminSession!;
  expect(session.user.role).toBe('admin');
  await page.addInitScript(
    (value) => window.localStorage.setItem('krikbuzz:session', value),
    JSON.stringify({ token: session.token, user: session.user }),
  );
  return true;
}

/** The seqs of the balls in the feed, newest first as shown. */
export async function feedSeqs(page: Page): Promise<number[]> {
  return page
    .getByRole('list', { name: 'Ball by ball' })
    .locator('li[data-seq]')
    .evaluateAll((rows) => rows.map((r) => Number(r.getAttribute('data-seq'))));
}

/** Waits until the open over has at least `balls` legal deliveries left before it locks. */
export async function waitForOpenOver(page: Page, balls = 3) {
  const bar = page.getByRole('progressbar', { name: 'Time until the over locks' });
  await expect
    .poll(async () => Number((await bar.getAttribute('aria-valuenow').catch(() => null)) ?? -1), {
      timeout: 20_000,
      intervals: [100],
    })
    .toBeGreaterThanOrEqual(balls);
}
