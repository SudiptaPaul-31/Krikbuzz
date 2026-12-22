// Plain JavaScript on purpose: the server loads this file at start-up in production, and the
// production image has no TypeScript to compile a next.config.ts (SETUP.md §7.2).

/** @type {import('next').NextConfig} */
const config = {
  reactStrictMode: true,
  poweredByHeader: false,
  // The workspace package ships built ESM; let Next compile it with the app.
  transpilePackages: ['@krikbuzz/shared'],
  // The repo-root `pnpm lint` covers this app (architecture boundaries included).
  eslint: { ignoreDuringBuilds: true },
};

export default config;
