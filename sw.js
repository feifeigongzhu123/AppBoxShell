/* AppBox 私库 · Service Worker
   外壳资源网络优先、离线回退；网页包/APK 从本机 Cache Storage 读取；
   私有在线应用按需从私有 GitHub 仓库拉取并逐文件缓存。 */

const SHELL_CACHE = 'appbox-private-shell-v14';
const DATA_CACHE = 'appbox-private-data-v1';
const CACHE_TAG = '14';
const SCOPE = self.registration.scope;
const APP_PREFIX = new URL('__box/apps/', SCOPE).pathname;
const FILE_PREFIX = new URL('__box/files/', SCOPE).pathname;
const LIVE_PREFIX = new URL('__box/live/', SCOPE).pathname;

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
    (async () => {
      const cache = await caches.open(SHELL_CACHE);
      await Promise.all(
        SHELL_ASSETS.map(async asset => {
          const canonical = new URL(asset, SCOPE);
          const bust = new URL(asset, SCOPE);
          bust.searchParams.set('__sw', CACHE_TAG);
          const response = await fetch(new Request(bust.href, { cache: 'reload' }));
          if (!response || !response.ok) {
            throw new Error('缓存外壳失败：' + asset);
          }
          await cache.put(canonical.href, response);
        })
      );
      await self.skipWaiting();
    })()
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

  if (url.pathname.indexOf(LIVE_PREFIX) === 0) {
    if (/\/sw\.js$/i.test(url.pathname)) {
      event.respondWith(new Response('// live app service workers are disabled', {
        status: 404,
        headers: { 'Content-Type': 'application/javascript; charset=utf-8' }
      }));
      return;
    }
    event.respondWith(handleLive(request, url));
    return;
  }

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
    fetch(request)
      .then(response => {
        if (response && response.ok && response.type === 'basic') {
          const copy = response.clone();
          caches.open(SHELL_CACHE).then(cache => cache.put(request, copy)).catch(() => {});
        }
        return response;
      })
      .catch(() => caches.match(request))
  );
});

self.addEventListener('message', event => {
  if (event.data && event.data.type === 'skip-waiting') {
    self.skipWaiting();
  }
});

/* ---------------- 私有在线应用 ---------------- */

function textResponse(text, status) {
  return new Response(text, {
    status: status,
    headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }
  });
}

function mimeOf(path) {
  const ext = (String(path).split('.').pop() || '').toLowerCase();
  const map = {
    html: 'text/html; charset=utf-8',
    htm: 'text/html; charset=utf-8',
    css: 'text/css; charset=utf-8',
    js: 'application/javascript; charset=utf-8',
    mjs: 'application/javascript; charset=utf-8',
    json: 'application/json; charset=utf-8',
    webmanifest: 'application/manifest+json; charset=utf-8',
    svg: 'image/svg+xml',
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    gif: 'image/gif',
    webp: 'image/webp',
    avif: 'image/avif',
    ico: 'image/x-icon',
    mp3: 'audio/mpeg',
    wav: 'audio/wav',
    ogg: 'audio/ogg',
    m4a: 'audio/mp4',
    mp4: 'video/mp4',
    webm: 'video/webm',
    woff: 'font/woff',
    woff2: 'font/woff2',
    ttf: 'font/ttf',
    otf: 'font/otf',
    txt: 'text/plain; charset=utf-8',
    xml: 'application/xml; charset=utf-8',
    wasm: 'application/wasm'
  };
  return map[ext] || 'application/octet-stream';
}

function idbGet(key) {
  return new Promise(resolve => {
    let request;
    try {
      request = indexedDB.open('appbox-private-sw', 1);
    } catch (err) {
      resolve(null);
      return;
    }
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv');
    };
    request.onsuccess = () => {
      const db = request.result;
      try {
        const tx = db.transaction('kv', 'readonly');
        const get = tx.objectStore('kv').get(key);
        get.onsuccess = () => {
          const value = get.result;
          db.close();
          resolve(value || null);
        };
        get.onerror = () => {
          db.close();
          resolve(null);
        };
      } catch (err) {
        db.close();
        resolve(null);
      }
    };
    request.onerror = () => resolve(null);
  });
}

async function handleLive(request, url) {
  const cache = await caches.open(DATA_CACHE);
  // 用不带 Range / 查询串的干净 URL 作为缓存键，避免带 Range 的音频请求重复缓存。
  const cacheKey = new Request(url.origin + url.pathname);
  const cached = await cache.match(cacheKey);
  if (cached) return cached;

  const rest = url.pathname.slice(LIVE_PREFIX.length);
  const slash = rest.indexOf('/');
  let id = '';
  let path = '';
  try {
    id = decodeURIComponent(slash === -1 ? rest : rest.slice(0, slash));
    path =
      slash === -1
        ? 'index.html'
        : rest
            .slice(slash + 1)
            .split('/')
            .map(decodeURIComponent)
            .join('/') || 'index.html';
  } catch (err) {
    return textResponse('地址无效。', 400);
  }
  if (path.slice(-1) === '/') path += 'index.html';

  const cfg = await idbGet('settings');
  const live = await idbGet('live');
  const app = live && live[id];
  if (!cfg || !cfg.token) return textResponse('需要先连接私库。', 401);
  if (!app) return textResponse('这个应用没有配置私有来源。', 404);

  const owner = cfg.owner;
  const repo = app.repo || cfg.repo;
  const branch = app.branch || cfg.branch || 'main';
  const dir = String(app.dir || '').replace(/^\/+|\/+$/g, '');
  const full = [dir, path].filter(Boolean).join('/');
  const encodedPath = full.split('/').map(encodeURIComponent).join('/');
  const apiBase =
    'https://api.github.com/repos/' +
    encodeURIComponent(owner) +
    '/' +
    encodeURIComponent(repo);
  const auth = { Authorization: 'Bearer ' + cfg.token, 'X-GitHub-Api-Version': '2022-11-28' };

  try {
    const fileUrl = apiBase + '/contents/' + encodedPath + '?ref=' + encodeURIComponent(branch) + '&_=' + Date.now();
    let body = null;
    let failure = 0;

    // 优先一次请求直接拿原始内容；超过 1MB 或接口不支持时回退到 sha + blob 两步。
    const rawRes = await fetch(fileUrl, {
      headers: Object.assign({ Accept: 'application/vnd.github.raw' }, auth),
      cache: 'no-store'
    });
    if (rawRes.ok) {
      body = await rawRes.blob();
    } else if (rawRes.status === 401) {
      return textResponse('令牌无效或已过期。', 401);
    } else if (rawRes.status === 404) {
      return textResponse('私库里找不到这个文件：' + full, 404);
    } else {
      const metaRes = await fetch(fileUrl, {
        headers: Object.assign({ Accept: 'application/vnd.github+json' }, auth),
        cache: 'no-store'
      });
      if (metaRes.ok) {
        const meta = await metaRes.json();
        if (!meta || meta.type !== 'file' || !meta.sha) {
          return textResponse('私库里找不到这个文件：' + full, 404);
        }
        const blobRes = await fetch(apiBase + '/git/blobs/' + meta.sha, {
          headers: Object.assign({ Accept: 'application/vnd.github.raw' }, auth),
          cache: 'no-store'
        });
        if (blobRes.ok) {
          body = await blobRes.blob();
        } else if (blobRes.status === 401 || blobRes.status === 403) {
          return textResponse('令牌没有权限读取这个私有仓库。', 403);
        } else {
          failure = blobRes.status;
        }
      } else if (metaRes.status === 401) {
        return textResponse('令牌无效或已过期。', 401);
      } else if (metaRes.status === 403) {
        return textResponse('令牌没有权限读取这个私有仓库。', 403);
      } else if (metaRes.status === 404) {
        return textResponse('私库里找不到这个文件：' + full, 404);
      } else {
        failure = metaRes.status;
      }
    }
    if (!body) {
      return textResponse('读取私库失败（' + (failure || rawRes.status) + '）。', 502);
    }

    const mime = mimeOf(path);
    const fullResponse = new Response(body, {
      headers: {
        'Content-Type': mime,
        'Content-Length': String(body.size),
        'Accept-Ranges': 'bytes',
        'Cache-Control': 'max-age=3600'
      }
    });
    await cache.put(cacheKey, fullResponse.clone());

    // 音频播放器可能发 Range 请求；整段缓存后本地切片返回 206。
    const range = request.headers.get('Range');
    if (range && body.size) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
      if (match && (match[1] !== '' || match[2] !== '')) {
        let start;
        let end;
        if (match[1] === '') {
          end = body.size - 1;
          start = Math.max(0, body.size - parseInt(match[2], 10));
        } else {
          start = parseInt(match[1], 10);
          end = match[2] === '' ? body.size - 1 : Math.min(parseInt(match[2], 10), body.size - 1);
        }
        if (start >= body.size || start > end) {
          return new Response(null, {
            status: 416,
            headers: { 'Content-Range': 'bytes */' + body.size }
          });
        }
        return new Response(body.slice(start, end + 1), {
          status: 206,
          headers: {
            'Content-Type': mime,
            'Content-Range': 'bytes ' + start + '-' + end + '/' + body.size,
            'Content-Length': String(end - start + 1),
            'Accept-Ranges': 'bytes',
            'Cache-Control': 'max-age=3600'
          }
        });
      }
    }
    return fullResponse;
  } catch (err) {
    return textResponse('网络错误，稍后再试。', 503);
  }
}
