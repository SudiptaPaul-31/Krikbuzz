// Browser tests (TESTING.md §6.8): a 390 × 844 phone in both themes, against a running build.
// BASE_URL picks the server: `pnpm build && pnpm start` locally (port 3000 by default) or the live
// URL. Nothing here starts a server, so the same specs run against either.
import { defineConfig, devices } from '@playwright/test';

const phone = { viewport: { width: 390, height: 844 }, hasTouch: true };

export default defineConfig({
  testDir: './e2e',
  timeout: 30_000,
  fullyParallel: true,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: process.env.BASE_URL ?? 'http://localhost:3000',
    trace: 'retain-on-failure',
  },
  projects: [
    { name: 'night', use: { ...devices['Desktop Chrome'], ...phone, colorScheme: 'dark' } },
    { name: 'day', use: { ...devices['Desktop Chrome'], ...phone, colorScheme: 'light' } },
  ],
});
