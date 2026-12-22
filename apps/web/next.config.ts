import type { NextConfig } from 'next';

const config: NextConfig = {
  // Self-contained build for the Docker image (ARCHITECTURE §18.1).
  output: 'standalone',
  reactStrictMode: true,
  poweredByHeader: false,
  // The workspace package ships built ESM; let Next compile it with the app.
  transpilePackages: ['@krikbuzz/shared'],
  // The repo-root `pnpm lint` covers this app (architecture boundaries included).
  eslint: { ignoreDuringBuilds: true },
};

export default config;
