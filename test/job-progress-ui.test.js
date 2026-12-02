const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

function createElement(tagName) {
  const listeners = new Map();
  return {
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
  spotifyUrl = 'https://open.spotify.com/playlist/123',
  youtubeUrl = '',
  fetchImpl,
  storage = createMemoryStorage(),
  sessionStorage = createMemoryStorage(),
} = {}) {
  const appEl = createElement('div');
  const spotifyInput = createElement('input');
  spotifyInput.value = spotifyUrl;
  const youtubeInput = createElement('input');
  youtubeInput.value = youtubeUrl;

  let reloadCount = 0;
  const timers = new Map();
  let nextTimerId = 1;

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
      origin: 'https://regi-lpf-s2y.vercel.app',
      hostname: 'regi-lpf-s2y.vercel.app',
      reload() {
        reloadCount += 1;
      },
    },
    localStorage: storage,
    sessionStorage,
    addEventListener() { },
    removeEventListener() { },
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
  globalThis.localStorage = storage;
  globalThis.sessionStorage = sessionStorage;
  globalThis.fetch = fetchImpl;
  globalThis.setInterval = (fn, ms) => {
    const id = nextTimerId++;
    timers.set(id, { fn, ms });
    return id;
  };
  globalThis.clearInterval = (id) => {
    timers.delete(id);
  };

  const indexPath = path.resolve(__dirname, '..', 'index.js');
  delete require.cache[indexPath];
  const exportsObj = require(indexPath);

  return {
    exportsObj,
    appEl,
    storage,
    sessionStorage,
    getReloadCount: () => reloadCount,
    getTimers: () => [...timers.values()],
    async runIntervals() {
      for (const { fn } of [...timers.values()]) {
        await fn();
      }
    },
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

test('startMigration handles 202, polls running progress, and renders completed failedTracks safely', async () => {
  const jobId = 'job-202-abc';
  let pollStep = 0;

  const env = setupEnvironment({
    fetchImpl: async (url, options) => {
      if (url.endsWith('/migrate/spotify-to-youtube')) {
        return {
          ok: true,
          status: 202,
          json: async () => ({ jobId, status: 'queued', totalTracks: 5 }),
        };
      }
      if (url.endsWith(`/jobs/${jobId}`)) {
        assert.equal(options.credentials, 'include');
        pollStep += 1;
        if (pollStep === 1) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              jobId,
              status: 'running',
              playlistName: 'Road Trip Mix',
              totalTracks: 5,
              insertedCount: 3,
              failedCount: 1,
              youtubePlaylistUrl: null,
              resumeAfter: null,
              failedTracks: [],
            }),
          };
        }
        return {
          ok: true,
          status: 200,
          json: async () => ({
            jobId,
            status: 'completed',
            playlistName: 'Road Trip Mix',
            totalTracks: 5,
            insertedCount: 4,
            failedCount: 1,
            youtubePlaylistUrl: 'https://www.youtube.com/playlist?list=PL_DONE',
            resumeAfter: null,
            failedTracks: [
              {
                position: 2,
                artist: 'Artist <script>alert(1)</script>',
                trackName: 'Missing Song',
                status: 'not_found',
                errorMessage: 'No YouTube match',
              },
            ],
          }),
        };
      }
      throw new Error(`Unexpected fetch: ${url}`);
    },
  });

  try {
    await env.exportsObj.startMigration();

    assert.equal(
      env.storage.getItem(env.exportsObj.ACTIVE_JOB_STORAGE_KEY),
      jobId
    );
    assert.equal(env.getTimers().length, 1);
    assert.equal(env.getTimers()[0].ms, 2500);

    const fillEl = findElements(env.appEl, (el) => el.className === 'progress-bar__fill')[0];
    assert.ok(fillEl);
    assert.equal(fillEl.style.width, '80%');

    const counterEl = findElements(env.appEl, (el) => el.className === 'progress-counter')[0];
    assert.equal(counterEl.textContent, '3 / 5 tracks migrated (1 failed)');

    await env.runIntervals();

    assert.equal(env.storage.getItem(env.exportsObj.ACTIVE_JOB_STORAGE_KEY), null);
    assert.equal(env.getTimers().length, 0);

    const links = findElements(env.appEl, (el) => el.tagName === 'A');
    assert.equal(links.length, 1);
    assert.equal(links[0].href, 'https://www.youtube.com/playlist?list=PL_DONE');

    const details = findElements(env.appEl, (el) => el.tagName === 'DETAILS');
    assert.equal(details.length, 1);
    const summary = findElements(details[0], (el) => el.tagName === 'SUMMARY')[0];
    assert.equal(summary.textContent, '1 track(s) skipped or failed');

    const items = findElements(details[0], (el) => el.tagName === 'LI');
    assert.equal(items.length, 1);
    assert.equal(
      items[0].textContent,
      'Artist <script>alert(1)</script> - Missing Song (not_found: No YouTube match)'
    );
  } finally {
    env.restore();
  }
});

test('startMigration handles 429 with jobId by saving and resuming existing job', async () => {
  const existingJobId = 'job-existing-429';
  const fetchedUrls = [];

  const env = setupEnvironment({
    fetchImpl: async (url) => {
      fetchedUrls.push(url);
      if (url.endsWith('/migrate/spotify-to-youtube')) {
        return {
          ok: false,
          status: 429,
          json: async () => ({
            error: 'An active migration is already running',
            jobId: existingJobId,
          }),
        };
      }
      if (url.endsWith(`/jobs/${existingJobId}`)) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            jobId: existingJobId,
            status: 'running',
            playlistName: 'Active Playlist',
            totalTracks: 10,
            insertedCount: 2,
            failedCount: 0,
          }),
        };
      }
      throw new Error(`Unexpected fetch: ${url}`);
    },
  });

  try {
    await env.exportsObj.startMigration();

    assert.equal(
      env.storage.getItem(env.exportsObj.ACTIVE_JOB_STORAGE_KEY),
      existingJobId
    );
    assert.ok(fetchedUrls.some((u) => u.endsWith(`/jobs/${existingJobId}`)));
    const counterEl = findElements(env.appEl, (el) => el.className === 'progress-counter')[0];
    assert.equal(counterEl.textContent, '2 / 10 tracks migrated');
  } finally {
    env.restore();
  }
});

test('paused_quota renders showQuotaPausedScreen with resumeAfter, partial link, Check Status Now, and retains jobId', async () => {
  const jobId = 'job-quota-1';
  const resumeAfter = '2026-12-03T08:00:00.000Z';
  let statusChecks = 0;

  const env = setupEnvironment({
    fetchImpl: async (url) => {
      if (url.endsWith(`/jobs/${jobId}`)) {
        statusChecks += 1;
        return {
          ok: true,
          status: 200,
          json: async () => ({
            jobId,
            status: statusChecks === 1 ? 'paused_quota' : 'running',
            playlistName: 'Huge Playlist',
            totalTracks: 200,
            insertedCount: 150,
            failedCount: 2,
            youtubePlaylistUrl: 'https://www.youtube.com/playlist?list=PL_PARTIAL',
            resumeAfter,
            failedTracks: [],
          }),
        };
      }
      throw new Error(`Unexpected fetch: ${url}`);
    },
  });

  try {
    env.exportsObj.saveActiveJobId(jobId);
    await env.exportsObj.startJobPolling(jobId);

    assert.equal(env.storage.getItem(env.exportsObj.ACTIVE_JOB_STORAGE_KEY), jobId);
    assert.equal(env.getTimers().length, 1);
    assert.equal(env.getTimers()[0].ms, 30000);

    const resumeEl = findElements(env.appEl, (el) => el.className === 'resume-after')[0];
    assert.ok(resumeEl);
    assert.match(resumeEl.textContent, /Resume after:/);
    assert.ok(resumeEl.textContent.includes(new Date(resumeAfter).toLocaleString()));

    const links = findElements(env.appEl, (el) => el.tagName === 'A');
    assert.equal(links.length, 1);
    assert.equal(links[0].href, 'https://www.youtube.com/playlist?list=PL_PARTIAL');

    const buttons = findElements(env.appEl, (el) => el.tagName === 'BUTTON');
    const checkNowBtn = buttons.find((b) => b.textContent === 'Check Status Now');
    assert.ok(checkNowBtn);

    checkNowBtn.click();
    await new Promise((resolve) => setImmediate(resolve));

    assert.equal(statusChecks, 2);
    assert.equal(env.getTimers()[0].ms, 2500);
    const counterEl = findElements(env.appEl, (el) => el.className === 'progress-counter')[0];
    assert.equal(counterEl.textContent, '150 / 200 tracks migrated (2 failed)');
  } finally {
    env.restore();
  }
});

test('404 on /jobs/:jobId clears localStorage, stops polling, and renders error screen', async () => {
  const jobId = 'missing-job-404';

  const env = setupEnvironment({
    fetchImpl: async (url) => {
      if (url.endsWith(`/jobs/${jobId}`)) {
        return {
          ok: false,
          status: 404,
          json: async () => ({ error: 'Job not found' }),
        };
      }
      throw new Error(`Unexpected fetch: ${url}`);
    },
  });

  try {
    env.exportsObj.saveActiveJobId(jobId);
    await env.exportsObj.startJobPolling(jobId);

    assert.equal(env.storage.getItem(env.exportsObj.ACTIVE_JOB_STORAGE_KEY), null);
    assert.equal(env.getTimers().length, 0);

    const errorParagraphs = findElements(env.appEl, (el) => el.tagName === 'P');
    assert.equal(errorParagraphs.length, 1);
    assert.equal(errorParagraphs[0].textContent, 'Migration job not found or expired.');

    const resetBtn = findElements(env.appEl, (el) => el.tagName === 'BUTTON')[0];
    resetBtn.click();
    assert.equal(env.getReloadCount(), 1);
  } finally {
    env.restore();
  }
});

test('startup automatically resumes active job from localStorage and failed status clears storage', async () => {
  const jobId = 'resume-job-999';
  const storage = createMemoryStorage({ s2y_active_job_id: jobId });

  const env = setupEnvironment({
    storage,
    fetchImpl: async (url) => {
      if (url.endsWith(`/jobs/${jobId}`)) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            jobId,
            status: 'failed',
            error: 'Playlist is private',
          }),
        };
      }
      throw new Error(`Unexpected fetch: ${url}`);
    },
  });

  try {
    await new Promise((resolve) => setImmediate(resolve));

    assert.equal(env.storage.getItem(env.exportsObj.ACTIVE_JOB_STORAGE_KEY), null);
    assert.equal(env.getTimers().length, 0);
    const errorParagraphs = findElements(env.appEl, (el) => el.tagName === 'P');
    assert.equal(errorParagraphs.length, 1);
    assert.equal(errorParagraphs[0].textContent, 'Playlist is private');
  } finally {
    env.restore();
  }
});

test('showQuotaPausedScreen Start New Migration clears active job and throwing localStorage is safe', () => {
  const env = setupEnvironment();
  try {
    env.exportsObj.saveActiveJobId('job-reset-1');
    env.exportsObj.showQuotaPausedScreen({
      jobId: 'job-reset-1',
      totalTracks: 50,
      insertedCount: 25,
      resumeAfter: '2026-12-03T08:00:00.000Z',
      youtubePlaylistUrl: 'javascript:alert(1)',
    });

    assert.equal(findElements(env.appEl, (el) => el.tagName === 'A').length, 0);
    const buttons = findElements(env.appEl, (el) => el.tagName === 'BUTTON');
    const resetBtn = buttons.find((b) => b.textContent === 'Start New Migration');
    assert.ok(resetBtn);
    resetBtn.click();

    assert.equal(env.storage.getItem(env.exportsObj.ACTIVE_JOB_STORAGE_KEY), null);
    assert.equal(env.getReloadCount(), 1);
  } finally {
    env.restore();
  }

  const throwingStorage = {
    getItem() {
      throw new Error('SecurityError');
    },
    setItem() {
      throw new Error('SecurityError');
    },
    removeItem() {
      throw new Error('SecurityError');
    },
  };
  const throwingEnv = setupEnvironment({ storage: throwingStorage });
  try {
    assert.doesNotThrow(() => {
      throwingEnv.exportsObj.saveActiveJobId('job-1');
      assert.equal(throwingEnv.exportsObj.getActiveJobId(), null);
      throwingEnv.exportsObj.clearActiveJobId();
    });
  } finally {
    throwingEnv.restore();
  }
});

test('startMigration and pollJobStatus send Bearer token from sessionStorage and clear it on 401', async () => {
  const jobId = 'job-bearer-ui-1';
  const sessionToken = 'tok_ui_789';
  const sessionStorage = createMemoryStorage({ s2y_auth_session_token: sessionToken });
  let pollCount = 0;

  const env = setupEnvironment({
    sessionStorage,
    fetchImpl: async (url, options = {}) => {
      if (url.endsWith('/migrate/spotify-to-youtube')) {
        assert.equal(options.credentials, 'include');
        assert.equal(options.headers.Authorization, `Bearer ${sessionToken}`);
        return {
          ok: true,
          status: 202,
          json: async () => ({ jobId, status: 'queued', totalTracks: 1 }),
        };
      }
      if (url.endsWith(`/jobs/${jobId}`)) {
        assert.equal(options.credentials, 'include');
        assert.equal(options.headers.Authorization, `Bearer ${sessionToken}`);
        pollCount += 1;
        if (pollCount === 1) {
          return {
            ok: true,
            status: 200,
            json: async () => ({ jobId, status: 'running', totalTracks: 1, insertedCount: 0, failedCount: 0 }),
          };
        }
        return {
          ok: false,
          status: 401,
          json: async () => ({ error: 'Session expired' }),
        };
      }
      throw new Error(`Unexpected fetch: ${url}`);
    },
  });

  try {
    await env.exportsObj.startMigration();
    assert.equal(env.sessionStorage.getItem(env.exportsObj.AUTH_TOKEN_STORAGE_KEY), sessionToken);

    await env.runIntervals();
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(env.sessionStorage.getItem(env.exportsObj.AUTH_TOKEN_STORAGE_KEY), null);
    assert.equal(env.storage.getItem(env.exportsObj.ACTIVE_JOB_STORAGE_KEY), null);
  } finally {
    env.restore();
  }
});

test('pollJobStatus backs off to 10000ms and shows .poll-warning after 3 consecutive errors, then recovers on 200', async () => {
  const jobId = 'job-poll-resilience-1';
  let pollStep = 0;

  const env = setupEnvironment({
    fetchImpl: async (url) => {
      if (url.endsWith('/migrate/spotify-to-youtube')) {
        return {
          ok: true,
          status: 202,
          json: async () => ({ jobId, status: 'queued', totalTracks: 10 }),
        };
      }
      if (url.endsWith(`/jobs/${jobId}`)) {
        pollStep += 1;
        if (pollStep === 1) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              jobId,
              status: 'running',
              totalTracks: 10,
              insertedCount: 2,
              failedCount: 0,
            }),
          };
        }
        if (pollStep === 2) {
          return { ok: false, status: 503, json: async () => ({ error: 'Service Unavailable' }) };
        }
        if (pollStep === 3) {
          throw new Error('Network error');
        }
        if (pollStep === 4) {
          return { ok: false, status: 502, json: async () => ({ error: 'Bad Gateway' }) };
        }
        if (pollStep === 5) {
          return { ok: false, status: 503, json: async () => ({ error: 'Still down' }) };
        }
        if (pollStep === 6) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              jobId,
              status: 'running',
              totalTracks: 10,
              insertedCount: 6,
              failedCount: 0,
            }),
          };
        }
        return { ok: false, status: 503, json: async () => ({ error: 'Transient' }) };
      }
      throw new Error(`Unexpected fetch: ${url}`);
    },
  });

  try {
    await env.exportsObj.startMigration();
    assert.equal(env.getTimers()[0].ms, 2500);
    assert.equal(env.storage.getItem(env.exportsObj.ACTIVE_JOB_STORAGE_KEY), jobId);

    // Failure 1 (503) & Failure 2 (network error) -> below threshold
    await env.runIntervals();
    await env.runIntervals();
    assert.equal(findElements(env.appEl, (el) => el.className === 'poll-warning').length, 0);
    assert.equal(env.getTimers()[0].ms, 2500);
    assert.equal(env.storage.getItem(env.exportsObj.ACTIVE_JOB_STORAGE_KEY), jobId);

    // Failure 3 (502) -> shows warning & backs off to 10000ms without clearing active job
    await env.runIntervals();
    let warnings = findElements(env.appEl, (el) => el.className === 'poll-warning');
    assert.equal(warnings.length, 1);
    assert.equal(warnings[0].textContent, 'Connection issue while checking status — retrying...');
    assert.equal(env.getTimers()[0].ms, 10000);
    assert.equal(env.storage.getItem(env.exportsObj.ACTIVE_JOB_STORAGE_KEY), jobId);

    // Failure 4 -> updates existing warning without duplicating
    await env.runIntervals();
    warnings = findElements(env.appEl, (el) => el.className === 'poll-warning');
    assert.equal(warnings.length, 1);
    assert.equal(env.getTimers()[0].ms, 10000);

    // Recovery on 200 -> clears warning, resets error counter, restores 2500ms interval
    await env.runIntervals();
    assert.equal(findElements(env.appEl, (el) => el.className === 'poll-warning').length, 0);
    assert.equal(env.getTimers()[0].ms, 2500);
    const counterEl = findElements(env.appEl, (el) => el.className === 'progress-counter')[0];
    assert.equal(counterEl.textContent, '6 / 10 tracks migrated');

    // Single subsequent 503 should not immediately trigger warning again
    await env.runIntervals();
    assert.equal(findElements(env.appEl, (el) => el.className === 'poll-warning').length, 0);
    assert.equal(env.getTimers()[0].ms, 2500);
  } finally {
    env.restore();
  }
});
