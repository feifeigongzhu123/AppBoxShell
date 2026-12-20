/* =========================================================
   AppBox 私库 · 手机端离线外壳
   数据来自私有 GitHub 仓库；令牌只保存在本机。
   ========================================================= */

(function () {
  'use strict';

  const DEFAULTS = {
    owner: 'feifeigongzhu123',
    repo: 'AppBoxPrivate',
    branch: 'main',
    token: '',
    autoCache: true
  };

  const SETTINGS_KEY = 'appbox-private:settings';
  const APPS_KEY = 'appbox-private:apps';
  const INDEX_KEY = 'appbox-private:cache-index';
  const CACHE_NAME = 'appbox-private-data-v1';
  const BASE = new URL('.', location.href).href;

  const $ = sel => document.querySelector(sel);
  const $$ = sel => Array.from(document.querySelectorAll(sel));

  let settings = loadSettings();
  consumeUrlToken();
  let apps = [];
  let byId = new Map();
  let cacheIndex = loadJson(INDEX_KEY, {});
  let lastSync = 0;
  let syncState = 'idle';
  let currentView = 'store';
  let query = '';
  let category = '全部';
  let embedApp = null;
  let installPrompt = null;
  let autoCacheRunning = false;

  const searchInput = $('#searchInput');
  const themeBtn = $('#themeBtn');
  const syncBtn = $('#syncBtn');
  const embedLayer = $('#embedLayer');
  const embedFrame = $('#embedFrame');

  /* ---------------- 本地存储 ---------------- */

  function loadSettings() {
    try {
      const raw = localStorage.getItem(SETTINGS_KEY);
      if (!raw) return Object.assign({}, DEFAULTS);
      return Object.assign({}, DEFAULTS, JSON.parse(raw));
    } catch (err) {
      return Object.assign({}, DEFAULTS);
    }
  }

  function saveSettings() {
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    } catch (err) {
      /* ignore */
    }
  }

  function consumeUrlToken() {
    try {
      const hash = location.hash || '';
      const question = hash.indexOf('?');
      const hashQuery =
        question >= 0
          ? hash.slice(question + 1)
          : hash.indexOf('token=') !== -1
          ? hash.replace(/^#\/?/, '')
          : '';
      const hashParams = new URLSearchParams(hashQuery);
      const searchParams = new URLSearchParams(location.search);
      const token = hashParams.get('token') || searchParams.get('token');
      if (!token) return;

      settings = Object.assign({}, settings, { token: token.trim() });
      const owner = hashParams.get('owner') || searchParams.get('owner');
      const repo = hashParams.get('repo') || searchParams.get('repo');
      if (owner) settings.owner = owner.trim();
      if (repo) settings.repo = repo.trim();
      saveSettings();

      const cleanSearch = new URLSearchParams(location.search);
      const cleanHashParams = new URLSearchParams(hashQuery);
      ['token', 'owner', 'repo'].forEach(key => {
        cleanSearch.delete(key);
        cleanHashParams.delete(key);
      });
      let cleanHash = '';
      if (question >= 0) {
        const route = hash.slice(0, question);
        const rest = cleanHashParams.toString();
        cleanHash = route + (rest ? '?' + rest : '');
      } else if (hash) {
        cleanHash = '#/';
      }
      const searchText = cleanSearch.toString();
      history.replaceState(
        null,
        '',
        location.pathname + (searchText ? '?' + searchText : '') + cleanHash
      );
    } catch (err) {
      /* ignore */
    }
  }

  function openSwDb() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open('appbox-private-sw', 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv');
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function persistSwConfig() {
    try {
      const db = await openSwDb();
      const live = {};
      apps.forEach(app => {
        if (isLive(app)) {
          const entry = {
            repo: app.sourceRepo,
            dir: app.sourceDir || '',
            branch: app.sourceBranch || settings.branch || 'main'
          };
          live[app.id] = entry;
          (app.sourceShared || []).forEach(name => {
            const key = String(name || '').replace(/^\/+|\/+$/g, '');
            if (key && !live[key]) {
              live[key] = { repo: entry.repo, dir: key, branch: entry.branch };
            }
          });
        }
      });
      await new Promise((resolve, reject) => {
        const tx = db.transaction('kv', 'readwrite');
        tx.objectStore('kv').put(
          {
            owner: settings.owner,
            repo: settings.repo,
            branch: settings.branch || 'main',
            token: settings.token || ''
          },
          'settings'
        );
        tx.objectStore('kv').put(live, 'live');
        tx.oncomplete = resolve;
        tx.onerror = () => reject(tx.error);
      });
      db.close();
    } catch (err) {
      /* ignore */
    }
  }

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      toast('已复制');
    } catch (err) {
      const area = document.createElement('textarea');
      area.value = text;
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      let ok = false;
      try {
        ok = document.execCommand('copy');
      } catch (e) {
        ok = false;
      }
      area.remove();
      toast(ok ? '已复制' : '复制失败');
    }
  }

  function loadJson(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) return fallback;
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : fallback;
    } catch (err) {
      return fallback;
    }
  }

  function saveJson(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch (err) {
      /* ignore */
    }
  }

  function hasToken() {
    return Boolean(settings.token && settings.owner && settings.repo);
  }

  /* ---------------- 工具 ---------------- */

  function esc(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function tint(color, alpha) {
    const match = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(String(color || '').trim());
    if (!match) return color;
    let hex = match[1];
    if (hex.length === 3) hex = hex.split('').map(ch => ch + ch).join('');
    const r = parseInt(hex.slice(0, 2), 16);
    const g = parseInt(hex.slice(2, 4), 16);
    const b = parseInt(hex.slice(4, 6), 16);
    return 'rgba(' + r + ', ' + g + ', ' + b + ', ' + alpha + ')';
  }

  function formatBytes(size) {
    const value = Number(size) || 0;
    if (!value) return '—';
    const units = ['B', 'KB', 'MB', 'GB'];
    let number = value;
    let index = 0;
    while (number >= 1024 && index < units.length - 1) {
      number /= 1024;
      index += 1;
    }
    return (index === 0 ? Math.round(number) : number.toFixed(1)) + ' ' + units[index];
  }

  function timeAgo(ts) {
    if (!ts) return '从未';
    const diff = Date.now() - ts;
    if (diff < 60000) return '刚刚';
    if (diff < 3600000) return Math.floor(diff / 60000) + ' 分钟前';
    if (diff < 86400000) return Math.floor(diff / 3600000) + ' 小时前';
    return new Date(ts).toLocaleDateString('zh-CN');
  }

  function toast(message) {
    let el = $('#appToast');
    if (!el) {
      el = document.createElement('div');
      el.id = 'appToast';
      el.className = 'toast';
      el.setAttribute('role', 'status');
      document.body.appendChild(el);
    }
    el.textContent = message;
    el.classList.add('is-show');
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => el.classList.remove('is-show'), 2600);
  }

  function kindOf(app) {
    if (app.kind === 'download' || app.release || app.file || (Array.isArray(app.parts) && app.parts.length)) {
      return 'download';
    }
    if (app.kind === 'web' || app.bundle || app.sourceRepo) return 'web';
    return 'link';
  }

  function isLive(app) {
    return kindOf(app) === 'web' && Boolean(app.sourceRepo) && !app.bundle;
  }

  function versionKey(app) {
    return String(app.rev || app.version || app.updated || '') || '0';
  }

  function iconMarkup(app, extraClass) {
    const accent = app.accent || '#5b7cfa';
    const bg =
      'background:linear-gradient(140deg, ' +
      tint(accent, 0.26) +
      ', ' +
      tint(accent, 0.07) +
      ');border-color:' +
      tint(accent, 0.2);
    const cls = 'app-icon' + (extraClass ? ' ' + extraClass : '');
    if (/\.(png|jpe?g|gif|svg|webp|avif|ico)$/i.test(app.icon || '')) {
      return '<span class="' + cls + ' has-img"><img src="' + esc(app.icon) + '" alt=""></span>';
    }
    return '<span class="' + cls + '" style="' + bg + '">' + esc(app.icon || '📦') + '</span>';
  }

  function mimeOf(path) {
    const ext = (path.split('.').pop() || '').toLowerCase();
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

  /* ---------------- GitHub ---------------- */

  function repoUrl(cfg, path) {
    return (
      'https://api.github.com/repos/' +
      encodeURIComponent(cfg.owner) +
      '/' +
      encodeURIComponent(cfg.repo) +
      '/' +
      path
    );
  }

  function authHeaders(cfg, accept) {
    return {
      Authorization: 'Bearer ' + cfg.token,
      Accept: accept || 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28'
    };
  }

  async function ghFetch(path, accept, cfg) {
    return fetch(repoUrl(cfg || settings, path), {
      headers: authHeaders(cfg || settings, accept),
      cache: 'no-store'
    });
  }

  async function ghJson(path, cfg) {
    const res = await ghFetch(path, 'application/vnd.github+json', cfg);
    if (!res.ok) throw await ghError(res);
    return res.json();
  }

  async function ghError(res) {
    let msg = '';
    try {
      const body = await res.json();
      msg = body && body.message ? body.message : '';
    } catch (err) {
      /* ignore */
    }
    if (res.status === 401) {
      return new Error('令牌无效或已过期，请到「设置」里更新只读令牌。');
    }
    if (res.status === 404) {
      return new Error('找不到私有仓库或文件，请检查用户名、仓库名和令牌权限。');
    }
    if (res.status === 403) {
      if (res.headers.get('x-ratelimit-remaining') === '0') {
        return new Error('GitHub 接口额度今天用完了，明天再试。');
      }
      return new Error(
        '没有权限读取这个仓库，请确认令牌勾选了 Contents 的 Read-only。' +
          (msg ? '（' + msg + '）' : '')
      );
    }
    return new Error(msg || 'GitHub 返回 ' + res.status);
  }

  async function testConfig(cfg) {
    const res = await ghFetch('contents/data/apps.json', 'application/vnd.github+json', cfg);
    if (!res.ok) throw await ghError(res);
    return true;
  }

  /* ---------------- 同步 ---------------- */

  function normalizeApp(app) {
    const copy = Object.assign({}, app);
    copy.id = String(copy.id || '');
    copy.name = String(copy.name || copy.id);
    copy.tags = Array.isArray(copy.tags) ? copy.tags.filter(Boolean) : [];
    copy.usage = Array.isArray(copy.usage)
      ? copy.usage.filter(step => step && (step.title || step.text))
      : [];
    copy.tips = Array.isArray(copy.tips) ? copy.tips.filter(Boolean) : [];
    copy.category = copy.category || '未分类';
    return copy;
  }

  function adoptApps(list) {
    apps = (Array.isArray(list) ? list : [])
      .filter(app => app && app.id && app.name)
      .map(normalizeApp);
    byId = new Map(apps.map(app => [app.id, app]));
  }

  function persistApps() {
    saveJson(APPS_KEY, { ts: lastSync, apps: apps });
  }

  function loadCachedApps() {
    const cached = loadJson(APPS_KEY, null);
    if (!cached || !Array.isArray(cached.apps)) return false;
    adoptApps(cached.apps);
    lastSync = Number(cached.ts) || 0;
    return true;
  }

  function setSync(state, text, right) {
    syncState = state;
    const dot = $('#syncDot');
    if (dot) {
      dot.className = 'sync-dot' + (state === 'busy' ? ' is-busy' : state === 'ok' ? ' is-ok' : state === 'err' ? ' is-err' : '');
    }
    const label = $('#syncText');
    if (label) label.textContent = text;
    const rightEl = $('#syncRight');
    if (rightEl) rightEl.textContent = right || '';
  }

  async function sync(options) {
    const opts = options || {};
    if (!hasToken()) {
      route();
      return false;
    }
    if (syncState === 'busy') return false;
    setSync('busy', '正在从私有仓库同步…');
    try {
      const bust = '&_=' + Date.now();
      const meta = await ghJson('contents/data/apps.json?ref=' + encodeURIComponent(settings.branch || 'main') + bust);
      let text = '';
      if (meta && meta.content) {
        const binary = atob(String(meta.content).replace(/\s/g, ''));
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
        text = new TextDecoder('utf-8').decode(bytes);
      } else {
        const res = await ghFetch(
          'contents/data/apps.json?ref=' + encodeURIComponent(settings.branch || 'main') + bust,
          'application/vnd.github.raw'
        );
        if (!res.ok) throw await ghError(res);
        text = await res.text();
      }
      const list = JSON.parse(text || '[]');
      if (!Array.isArray(list)) throw new Error('data/apps.json 的内容不是数组。');
      adoptApps(list);
      await pruneOrphanCache();
      lastSync = Date.now();
      persistApps();
      await persistSwConfig();
      setSync('ok', '已同步 ' + apps.length + ' 个程序', '上次同步：' + timeAgo(lastSync));
      renderAll();
      if (settings.autoCache) queueAutoCache();
      if (!opts.silent) toast('同步完成');
      return true;
    } catch (err) {
      const message = err && err.message ? err.message : '同步失败';
      setSync('err', message);
      if (!apps.length) loadCachedApps();
      renderAll();
      if (!opts.silent) toast(message);
      return false;
    }
  }

  function queueAutoCache() {
    if (autoCacheRunning || !navigator.onLine) return;
    autoCacheRunning = true;
    (async () => {
      const targets = apps.filter(app => kindOf(app) === 'web' && !isLive(app) && !isCached(app));
      if (!targets.length) {
        autoCacheRunning = false;
        return;
      }
      for (let i = 0; i < targets.length; i += 1) {
        try {
          await cacheWebApp(targets[i], { silent: true });
        } catch (err) {
          /* 自动缓存失败不打断，用户手动打开时再提示 */
        }
      }
      autoCacheRunning = false;
      setSync('ok', '已同步 ' + apps.length + ' 个程序', '上次同步：' + timeAgo(lastSync));
      renderAll();
    })();
  }

  /* ---------------- 缓存 ---------------- */

  function boxUrl(kind, id, path) {
    const encoded = String(path || '')
      .split('/')
      .filter(part => part !== '')
      .map(encodeURIComponent)
      .join('/');
    return BASE + '__box/' + kind + '/' + encodeURIComponent(id) + '/' + encoded;
  }

  function cacheRecord(app) {
    return cacheIndex[app.id] || null;
  }

  function isCached(app) {
    const record = cacheRecord(app);
    return Boolean(record && record.key === versionKey(app) && record.kind === kindOf(app));
  }

  function isStale(app) {
    const record = cacheRecord(app);
    return Boolean(record && !isCached(app) && kindOf(app) !== 'link');
  }

  function persistIndex() {
    saveJson(INDEX_KEY, cacheIndex);
  }

  async function reconcileCacheIndex() {
    if (!('caches' in window)) return;
    const cache = await caches.open(CACHE_NAME);
    let changed = false;
    for (const id of Object.keys(cacheIndex)) {
      const record = cacheIndex[id];
      let key = '';
      if (record.kind === 'web' && record.entry) {
        key = boxUrl('apps', id, record.entry);
      } else if (record.kind === 'download' && record.file) {
        key = boxUrl('files', id, record.file);
      }
      if (!key || !(await cache.match(key))) {
        delete cacheIndex[id];
        changed = true;
      }
    }
    if (changed) persistIndex();
  }

  async function clearAppCache(id) {
    const cache = await caches.open(CACHE_NAME);
    const keys = await cache.keys();
    const appPrefix = BASE + '__box/apps/' + encodeURIComponent(id) + '/';
    const filePrefix = BASE + '__box/files/' + encodeURIComponent(id) + '/';
    await Promise.all(
      keys
        .filter(req => req.url.indexOf(appPrefix) === 0 || req.url.indexOf(filePrefix) === 0)
        .map(req => cache.delete(req))
    );
    if (cacheIndex[id]) {
      delete cacheIndex[id];
      persistIndex();
    }
  }

  async function pruneOrphanCache() {
    if (!('caches' in window)) return;
    const alive = new Set(apps.map(app => app.id));
    const orphans = Object.keys(cacheIndex).filter(id => !alive.has(id));
    for (const id of orphans) {
      await clearAppCache(id);
    }
  }

  function detectRoot(zip, entryHint) {
    const names = Object.keys(zip.files).filter(name => {
      const file = zip.files[name];
      if (file.dir) return false;
      if (name.indexOf('__MACOSX/') === 0) return false;
      if (/\.DS_Store$/i.test(name)) return false;
      return true;
    });

    if (entryHint && names.indexOf(entryHint) !== -1) {
      return { prefix: '', entry: entryHint };
    }
    if (names.indexOf('index.html') !== -1) {
      return { prefix: '', entry: 'index.html' };
    }

    const tops = Array.from(new Set(names.map(name => name.split('/')[0])));
    if (tops.length === 1) {
      const top = tops[0];
      const rest = names
        .filter(name => name.indexOf(top + '/') === 0)
        .map(name => name.slice(top.length + 1));
      if (rest.indexOf('index.html') !== -1) {
        return { prefix: top + '/', entry: 'index.html' };
      }
    }

    const candidates = names
      .filter(name => /(^|\/)index\.html$/i.test(name))
      .sort((a, b) => a.split('/').length - b.split('/').length);
    if (candidates.length) {
      const found = candidates[0];
      const prefix = found.slice(0, found.lastIndexOf('/') + 1);
      return { prefix: prefix, entry: found.slice(prefix.length) };
    }
    throw new Error('压缩包里没有找到 index.html，请把网页入口命名为 index.html。');
  }

  async function fetchRepoBlob(path) {
    const ref = encodeURIComponent(settings.branch || 'main');
    const meta = await ghJson('contents/' + path + '?ref=' + ref + '&_=' + Date.now());
    if (!meta || meta.type !== 'file') throw new Error('仓库里找不到文件：' + path);
    const res = await ghFetch('git/blobs/' + meta.sha, 'application/vnd.github.raw');
    if (!res.ok) throw await ghError(res);
    return { blob: await res.blob(), size: meta.size || 0, sha: meta.sha };
  }

  async function cacheWebApp(app, options) {
    const opts = options || {};
    if (kindOf(app) !== 'web') throw new Error('这个程序不是网页包。');
    if (!app.bundle) throw new Error('这个程序缺少 bundle 字段，无法离线。');
    if (isCached(app) && !opts.force) return cacheIndex[app.id].entry;
    if (!navigator.onLine) throw new Error('当前离线，先联网下载一次再离线使用。');

    const zipFile = await (async () => {
      const result = await fetchRepoBlob(app.bundle);
      if (!window.JSZip) throw new Error('解压组件没加载，请刷新页面。');
      return { blob: result.blob, size: result.size };
    })();

    const zip = await window.JSZip.loadAsync(zipFile.blob);
    const root = detectRoot(zip, app.entry || '');
    const files = Object.keys(zip.files)
      .filter(name => {
        const file = zip.files[name];
        if (file.dir) return false;
        if (name.indexOf('__MACOSX/') === 0) return false;
        if (/\.DS_Store$/i.test(name)) return false;
        return name.indexOf(root.prefix) === 0;
      })
      .map(name => ({ file: zip.files[name], rel: name.slice(root.prefix.length) }))
      .filter(item => item.rel && item.rel.indexOf('../') !== 0);

    if (!files.length) throw new Error('压缩包是空的。');

    await clearAppCache(app.id);
    const cache = await caches.open(CACHE_NAME);
    let done = 0;
    for (let i = 0; i < files.length; i += 1) {
      const item = files[i];
      const blob = await item.file.async('blob');
      const response = new Response(blob, {
        headers: { 'Content-Type': mimeOf(item.rel), 'Cache-Control': 'max-age=31536000' }
      });
      await cache.put(boxUrl('apps', app.id, item.rel), response);
      done += 1;
      if (!opts.silent) {
        setSync('busy', '正在缓存 ' + app.name + '（' + done + '/' + files.length + '）');
      }
    }

    cacheIndex[app.id] = {
      key: versionKey(app),
      kind: 'web',
      entry: root.entry,
      files: files.map(item => item.rel),
      size: zipFile.size || 0,
      ts: Date.now(),
      name: app.name
    };
    persistIndex();
    return root.entry;
  }

  async function fetchApkBlob(app) {
    if (Array.isArray(app.parts) && app.parts.length) {
      const chunks = [];
      for (let i = 0; i < app.parts.length; i += 1) {
        setSync('busy', '正在下载 APK 分片 ' + (i + 1) + '/' + app.parts.length);
        const part = await fetchRepoBlob(app.parts[i]);
        chunks.push(part.blob);
      }
      const blob = new Blob(chunks, { type: 'application/vnd.android.package-archive' });
      return {
        blob: blob,
        size: blob.size,
        filename: app.filename || app.name + '.apk'
      };
    }
    if (app.file) {
      const result = await fetchRepoBlob(app.file);
      return {
        blob: result.blob,
        size: result.size || 0,
        filename: app.filename || String(app.file).split('/').pop()
      };
    }
    if (app.release) {
      throw new Error('这个程序用的是旧版 Release 存储，浏览器无法直接下载；请在电脑管理器里重新上传一次。');
    }
    throw new Error('这个程序没有可下载的 APK。');
  }

  async function cacheApk(app) {
    if (!navigator.onLine && !cacheIndex[app.id]) {
      throw new Error('当前离线，先联网下载一次。');
    }
    const cache = await caches.open(CACHE_NAME);
    const existing = await cacheIndexLookup(app);
    if (isCached(app) && existing) {
      const cached = await cache.match(existing);
      if (cached) return { blob: await cached.blob(), filename: cacheIndex[app.id].file };
    }
    const result = await fetchApkBlob(app);
    const filename = result.filename || app.name + '.apk';
    await cache.put(boxUrl('files', app.id, filename), new Response(result.blob, {
      headers: { 'Content-Type': 'application/vnd.android.package-archive' }
    }));
    cacheIndex[app.id] = {
      key: versionKey(app),
      kind: 'download',
      file: filename,
      size: result.size || result.blob.size || 0,
      ts: Date.now(),
      name: app.name
    };
    persistIndex();
    return { blob: result.blob, filename: filename };
  }

  async function cacheIndexLookup(app) {
    const record = cacheIndex[app.id];
    if (!record || record.kind !== 'download') return null;
    return boxUrl('files', app.id, record.file);
  }

  function triggerDownload(blob, filename) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename || 'download.apk';
    link.rel = 'noopener';
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }

  /* ---------------- 渲染 ---------------- */

  function categories() {
    return ['全部'].concat(
      Array.from(new Set(apps.map(app => app.category).filter(Boolean)))
    );
  }

  function filteredApps() {
    const needle = query.trim().toLowerCase();
    return apps
      .filter(app => category === '全部' || app.category === category)
      .filter(app => {
        if (!needle) return true;
        return [app.name, app.tagline, app.category, app.description, (app.tags || []).join(' ')]
          .join(' ')
          .toLowerCase()
          .indexOf(needle) !== -1;
      });
  }

  function stateBadge(app) {
    if (isLive(app)) return '<span class="card-state is-cached">私有</span>';
    if (kindOf(app) === 'link') return '<span class="card-state">外部</span>';
    if (isCached(app)) return '<span class="card-state is-cached">已离线</span>';
    if (isStale(app)) return '<span class="card-state is-update">需更新</span>';
    return '<span class="card-state">未下载</span>';
  }

  function cardHtml(app) {
    const accent = app.accent || '#5b7cfa';
    return (
      '<a class="card" href="#/app/' + encodeURIComponent(app.id) + '">' +
        stateBadge(app) +
        '<div class="card-top">' +
          iconMarkup(app) +
          '<span class="card-arrow" aria-hidden="true">↗</span>' +
        '</div>' +
        '<div class="card-text">' +
          '<h3>' + esc(app.name) + '</h3>' +
          '<p>' + esc(app.tagline || '') + '</p>' +
        '</div>' +
        '<div class="card-foot">' +
          '<span class="cat-dot" style="background:' + esc(accent) + '"></span>' +
          '<span>' + esc(app.category || '未分类') + '</span>' +
          '<span class="card-foot-right">' +
            (kindOf(app) === 'download' ? '<span class="badge">APK</span>' : '') +
          '</span>' +
        '</div>' +
      '</a>'
    );
  }

  function renderChips() {
    const el = $('#categoryChips');
    if (!el) return;
    el.innerHTML = categories()
      .map(name =>
        '<button class="chip' + (name === category ? ' is-active' : '') +
        '" type="button" data-cat="' + esc(name) + '">' + esc(name) + '</button>'
      )
      .join('');
  }

  function updateStats() {
    $('#statApps').textContent = apps.length;
    const cached = apps.filter(app => !isLive(app) && isCached(app)).length;
    $('#statCached').textContent = cached;
    $('#statCats').textContent = Math.max(categories().length - 1, 0);
  }

  function renderGrid() {
    const list = filteredApps();
    const grid = $('#appGrid');
    grid.innerHTML = list.map(cardHtml).join('');
    const empty = $('#emptyState');
    empty.hidden = list.length > 0;
    if (!list.length) {
      if (!apps.length) {
        $('#emptyTitle').textContent = '私库还是空的';
        $('#emptySub').textContent = '在电脑上运行私库管理器，添加网页包或 APK，再回到这里同步。';
      } else {
        $('#emptyTitle').textContent = '没有找到匹配的程序';
        $('#emptySub').textContent = '换个关键词或分类试试。';
      }
    }
    $('#resultCount').textContent =
      list.length + (query.trim() ? ' 个结果' : ' 个程序');
  }

  function renderAll() {
    updateStats();
    renderChips();
    renderGrid();
    updateSyncStrip();
    updateSettingsInfo();
  }

  function updateSyncStrip() {
    if (!hasToken()) return;
    if (syncState === 'busy') return;
    if (syncState === 'err') return;
    if (!apps.length && lastSync) {
      setSync('ok', '私库是空的', '上次同步：' + timeAgo(lastSync));
      return;
    }
    if (lastSync) {
      setSync('ok', '已同步 ' + apps.length + ' 个程序', '上次同步：' + timeAgo(lastSync));
    } else {
      setSync('idle', '尚未同步');
    }
  }

  function metaRow(label, value) {
    return '<div class="meta-row"><dt>' + esc(label) + '</dt><dd>' + esc(value) + '</dd></div>';
  }

  function renderDetail(app) {
    const kind = kindOf(app);
    const live = isLive(app);
    const cached = isCached(app);
    const stale = isStale(app);
    const accent = app.accent || '#5b7cfa';

    const tags = (app.tags || [])
      .map(tag => '<span class="tag">' + esc(tag) + '</span>')
      .join('');

    const paragraphs = String(app.description || '')
      .split(/\n{2,}/)
      .filter(part => part.trim())
      .map(part => '<p>' + esc(part.trim()).replace(/\n/g, '<br>') + '</p>')
      .join('');

    const usage = (app.usage || [])
      .map((step, index) => {
        const title = step && step.title ? step.title : '第 ' + (index + 1) + ' 步';
        const text = step && step.text ? step.text : '';
        return '<li><h4>' + esc(title) + '</h4><p>' + esc(text).replace(/\n/g, '<br>') + '</p></li>';
      })
      .join('');

    const tips = (app.tips || [])
      .map(tip => '<li>' + esc(tip) + '</li>')
      .join('');

    const rows = [];
    if (app.category) rows.push(metaRow('分类', app.category));
    if (app.version) rows.push(metaRow('版本', app.version));
    if (app.updated) rows.push(metaRow('更新', app.updated));
    if (app.size) rows.push(metaRow('大小', formatBytes(app.size)));
    rows.push(metaRow('打开方式', kind === 'web' ? (live ? '私库在线' : '站内离线') : kind === 'download' ? '下载 APK' : '外部网址'));
    if (kind !== 'link') {
      rows.push(metaRow('离线状态', live ? '按需缓存' : cached ? '已缓存 · ' + timeAgo(cacheIndex[app.id].ts) : stale ? '需更新' : '未下载'));
    }

    let actions = '';
    if (kind === 'web') {
      actions += '<button class="btn primary" id="actOpen" type="button">▶ 打开程序</button>';
      if (!live) {
        if (!cached) {
          actions += '<button class="btn ghost" id="actCache" type="button">⬇ 下载到本机</button>';
        } else {
          actions += '<button class="btn ghost" id="actRecache" type="button">↻ 重新缓存</button>';
          actions += '<button class="btn ghost danger" id="actRemove" type="button">移除离线</button>';
        }
      }
    } else if (kind === 'download') {
      actions += '<button class="btn primary" id="actApk" type="button">' +
        (cached ? '⬇ 再次下载 APK' : '⬇ 下载 APK') + '</button>';
      if (cached) {
        actions += '<button class="btn ghost danger" id="actRemove" type="button">移除离线</button>';
      }
    } else {
      actions += '<button class="btn primary" id="actLink" type="button">↗ 打开链接</button>';
    }

    const note =
      kind === 'web'
        ? (live
            ? '私有应用 · 按需加载，看过的文件会缓存；首次打开需要联网。'
            : cached
            ? '已缓存到本机，断网也能打开。'
            : '第一次打开会从私有仓库下载并缓存，之后断网可用。')
        : kind === 'download'
        ? (cached
            ? 'APK 已缓存，可再次导出到下载目录。'
            : '下载后到手机文件管理器点击安装；需要在系统里允许安装未知应用。')
        : '外部网址不缓存，离线时打不开。';

    $('#view-app').innerHTML =
      '<div class="wrap detail">' +
        '<a class="back" href="#/">← 返回商店</a>' +
        '<section class="detail-hero" style="--app-accent:' + esc(accent) + '">' +
          iconMarkup(app, 'big') +
          '<div class="detail-head">' +
            (app.category ? '<span class="eyebrow">' + esc(app.category) + '</span>' : '') +
            '<h1>' + esc(app.name) + '</h1>' +
            (app.tagline ? '<p class="detail-tagline">' + esc(app.tagline) + '</p>' : '') +
            (tags ? '<div class="tags">' + tags + '</div>' : '') +
            '<div class="actions">' + actions + '</div>' +
            '<p class="card-action-note">' + esc(note) + '</p>' +
          '</div>' +
        '</section>' +
        '<div class="detail-body">' +
          '<article class="panel">' +
            (paragraphs ? '<h2>这是什么</h2>' + paragraphs : '') +
            (usage ? '<h2>使用方法</h2><ol class="steps">' + usage + '</ol>' : '') +
          '</article>' +
          '<aside class="panel side">' +
            (tips ? '<h3>小提示</h3><ul class="tips">' + tips + '</ul>' : '') +
            '<dl class="meta">' + rows.join('') + '</dl>' +
          '</aside>' +
        '</div>' +
      '</div>';

    bindDetail(app, kind);
  }

  function bindDetail(app, kind) {
    const open = $('#actOpen');
    if (open) open.addEventListener('click', () => openWebApp(app));

    const cache = $('#actCache');
    if (cache) {
      cache.addEventListener('click', async () => {
        cache.disabled = true;
        cache.textContent = '正在下载…';
        try {
          await cacheWebApp(app);
          toast('已缓存，断网也能打开');
        } catch (err) {
          toast(err.message || '缓存失败');
        }
        renderDetail(app);
        renderAll();
      });
    }

    const recache = $('#actRecache');
    if (recache) {
      recache.addEventListener('click', async () => {
        recache.disabled = true;
        recache.textContent = '正在下载…';
        try {
          await cacheWebApp(app, { force: true });
          toast('已更新缓存');
        } catch (err) {
          toast(err.message || '缓存失败');
        }
        renderDetail(app);
        renderAll();
      });
    }

    const remove = $('#actRemove');
    if (remove) {
      remove.addEventListener('click', async () => {
        if (!confirm('移除「' + app.name + '」在本机的离线缓存？私有仓库里的文件不会被删除。')) return;
        await clearAppCache(app.id);
        toast('已移除离线缓存');
        renderDetail(app);
        renderAll();
      });
    }

    const apk = $('#actApk');
    if (apk) {
      apk.addEventListener('click', async () => {
        apk.disabled = true;
        const original = apk.textContent;
        apk.textContent = '正在准备 APK…';
        try {
          const result = await cacheApk(app);
          triggerDownload(result.blob, result.filename);
          toast('开始下载 ' + result.filename);
        } catch (err) {
          toast(err.message || '下载失败');
        }
        apk.disabled = false;
        apk.textContent = original;
        renderDetail(app);
        renderAll();
      });
    }

    const link = $('#actLink');
    if (link) {
      link.addEventListener('click', () => {
        if (app.url) window.open(app.url, '_blank', 'noopener');
        else toast('这个程序没有填写网址');
      });
    }
  }

  async function openWebApp(app) {
    if (isLive(app)) {
      embedApp = app;
      $('#embedTitle').textContent = app.name;
      embedLayer.hidden = false;
      document.body.classList.add('no-scroll');
      showEmbed(app.name, '正在从私库加载…', '私有应用按需加载，首次打开需要联网。');
      embedFrame.src = boxUrl('live', app.id, app.entry || 'index.html');
      $('#embedClose').focus();
      renderDetail(app);
      renderAll();
      return;
    }
    let record = cacheIndex[app.id];
    let ready = false;
    let oldHit = null;
    if (record && record.kind === 'web') {
      const cache = await caches.open(CACHE_NAME);
      oldHit = await cache.match(boxUrl('apps', app.id, record.entry));
      ready = record.key === versionKey(app) && Boolean(oldHit);
    }
    if (!ready) {
      showEmbed(app.name, '正在下载并缓存…', '第一次需要从私有仓库拉取，之后断网也能打开。');
      try {
        await cacheWebApp(app, { force: true });
      } catch (err) {
        if (oldHit && record) {
          toast('当前离线，打开的是上次缓存的版本');
        } else {
          hideEmbedLoading();
          alert(err.message || '下载失败');
          closeEmbed();
          return;
        }
      }
    }
    record = cacheIndex[app.id] || (oldHit ? record : null);
    if (!record) {
      alert('缓存记录丢失，请重新下载。');
      return;
    }
    embedApp = app;
    $('#embedTitle').textContent = app.name;
    embedLayer.hidden = false;
    document.body.classList.add('no-scroll');
    showEmbed(app.name);
    embedFrame.src = boxUrl('apps', app.id, record.entry);
    $('#embedClose').focus();
    renderDetail(app);
    renderAll();
  }

  function showEmbed(title, subTitle, sub) {
    $('#embedTitle').textContent = title || '程序';
    const loading = $('#embedLoading');
    if (loading) {
      loading.hidden = false;
      $('#embedLoadingTitle').textContent = subTitle || '正在加载…';
      $('#embedLoadingSub').textContent = sub || '仅首次打开较慢，之后会从本机缓存读取。';
    }
  }

  function hideEmbedLoading() {
    const loading = $('#embedLoading');
    if (loading) loading.hidden = true;
  }

  function closeEmbed() {
    if (embedLayer.hidden) return;
    hideEmbedLoading();
    embedLayer.hidden = true;
    embedFrame.src = 'about:blank';
    embedApp = null;
    document.body.classList.remove('no-scroll');
  }

  /* ---------------- 设置 ---------------- */

  function updateSettingsInfo() {
    const count = Object.keys(cacheIndex).length;
    if ($('#cacheCount')) $('#cacheCount').textContent = count + ' 个';
    if ($('#lastSyncText')) $('#lastSyncText').textContent = timeAgo(lastSync);
    if ($('#repoLink')) {
      const url = settings.owner && settings.repo
        ? 'https://github.com/' + encodeURIComponent(settings.owner) + '/' + encodeURIComponent(settings.repo)
        : '#';
      $('#repoLink').href = url;
      $('#repoLink').textContent = settings.owner && settings.repo
        ? settings.owner + '/' + settings.repo
        : '未连接';
    }
    if ($('#cacheSize')) {
      navigator.storage && navigator.storage.estimate
        ? navigator.storage.estimate().then(info => {
            const used = info.usage || 0;
            $('#cacheSize').textContent = formatBytes(used);
          }).catch(() => {})
        : ($('#cacheSize').textContent = '—');
    }
  }

  function fillSettingsForm(form) {
    if (!form) return;
    form.owner.value = settings.owner || '';
    form.repo.value = settings.repo || '';
    form.token.value = '';
    form.token.placeholder = settings.token ? '已保存，留空表示不修改' : 'github_pat_…';
    if (form.autoCache) form.autoCache.checked = Boolean(settings.autoCache);
  }

  async function saveFromForm(form, statusEl, isSetup) {
    const owner = String(form.owner.value || '').trim();
    const repo = String(form.repo.value || '').trim();
    const typedToken = String(form.token.value || '').trim();
    const token = typedToken || settings.token;
    const autoCache = form.autoCache ? form.autoCache.checked : true;

    if (!owner || !repo || !token) {
      statusEl.textContent = '用户名、仓库名和令牌都要填。';
      statusEl.className = 'form-status error';
      return false;
    }

    const candidate = Object.assign({}, settings, { owner: owner, repo: repo, token: token, autoCache: autoCache, branch: 'main' });
    statusEl.textContent = '正在测试连接…';
    statusEl.className = 'form-status';

    try {
      await testConfig(candidate);
      settings = candidate;
      saveSettings();
      await persistSwConfig();
      statusEl.textContent = '连接成功。';
      statusEl.className = 'form-status ok';
      if (isSetup) {
        location.hash = '#/';
      } else {
        fillSettingsForm(form);
      }
      await sync({ silent: false });
      return true;
    } catch (err) {
      statusEl.textContent = err.message || '连接失败';
      statusEl.className = 'form-status error';
      return false;
    }
  }

  /* ---------------- 主题 ---------------- */

  function applyTheme(theme) {
    document.documentElement.dataset.theme = theme;
    try {
      localStorage.setItem('appbox-private-theme', theme);
    } catch (err) {
      /* ignore */
    }
    const dark = theme === 'dark';
    themeBtn.textContent = dark ? '☀' : '☾';
    themeBtn.setAttribute('aria-label', dark ? '切换到浅色模式' : '切换到深色模式');
  }

  /* ---------------- 路由 ---------------- */

  function parseRoute() {
    const raw = location.hash.replace(/^#\/?/, '');
    if (raw === 'guide') return { view: 'guide' };
    if (raw === 'settings') return { view: 'settings' };
    if (raw === 'setup') return { view: 'setup' };
    if (raw.indexOf('app/') === 0) {
      return { view: 'app', id: decodeURIComponent(raw.slice(4)) };
    }
    return { view: 'store' };
  }

  function route() {
    closeEmbed();
    const current = parseRoute();
    const needSetup = !hasToken();

    let view = current.view;
    if (needSetup && current.view !== 'guide') view = 'setup';
    if (!needSetup && current.view === 'setup') view = 'store';
    currentView = view;

    ['setup', 'store', 'app', 'guide', 'settings'].forEach(name => {
      const el = document.getElementById('view-' + name);
      if (el) el.hidden = name !== view;
    });

    $$('.site-nav a[data-nav]').forEach(link => {
      const target = view === 'app' ? 'store' : view;
      link.classList.toggle('is-active', link.dataset.nav === target);
    });

    if (view === 'app') {
      const app = byId.get(current.id);
      if (!app) {
        if (apps.length) location.replace('#/');
        else location.replace('#/');
        return;
      }
      renderDetail(app);
      document.title = app.name + ' · AppBox 私库';
    } else if (view === 'guide') {
      document.title = '使用说明 · AppBox 私库';
    } else if (view === 'settings') {
      document.title = '设置 · AppBox 私库';
      fillSettingsForm($('#settingsForm'));
      updateSettingsInfo();
    } else if (view === 'setup') {
      document.title = '连接私库 · AppBox 私库';
      fillSettingsForm($('#setupForm'));
    } else {
      document.title = 'AppBox 私库 · 只同步到自己设备';
      renderAll();
    }

    window.scrollTo(0, 0);
  }

  /* ---------------- 初始化 ---------------- */

  function bindEvents() {
    themeBtn.addEventListener('click', () => {
      applyTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
    });

    syncBtn.addEventListener('click', () => sync({ silent: false }));
    $('#syncNowBtn').addEventListener('click', () => sync({ silent: false }));

    searchInput.addEventListener('input', () => {
      query = searchInput.value;
      if (parseRoute().view !== 'store') location.hash = '#/';
      renderGrid();
    });

    $('#categoryChips').addEventListener('click', event => {
      const chip = event.target.closest('.chip');
      if (!chip) return;
      category = chip.dataset.cat;
      renderChips();
      renderGrid();
    });

    $('#setupForm').addEventListener('submit', async event => {
      event.preventDefault();
      const form = event.currentTarget;
      const button = $('#setupSubmit');
      button.disabled = true;
      await saveFromForm(form, $('#setupStatus'), true);
      button.disabled = false;
    });

    $('#settingsForm').addEventListener('submit', async event => {
      event.preventDefault();
      await saveFromForm(event.currentTarget, $('#settingsStatus'), false);
    });

    $('#testBtn').addEventListener('click', async () => {
      const form = $('#settingsForm');
      const status = $('#settingsStatus');
      const typed = String(form.token.value || '').trim();
      const candidate = Object.assign({}, settings, {
        owner: String(form.owner.value || '').trim(),
        repo: String(form.repo.value || '').trim(),
        token: typed || settings.token
      });
      status.textContent = '正在测试…';
      status.className = 'form-status';
      try {
        await testConfig(candidate);
        status.textContent = '连接成功，令牌可以读取这个仓库。';
        status.className = 'form-status ok';
      } catch (err) {
        status.textContent = err.message || '连接失败';
        status.className = 'form-status error';
      }
    });

    $('#signOutBtn').addEventListener('click', () => {
      if (!confirm('断开私库？令牌会从这台设备删除，离线缓存保留。')) return;
      settings = Object.assign({}, DEFAULTS);
      saveSettings();
      apps = [];
      byId = new Map();
      lastSync = 0;
      persistSwConfig();
      setSync('idle', '尚未同步');
      renderAll();
      location.hash = '#/setup';
      route();
    });

    $('#copyDirectBtn').addEventListener('click', () => {
      if (!settings.token) {
        toast('先保存只读令牌');
        return;
      }
      const url =
        location.origin + location.pathname + '#token=' + encodeURIComponent(settings.token);
      copyText(url);
      toast('直连链接已复制；链接含只读令牌，别外传');
    });

    $('#clearCacheBtn').addEventListener('click', async () => {
      if (!confirm('清空全部离线缓存？私有仓库里的文件不会被删除。')) return;
      await caches.delete(CACHE_NAME);
      cacheIndex = {};
      persistIndex();
      $('#cacheStatus').textContent = '已清空本机缓存。';
      $('#cacheStatus').className = 'form-status ok';
      updateSettingsInfo();
      renderAll();
    });

    $('#syncSettingsBtn').addEventListener('click', () => sync({ silent: false }));

    $('#embedClose').addEventListener('click', closeEmbed);
    $('#embedReload').addEventListener('click', () => {
      execReload();
    });
    $('#embedNewWindow').addEventListener('click', () => {
      if (embedApp) {
        const record = cacheIndex[embedApp.id];
        if (record) window.open(boxUrl('apps', embedApp.id, record.entry), '_blank', 'noopener');
      }
    });
    embedLayer.addEventListener('mousedown', event => {
      if (event.target === embedLayer) closeEmbed();
    });
    embedFrame.addEventListener('load', () => {
      if (embedLayer.hidden) return;
      const src = embedFrame.getAttribute('src');
      if (src && src !== 'about:blank') hideEmbedLoading();
    });

    document.addEventListener('keydown', event => {
      if (event.key === 'Escape') closeEmbed();
      if (event.key === '/' && !/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName)) {
        event.preventDefault();
        searchInput.focus();
      }
    });

    $$('[data-scroll]').forEach(button => {
      button.addEventListener('click', () => {
        const target = document.getElementById(button.dataset.scroll);
        if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
    });

    window.addEventListener('hashchange', route);
    window.addEventListener('online', () => {
      if (hasToken()) sync({ silent: true });
    });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState !== 'visible') return;
      if (!hasToken() || !navigator.onLine) return;
      if (syncState === 'busy') return;
      if (lastSync && Date.now() - lastSync < 30000) return;
      sync({ silent: true });
    });
    window.addEventListener('offline', () => {
      setSync('err', '当前离线，已缓存的程序仍可打开', '');
    });

    window.addEventListener('beforeinstallprompt', event => {
      event.preventDefault();
      installPrompt = event;
      $('#installBtn').hidden = false;
    });
    $('#installBtn').addEventListener('click', async () => {
      if (!installPrompt) return;
      installPrompt.prompt();
      try {
        await installPrompt.userChoice;
      } catch (err) {
        /* ignore */
      }
      installPrompt = null;
      $('#installBtn').hidden = true;
    });

    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('sw.js').catch(() => {});
    }
  }

  function execReload() {
    if (!embedApp) return;
    const record = cacheIndex[embedApp.id];
    if (!record) return;
    const url = boxUrl('apps', embedApp.id, record.entry);
    showEmbed(embedApp.name, '正在刷新…', '');
    embedFrame.src = 'about:blank';
    setTimeout(() => {
      embedFrame.src = url;
    }, 60);
  }

  async function init() {
    $('#brandName').textContent = 'AppBox 私库';
    $('#footerYear').textContent = new Date().getFullYear();

    let savedTheme = null;
    try {
      savedTheme = localStorage.getItem('appbox-private-theme');
    } catch (err) {
      savedTheme = null;
    }
    const prefersDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
    applyTheme(savedTheme || (prefersDark ? 'dark' : 'light'));

    bindEvents();
    loadCachedApps();
    await reconcileCacheIndex();
    await persistSwConfig();
    renderAll();
    route();

    if (hasToken()) {
      if (navigator.onLine) {
        await sync({ silent: true });
      } else {
        setSync('err', '当前离线，使用的是上次同步的缓存', '');
      }
    } else {
      setSync('idle', '尚未连接私有仓库');
    }
  }

  init();
})();
