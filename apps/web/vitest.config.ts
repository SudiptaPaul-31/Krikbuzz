import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// Unit tests for the browser's pure logic: the feed client, the store and display helpers.
// Components are covered end to end by Playwright (TESTING.md §3).
export default defineConfig({
  resolve: { alias: { '@': fileURLToPath(new URL('.', import.meta.url)) } },
  test: {
    include: ['lib/**/*.test.ts', 'stores/**/*.test.ts'],
    environment: 'node',
  },
});
