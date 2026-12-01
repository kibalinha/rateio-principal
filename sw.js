const CACHE_NAME = 'shoprateio-v7-live';
const ASSETS = [
  '/',
  '/index.html',
  '/manifest.webmanifest',
  '/icon-192.png',
  '/icon-512.png',
  '/apple-touch-icon.png'
];

function isBypassRequest(request, url) {
  // Apenas GET pode ser avaliado pelo cache
  if (request.method !== 'GET') return true;

  // Ignora esquemas não-HTTP(S) (chrome-extension, blob, data, ws, wss, etc.)
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return true;

  // Bug conhecido do Chromium com requests only-if-cached cross-origin
  if (request.cache === 'only-if-cached' && request.mode !== 'same-origin') return true;

  // Nunca cacheia o próprio Service Worker nem endpoints da API proxy
  if (url.pathname === '/sw.js' || url.pathname.startsWith('/api/')) return true;

  // Nunca cacheia Supabase (REST, Auth, Storage, Realtime) nem provedores de IA
  if (
    url.hostname.endsWith('.supabase.co') ||
    url.hostname.endsWith('.supabase.in') ||
    url.hostname === 'generativelanguage.googleapis.com' ||
    url.hostname === 'api.groq.com' ||
    url.pathname.includes('/rest/v1/') ||
    url.pathname.includes('/auth/v1/') ||
    url.pathname.includes('/storage/v1/') ||
    url.pathname.includes('/realtime/v1/')
  ) {
    return true;
  }

  return false;
}

function shouldCacheResponse(response) {
  if (!response || response.status !== 200) return false;
  if (response.type === 'opaque' || response.type === 'error') return false;
  const cacheControl = (response.headers && response.headers.get('Cache-Control')) || '';
  if (cacheControl.toLowerCase().includes('no-store')) return false;
  return true;
}

function putInCacheSafely(request, response) {
  if (!shouldCacheResponse(response)) return;
  const clone = response.clone();
  caches.open(CACHE_NAME)
    .then((cache) => cache.put(request, clone))
    .catch(() => {
      // Ignora falhas de cota/armazenamento no cache do SW
    });
}

// Install: pre-cache local assets safely without breaking if one is pending
self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      return Promise.all(
        ASSETS.map((url) =>
          cache.add(url).catch((err) => {
            console.warn('[SW] Pré-carregamento do cache pulado para:', url, err);
          })
        )
      );
    })
  );
});

// Activate: clean up old caches (v1, v2, etc.) and claim clients
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => {
      return Promise.all(
        keys.map((key) => {
          if (key !== CACHE_NAME) {
            console.log('[SW] Removendo cache antigo:', key);
            return caches.delete(key);
          }
        })
      );
    }).then(() => self.clients.claim())
  );
});

// Fetch: NETWORK FIRST for pages and navigation, bypass for API/Supabase/non-GET
self.addEventListener('fetch', (event) => {
  let url;
  try {
    url = new URL(event.request.url);
  } catch {
    return;
  }

  if (isBypassRequest(event.request, url)) {
    return;
  }

  // Navigation / HTML / App root: NETWORK FIRST
  if (event.request.mode === 'navigate' || event.request.destination === 'document' || url.pathname === '/') {
    event.respondWith(
      fetch(event.request)
        .then((response) => {
          putInCacheSafely(event.request, response);
          return response;
        })
        .catch(async () => {
          const cached = (await caches.match(event.request))
            || (await caches.match('/'))
            || (await caches.match('/index.html'));
          return cached || new Response('Aplicativo offline no momento.', {
            status: 503,
            statusText: 'Service Unavailable',
            headers: { 'Content-Type': 'text/plain; charset=utf-8' }
          });
        })
    );
    return;
  }

  // For other GET requests (scripts, styles, icons): Network First with Cache Fallback
  event.respondWith(
    fetch(event.request)
      .then((networkResponse) => {
        putInCacheSafely(event.request, networkResponse);
        return networkResponse;
      })
      .catch(async () => {
        const cached = await caches.match(event.request);
        return cached || Response.error();
      })
  );
});
