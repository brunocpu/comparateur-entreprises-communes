// Service worker : met en cache les fichiers de l'application pour un usage hors
// ligne. Les données Insee sont conservées dans IndexedDB, hors de ce cache.

const CACHE = 'cec-shell-0ed5cf60';
const SHELL = [
  './',
  './index.html',
  './manifest.json',
  './css/styles.css',
  './js/app.js',
  './js/cache.js',
  './js/insee-api.js',
  './js/zip-csv.js',
  './js/matching.js',
  './js/ui.js',
  './js/util.js',
  './js/export.js',
  './js/format.js',
  './assets/icon.svg',
  './assets/fonts/fraunces.woff2',
  './assets/fonts/geist.woff2',
  './assets/fonts/geist-mono.woff2'
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).catch(() => {}));
  self.skipWaiting();
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys().then(keys =>
      Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  // Seules les requêtes GET de même origine sont traitées.
  if (e.request.method !== 'GET' || url.origin !== self.location.origin) return;
  // L'artefact de données est déjà conservé dans IndexedDB : le mettre aussi en
  // cache doublerait l'espace occupé (~13 Mo) sans utilité hors ligne.
  if (url.pathname.includes('/data/')) return;

  e.respondWith(
    caches.match(e.request).then(cached => {
      const network = fetch(e.request).then(res => {
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then(c => c.put(e.request, copy));
        }
        return res;
      }).catch(() => cached);
      return cached || network;
    })
  );
});
