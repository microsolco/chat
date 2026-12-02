const CACHE = 'chat-v2';
const SHELL = ['./', 'app.css', 'app.js', 'crypto.js', 'relay.js', 'manifest.webmanifest', 'icons/icon-192.png']
  .map((path) => new URL(path, self.registration.scope).href);

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  // Solo le nostre cache: l'origine può ospitare altri siti.
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('chat-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

// Prima la rete, la copia locale solo se offline. Contiene l'app, mai messaggi.
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || !SHELL.includes(e.request.url)) return;
  e.respondWith(
    fetch(e.request)
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(e.request.url, copy));
        }
        return res;
      })
      .catch(() => caches.match(e.request.url)),
  );
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      const mine = list.find((c) => c.url.startsWith(self.registration.scope));
      return mine ? mine.focus() : self.clients.openWindow(self.registration.scope);
    }),
  );
});
