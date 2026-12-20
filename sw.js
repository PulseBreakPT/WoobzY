// A cache contém apenas os ficheiros públicos desta versão. Os registos não saem do navegador.
const PREFIX = 'woobzy-faro-shell-';
const VERSION = PREFIX+'1.11.0';
const ROOT = self.registration.scope;
const ASSETS = [
  './', 'index.html', 'faro.html', 'gestao/app.mjs', 'gestao/model.mjs', 'gestao/ui.css', 'gestao/marca.svg', 'styles.css', 'ui.css', 'app.webmanifest',
  'src/app.js', 'src/ui.js', 'src/opportunities.js', 'src/ui-select.js', 'src/ui-date-time.js', 'src/model.js', 'src/views.js', 'src/icons.js', 'src/faro-map.js',
  'src/faro-plan.js', 'src/faro-data.js', 'assets/faro-isometrica.svg','assets/faro-loja.svg',
  'pedidos/painel.js', 'pedidos/painel.css', 'pedidos/', 'pedidos/index.html',
  'assets/icone.svg', 'assets/icon-192.png', 'assets/icon-512.png',
  'assets/faro.webp', 'assets/loja.svg', 'assets/faro-planta-publica.webp', 'assets/marca.webp', 'assets/BarlowCondensed_700.woff', 'assets/Manrope_700Bold.woff',
  'assets/DMSans_400Regular.woff', 'assets/DMSans_700Bold.woff'
].map(path => new URL(path, ROOT).href);

self.addEventListener('install', event => {
  event.waitUntil(caches.open(VERSION).then(cache =>
    cache.addAll(ASSETS.map(url=>new Request(url,{cache:'reload'}))))
    .then(()=>self.skipWaiting()));
});
self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(key => key.startsWith(PREFIX) && key!==VERSION).map(k=>caches.delete(k)));
    await self.clients.claim();
  })());
});
self.addEventListener('fetch', event => {
  const request = event.request;
  // As páginas #ronda e #agenda, por exemplo, usam o mesmo HTML da raiz.
  const asset = request.url.split('#',1)[0];
  if (request.method!=='GET'||!ASSETS.includes(asset)) return;
  event.respondWith(caches.open(VERSION).then(cache=>cache.match(request)).then(hit=>hit || fetch(request)));
});
