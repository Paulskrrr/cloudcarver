import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  server: { host: true }, // reachable from a phone on the same network
  preview: { host: true },
  build: {
    target: 'es2020',
    chunkSizeWarningLimit: 900, // three.js is one ~600 kB chunk; fine for a game
  },
  plugins: [
    VitePWA({
      registerType: 'autoUpdate',
      injectRegister: 'auto',
      includeAssets: ['favicon.png', 'apple-touch-icon.png'],
      manifest: {
        name: 'Cloudcarver',
        short_name: 'Cloudcarver',
        description: 'A calm, endless downhill snowboard ride.',
        id: '/',
        start_url: '/',
        scope: '/',
        display: 'fullscreen',
        display_override: ['fullscreen', 'standalone'],
        orientation: 'landscape', // phones play in landscape only (see docs/DEV.md)
        background_color: '#FBD1B7',
        theme_color: '#FBD1B7',
        icons: [
          { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: '/icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        // Precache every file the build emits, so the game runs fully offline.
        globPatterns: ['**/*.{js,css,html,png,svg,ico,webmanifest,json,m4a}'],
        maximumFileSizeToCacheInBytes: 6 * 1024 * 1024, // the music track is ~3.5 MB (default cap 2 MB)
        navigateFallback: 'index.html',
        cleanupOutdatedCaches: true,
        clientsClaim: true,
        skipWaiting: true,
        // The title font (Google Fonts): cached on first load, offline after that.
        runtimeCaching: [
          {
            urlPattern: /^https:\/\/fonts\.(googleapis|gstatic)\.com\/.*/,
            handler: 'CacheFirst',
            options: { cacheName: 'fonts', expiration: { maxEntries: 8, maxAgeSeconds: 60 * 60 * 24 * 365 }, cacheableResponse: { statuses: [0, 200] } },
          },
        ],
      },
    }),
  ],
});
