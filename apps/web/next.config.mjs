// Plain JavaScript on purpose: the server loads this file at start-up in production, and the
// production image has no TypeScript to compile a next.config.ts (SETUP.md §7.2).
import { randomUUID } from 'node:crypto';
import withSerwistInit from '@serwist/next';

// The service worker (app/sw.ts → public/sw.js), built with the webpack build only.
const withSerwist = withSerwistInit({
  swSrc: 'app/sw.ts',
  swDest: 'public/sw.js',
  // /offline is a page, not a static file, so it is listed by hand. A new revision per build
  // replaces the cached copy whenever the app changes.
  additionalPrecacheEntries: [{ url: '/offline', revision: randomUUID() }],
  // No worker in `next dev`: it would cache pages that are meant to reload on every edit.
  disable: process.env.NODE_ENV === 'development',
});

/** @type {import('next').NextConfig} */
const config = {
  reactStrictMode: true,
  poweredByHeader: false,
  // The workspace package ships built ESM; let Next compile it with the app.
  transpilePackages: ['@krikbuzz/shared'],
  // The repo-root `pnpm lint` covers this app (architecture boundaries included).
  eslint: { ignoreDuringBuilds: true },
};

export default withSerwist(config);
