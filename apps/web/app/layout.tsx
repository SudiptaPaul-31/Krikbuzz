import type { Metadata, Viewport } from 'next';
import localFont from 'next/font/local';
import { headers } from 'next/headers';
import { connection } from 'next/server';
import type { ReactNode } from 'react';
import { THEME_COLOR, THEME_SCRIPT } from '@/lib/theme';
import '../styles/globals.css';

// Archivo variable (SIL OFL), self-hosted from @fontsource-variable/archivo: one file with the
// weight and width axes, so width can do the work of a second font (DESIGN.md Typography).
const archivo = localFont({
  src: '../node_modules/@fontsource-variable/archivo/files/archivo-latin-wdth-normal.woff2',
  variable: '--font-archivo',
  weight: '100 900',
  style: 'normal',
  display: 'swap',
  // Not preloaded: on a slow phone link the JavaScript that draws the match matters more, and the
  // size-adjusted fallback keeps the swap from moving anything.
  preload: false,
  declarations: [{ prop: 'font-stretch', value: '62% 125%' }],
  fallback: ['system-ui', '-apple-system', 'Segoe UI', 'sans-serif'],
});

export const metadata: Metadata = {
  title: { default: 'Krikbuzz Live', template: '%s · Krikbuzz Live' },
  description: 'Live cricket match centre: ball by ball, predictions, chat and answers.',
  applicationName: 'Krikbuzz Live',
  icons: { icon: '/icons/icon-192.png', apple: '/icons/apple-touch-icon.png' },
  appleWebApp: { capable: true, title: 'Krikbuzz', statusBarStyle: 'black-translucent' },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  colorScheme: 'light dark',
  // The default theme's canvas; THEME_SCRIPT switches it for the dark theme.
  themeColor: THEME_COLOR.day,
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  // Rendered per request: the CSP nonce (middleware.ts) changes every time, and Next can only put
  // it on the scripts of a page it renders now.
  await connection();
  const nonce = (await headers()).get('x-nonce') ?? undefined;
  return (
    // The theme script sets data-theme before React loads, so React must not object to it.
    <html lang="en" className={archivo.variable} suppressHydrationWarning>
      <head>
        <script nonce={nonce} dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body>
        <a
          href="#main"
          className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-control focus:bg-accent focus:px-4 focus:py-3 focus:text-on-accent"
        >
          Skip to content
        </a>
        {children}
      </body>
    </html>
  );
}
