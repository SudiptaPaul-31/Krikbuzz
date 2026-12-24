// Sign-in security in the browser (AUTHENTICATION.md §4.4, §19): the new-password strength bar and
// breach warning, then turning on two-step sign-in from the account page and signing in with a
// code and a recovery code. Creates accounts, so the two-step test runs on local servers only.
import { createHmac, randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { expectNoAxeViolations, isLocal } from './helpers';

// The app's service worker would make the range request itself, past page.route's mock.
test.use({ serviceWorkers: 'block' });

/** RFC 6238 code for a base32 secret, as an authenticator app would show it. */
function totp(base32: string, nowMs = Date.now()): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = '';
  for (const ch of base32.replace(/\s/g, ''))
    bits += alphabet.indexOf(ch).toString(2).padStart(5, '0');
  const key = Buffer.from(bits.match(/.{8}/g)!.map((b) => parseInt(b, 2)));
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(Math.floor(nowMs / 30_000)));
  const mac = createHmac('sha1', key).update(msg).digest();
  const o = mac[mac.length - 1]! & 15;
  return ((mac.readUInt32BE(o) & 0x7fffffff) % 1_000_000).toString().padStart(6, '0');
}

test('new passwords show strength and warn about breached ones', async ({ page }) => {
  // SHA-1("password123") = CBFDA C6008F9CAB4083784CBD1874F76618D2A97: answer for its range.
  await page.route('**/api/passwords/range/CBFDA', (route) =>
    route.fulfill({
      contentType: 'text/plain',
      body: '0000000000000000000000000000000000A:0\r\nC6008F9CAB4083784CBD1874F76618D2A97:2254650',
    }),
  );
  await page.goto('/signup');
  const password = page.getByLabel('Password', { exact: true });
  await password.fill('password123');
  await expect(page.getByText('Strength: Weak')).toBeAttached();
  await expect(page.locator('[data-breach-warning]')).toContainText(
    '22,54,650 known data breaches',
  );
  await expectNoAxeViolations(page, '/signup (breached password)');

  await password.fill('Blue Harbour Lamp 47');
  await expect(page.getByText('Strength: Strong')).toBeAttached();
  await expect(page.locator('[data-breach-warning]')).toHaveCount(0);
});

async function signUp(page: Page) {
  const email = `e2e+${randomUUID()}@test.local`;
  const password = `pw-${randomUUID()}`;
  await page.goto('/signup?next=%2Faccount');
  await page.getByLabel('Display name').fill('Two Step Fan');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page).toHaveTitle('Account · Krikbuzz Live');
  return { email, password };
}

test('turn on two-step sign-in, then sign in with a code and a recovery code', async ({
  page,
  baseURL,
}, testInfo) => {
  test.skip(!isLocal(baseURL), 'creates an account: local servers only');
  // Sign-ins share a limit of 10 a minute per address with the rest of the suite: one theme.
  test.skip(testInfo.project.name !== 'day', 'runs once, in the day theme');
  const { email, password } = await signUp(page);

  await page.getByRole('button', { name: 'Set up two-step sign-in' }).click();
  await page.locator('#two-step-password').fill(password);
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByRole('img', { name: 'QR code for your authenticator app' })).toBeVisible();
  await page.getByText('Can’t scan it?').click();
  const secret = (await page.locator('[data-totp-secret]').textContent())!.replace(/\s/g, '');
  expect(secret).toMatch(/^[A-Z2-7]{32}$/);
  await expectNoAxeViolations(page, '/account (two-step setup)');

  await page.getByLabel('2. Enter the 6-digit code it shows').fill('000000');
  await page.getByRole('button', { name: 'Turn on' }).click();
  await expect(page.getByText('That code is incorrect or has already been used.')).toBeVisible();
  await page.getByLabel('2. Enter the 6-digit code it shows').fill(totp(secret));
  await page.getByRole('button', { name: 'Turn on' }).click();
  const codes = page.getByRole('list', { name: 'Recovery codes' }).getByRole('listitem');
  await expect(codes).toHaveCount(8);
  const recovery = (await codes.first().textContent())!;
  await expectNoAxeViolations(page, '/account (recovery codes)');
  await page.getByRole('button', { name: 'I’ve saved them' }).click();
  await expect(page.getByText('8 of 8 recovery codes left.')).toBeVisible();

  // Signing in again: the password alone now asks for a code. One sign-in only (the suite shares
  // a limit of 10 a minute per address); authenticator-code sign-in and replays are covered by
  // the server's contract tests.
  await page.getByRole('button', { name: 'Sign out on this device' }).click();
  await page.goto('/login?next=%2Faccount');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Two-step sign-in' })).toBeVisible();
  await expect(page.getByLabel('Code', { exact: true })).toHaveAttribute(
    'autocomplete',
    'one-time-code',
  );
  await expectNoAxeViolations(page, '/login (code step)');
  await page.getByRole('button', { name: 'Use a recovery code' }).click();
  await page.getByLabel('Recovery code').fill(recovery.toUpperCase());
  await page.getByRole('button', { name: 'Verify and sign in' }).click();
  await expect(page).toHaveTitle('Account · Krikbuzz Live');
  await expect(page.getByText('7 of 8 recovery codes left.')).toBeVisible();
});
