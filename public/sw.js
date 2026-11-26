// Self-destroying Service Worker: Purges stale Monetag/ServiceWorker caches and unregisters itself immediately
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.map((k) => caches.delete(k))))
      .then(() => self.registration.unregister())
    // NOTE: Intentionally NOT calling client.navigate() — it caused infinite reload loops
    // in some browsers (Firefox, Brave, Samsung Internet) when the SW unregisters itself.
  );
});
