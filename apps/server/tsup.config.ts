import { cp } from 'node:fs/promises';
import { defineConfig } from 'tsup';

export default defineConfig({
  // The release step (roles + migrate + seed) runs from the built image, which has no tsx or dev deps.
  entry: {
    main: 'src/main.ts',
    release: 'src/release.ts',
    'db/roles': 'src/db/roles.ts',
    'db/migrate': 'src/db/migrate.ts',
    'seed-cli': 'src/seed-cli.ts',
  },
  format: ['esm'],
  platform: 'node',
  target: 'node22',
  sourcemap: true,
  clean: true,
  // dist/db/migrate.js reads ./migrations next to itself, as src/db/migrate.ts does.
  onSuccess: async () => {
    await cp('src/db/migrations', 'dist/db/migrations', { recursive: true });
    // dist/main.js reads the prompts from ./ai/prompts (src/ai/prompts.ts).
    await cp('src/ai/prompts', 'dist/ai/prompts', { recursive: true });
  },
});
