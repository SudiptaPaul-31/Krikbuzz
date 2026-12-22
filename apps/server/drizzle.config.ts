// drizzle-kit: `pnpm db:generate` writes SQL migrations from src/db/schema.ts (DATABASE.md §9.1).
// Generation reads no database; only `drizzle-kit check`/`migrate` style commands need a URL.
import { defineConfig } from 'drizzle-kit';

export default defineConfig({
  schema: './src/db/schema.ts',
  out: './src/db/migrations',
  dialect: 'postgresql',
  strict: true,
  verbose: true,
});
