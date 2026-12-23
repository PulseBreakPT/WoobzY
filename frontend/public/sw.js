// Guarda a aplicação para abrir sem rede. Os pedidos à API nunca passam por aqui.
const CACHE = 'cais-1';
// As versões antigas saem, da mais velha para a mais nova.
const trim = async cache => { const keys = await cache.keys(); await Promise.all(keys.slice(0, Math.max(0, keys.length - 90)).filter(key => new URL(key.url).pathname !== '/').map(key => cache.delete(key))); };
self.addEventListener('install', event => { event.waitUntil(caches.open(CACHE).then(cache => cache.add('/')).then(() => self.skipWaiting())); });
self.addEventListener('activate', event => { event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key !== CACHE).map(key => caches.delete(key)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api')) return;
  const keep = response => { if (response.ok) { const copy = response.clone(); event.waitUntil(caches.open(CACHE).then(cache => cache.put(event.request.mode === 'navigate' ? '/' : event.request, copy).then(() => trim(cache)))); } return response; };
  // Só os ficheiros com impressão no nome nunca mudam. Tudo o resto vem da rede e, sem ela, do que ficou guardado.
  const key = event.request.mode === 'navigate' ? '/' : event.request;
  if (/-[\w-]{8}\.(?:js|css)$/.test(url.pathname)) event.respondWith(caches.match(key).then(found => found || fetch(event.request).then(keep)));
  else event.respondWith(fetch(event.request).then(keep).catch(() => caches.match(key).then(found => found || Response.error())));
});
self.addEventListener('message', event => {
  if (event.origin && event.origin !== location.origin || !Array.isArray(event.data)) return;
  event.waitUntil(caches.open(CACHE).then(cache => Promise.all(event.data.slice(0, 60).filter(url => new URL(url).origin === location.origin).map(async url => { if (!await cache.match(url)) await cache.add(url).catch(() => {}); }))));
});
