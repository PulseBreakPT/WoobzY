// Retire the obsolete Faro PWA without deleting localStorage, IndexedDB or other apps' caches.
self.addEventListener('install', event => event.waitUntil(self.skipWaiting()));
self.addEventListener('activate', event => event.waitUntil((async () => {
  const keys = await caches.keys();
  await Promise.all(keys.filter(key => key.startsWith('woobzy-faro-shell-')).map(key => caches.delete(key)));
  await self.clients.claim();
  await self.registration.unregister();
})()));
// No fetch interception: future navigation always goes to the current publication.
