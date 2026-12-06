const V = 'qareeb-v3';
const FILES = ['./', 'index.html', 'app.html', 'login.js', 'style.css', 'app.js', 'manifest.json', 'icon-192.png', 'icon-512.png'];
self.addEventListener('install', e => { e.waitUntil(caches.open(V).then(c => c.addAll(FILES))); self.skipWaiting(); });
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(k => Promise.all(k.filter(x => x !== V).map(x => caches.delete(x)))));
  self.clients.claim();
});
// الشبكة أولًا، والكاش عند انقطاع الاتصال
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  e.respondWith(fetch(e.request).then(r => {
    const cp = r.clone();
    caches.open(V).then(c => c.put(e.request, cp));
    return r;
  }).catch(() => caches.match(e.request, { ignoreSearch: true })));
});
