// Browser tests (TESTING.md §6.8): a 390 × 844 phone in both themes, against a running build.
// BASE_URL picks the server: `pnpm build && pnpm start` locally (port 3000 by default) or the live
// URL. Nothing here starts a server, so the same specs run against either.
import { defineConfig, devices } from '@playwright/test';

const phone = { viewport: { width: 390, height: 844 }, hasTouch: true };
const baseURL = process.env.BASE_URL ?? 'http://localhost:3000';
// The app opens in the light theme; the night project picks Dark in the theme setting first, the
// way a fan would (lib/theme.ts keeps the choice in localStorage).
const darkTheme = {
  cookies: [],
  origins: [
    { origin: new URL(baseURL).origin, localStorage: [{ name: 'krik-theme', value: 'night' }] },
  ],
};

export default defineConfig({
  testDir: './e2e',
  timeout: 30_000,
  fullyParallel: true,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL,
    trace: 'retain-on-failure',
  },
  projects: [
    {
      name: 'night',
      use: { ...devices['Desktop Chrome'], ...phone, colorScheme: 'dark', storageState: darkTheme },
    },
    { name: 'day', use: { ...devices['Desktop Chrome'], ...phone, colorScheme: 'light' } },
  ],
});
