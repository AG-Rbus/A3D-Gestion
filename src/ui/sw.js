// Service worker mínimo: permite instalar la app en el celular y abrirla más rápido. Siempre prefiere la red (así nunca
// queda una versión vieja); la copia guardada solo se usa para mostrar la pantalla de arranque si no hay conexión.
const CACHE = 'a3d-shell-v2';
const SHELL = ['./', './index.html', './app.js', './styles.css', './config.js', './manifest.webmanifest', './icono-192.png'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).catch(() => {})); self.skipWaiting(); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== self.location.origin) return; // los datos (Supabase) nunca se guardan acá
  e.respondWith(fetch(e.request).then((r) => { const copia = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, copia)).catch(() => {}); return r; }).catch(() => caches.match(e.request)));
});
