// App shell cache. Map tiles are cached separately by js/tiles.js.
const VERSION = 'elkmap-shell-v11';
const SHELL = [
  './', 'index.html', 'app.css', 'manifest.webmanifest',
  'vendor/maplibre-gl.js', 'vendor/maplibre-gl.css', 'vendor/fflate.js',
  'js/main.js', 'js/db.js', 'js/geo.js', 'js/tiles.js', 'js/parcels.js', 'js/importers.js', 'js/sensors.js', 'js/panic.js', 'js/icons.js', 'js/units.js', 'js/water.js', 'js/tracks.js',
  'data/states.geojson',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png',
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(
    keys.filter(k => k.startsWith('elkmap-shell-') && k !== VERSION).map(k => caches.delete(k))
  )).then(() => self.clients.claim()));
});

// Same-origin files: try the network first (short timeout) so updates arrive on
// the next open; fall back to the cached copy when offline or slow.
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== self.location.origin) return;
  e.respondWith(caches.open(VERSION).then(async cache => {
    const net = fetch(e.request, { cache: 'no-cache' }).then(res => { if (res.ok) cache.put(e.request, res.clone()); return res; });
    const timeout = new Promise(r => setTimeout(() => r(null), 3000));
    try {
      const res = await Promise.race([net, timeout]);
      if (res) return res;
    } catch { }
    const hit = await cache.match(e.request, { ignoreSearch: true });
    return hit || net.catch(() => new Response('Offline', { status: 503 }));
  }));
});
