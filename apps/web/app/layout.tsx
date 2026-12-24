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

const DESCRIPTION =
  'A T20 match that never stops: every ball live, predict each over against other fans, chat and ask the scorebook.';

/** This request's own origin, so link previews point at the site they were shared from. */
async function origin(): Promise<URL | undefined> {
  const h = await headers();
  const host = h.get('host');
  if (!host || !/^[a-z0-9.-]+(:\d{1,5})?$/i.test(host)) return undefined;
  const local = /^(localhost|127\.0\.0\.1)(:|$)/.test(host);
  return new URL(`${local ? 'http' : 'https'}://${host}`);
}

export async function generateMetadata(): Promise<Metadata> {
  return {
    metadataBase: await origin(),
    title: { default: 'Krikbuzz Live', template: '%s · Krikbuzz Live' },
    description: DESCRIPTION,
    applicationName: 'Krikbuzz Live',
    icons: { icon: '/icons/icon-192.png', apple: '/icons/apple-touch-icon.png' },
    appleWebApp: { capable: true, title: 'Krikbuzz', statusBarStyle: 'black-translucent' },
    openGraph: {
      type: 'website',
      siteName: 'Krikbuzz Live',
      title: 'Krikbuzz Live: every ball, live',
      description: DESCRIPTION,
    },
    twitter: { card: 'summary_large_image' },
  };
}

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
