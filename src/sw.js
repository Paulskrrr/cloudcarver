// Service worker (built by vite-plugin-pwa, `injectManifest`): precaches the whole build so
// the game runs offline. Hand-written for one reason: the music. A media element asks for
// byte ranges, and Safari / iOS won't play a response that ignores them. Workbox's generated
// worker answers a precached file with a plain 200; the range plugin turns that into a 206.
import { clientsClaim } from 'workbox-core';
import { addPlugins, cleanupOutdatedCaches, createHandlerBoundToURL, precacheAndRoute } from 'workbox-precaching';
import { RangeRequestsPlugin } from 'workbox-range-requests';
import { NavigationRoute, registerRoute } from 'workbox-routing';
import { CacheFirst } from 'workbox-strategies';
import { ExpirationPlugin } from 'workbox-expiration';
import { CacheableResponsePlugin } from 'workbox-cacheable-response';

// A new build takes over at once (registerType: 'autoUpdate').
self.skipWaiting();
clientsClaim();

addPlugins([new RangeRequestsPlugin()]); // only acts on requests with a Range header
precacheAndRoute(self.__WB_MANIFEST);
cleanupOutdatedCaches();
registerRoute(new NavigationRoute(createHandlerBoundToURL('index.html')));

// The title font (Google Fonts): cached on first load, offline after that.
registerRoute(
  /^https:\/\/fonts\.(googleapis|gstatic)\.com\/.*/,
  new CacheFirst({
    cacheName: 'fonts',
    plugins: [
      new ExpirationPlugin({ maxEntries: 8, maxAgeSeconds: 60 * 60 * 24 * 365 }),
      new CacheableResponsePlugin({ statuses: [0, 200] }),
    ],
  }),
);
