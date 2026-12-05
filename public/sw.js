const SW_VERSION = '__SADIFY_BUILD_ID__';
const CACHE_NAME = `sadify-shell-${SW_VERSION}`;

const CORE_SHELL_URLS = [
  '/',
  '/index.html',
  '/manifest.json',
  '/favicon.svg',
  '/apple-touch-icon.png',
  '/icon-192.png',
  '/icon-512.png',
  '/icons.svg',
];

const BUILD_ASSETS = /*__SADIFY_PRECACHE_ASSETS__*/[];

self.addEventListener('install', (event) => {
  const urlsToCache = Array.from(new Set([...CORE_SHELL_URLS, ...BUILD_ASSETS]));
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) =>
        Promise.all(
          urlsToCache.map((url) =>
            cache.add(new Request(url, { cache: 'reload' })).catch(() => undefined)
          )
        )
      )
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith('sadify-shell-') && key !== CACHE_NAME)
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  let url;
  try {
    url = new URL(request.url);
  } catch {
    return;
  }

  // Strictly bypass Supabase, Cloudflare R2, and any cross-origin API/media requests.
  if (url.origin !== self.location.origin) {
    return;
  }

  // Never intercept service worker script itself or API/function paths.
  if (
    url.pathname === '/sw.js' ||
    url.pathname.startsWith('/functions/') ||
    url.pathname.startsWith('/api/') ||
    request.headers.has('range')
  ) {
    return;
  }

  // App-shell navigation: network-first with offline fallback to cached /index.html.
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response && response.ok && response.type === 'basic') {
            const copy = response.clone();
            void caches.open(CACHE_NAME).then((cache) => cache.put('/index.html', copy));
          }
          return response;
        })
        .catch(async () => {
          const cache = await caches.open(CACHE_NAME);
          const cachedIndex =
            (await cache.match('/index.html', { ignoreSearch: true })) ||
            (await cache.match('/', { ignoreSearch: true }));
          if (cachedIndex) return cachedIndex;
          return new Response('SADify is offline and cached shell is unavailable.', {
            status: 503,
            headers: { 'Content-Type': 'text/plain; charset=utf-8' },
          });
        })
    );
    return;
  }

  // Same-origin static assets: cache-first with background/network fill.
  event.respondWith(
    caches.open(CACHE_NAME).then(async (cache) => {
      const cached = await cache.match(request, { ignoreSearch: false });
      if (cached) {
        return cached;
      }

      try {
        const response = await fetch(request);
        if (response && response.ok && response.type === 'basic') {
          void cache.put(request, response.clone());
        }
        return response;
      } catch {
        const fallback = await cache.match(request, { ignoreSearch: true });
        if (fallback) return fallback;
        return new Response('', { status: 504 });
      }
    })
  );
});
