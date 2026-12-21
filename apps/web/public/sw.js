const CACHE = 'arynodraw-shell-1';
const shell = ['/board', '/dashboard', '/mark.svg'];
self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) =>
    Promise.allSettled(shell.map((path) => cache.add(path)))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys().then((keys) => Promise.all(keys
    .filter((key) => key.startsWith('arynodraw-shell-') && key !== CACHE)
    .map((key) => caches.delete(key)))).then(() => self.clients.claim()));
});
self.addEventListener('message', (event) => {
  if (event.data?.type !== 'cache-static' || !Array.isArray(event.data.urls)) return;
  const urls = event.data.urls.slice(0, 100).map((value) => new URL(value, self.location.origin))
    .filter((url) => url.origin === self.location.origin && url.pathname.startsWith('/_next/static/')).map((url) => url.href);
  event.waitUntil(caches.open(CACHE).then((cache) => Promise.allSettled(urls.map((url) => cache.add(url)))));
});
self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin || event.request.method !== 'GET') return;
  if (event.request.mode === 'navigate' && shell.includes(url.pathname)) {
    event.respondWith(fetch(event.request).then(async (response) => {
      if (response.ok) await (await caches.open(CACHE)).put(url.pathname, response.clone());
      return response;
    }).catch(async () =>
      await caches.match(url.pathname) ?? new Response('Open the board online once to use it offline.', { status: 503 })));
  } else if (url.pathname.startsWith('/_next/static/')) {
    event.respondWith(caches.open(CACHE).then(async (cache) => {
      const existing = await cache.match(event.request);
      if (existing) return existing;
      const response = await fetch(event.request);
      if (response.ok) await cache.put(event.request, response.clone());
      return response;
    }));
  }
});
