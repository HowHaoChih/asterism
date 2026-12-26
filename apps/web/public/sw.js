/* The build writes this list and revision from the complete Vite output. */
importScripts('./pwa-precache.js');
const scope = new URL(self.registration.scope);
const prefix = `asterism-pwa:${scope.href}:`;
const cacheName = prefix + self.__ASTERISM_REVISION__;
const shell = new URL('index.html', scope).href;

function cacheable(request) {
  const url = new URL(request.url);
  if (request.method !== 'GET' || request.headers.has('authorization') || request.headers.has('x-api-key') ||
      url.hostname === 'api.github.com' ||
      url.origin !== scope.origin || !url.pathname.startsWith(scope.pathname) ||
      /(?:^|\/)api(?:\/|$)/i.test(url.pathname) || url.search) return false;
  const relative = url.pathname.slice(scope.pathname.length);
  if (request.mode === 'navigate') return relative === '' || relative === 'index.html';
  return /^assets\/[A-Za-z0-9_.-]+$/.test(relative) && self.__ASTERISM_ASSETS__.includes(relative);
}

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(cacheName);
    await cache.addAll([shell, ...self.__ASTERISM_ASSETS__.map(path => new URL(path, scope).href)]);
  })());
});
self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    await Promise.all((await caches.keys()).filter(key => key.startsWith(prefix) && key !== cacheName).map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});
self.addEventListener('message', event => {
  if (event.data === 'SKIP_WAITING') self.skipWaiting();
});
self.addEventListener('fetch', event => {
  const request = event.request;
  if (!cacheable(request)) return;
  event.respondWith((async () => {
    const cache = await caches.open(cacheName);
    if (request.mode === 'navigate') {
      try {
        const response = await fetch(request);
        return response;
      } catch (error) {
        const cached = await cache.match(shell);
        if (cached) return cached;
        throw error;
      }
    }
    const cached = await cache.match(request);
    if (cached) return cached;
    const response = await fetch(request);
    if (response.ok && response.type === 'basic') await cache.put(request, response.clone());
    return response;
  })());
});
