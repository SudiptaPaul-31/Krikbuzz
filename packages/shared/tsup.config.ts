import { defineConfig } from 'tsup';

export default defineConfig({
  // One output file per source module (not one bundle), so the web build can leave out modules it
  // never imports: the browser needs the scorer and constants, not zod and the request schemas.
  entry: ['src/**/*.ts'],
  bundle: false,
  format: ['esm'],
  target: 'es2022',
  dts: true,
  sourcemap: true,
  clean: true,
  treeshake: true,
});
