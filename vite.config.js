import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

// Where the site is served from: '/' locally and on Vercel; GitHub Pages serves it from a
// subfolder, so its workflow sets BASE_PATH (e.g. '/cloudcarver').
const base = `${(process.env.BASE_PATH || '').replace(/\/+$/, '')}/`;

export default defineConfig({
  base,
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
      includeManifestIcons: false, // globPatterns below already precaches every png
      manifest: {
        name: 'Cloudcarver',
        short_name: 'Cloudcarver',
        description: 'A calm, endless downhill snowboard ride.',
        id: base,
        start_url: base,
        scope: base,
        display: 'fullscreen',
        display_override: ['fullscreen', 'standalone'],
        orientation: 'landscape', // phones play in landscape only (see docs/DEV.md)
        background_color: '#FBD1B7',
        theme_color: '#FBD1B7',
        icons: [
          { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: 'icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      // The worker is src/sw.js (it serves byte ranges for the music); this lists what it precaches.
      strategies: 'injectManifest',
      srcDir: 'src',
      filename: 'sw.js',
      injectManifest: {
        // Precache every file the build emits, so the game runs fully offline.
        globPatterns: ['**/*.{js,css,html,png,svg,ico,json,m4a}'],
        maximumFileSizeToCacheInBytes: 6 * 1024 * 1024, // the music track is ~3.5 MB (default cap 2 MB)
      },
    }),
  ],
});
