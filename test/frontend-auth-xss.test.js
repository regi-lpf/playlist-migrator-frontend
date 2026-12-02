const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function createElement(tagName) {
  const listeners = new Map();
  const element = {
    tagName: tagName.toUpperCase(),
    children: [],
    style: {},
    className: '',
    href: '',
    target: '',
    rel: '',
    value: '',
    _textContent: '',
    get textContent() {
      return this._textContent;
    },
    set textContent(val) {
      this._textContent = String(val);
    },
    get innerHTML() {
      throw new Error('innerHTML must not be read or written');
    },
    set innerHTML(_val) {
      throw new Error('innerHTML must not be used');
    },
    appendChild(child) {
      this.children.push(child);
      return child;
    },
    replaceChildren(...nodes) {
      this.children = [...nodes];
    },
    addEventListener(type, handler) {
      if (!listeners.has(type)) {
        listeners.set(type, []);
      }
      listeners.get(type).push(handler);
    },
    click() {
      for (const handler of listeners.get('click') || []) {
        handler({ type: 'click', target: this });
      }
    },
  };
  return element;
}

function findElements(root, predicate) {
  const matches = [];
  for (const child of root.children || []) {
    if (predicate(child)) {
      matches.push(child);
    }
    matches.push(...findElements(child, predicate));
  }
  return matches;
}

function setupEnvironment({
  origin = 'https://regi-lpf-s2y.vercel.app',
  hostname = 'regilpf-s2y.vercel.app',
  spotifyUrl = 'https://open.spotify.com/playlist/123',
  youtubeUrl = '',
  fetchImpl,
  openImpl,
} = {}) {
  const appEl = createElement('div');
  const spotifyInput = createElement('input');
  spotifyInput.value = spotifyUrl;
  const youtubeInput = createElement('input');
  youtubeInput.value = youtubeUrl;

  let reloadCount = 0;
  const windowListeners = new Map();
  const timers = new Map();
  let nextTimerId = 1;
  const clearedTimerIds = [];

  const mockDocument = {
    getElementById(id) {
      if (id === 'app') return appEl;
      if (id === 'spotifyUrl') return spotifyInput;
      if (id === 'youtubeUrl') return youtubeInput;
      return null;
    },
    createElement(tag) {
      return createElement(tag);
    },
    querySelector() {
      return null;
    },
  };

  const mockWindow = {
    location: {
      origin,
      hostname,
      reload() {
        reloadCount += 1;
      },
    },
    open: openImpl || (() => ({ closed: false })),
    addEventListener(type, handler) {
      if (!windowListeners.has(type)) {
        windowListeners.set(type, new Set());
      }
      windowListeners.get(type).add(handler);
    },
    removeEventListener(type, handler) {
      windowListeners.get(type)?.delete(handler);
    },
    dispatchMessage(event) {
      for (const handler of [...(windowListeners.get('message') || [])]) {
        handler(event);
      }
    },
    getListenerCount(type) {
      return windowListeners.get(type)?.size || 0;
    },
  };

  const originals = {
    window: globalThis.window,
    document: globalThis.document,
    location: globalThis.location,
    fetch: globalThis.fetch,
    setInterval: globalThis.setInterval,
    clearInterval: globalThis.clearInterval,
    S2Y: globalThis.S2Y,
  };

  globalThis.window = mockWindow;
  globalThis.document = mockDocument;
  globalThis.location = mockWindow.location;
  globalThis.fetch = fetchImpl;
  globalThis.setInterval = (fn) => {
    const id = nextTimerId++;
    timers.set(id, fn);
    return id;
  };
  globalThis.clearInterval = (id) => {
    clearedTimerIds.push(id);
    timers.delete(id);
  };

  const indexPath = path.resolve(__dirname, '..', 'index.js');
  delete require.cache[indexPath];
  const exportsObj = require(indexPath);

  return {
    exportsObj,
    appEl,
    mockWindow,
    getReloadCount: () => reloadCount,
    runIntervals: () => {
      for (const fn of [...timers.values()]) {
        fn();
      }
    },
    getActiveTimerCount: () => timers.size,
    getClearedTimerIds: () => clearedTimerIds,
    restore() {
      globalThis.window = originals.window;
      globalThis.document = originals.document;
      globalThis.location = originals.location;
      globalThis.fetch = originals.fetch;
      globalThis.setInterval = originals.setInterval;
      globalThis.clearInterval = originals.clearInterval;
      globalThis.S2Y = originals.S2Y;
      delete require.cache[indexPath];
    },
  };
}

test('index.js executes cleanly as a classic browser script without module syntax', () => {
  const source = fs.readFileSync(path.resolve(__dirname, '..', 'index.js'), 'utf8');
  const context = { globalThis: {} };
  context.globalThis = context;
  vm.createContext(context);
  vm.runInContext(source, context);

  assert.equal(typeof context.loginWithYouTube, 'function');
  assert.equal(typeof context.S2Y.resolveApiBaseUrl, 'function');
});

test('resolveApiBaseUrl handles overrides, same-origin empty string, localhost, and production', () => {
  const env = setupEnvironment();
  try {
    const { resolveApiBaseUrl } = env.exportsObj;

    assert.equal(
      resolveApiBaseUrl({ hostname: 'regilpf-s2y.vercel.app' }, 'https://api.example.com/'),
      'https://api.example.com'
    );
    assert.equal(resolveApiBaseUrl({ hostname: 'regilpf-s2y.vercel.app' }, ''), '');
    assert.equal(resolveApiBaseUrl({ hostname: 'localhost' }, undefined), 'http://localhost:3000');
    assert.equal(resolveApiBaseUrl({ hostname: '127.0.0.1' }, undefined), 'http://localhost:3000');
    assert.equal(
      resolveApiBaseUrl({ hostname: 'regilpf-s2y.vercel.app' }, undefined),
      'https://playlist-migrator-backend.onrender.com'
    );
  } finally {
    env.restore();
  }
});

test('isSafeHttpUrl allows http/https and rejects javascript/data/invalid URLs', () => {
  const env = setupEnvironment();
  try {
    const { isSafeHttpUrl } = env.exportsObj;

    assert.equal(isSafeHttpUrl('https://www.youtube.com/playlist?list=PL123'), true);
    assert.equal(isSafeHttpUrl('http://localhost:3000/playlist'), true);
    assert.equal(isSafeHttpUrl('javascript:alert(1)'), false);
    assert.equal(isSafeHttpUrl('data:text/html,<script>alert(1)</script>'), false);
    assert.equal(isSafeHttpUrl(''), false);
    assert.equal(isSafeHttpUrl(null), false);
  } finally {
    env.restore();
  }
});

test('showErrorScreen and showSuccessScreen prevent XSS via textContent and reject unsafe URLs', () => {
  const env = setupEnvironment();
  try {
    const { showErrorScreen, showSuccessScreen } = env.exportsObj;
    const xssPayload = '<img src=x onerror=alert(1)>';

    showErrorScreen(xssPayload);
    const errorParagraphs = findElements(env.appEl, (el) => el.tagName === 'P');
    assert.equal(errorParagraphs.length, 1);
    assert.equal(errorParagraphs[0].textContent, xssPayload);

    const errorButtons = findElements(env.appEl, (el) => el.tagName === 'BUTTON');
    assert.equal(errorButtons.length, 1);
    errorButtons[0].click();
    assert.equal(env.getReloadCount(), 1);

    showSuccessScreen('javascript:alert(1)');
    assert.equal(findElements(env.appEl, (el) => el.tagName === 'A').length, 0);

    showSuccessScreen(xssPayload);
    assert.equal(findElements(env.appEl, (el) => el.tagName === 'A').length, 0);

    const safeUrl = 'https://www.youtube.com/playlist?list=PLabc';
    showSuccessScreen(safeUrl);
    const links = findElements(env.appEl, (el) => el.tagName === 'A');
    assert.equal(links.length, 1);
    assert.equal(links[0].href, safeUrl);
    assert.equal(links[0].target, '_blank');
    assert.equal(links[0].rel, 'noopener noreferrer');
    assert.equal(links[0].textContent, safeUrl);
  } finally {
    env.restore();
  }
});

test('loginWithYouTube skips popup when /check-auth returns 200', async () => {
  const fetchCalls = [];
  let openCalled = false;

  const env = setupEnvironment({
    fetchImpl: async (url, options) => {
      fetchCalls.push({ url, options });
      if (url.endsWith('/check-auth')) {
        return { ok: true, status: 200 };
      }
      if (url.endsWith('/migrate/spotify-to-youtube')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ youtubePlaylistUrl: 'https://www.youtube.com/playlist?list=PL999' }),
        };
      }
      throw new Error(`Unexpected fetch: ${url}`);
    },
    openImpl: () => {
      openCalled = true;
      return { closed: false };
    },
  });

  try {
    await env.exportsObj.loginWithYouTube();

    assert.equal(openCalled, false);
    assert.equal(fetchCalls.length, 2);
    assert.equal(fetchCalls[0].url, 'https://playlist-migrator-backend.onrender.com/check-auth');
    assert.equal(fetchCalls[0].options.credentials, 'include');
    assert.equal(
      fetchCalls[1].url,
      'https://playlist-migrator-backend.onrender.com/migrate/spotify-to-youtube'
    );

    const links = findElements(env.appEl, (el) => el.tagName === 'A');
    assert.equal(links.length, 1);
    assert.equal(links[0].href, 'https://www.youtube.com/playlist?list=PL999');
  } finally {
    env.restore();
  }
});

test('loginWithYouTube runs startMigration only once across postMessage and authWindow.closed and cleans up listeners', async () => {
  let migrationCalls = 0;
  const popupWindow = { closed: false };

  const env = setupEnvironment({
    fetchImpl: async (url) => {
      if (url.endsWith('/check-auth')) {
        return { ok: false, status: 401 };
      }
      if (url.endsWith('/migrate/spotify-to-youtube')) {
        migrationCalls += 1;
        return {
          ok: true,
          status: 200,
          json: async () => ({ youtubePlaylistUrl: 'https://www.youtube.com/playlist?list=PL777' }),
        };
      }
      throw new Error(`Unexpected fetch: ${url}`);
    },
    openImpl: () => popupWindow,
  });

  try {
    await env.exportsObj.loginWithYouTube();

    assert.equal(env.mockWindow.getListenerCount('message'), 1);
    assert.equal(env.getActiveTimerCount(), 1);

    // Wrong origin must be ignored
    env.mockWindow.dispatchMessage({
      origin: 'https://evil.example.com',
      data: { type: 'youtube-auth-success' },
    });
    assert.equal(migrationCalls, 0);
    assert.equal(env.mockWindow.getListenerCount('message'), 1);

    // Valid postMessage triggers migration and cleans up listener + interval
    env.mockWindow.dispatchMessage({
      origin: 'https://regi-lpf-s2y.vercel.app',
      data: { type: 'youtube-auth-success' },
    });

    // Subsequent closed polling tick must not trigger a second migration
    popupWindow.closed = true;
    env.runIntervals();

    // Allow microtasks in completeAuth/startMigration to settle
    await new Promise((resolve) => setImmediate(resolve));

    assert.equal(migrationCalls, 1);
    assert.equal(env.mockWindow.getListenerCount('message'), 0);
    assert.equal(env.getActiveTimerCount(), 0);
    assert.equal(env.getClearedTimerIds().length, 1);
  } finally {
    env.restore();
  }
});

test('loginWithYouTube handles blocked popups and startMigration rejections gracefully', async () => {
  const blockedEnv = setupEnvironment({
    fetchImpl: async () => ({ ok: false, status: 401 }),
    openImpl: () => null,
  });

  try {
    await blockedEnv.exportsObj.loginWithYouTube();
    const errorParagraphs = findElements(blockedEnv.appEl, (el) => el.tagName === 'P');
    assert.equal(errorParagraphs.length, 1);
    assert.match(errorParagraphs[0].textContent, /popup/i);
  } finally {
    blockedEnv.restore();
  }

  const missingUrlEnv = setupEnvironment({
    spotifyUrl: '',
    fetchImpl: async () => ({ ok: true, status: 200 }),
  });

  try {
    await missingUrlEnv.exportsObj.loginWithYouTube();
    const errorParagraphs = findElements(missingUrlEnv.appEl, (el) => el.tagName === 'P');
    assert.equal(errorParagraphs.length, 1);
    assert.equal(errorParagraphs[0].textContent, 'Spotify Playlist URL needed for this operation');
  } finally {
    missingUrlEnv.restore();
  }
});
