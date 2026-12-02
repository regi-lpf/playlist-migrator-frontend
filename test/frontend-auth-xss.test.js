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
    disabled: false,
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

function createMemoryStorage(initial = {}) {
  const store = new Map(Object.entries(initial));
  return {
    getItem(key) {
      return store.has(key) ? store.get(key) : null;
    },
    setItem(key, val) {
      store.set(key, String(val));
    },
    removeItem(key) {
      store.delete(key);
    },
    dump() {
      return Object.fromEntries(store.entries());
    },
  };
}

function setupEnvironment({
  origin = 'https://regi-lpf-s2y.vercel.app',
  hostname = 'regi-lpf-s2y.vercel.app',
  spotifyUrl = 'https://open.spotify.com/playlist/123',
  youtubeUrl = '',
  fetchImpl,
  openImpl,
  localStorage = createMemoryStorage(),
  sessionStorage = createMemoryStorage(),
} = {}) {
  const appEl = createElement('div');
  const spotifyInput = createElement('input');
  spotifyInput.value = spotifyUrl;
  const youtubeInput = createElement('input');
  youtubeInput.value = youtubeUrl;
  const migrateBtn = createElement('button');
  migrateBtn.textContent = 'Migrate';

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
      if (id === 'migrateBtn') return migrateBtn;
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
    localStorage,
    sessionStorage,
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
    localStorage: globalThis.localStorage,
    sessionStorage: globalThis.sessionStorage,
    fetch: globalThis.fetch,
    setInterval: globalThis.setInterval,
    clearInterval: globalThis.clearInterval,
    S2Y: globalThis.S2Y,
  };

  globalThis.window = mockWindow;
  globalThis.document = mockDocument;
  globalThis.location = mockWindow.location;
  globalThis.localStorage = localStorage;
  globalThis.sessionStorage = sessionStorage;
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
    spotifyInput,
    youtubeInput,
    migrateBtn,
    mockWindow,
    localStorage,
    sessionStorage,
    getReloadCount: () => reloadCount,
    runIntervals: () => {
      for (const fn of [...timers.values()]) {
        fn();
      }
    },
    getActiveTimerCount: () => timers.size,
    getClearedTimerIds: () => clearedTimerIds,
    restore() {
      exportsObj.stopJobPolling();
      globalThis.window = originals.window;
      globalThis.document = originals.document;
      globalThis.location = originals.location;
      globalThis.localStorage = originals.localStorage;
      globalThis.sessionStorage = originals.sessionStorage;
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
      resolveApiBaseUrl({ hostname: 'regi-lpf-s2y.vercel.app' }, 'https://api.example.com/'),
      'https://api.example.com'
    );
    assert.equal(resolveApiBaseUrl({ hostname: 'regi-lpf-s2y.vercel.app' }, ''), '');
    assert.equal(resolveApiBaseUrl({ hostname: 'localhost' }, undefined), 'http://localhost:3000');
    assert.equal(resolveApiBaseUrl({ hostname: '127.0.0.1' }, undefined), 'http://localhost:3000');
    assert.equal(
      resolveApiBaseUrl({ hostname: 'regi-lpf-s2y.vercel.app' }, undefined),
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

test('postMessage with code exchanges handoff code, saves sessionStorage token, and sends Bearer header on migrate and poll', async () => {
  const fetchCalls = [];
  const popupWindow = { closed: false };
  const handoffCode = 'a'.repeat(64);
  const sessionToken = 'tok_session_123';
  const jobId = 'job-bearer-1';

  const env = setupEnvironment({
    fetchImpl: async (url, options = {}) => {
      fetchCalls.push({ url, options });
      if (url.endsWith('/check-auth')) {
        return { ok: false, status: 401 };
      }
      if (url.endsWith('/auth/exchange')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ sessionToken }),
        };
      }
      if (url.endsWith('/migrate/spotify-to-youtube')) {
        return {
          ok: true,
          status: 202,
          json: async () => ({ jobId, status: 'queued', totalTracks: 2 }),
        };
      }
      if (url.endsWith(`/jobs/${jobId}`)) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            jobId,
            status: 'completed',
            youtubePlaylistUrl: 'https://www.youtube.com/playlist?list=PL_BEARER',
          }),
        };
      }
      throw new Error(`Unexpected fetch: ${url}`);
    },
    openImpl: () => popupWindow,
  });

  try {
    await env.exportsObj.loginWithYouTube();

    env.mockWindow.dispatchMessage({
      origin: 'https://regi-lpf-s2y.vercel.app',
      data: { type: 'youtube-auth-success', code: handoffCode },
    });

    await new Promise((resolve) => setImmediate(resolve));
    await new Promise((resolve) => setImmediate(resolve));

    assert.equal(
      env.sessionStorage.getItem(env.exportsObj.AUTH_TOKEN_STORAGE_KEY),
      sessionToken
    );

    const exchangeCall = fetchCalls.find((c) => c.url.endsWith('/auth/exchange'));
    assert.ok(exchangeCall);
    assert.equal(exchangeCall.options.method, 'POST');
    assert.equal(exchangeCall.options.credentials, 'include');
    assert.deepEqual(JSON.parse(exchangeCall.options.body), { code: handoffCode });

    const migrateCall = fetchCalls.find((c) => c.url.endsWith('/migrate/spotify-to-youtube'));
    assert.ok(migrateCall);
    assert.equal(migrateCall.options.credentials, 'include');
    assert.equal(migrateCall.options.headers.Authorization, `Bearer ${sessionToken}`);

    const pollCall = fetchCalls.find((c) => c.url.endsWith(`/jobs/${jobId}`));
    assert.ok(pollCall);
    assert.equal(pollCall.options.credentials, 'include');
    assert.equal(pollCall.options.headers.Authorization, `Bearer ${sessionToken}`);
  } finally {
    env.restore();
  }
});

test('COOP fallback consumes localStorage s2y_oauth_handoff when popup closes without postMessage and migrates with Bearer header', async () => {
  const fetchCalls = [];
  const popupWindow = { closed: false };
  const handoffCode = 'b'.repeat(64);
  const sessionToken = 'tok_coop_456';

  const env = setupEnvironment({
    localStorage: createMemoryStorage({
      s2y_oauth_handoff: JSON.stringify({ code: 'stale_code', ts: Date.now() }),
    }),
    fetchImpl: async (url, options = {}) => {
      fetchCalls.push({ url, options });
      if (url.endsWith('/check-auth')) {
        return { ok: false, status: 401 };
      }
      if (url.endsWith('/auth/exchange')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ sessionToken }),
        };
      }
      if (url.endsWith('/migrate/spotify-to-youtube')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ youtubePlaylistUrl: 'https://www.youtube.com/playlist?list=PL_COOP' }),
        };
      }
      throw new Error(`Unexpected fetch: ${url}`);
    },
    openImpl: () => popupWindow,
  });

  try {
    await env.exportsObj.loginWithYouTube();

    // Stale handoff code must have been cleared before opening the popup
    assert.equal(env.localStorage.getItem(env.exportsObj.OAUTH_HANDOFF_STORAGE_KEY), null);

    // Simulate popup writing COOP fallback to localStorage and closing with window.opener === null
    env.localStorage.setItem(
      env.exportsObj.OAUTH_HANDOFF_STORAGE_KEY,
      JSON.stringify({ code: handoffCode, ts: Date.now() })
    );
    popupWindow.closed = true;
    env.runIntervals();

    await new Promise((resolve) => setImmediate(resolve));
    await new Promise((resolve) => setImmediate(resolve));

    assert.equal(env.localStorage.getItem(env.exportsObj.OAUTH_HANDOFF_STORAGE_KEY), null);
    assert.equal(
      env.sessionStorage.getItem(env.exportsObj.AUTH_TOKEN_STORAGE_KEY),
      sessionToken
    );

    const exchangeCall = fetchCalls.find((c) => c.url.endsWith('/auth/exchange'));
    assert.ok(exchangeCall);
    assert.deepEqual(JSON.parse(exchangeCall.options.body), { code: handoffCode });

    const migrateCall = fetchCalls.find((c) => c.url.endsWith('/migrate/spotify-to-youtube'));
    assert.ok(migrateCall);
    assert.equal(migrateCall.options.headers.Authorization, `Bearer ${sessionToken}`);
  } finally {
    env.restore();
  }
});

test('401 on /check-auth or /migrate/spotify-to-youtube clears stale sessionStorage token', async () => {
  const popupWindow = { closed: false };
  const checkAuthEnv = setupEnvironment({
    sessionStorage: createMemoryStorage({ s2y_auth_session_token: 'stale-check-auth-token' }),
    fetchImpl: async (url, options = {}) => {
      if (url.endsWith('/check-auth')) {
        assert.equal(options.headers.Authorization, 'Bearer stale-check-auth-token');
        return { ok: false, status: 401 };
      }
      throw new Error(`Unexpected fetch: ${url}`);
    },
    openImpl: () => popupWindow,
  });

  try {
    await checkAuthEnv.exportsObj.loginWithYouTube();
    assert.equal(
      checkAuthEnv.sessionStorage.getItem(checkAuthEnv.exportsObj.AUTH_TOKEN_STORAGE_KEY),
      null
    );
    // Clean up popup listeners/channel opened during loginWithYouTube
    checkAuthEnv.mockWindow.dispatchMessage({
      origin: 'https://regi-lpf-s2y.vercel.app',
      data: { type: 'youtube-auth-success' },
    });
    await new Promise((resolve) => setImmediate(resolve));
  } finally {
    checkAuthEnv.restore();
  }

  const migrateEnv = setupEnvironment({
    sessionStorage: createMemoryStorage({ s2y_auth_session_token: 'stale-migrate-token' }),
    fetchImpl: async (url, options = {}) => {
      if (url.endsWith('/migrate/spotify-to-youtube')) {
        assert.equal(options.headers.Authorization, 'Bearer stale-migrate-token');
        return {
          ok: false,
          status: 401,
          json: async () => ({ error: 'Not authenticated' }),
        };
      }
      throw new Error(`Unexpected fetch: ${url}`);
    },
  });

  try {
    await assert.rejects(() => migrateEnv.exportsObj.startMigration(), /Not authenticated/);
    assert.equal(
      migrateEnv.sessionStorage.getItem(migrateEnv.exportsObj.AUTH_TOKEN_STORAGE_KEY),
      null
    );
  } finally {
    migrateEnv.restore();
  }
});

test('youtube-auth-success.html extracts #code, scrubs URL, writes localStorage fallback, and posts code', () => {
  const html = fs.readFileSync(
    path.resolve(__dirname, '..', 'youtube-auth-success.html'),
    'utf8'
  );
  const scriptMatch = html.match(/<script>([\s\S]*?)<\/script>/);
  assert.ok(scriptMatch);

  const code = 'c'.repeat(64);
  const replaceStateCalls = [];
  const postMessageCalls = [];
  const channelMessages = [];
  let channelClosed = false;
  let closeCalled = false;
  const localStorage = createMemoryStorage();

  const mockWindow = {
    location: {
      origin: 'https://regi-lpf-s2y.vercel.app',
      pathname: '/youtube-auth-success.html',
      hash: `#code=${code}`,
      search: '',
    },
    history: {
      replaceState(state, title, url) {
        replaceStateCalls.push({ state, title, url });
      },
    },
    opener: {
      closed: false,
      postMessage(payload, targetOrigin) {
        postMessageCalls.push({ payload, targetOrigin });
      },
    },
    close() {
      closeCalled = true;
    },
  };

  class MockBroadcastChannel {
    constructor(name) {
      this.name = name;
    }
    postMessage(msg) {
      channelMessages.push({ channel: this.name, msg });
    }
    close() {
      channelClosed = true;
    }
  }

  const context = {
    window: mockWindow,
    localStorage,
    URLSearchParams,
    BroadcastChannel: MockBroadcastChannel,
    Date,
    JSON,
  };
  vm.createContext(context);
  vm.runInContext(scriptMatch[1], context);

  assert.deepEqual(JSON.parse(JSON.stringify(replaceStateCalls)), [
    { state: null, title: '', url: '/youtube-auth-success.html' },
  ]);

  const stored = JSON.parse(localStorage.getItem('s2y_oauth_handoff'));
  assert.equal(stored.code, code);
  assert.equal(typeof stored.ts, 'number');

  assert.deepEqual(JSON.parse(JSON.stringify(channelMessages)), [
    { channel: 's2y_auth', msg: { type: 'youtube-auth-success', code } },
  ]);
  assert.equal(channelClosed, true);

  assert.deepEqual(JSON.parse(JSON.stringify(postMessageCalls)), [
    {
      payload: { type: 'youtube-auth-success', code },
      targetOrigin: 'https://regi-lpf-s2y.vercel.app',
    },
  ]);
  assert.equal(closeCalled, true);
});

test('validateMigrationInputs and loginWithYouTube reject invalid URLs before /check-auth or window.open while preserving inputs', async () => {
  const fetchCalls = [];
  let openCalled = false;

  const env = setupEnvironment({
    spotifyUrl: 'https://open.spotify.com/track/not-a-playlist',
    youtubeUrl: '',
    fetchImpl: async (url) => {
      fetchCalls.push(url);
      if (url.endsWith('/check-auth')) {
        return { ok: true, status: 200 };
      }
      if (url.endsWith('/migrate/spotify-to-youtube')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ youtubePlaylistUrl: 'https://www.youtube.com/playlist?list=PL_VALID' }),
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
    const { validateMigrationInputs, loginWithYouTube } = env.exportsObj;

    assert.equal(validateMigrationInputs('', ''), 'Spotify Playlist URL needed for this operation');
    assert.equal(validateMigrationInputs('   ', ''), 'Spotify Playlist URL needed for this operation');
    assert.equal(
      validateMigrationInputs('https://open.spotify.com/track/123', ''),
      'Please enter a valid Spotify playlist URL.'
    );
    assert.equal(
      validateMigrationInputs('https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M', 'https://youtube.com/watch?v=123'),
      'Please enter a valid YouTube playlist URL.'
    );
    assert.equal(
      validateMigrationInputs(
        'https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M',
        'https://www.youtube.com/playlist?list=PL123_abc-XYZ'
      ),
      null
    );

    env.appEl.replaceChildren(env.spotifyInput, env.youtubeInput, env.migrateBtn);

    // Invalid Spotify URL
    await loginWithYouTube();
    assert.equal(fetchCalls.length, 0);
    assert.equal(openCalled, false);
    assert.equal(env.appEl.children.includes(env.spotifyInput), true);
    assert.equal(env.appEl.children.includes(env.youtubeInput), true);

    let formErrors = findElements(env.appEl, (el) => el.className === 'form-error');
    assert.equal(formErrors.length, 1);
    assert.equal(formErrors[0].textContent, 'Please enter a valid Spotify playlist URL.');

    // Fix Spotify URL, set invalid YouTube URL -> updates existing .form-error without duplicating
    env.spotifyInput.value = 'https://open.spotify.com/playlist/abc123';
    env.youtubeInput.value = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';
    await loginWithYouTube();
    assert.equal(fetchCalls.length, 0);
    assert.equal(openCalled, false);
    assert.equal(env.appEl.children.includes(env.spotifyInput), true);
    assert.equal(env.appEl.children.includes(env.youtubeInput), true);

    formErrors = findElements(env.appEl, (el) => el.className === 'form-error');
    assert.equal(formErrors.length, 1);
    assert.equal(formErrors[0].textContent, 'Please enter a valid YouTube playlist URL.');

    // Fix YouTube URL -> clears error and proceeds
    env.youtubeInput.value = 'https://www.youtube.com/playlist?list=PL_TARGET';
    await loginWithYouTube();
    assert.equal(fetchCalls.length, 2);
  } finally {
    env.restore();
  }
});

test('popup closed manually without postMessage and /check-auth 401 shows inline cancellation error without calling /migrate', async () => {
  const fetchCalls = [];
  const popupWindow = { closed: false };

  const env = setupEnvironment({
    fetchImpl: async (url) => {
      fetchCalls.push(url);
      if (url.endsWith('/check-auth')) {
        return { ok: false, status: 401 };
      }
      throw new Error(`Unexpected fetch: ${url}`);
    },
    openImpl: () => popupWindow,
  });

  try {
    env.appEl.replaceChildren(env.spotifyInput, env.youtubeInput, env.migrateBtn);

    await env.exportsObj.loginWithYouTube();
    assert.equal(env.migrateBtn.disabled, true);

    popupWindow.closed = true;
    env.runIntervals();
    await new Promise((resolve) => setImmediate(resolve));
    await new Promise((resolve) => setImmediate(resolve));

    const checkAuthCalls = fetchCalls.filter((u) => u.endsWith('/check-auth'));
    const migrateCalls = fetchCalls.filter((u) => u.endsWith('/migrate/spotify-to-youtube'));
    assert.equal(checkAuthCalls.length, 2);
    assert.equal(migrateCalls.length, 0);

    const formErrors = findElements(env.appEl, (el) => el.className === 'form-error');
    assert.equal(formErrors.length, 1);
    assert.equal(formErrors[0].textContent, 'YouTube sign-in was cancelled or did not complete.');
    assert.equal(env.appEl.children.includes(env.spotifyInput), true);
    assert.equal(env.appEl.children.includes(env.youtubeInput), true);
    assert.equal(env.migrateBtn.disabled, false);
  } finally {
    env.restore();
  }
});

test('loginWithYouTube re-entrancy guard ignores double-clicks while /check-auth or popup is active', async () => {
  let checkAuthCount = 0;
  let openCount = 0;
  let migrateCount = 0;
  let resolveCheckAuth;
  const popupWindow = { closed: false };

  const env = setupEnvironment({
    fetchImpl: async (url) => {
      if (url.endsWith('/check-auth')) {
        checkAuthCount += 1;
        return new Promise((resolve) => {
          resolveCheckAuth = resolve;
        });
      }
      if (url.endsWith('/migrate/spotify-to-youtube')) {
        migrateCount += 1;
        return {
          ok: true,
          status: 200,
          json: async () => ({ youtubePlaylistUrl: 'https://www.youtube.com/playlist?list=PL_SINGLE' }),
        };
      }
      throw new Error(`Unexpected fetch: ${url}`);
    },
    openImpl: () => {
      openCount += 1;
      return popupWindow;
    },
  });

  try {
    const firstCall = env.exportsObj.loginWithYouTube();
    assert.equal(env.migrateBtn.disabled, true);

    // Second click while /check-auth is still pending
    await env.exportsObj.loginWithYouTube();
    assert.equal(checkAuthCount, 1);

    resolveCheckAuth({ ok: false, status: 401 });
    await firstCall;

    assert.equal(openCount, 1);
    assert.equal(env.migrateBtn.disabled, true);

    // Third click while popup is open
    await env.exportsObj.loginWithYouTube();
    assert.equal(checkAuthCount, 1);
    assert.equal(openCount, 1);

    // Complete auth via postMessage
    env.mockWindow.dispatchMessage({
      origin: 'https://regi-lpf-s2y.vercel.app',
      data: { type: 'youtube-auth-success' },
    });
    await new Promise((resolve) => setImmediate(resolve));
    await new Promise((resolve) => setImmediate(resolve));

    assert.equal(migrateCount, 1);
    assert.equal(env.migrateBtn.disabled, false);
  } finally {
    env.restore();
  }
});

test('index.html places script outside #app with no inline onclick and startup binds migrateBtn click', () => {
  const html = fs.readFileSync(path.resolve(__dirname, '..', 'index.html'), 'utf8');

  assert.equal(/onclick\s*=/i.test(html), false);
  assert.match(html, /<button[^>]*\bid="migrateBtn"[^>]*>/i);
  assert.match(html, /<button[^>]*\btype="button"[^>]*>/i);
  assert.match(html, /<p\s+class="form-hint">\s*Public playlists\s*·\s*up to 100 tracks\s*<\/p>/i);

  const scriptTag = '<script src="./index.js"></script>';
  const scriptIdx = html.indexOf(scriptTag);
  const lastDivCloseIdx = html.lastIndexOf('</div>');
  const bodyCloseIdx = html.indexOf('</body>');

  assert.notEqual(scriptIdx, -1);
  assert.notEqual(lastDivCloseIdx, -1);
  assert.notEqual(bodyCloseIdx, -1);
  assert.ok(html.indexOf('class="form-hint"') < lastDivCloseIdx, '.form-hint must appear inside #app before closing divs');
  assert.ok(scriptIdx > lastDivCloseIdx, 'script tag must appear outside #app and wrapper divs');
  assert.ok(scriptIdx < bodyCloseIdx, 'script tag must appear before </body>');

  const env = setupEnvironment({ spotifyUrl: '' });
  try {
    env.appEl.replaceChildren(env.spotifyInput, env.youtubeInput, env.migrateBtn);
    env.migrateBtn.click();

    const formErrors = findElements(env.appEl, (el) => el.className === 'form-error');
    assert.equal(formErrors.length, 1);
    assert.equal(formErrors[0].textContent, 'Spotify Playlist URL needed for this operation');
  } finally {
    env.restore();
  }
});

test('mousemove listener computes skewItemElement.getBoundingClientRect() dynamically on each event', () => {
  const cssVars = new Map();
  let mousemoveHandler = null;
  let rectCallCount = 0;
  let currentRect = { left: 0, top: 0, width: 100, height: 100 };

  const skewContainer = {
    style: {
      setProperty(name, value) {
        cssVars.set(name, value);
      },
    },
    addEventListener(type, handler) {
      if (type === 'mousemove') {
        mousemoveHandler = handler;
      }
    },
  };

  const skewItemElement = {
    getBoundingClientRect() {
      rectCallCount += 1;
      return currentRect;
    },
  };

  const originals = {
    window: globalThis.window,
    document: globalThis.document,
    location: globalThis.location,
    S2Y: globalThis.S2Y,
  };

  globalThis.window = {
    location: { origin: 'https://regi-lpf-s2y.vercel.app', hostname: 'regi-lpf-s2y.vercel.app' },
    addEventListener() {},
    removeEventListener() {},
  };
  globalThis.location = globalThis.window.location;
  globalThis.document = {
    getElementById() {
      return null;
    },
    querySelector(selector) {
      if (selector === '.skew') return skewContainer;
      if (selector === '.skew__item') return skewItemElement;
      return null;
    },
  };

  const indexPath = path.resolve(__dirname, '..', 'index.js');
  delete require.cache[indexPath];
  const exportsObj = require(indexPath);

  try {
    assert.equal(rectCallCount, 0);
    assert.equal(typeof mousemoveHandler, 'function');

    mousemoveHandler({ clientX: 150, clientY: 150 });
    assert.equal(rectCallCount, 1);
    assert.equal(cssVars.get('--x-translate'), String((150 - 50) * 0.00000075));
    assert.equal(cssVars.get('--y-translate'), String((150 - 50) * 0.0000015));

    // Simulate layout/viewport resize changing element bounds
    currentRect = { left: 100, top: 100, width: 200, height: 200 };
    mousemoveHandler({ clientX: 300, clientY: 300 });
    assert.equal(rectCallCount, 2);
    assert.equal(cssVars.get('--x-translate'), String((300 - 200) * 0.00000075));
    assert.equal(cssVars.get('--y-translate'), String((300 - 200) * 0.0000015));
  } finally {
    exportsObj.stopJobPolling();
    globalThis.window = originals.window;
    globalThis.document = originals.document;
    globalThis.location = originals.location;
    globalThis.S2Y = originals.S2Y;
    delete require.cache[indexPath];
  }
});
