/* AppBox 私库 · Service Worker
   外壳走缓存优先；网页包/APK 只从本机 Cache Storage 读取。 */

const SHELL_CACHE = 'appbox-private-shell-v7';
const DATA_CACHE = 'appbox-private-data-v1';
const SCOPE = self.registration.scope;
const APP_PREFIX = new URL('__box/apps/', SCOPE).pathname;
const FILE_PREFIX = new URL('__box/files/', SCOPE).pathname;

const SHELL_ASSETS = [
  './',
  './index.html',
  './assets/style.css',
  './assets/private.css',
  './assets/app.js',
  './assets/vendor/jszip.min.js',
  './manifest.webmanifest',
  './icons/icon.svg',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/apple-touch-icon.png'
];

self.addEventListener('install', event => {
  event.waitUntil(
    caches
      .open(SHELL_CACHE)
      .then(cache => cache.addAll(SHELL_ASSETS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches
      .keys()
      .then(keys =>
        Promise.all(
          keys
            .filter(key => key !== SHELL_CACHE && key !== DATA_CACHE)
            .map(key => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (url.pathname.indexOf(APP_PREFIX) === 0 || url.pathname.indexOf(FILE_PREFIX) === 0) {
    event.respondWith(
      caches.open(DATA_CACHE).then(cache =>
        cache.match(request, { ignoreSearch: true }).then(response => {
          if (response) return response;
          return new Response('这个文件还没有缓存到本机。', {
            status: 404,
            headers: { 'Content-Type': 'text/plain; charset=utf-8' }
          });
        })
      )
    );
    return;
  }

  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then(response => {
          const copy = response.clone();
          caches.open(SHELL_CACHE).then(cache => cache.put(request, copy)).catch(() => {});
          return response;
        })
        .catch(() =>
          caches.match('./index.html').then(cached => cached || caches.match('./'))
        )
    );
    return;
  }

  event.respondWith(
    caches.match(request).then(cached => {
      if (cached) return cached;
      return fetch(request).then(response => {
        if (response && response.ok && response.type === 'basic') {
          const copy = response.clone();
          caches.open(SHELL_CACHE).then(cache => cache.put(request, copy)).catch(() => {});
        }
        return response;
      });
    })
  );
});

self.addEventListener('message', event => {
  if (event.data && event.data.type === 'skip-waiting') {
    self.skipWaiting();
  }
});
