/* Roami Playbook service worker — v3 (2026-12-03, N14)
   Offline-first for the app shell, data, and all route/stop imagery.
   Network-first for navigations & data.js so updates propagate when online. */
const CACHE_NAME = 'roami-playbook-v3.0';

const CORE = [
  '/',
  '/index.html',
  '/data/data.js',
  '/manifest.json',
  '/sample/',
  '/sample/index.html'
];

const ROUTES = ['R01','R02','R03','R04','R05','R06','R07','R08','R09','R10','R11','R12','R13'];
// maps converted PNG->JPG in the 2026-12-03 compression pass
const JPG_MAPS = ['R02','R07','R10','R13'];

const SPOTS = [
  'SZ-BA-011','SZ-BA-033','SZ-DP-041','SZ-DP-042','SZ-FT-001','SZ-FT-006','SZ-FT-010',
  'SZ-FT-017','SZ-FT-018','SZ-FT-021','SZ-FT-022','SZ-FT-047','SZ-LG-002','SZ-LG-035',
  'SZ-LG-036','SZ-LH-008','SZ-LH-012','SZ-LH-014','SZ-LH-016','SZ-LH-049','SZ-NS-003',
  'SZ-NS-004','SZ-NS-005','SZ-NS-007','SZ-NS-009','SZ-NS-025','SZ-NS-026','SZ-NS-027',
  'SZ-NS-028','SZ-NS-029','SZ-NS-030','SZ-NS-031','SZ-NS-048','SZ-YT-037','SZ-YT-038'
];

const EATS = [
  'bakery-dessert','bbq-skewers','beef-noodles','cafe','cantonese-dimsum','fast-food',
  'hotpot','japanese','regional-chinese','seafood','street-food','teahouse','vegetarian','western'
];

function assetUrls() {
  const urls = [];
  ROUTES.forEach(n => {
    urls.push(`/assets/routes-hero/${n}.jpg`);
    urls.push(`/assets/routes-hero/thumbs/${n}.jpg`);
    urls.push(`/assets/maps/route-${n}.${JPG_MAPS.includes(n) ? 'jpg' : 'png'}`);
    urls.push(`/assets/maps/route-${n}-thumb.png`);
  });
  SPOTS.forEach(p => {
    urls.push(`/assets/spots/${p}.jpg`);
    urls.push(`/assets/spots/thumbs/${p}.jpg`);
  });
  EATS.forEach(e => urls.push(`/assets/eats/${e}.jpg`));
  return urls;
}

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    await cache.addAll(CORE);
    // best-effort asset precache: one failure must not abort the whole install
    await Promise.all(assetUrls().map(u =>
      cache.add(new Request(u, { cache: 'reload' })).catch(() => {})
    ));
    self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.filter(n => n !== CACHE_NAME).map(n => caches.delete(n)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  // never cache the access-verification API
  if (url.pathname.startsWith('/api/')) return;

  const networkFirst = req.mode === 'navigate' || url.pathname.endsWith('/data/data.js');
  if (networkFirst) {
    event.respondWith((async () => {
      try {
        const fresh = await fetch(req);
        const cache = await caches.open(CACHE_NAME);
        cache.put(req, fresh.clone());
        return fresh;
      } catch (e) {
        const cached = await caches.match(req);
        return cached || caches.match('/index.html');
      }
    })());
    return;
  }

  event.respondWith((async () => {
    const cached = await caches.match(req);
    if (cached) return cached;
    try {
      const fresh = await fetch(req);
      if (fresh && fresh.ok) {
        const cache = await caches.open(CACHE_NAME);
        cache.put(req, fresh.clone());
      }
      return fresh;
    } catch (e) {
      return cached || Response.error();
    }
  })());
});
