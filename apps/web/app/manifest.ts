import type { MetadataRoute } from 'next';

// The web app manifest (FEATURES F16): "Add to Home Screen" opens the match full screen with its
// own icon. Colours are the night theme's canvas (DESIGN.md Colors).
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'Krikbuzz Live',
    short_name: 'Krikbuzz',
    description: 'Live cricket match centre: ball by ball, predictions, chat and answers.',
    id: '/',
    start_url: '/match/demo',
    scope: '/',
    display: 'standalone',
    orientation: 'portrait',
    background_color: '#0c0e0c',
    theme_color: '#0c0e0c',
    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      {
        src: '/icons/icon-maskable-512.png',
        sizes: '512x512',
        type: 'image/png',
        purpose: 'maskable',
      },
    ],
  };
}
