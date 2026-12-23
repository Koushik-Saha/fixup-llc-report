// FixUp service worker. Bump CACHE_NAME on shell changes so old caches purge.
// Strategy: API + non-GET always network (report POSTs are queued by the
// app itself in localStorage when offline — see src/lib/offline-queue.ts);
// navigations network-first with a cached copy of the same page as the
// offline fallback (so the entry form opens offline after one online
// visit), then /staff/report/new, then /staff/home; static assets
// stale-while-revalidate.
const CACHE_NAME = 'fixitup-v2';
const STATIC_ASSETS = [
  '/',
  '/staff/home',
  '/staff/report/new',
  '/icon-192x192.png',
  '/icon-512x512.png',
  '/manifest.json',
];

// Install: cache static assets (best-effort; auth redirects may fail some)
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) =>
      Promise.allSettled(STATIC_ASSETS.map((url) => cache.add(url)))
    )
  );
  self.skipWaiting();
});

// Activate: clean up old caches
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

// Fetch: network first, fallback to cache for navigation
self.addEventListener('fetch', (event) => {
  const { request } = event;

  // Skip non-GET and API requests — always go to network
  if (request.method !== 'GET' || request.url.includes('/api/')) {
    return;
  }

  // Navigation: network first, cache a copy, offline fallback to the same
  // page, then the report entry form, then staff home.
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response.ok) {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
          }
          return response;
        })
        .catch(async () =>
          (await caches.match(request)) ||
          (await caches.match('/staff/report/new')) ||
          caches.match('/staff/home')
        )
    );
    return;
  }

  // For everything else: stale-while-revalidate
  event.respondWith(
    caches.match(request).then((cached) => {
      const fetched = fetch(request).then((response) => {
        if (response.ok) {
          caches.open(CACHE_NAME).then((cache) => cache.put(request, response.clone()));
        }
        return response;
      }).catch(() => cached);
      return cached || fetched;
    })
  );
});
