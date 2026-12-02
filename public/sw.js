const CACHE = 'chat-v1';
const SHELL = ['/', '/app.css', '/app.js', '/crypto.js', '/manifest.webmanifest', '/icons/icon-192.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

// Prima la rete, la copia locale solo se offline. Contiene l'app, mai messaggi.
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || !SHELL.includes(url.pathname)) return;
  e.respondWith(
    fetch(e.request)
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(url.pathname, copy));
        }
        return res;
      })
      .catch(() => caches.match(url.pathname)),
  );
});

// Il push arriva senza contenuto. Apple richiede di mostrare sempre una notifica.
self.addEventListener('push', (e) => {
  e.waitUntil(
    Promise.all([
      self.registration.showNotification('Chat cifrata', {
        body: 'Qualcuno ha scritto nella chat',
        icon: '/icons/icon-192.png',
        tag: 'chat',
        renotify: true,
      }),
      self.navigator.setAppBadge?.().catch(() => {}),
    ]),
  );
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true })
      .then((list) => (list.length ? list[0].focus() : self.clients.openWindow('/'))),
  );
});
