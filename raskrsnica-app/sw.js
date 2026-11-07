// Service worker: the app also works offline (demo, simulation, previously loaded map tiles)
const CACHE = 'raskrsnica-lab-v6';
const APP = [
  './', './index.html', './css/style.css', './manifest.webmanifest', './icons/icon.svg',
  './lib/leaflet/leaflet.js', './lib/leaflet/leaflet.css', './lib/chart.umd.js', './lib/xlsx.full.min.js', './lib/tutorial.webm',
  './lib/fonts/ibm-plex-sans-latin-400-normal.woff2', './lib/fonts/ibm-plex-sans-latin-500-normal.woff2', './lib/fonts/ibm-plex-sans-latin-600-normal.woff2',
  './lib/fonts/ibm-plex-sans-latin-ext-400-normal.woff2', './lib/fonts/ibm-plex-sans-latin-ext-500-normal.woff2', './lib/fonts/ibm-plex-sans-latin-ext-600-normal.woff2',
  './js/app.js', './js/counts.js', './js/advice.js', './js/config.js', './js/geometry.js', './js/scene.js', './js/osm.js', './js/traffic.js',
  './js/simulation.js', './js/controllers.js', './js/visual.js', './js/report.js', './js/signs.js', './js/worker.js',
];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(APP)).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  // API calls (Overpass, TomTom, Nominatim) always go to the network
  if (/overpass|tomtom|nominatim|mail\.ru|kumi/.test(url.host)) return;
  const isTile = /tile\.openstreetmap|arcgisonline/.test(url.host);
  if (url.origin === location.origin) {
    // app files: network first (so updates apply immediately), then cache
    e.respondWith(fetch(e.request).then((r) => { const c = r.clone(); caches.open(CACHE).then((k) => k.put(e.request, c)); return r; }).catch(() => caches.match(e.request)));
  } else if (isTile) {
    e.respondWith(caches.open(CACHE + '-tiles').then(async (c) => {
      const hit = await c.match(e.request);
      if (hit) return hit;
      const r = await fetch(e.request); if (r.ok) c.put(e.request, r.clone()); return r;
    }));
  }
});
