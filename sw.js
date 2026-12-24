// Keeps STOCKSHELF's own screen files on the phone so it opens without a signal.
// Always asks the network first (so updates arrive at once) and uses the saved copy only when offline.
// Only this site's own files are kept: never the sheet's data, sign-in, or anything from other sites.
const CACHE = 'stockshelf-v18';
const SHELL = ['./', 'index.html', 'config.js', 'css/app.css', 'manifest.webmanifest', 'icon.svg', 'icon-192.png',
  'js/app.js', 'js/api.js', 'js/ui.js', 'js/state.js', 'js/components.js', 'js/scanner.js', 'js/code128.js', 'js/stickers.js', 'js/charts.js',
  'js/billtext.js',
  'js/screens/scan.js', 'js/screens/find.js', 'js/screens/orders.js', 'js/screens/labels.js',
  'js/screens/reports.js', 'js/screens/admin.js', 'js/screens/credit.js', 'js/screens/sell.js',
  'js/screens/typed-order.js', 'js/screens/bills.js', 'js/screens/article.js'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin) return;
  e.respondWith(fetch(req).then((res) => {
    if (res.ok && res.type === 'basic') {
      const copy = res.clone();
      caches.open(CACHE).then((c) => c.put(req, copy));
    }
    return res;
  }).catch(() => caches.match(req, { ignoreSearch: true }).then((hit) => hit || (req.mode === 'navigate' ? caches.match('index.html') : Response.error()))));
});
