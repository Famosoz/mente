// Busca na internet primeiro; sem conexão, usa a última cópia salva
const CACHE = 'mente-v4'; // trocar o número força todos os aparelhos a instalarem este service worker e apagarem cópias antigas
const FILES = ['./', 'sync.js', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png'];
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => Promise.all(FILES.map(f => fetch(f, {cache:'reload'}).then(r => r.ok && c.put(f, r)).catch(() => {}))))); self.skipWaiting(); });
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  e.respondWith(fetch(e.request, {cache:'no-cache'}).then(r => {
    if (r.ok || r.type === 'opaque'){ const copy = r.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); }
    return r;
  }).catch(() => caches.match(e.request, {ignoreSearch: e.request.mode === 'navigate'})));
});
