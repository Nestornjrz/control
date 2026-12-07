// Service worker: guarda la app para que funcione sin internet
// y recibe los archivos que se comparten hacia la app (Android).
// Cambia VERSION cada vez que publiques cambios en la app.

const VERSION = 'v3';
const SHELL_CACHE = `shell-${VERSION}`;
const SHARE_INBOX = 'share-inbox';

const SHELL = [
  './',
  './index.html',
  './manifest.webmanifest',
  './css/app.css',
  './js/app.js',
  './js/data.js',
  './js/store.js',
  './js/persist.js',
  './vendor/sqljs/sql-wasm.js',
  './vendor/sqljs/sql-wasm.wasm',
  './vendor/qrcode/qrcode.js',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/maskable-512.png',
  './icons/apple-touch-icon.png',
  './icons/favicon-32.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE).then((cache) => cache.addAll(SHELL.map((u) => new Request(u, { cache: 'reload' })))),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys
      .filter((k) => k.startsWith('shell-') && k !== SHELL_CACHE)
      .map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('message', (event) => {
  if (event.data?.type === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  const url = new URL(req.url);

  // Android: archivo compartido desde WhatsApp (u otra app) hacia la app instalada.
  if (req.method === 'POST' && url.origin === self.location.origin && url.pathname.endsWith('/share-target')) {
    event.respondWith(receiveShare(req));
    return;
  }
  if (req.method !== 'GET' || url.origin !== self.location.origin) return;

  if (req.mode === 'navigate') {
    event.respondWith(
      caches.match('./index.html', { cacheName: SHELL_CACHE }).then((r) => r || fetch(req)),
    );
    return;
  }
  event.respondWith(
    caches.match(req, { ignoreSearch: true, cacheName: SHELL_CACHE }).then((r) => r || fetch(req)),
  );
});

// Guarda el archivo recibido para que la app lo importe al abrirse.
async function receiveShare(req) {
  const back = new URL('./?compartido=1', self.registration.scope).href;
  try {
    const form = await req.formData();
    const files = form.getAll('file').filter((f) => typeof f !== 'string');
    const inbox = await caches.open(SHARE_INBOX);
    for (const key of await inbox.keys()) await inbox.delete(key);
    let i = 0;
    for (const file of files) {
      await inbox.put(new URL(`./__compartido/${i++}`, self.registration.scope).href, new Response(file, {
        headers: {
          'Content-Type': 'application/octet-stream',
          'X-Filename': encodeURIComponent(file.name || 'archivo'),
        },
      }));
    }
  } catch (e) {
    // Si algo falla, la app se abre igual y avisa que no recibió archivos.
  }
  return Response.redirect(back, 303);
}
