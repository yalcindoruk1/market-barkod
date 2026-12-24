// Uygulama internetsiz de açılsın diye dosyaları telefonda saklar.
// Herhangi bir dosya değişince VERSION'ı artır, yoksa telefonlar eski sürümde kalır.
const VERSION = 'barkod-v20';
const FILES = [
  './', 'style.css', 'app.js', 'store.js', 'ui.js', 'photo.js', 'editor.js', 'cart.js', 'credit.js', 'depo.js', 'sayim.js', 'esles.js', 'katlar.js', 'ses.js', 'ayarlar.js', 'report.js', 'backup.js', 'format.js', 'scanner.js', 'manifest.webmanifest',
  'vendor/zxing-reader.js', 'vendor/zxing_reader.wasm',
  'icons/doruk-siyah-180.png', 'icons/doruk-siyah-192.png', 'icons/doruk-siyah-512.png', 'icons/doruk-siyah-maskable-512.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION)
    .then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' }))))
    .then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k.startsWith('barkod-') && k !== VERSION).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(caches.open(VERSION)
    .then((c) => c.match(e.request.mode === 'navigate' ? './' : e.request))
    .then((hit) => hit ?? fetch(e.request)));
});
