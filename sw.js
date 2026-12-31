// Gordon Bills: keeps the app shell available offline. Bill data always comes live from the tracker.
const CACHE = 'gordon-bills-v25';
const SHELL = ['./', './index.html', './manifest.webmanifest', './install.html', './icons/icon-192.png', './icons/icon-512.png', './icons/apple-touch-icon.png',
  './fonts/playfair-display-latin-500-normal.woff2', './fonts/playfair-display-latin-600-normal.woff2', './fonts/playfair-display-latin-700-normal.woff2', './fonts/playfair-display-latin-500-italic.woff2',
  './fonts/lato-latin-400-normal.woff2', './fonts/lato-latin-700-normal.woff2', './fonts/lato-latin-900-normal.woff2'];
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL.map(u => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== self.location.origin) return;   // never touch the bill API
  e.respondWith(fetch(e.request, { cache: 'no-cache' }).then(r => { const copy = r.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); return r; })
    .catch(() => caches.match(e.request).then(r => r || caches.match('./index.html'))));
});
