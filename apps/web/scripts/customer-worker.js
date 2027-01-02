// This script is built with an explicit list of public, immutable sample assets.
// No runtime caching, query parameters, account pages, product data or API routes.
const prefix = 'pc-scout-preview-';
const current = prefix + '__VERSION__';
const publicFiles = new Set(__FILES__);

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(current);
    await cache.addAll(Array.from(publicFiles, path =>
      new Request(path, { credentials: 'omit', cache: 'reload', redirect: 'error' })));
  })());
});
self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) {
      if (key.startsWith(prefix) && key !== current) await caches.delete(key);
    }
    await self.clients.claim();
  })());
});
self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET' || req.headers.has('authorization') || req.headers.has('range')) return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || url.search) return;
  const path = url.pathname === '/' ? '/index.html' : url.pathname;
  if (!publicFiles.has(path)) return;
  event.respondWith(caches.open(current).then(cache => cache.match(path)).then(hit => hit || fetch(req)));
});
