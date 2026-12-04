const ACTIVE_JOB_STORAGE_KEY = 's2y_active_job_id';
const AUTH_TOKEN_STORAGE_KEY = 's2y_auth_session_token';
const OAUTH_HANDOFF_STORAGE_KEY = 's2y_oauth_handoff';
const ACTIVE_POLL_INTERVAL_MS = 2500;
const QUOTA_POLL_INTERVAL_MS = 30000;
const ERROR_BACKOFF_POLL_INTERVAL_MS = 10000;
const POLL_ERROR_THRESHOLD = 3;

let activePollTimerId = null;
let activePollIntervalMs = null;
let activePollJobId = null;
let pollGeneration = 0;
let isPollingRequestInFlight = false;
let consecutivePollErrors = 0;
let isAuthFlowInFlight = false;

function getStorage() {
  try {
    if (typeof localStorage !== 'undefined' && localStorage) {
      return localStorage;
    }
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    return null;
  }
  return null;
}

function saveActiveJobId(jobId) {
  if (!jobId) {
    return;
  }
  try {
    const storage = getStorage();
    storage?.setItem(ACTIVE_JOB_STORAGE_KEY, String(jobId));
  } catch {
    // Ignore storage quota or security errors
  }
}

function getActiveJobId() {
  try {
    const storage = getStorage();
    return storage?.getItem(ACTIVE_JOB_STORAGE_KEY) || null;
  } catch {
    return null;
  }
}

function clearActiveJobId() {
  try {
    const storage = getStorage();
    storage?.removeItem(ACTIVE_JOB_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}

function getSessionStorage() {
  try {
    if (typeof sessionStorage !== 'undefined' && sessionStorage) {
      return sessionStorage;
    }
    if (typeof window !== 'undefined' && window.sessionStorage) {
      return window.sessionStorage;
    }
  } catch {
    return null;
  }
  return null;
}

function saveAuthToken(token) {
  if (!token) {
    return;
  }
  try {
    const storage = getSessionStorage();
    storage?.setItem(AUTH_TOKEN_STORAGE_KEY, String(token));
  } catch {
    // Ignore storage quota or security errors
  }
}

function getAuthToken() {
  try {
    const storage = getSessionStorage();
    return storage?.getItem(AUTH_TOKEN_STORAGE_KEY) || null;
  } catch {
    return null;
  }
}

function clearAuthToken() {
  try {
    const storage = getSessionStorage();
    storage?.removeItem(AUTH_TOKEN_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}

function clearStoredHandoffCode() {
  try {
    const storage = getStorage();
    storage?.removeItem(OAUTH_HANDOFF_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}

function consumeStoredHandoffCode(maxAgeMs = 60000) {
  try {
    const storage = getStorage();
    const raw = storage?.getItem(OAUTH_HANDOFF_STORAGE_KEY);
    storage?.removeItem(OAUTH_HANDOFF_STORAGE_KEY);
    if (!raw) {
      return null;
    }
    const parsed = JSON.parse(raw);
    if (
      parsed &&
      typeof parsed.code === 'string' &&
      parsed.code &&
      typeof parsed.ts === 'number' &&
      Number.isFinite(parsed.ts) &&
      Date.now() - parsed.ts < maxAgeMs
    ) {
      return parsed.code;
    }
    return null;
  } catch {
    return null;
  }
}

function buildAuthHeaders(extraHeaders = {}) {
  const headers = { ...extraHeaders };
  const token = getAuthToken();
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

async function exchangeAuthCode(code) {
  if (!code) {
    return null;
  }

  const res = await fetch(`${resolveApiBaseUrl()}/auth/exchange`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code }),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || 'Failed to complete authentication exchange');
  }

  if (data.sessionToken) {
    saveAuthToken(data.sessionToken);
  }
  clearStoredHandoffCode();

  return data.sessionToken || null;
}

function resolveApiBaseUrl(
  loc = typeof window !== 'undefined' ? window.location : undefined,
  override = typeof window !== 'undefined' ? window.S2Y_API_BASE_URL : undefined
) {
  if (typeof override === 'string') {
    return override.replace(/\/$/, '');
  }
  if (loc?.hostname === 'localhost' || loc?.hostname === '127.0.0.1') {
    return 'http://localhost:3000';
  }
  return 'https://playlist-migrator-backend.onrender.com';
}

if (typeof document !== 'undefined' && typeof window !== 'undefined') {
  const skewItemContainer = document.querySelector(".skew");
  const skewItemElement = document.querySelector(".skew__item");
  if (skewItemContainer && skewItemElement) {
    skewItemContainer.addEventListener("mousemove", function (e) {
      const skewItem = skewItemElement.getBoundingClientRect();
      const imageCenterX = skewItem.left + skewItem.width / 2;
      const imageCenterY = skewItem.top + skewItem.height / 2;
      const clientX = e.clientX;
      const clientY = e.clientY;
      const xCalc = (clientX - imageCenterX) * 0.00000075;
      const yCalc = (clientY - imageCenterY) * 0.0000015;
      skewItemContainer.style.setProperty("--x-translate", `${xCalc}`);
      skewItemContainer.style.setProperty("--y-translate", `${yCalc}`);
    });
  }
}

function validateMigrationInputs(spotifyUrl, youtubeUrl) {
  if (typeof spotifyUrl !== 'string' || !spotifyUrl.trim()) {
    return 'Spotify Playlist URL needed for this operation';
  }
  if (!/playlist\/([a-zA-Z0-9]+)/.test(spotifyUrl)) {
    return 'Please enter a valid Spotify playlist URL.';
  }
  if (
    typeof youtubeUrl === 'string' &&
    youtubeUrl.trim() &&
    !/list=([a-zA-Z0-9_-]+)/.test(youtubeUrl)
  ) {
    return 'Please enter a valid YouTube playlist URL.';
  }
  return null;
}

function getAppChildren(app) {
  return Array.isArray(app.children) ? app.children : Array.from(app.children || []);
}

function getAppElement() {
  if (typeof document === 'undefined' || typeof document.getElementById !== 'function') {
    return null;
  }
  return document.getElementById('app');
}

function upsertAppParagraph(className, message) {
  const app = getAppElement();
  if (!app) {
    return;
  }
  const children = getAppChildren(app);
  let el = children.find((child) => child.className === className);
  if (!el) {
    el = document.createElement('p');
    el.className = className;
    app.appendChild(el);
  }
  el.textContent = message || '';
}

function removeAppElementsByClass(className) {
  const app = getAppElement();
  if (!app) {
    return;
  }
  const matches = getAppChildren(app).filter((child) => child.className === className);
  if (matches.length === 0) {
    return;
  }
  for (const el of matches) {
    if (typeof el.remove === 'function') {
      el.remove();
    } else if (typeof app.removeChild === 'function') {
      app.removeChild(el);
    } else if (typeof app.replaceChildren === 'function') {
      const remaining = getAppChildren(app).filter((child) => child.className !== className);
      app.replaceChildren(...remaining);
      break;
    }
  }
}

function showFormError(message) {
  upsertAppParagraph('form-error', message);
}

function clearFormError() {
  removeAppElementsByClass('form-error');
}

function setMigrateButtonDisabled(disabled) {
  if (typeof document === 'undefined' || typeof document.getElementById !== 'function') {
    return;
  }
  const button = document.getElementById('migrateBtn');
  if (button) {
    button.disabled = disabled;
  }
}

async function loginWithYouTube() {
  if (isAuthFlowInFlight) {
    return;
  }

  const spotifyUrl = document.getElementById('spotifyUrl')?.value ?? '';
  const youtubeUrl = document.getElementById('youtubeUrl')?.value ?? '';
  const validationError = validateMigrationInputs(spotifyUrl, youtubeUrl);
  if (validationError) {
    showFormError(validationError);
    return;
  }
  clearFormError();

  isAuthFlowInFlight = true;
  setMigrateButtonDisabled(true);

  const apiBaseUrl = resolveApiBaseUrl();

  let isAuthenticated = false;
  try {
    const authRes = await fetch(`${apiBaseUrl}/check-auth`, {
      credentials: 'include',
      headers: buildAuthHeaders(),
    });
    if (authRes.status === 401) {
      clearAuthToken();
    }
    isAuthenticated = authRes.ok;
  } catch {
    isAuthenticated = false;
  }

  if (isAuthenticated) {
    try {
      await startMigration();
    } catch (err) {
      showErrorScreen(err.message);
    } finally {
      isAuthFlowInFlight = false;
      setMigrateButtonDisabled(false);
    }
    return;
  }

  let authWindow = null;
  try {
    clearStoredHandoffCode();

    authWindow = window.open(
      `${apiBaseUrl}/auth/youtube`,
      'YouTube Login',
      'width=500,height=600'
    );
  } catch (err) {
    isAuthFlowInFlight = false;
    setMigrateButtonDisabled(false);
    throw err;
  }

  if (!authWindow) {
    isAuthFlowInFlight = false;
    setMigrateButtonDisabled(false);
    showErrorScreen('Popup was blocked. Please allow popups for this site and try again.');
    return;
  }

  let completed = false;
  let interval = null;
  let authChannel = null;

  const cleanup = () => {
    window.removeEventListener('message', handleMessage);
    if (authChannel) {
      try {
        authChannel.close();
      } catch {
        // Ignore BroadcastChannel close errors
      }
      authChannel = null;
    }
    if (interval !== null) {
      clearInterval(interval);
      interval = null;
    }
  };

  const completeAuth = async (handoffCode, { fromCloseOnly = false } = {}) => {
    if (completed) {
      return;
    }
    completed = true;
    cleanup();
    try {
      const codeToExchange = handoffCode || consumeStoredHandoffCode();
      if (fromCloseOnly && !codeToExchange) {
        let stillAuthenticated = false;
        try {
          const checkRes = await fetch(`${apiBaseUrl}/check-auth`, {
            credentials: 'include',
            headers: buildAuthHeaders(),
          });
          if (checkRes.status === 401) {
            clearAuthToken();
          }
          stillAuthenticated = checkRes.ok;
        } catch {
          stillAuthenticated = false;
        }
        if (!stillAuthenticated) {
          showFormError('YouTube sign-in was cancelled or did not complete.');
          return;
        }
      }
      if (codeToExchange) {
        await exchangeAuthCode(codeToExchange);
      }
      await startMigration();
    } catch (err) {
      showErrorScreen(err.message);
    } finally {
      isAuthFlowInFlight = false;
      setMigrateButtonDisabled(false);
    }
  };

  const handleMessage = (event) => {
    if (event.origin === window.location.origin && event.data?.type === 'youtube-auth-success') {
      completeAuth(event.data.code);
    }
  };

  window.addEventListener('message', handleMessage);

  if (typeof BroadcastChannel === 'function') {
    try {
      authChannel = new BroadcastChannel('s2y_auth');
      authChannel.onmessage = (msgEvent) => {
        if (msgEvent?.data?.type === 'youtube-auth-success') {
          completeAuth(msgEvent.data.code);
        }
      };
    } catch {
      authChannel = null;
    }
  }

  if (!completed) {
    interval = setInterval(() => {
      if (authWindow.closed) {
        completeAuth(undefined, { fromCloseOnly: true });
      }
    }, 500);
  }
}

async function startMigration() {
  const spotifyUrl = document.getElementById('spotifyUrl').value;
  if (!spotifyUrl) {
    throw new Error('Spotify Playlist URL needed for this operation');
  }
  const youtubeUrl = document.getElementById('youtubeUrl').value;
  const body = JSON.stringify({ spotifyUrl, ...(youtubeUrl && { youtubeUrl }) });

  showLoadingScreen('Migrating, please wait...');

  try {
    const res = await fetch(`${resolveApiBaseUrl()}/migrate/spotify-to-youtube`, {
      method: 'POST',
      credentials: 'include',
      headers: buildAuthHeaders({ 'Content-Type': 'application/json' }),
      body: body
    });

    if (res.status === 401) {
      clearAuthToken();
    }

    const data = await res.json().catch(() => ({}));

    if (res.status === 429 && data.jobId) {
      saveActiveJobId(data.jobId);
      showProgressScreen({
        jobId: data.jobId,
        status: data.status || 'queued',
        totalTracks: data.totalTracks ?? 0,
        insertedCount: 0,
        failedCount: 0,
      });
      await startJobPolling(data.jobId);
      return;
    }

    if (res.ok && data.jobId) {
      saveActiveJobId(data.jobId);
      showProgressScreen({
        jobId: data.jobId,
        status: data.status || 'queued',
        totalTracks: data.totalTracks ?? 0,
        insertedCount: 0,
        failedCount: 0,
      });
      await startJobPolling(data.jobId);
      return;
    }

    if (res.ok && data.youtubePlaylistUrl) {
      showSuccessScreen(data.youtubePlaylistUrl);
      return;
    }

    throw new Error(data.error || 'Migration failed');
  } catch (err) {
    showErrorScreen(err.message);
    throw err;
  }
}

function isSafeHttpUrl(url) {
  if (typeof url !== 'string' || !url.trim()) {
    return false;
  }
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function resetAndReload() {
  stopJobPolling();
  clearActiveJobId();
  if (typeof window !== 'undefined' && window.location && typeof window.location.reload === 'function') {
    window.location.reload();
  } else if (typeof location !== 'undefined' && typeof location.reload === 'function') {
    location.reload();
  }
}

function createResetButton(label = 'Migrate Another Playlist', className = '') {
  const button = document.createElement('button');
  button.style.marginTop = '4dvh';
  button.style.marginBottom = '1dvh';
  if (className) {
    button.className = className;
  }
  button.textContent = label;
  button.addEventListener('click', resetAndReload);
  return button;
}

function showLoadingScreen(message) {
  const app = document.getElementById('app');
  const container = document.createElement('div');
  container.className = 'loading';
  container.textContent = message;
  app.replaceChildren(container);
}

function showProgressScreen(job) {
  const app = document.getElementById('app');
  if (!app) {
    return;
  }
  const container = document.createElement('div');
  container.className = 'loading progress';

  const status = job?.status || 'queued';
  const statusHeading = document.createElement('h2');
  statusHeading.textContent = status === 'queued' ? 'Queued...' : 'Migrating tracks...';
  container.appendChild(statusHeading);

  if (job?.playlistName) {
    const playlistEl = document.createElement('p');
    playlistEl.className = 'playlist-name';
    playlistEl.textContent = job.playlistName;
    container.appendChild(playlistEl);
  }

  const total = Number(job?.totalTracks) || 0;
  const inserted = Number(job?.insertedCount) || 0;
  const failed = Number(job?.failedCount) || 0;
  const pct = total > 0 ? Math.min(100, Math.round(((inserted + failed) / total) * 100)) : 0;

  const progressBar = document.createElement('div');
  progressBar.className = 'progress-bar';

  const progressFill = document.createElement('div');
  progressFill.className = 'progress-bar__fill';
  progressFill.style.width = `${pct}%`;

  progressBar.appendChild(progressFill);
  container.appendChild(progressBar);

  const counter = document.createElement('p');
  counter.className = 'progress-counter';
  counter.textContent = failed > 0
    ? `${inserted} / ${total} tracks migrated (${failed} failed)`
    : `${inserted} / ${total} tracks migrated`;
  container.appendChild(counter);

  app.replaceChildren(container);
}

function showQuotaPausedScreen(job, onCheckNow) {
  const app = document.getElementById('app');
  if (!app) {
    return;
  }

  const container = document.createElement('div');
  container.className = 'quota-paused';

  const heading = document.createElement('h2');
  heading.textContent = '⏸️ Migration Paused (Quota Reached)';
  container.appendChild(heading);

  const notice = document.createElement('div');
  notice.className = 'quota-notice';

  const explanation = document.createElement('p');
  explanation.textContent =
    'Daily YouTube API quota was reached. Your migration has been paused safely without losing progress.';
  notice.appendChild(explanation);

  if (job?.playlistName) {
    const playlistEl = document.createElement('p');
    playlistEl.className = 'playlist-name';
    playlistEl.textContent = job.playlistName;
    notice.appendChild(playlistEl);
  }

  const total = Number(job?.totalTracks) || 0;
  const inserted = Number(job?.insertedCount) || 0;
  const progressText = document.createElement('p');
  progressText.className = 'progress-counter';
  progressText.textContent = `${inserted} / ${total} tracks migrated so far`;
  notice.appendChild(progressText);

  if (job?.resumeAfter) {
    const parsedDate = new Date(job.resumeAfter);
    if (!Number.isNaN(parsedDate.getTime())) {
      const resumeEl = document.createElement('p');
      resumeEl.className = 'resume-after';
      resumeEl.textContent = `Resume after: ${parsedDate.toLocaleString()}`;
      notice.appendChild(resumeEl);
    }
  }

  if (isSafeHttpUrl(job?.youtubePlaylistUrl)) {
    const partialEl = document.createElement('p');
    partialEl.textContent = 'Partial playlist: ';
    const link = document.createElement('a');
    link.href = job.youtubePlaylistUrl;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.textContent = job.youtubePlaylistUrl;
    partialEl.appendChild(link);
    notice.appendChild(partialEl);
  }

  container.appendChild(notice);

  const checkBtn = document.createElement('button');
  checkBtn.textContent = 'Check Status Now';
  checkBtn.addEventListener('click', () => {
    if (typeof onCheckNow === 'function') {
      onCheckNow();
    } else if (job?.jobId) {
      pollJobStatus(job.jobId);
    }
  });
  container.appendChild(checkBtn);

  container.appendChild(createResetButton('Start New Migration', 'secondary-btn'));
  app.replaceChildren(container);
}

function showPollWarning(message) {
  upsertAppParagraph('poll-warning', message);
}

function clearPollWarning() {
  removeAppElementsByClass('poll-warning');
}

function handlePollFailure(jobId) {
  consecutivePollErrors += 1;
  if (consecutivePollErrors >= POLL_ERROR_THRESHOLD) {
    scheduleJobPolling(jobId, ERROR_BACKOFF_POLL_INTERVAL_MS);
    showPollWarning('Connection issue while checking status — retrying...');
  }
}

function stopJobPolling() {
  pollGeneration += 1;
  consecutivePollErrors = 0;
  if (activePollTimerId !== null) {
    clearInterval(activePollTimerId);
    activePollTimerId = null;
  }
  activePollIntervalMs = null;
  activePollJobId = null;
}

function scheduleJobPolling(jobId, intervalMs) {
  if (activePollTimerId !== null && activePollJobId === jobId && activePollIntervalMs === intervalMs) {
    return;
  }
  if (activePollTimerId !== null) {
    clearInterval(activePollTimerId);
    activePollTimerId = null;
  }
  activePollJobId = jobId;
  activePollIntervalMs = intervalMs;
  activePollTimerId = setInterval(() => {
    pollJobStatus(jobId);
  }, intervalMs);
}

async function pollJobStatus(jobId) {
  if (!jobId || isPollingRequestInFlight) {
    return null;
  }

  const generation = pollGeneration;
  isPollingRequestInFlight = true;

  try {
    const res = await fetch(`${resolveApiBaseUrl()}/jobs/${encodeURIComponent(jobId)}`, {
      credentials: 'include',
      headers: buildAuthHeaders(),
    });

    if (generation !== pollGeneration) {
      return null;
    }

    if (res.status === 404) {
      stopJobPolling();
      clearActiveJobId();
      showErrorScreen('Migration job not found or expired.');
      return null;
    }

    if (res.status === 401 || res.status === 403) {
      if (res.status === 401) {
        clearAuthToken();
      }
      const errData = await res.json().catch(() => ({}));
      stopJobPolling();
      clearActiveJobId();
      showErrorScreen(errData.error || 'Authentication required to check migration status.');
      return null;
    }

    if (!res.ok) {
      handlePollFailure(jobId);
      return null;
    }

    const job = await res.json();

    if (generation !== pollGeneration) {
      return null;
    }

    consecutivePollErrors = 0;
    clearPollWarning();

    if (job.status === 'queued' || job.status === 'running') {
      showProgressScreen(job);
      scheduleJobPolling(jobId, ACTIVE_POLL_INTERVAL_MS);
    } else if (job.status === 'paused_quota') {
      showQuotaPausedScreen(job, () => pollJobStatus(jobId));
      scheduleJobPolling(jobId, QUOTA_POLL_INTERVAL_MS);
    } else if (job.status === 'completed') {
      stopJobPolling();
      clearActiveJobId();
      showSuccessScreen(job.youtubePlaylistUrl, job);
    } else if (job.status === 'failed') {
      stopJobPolling();
      clearActiveJobId();
      showErrorScreen(job.error || job.errorMessage || 'Migration failed.');
    }

    return job;
  } catch {
    if (generation === pollGeneration) {
      handlePollFailure(jobId);
    }
    return null;
  } finally {
    isPollingRequestInFlight = false;
  }
}

function startJobPolling(jobId) {
  if (!jobId) {
    return Promise.resolve(null);
  }
  stopJobPolling();
  scheduleJobPolling(jobId, ACTIVE_POLL_INTERVAL_MS);
  return pollJobStatus(jobId);
}

function showSuccessScreen(playlistUrl, details = {}) {
  const app = document.getElementById('app');
  const container = document.createElement('div');
  container.className = 'success';

  const heading = document.createElement('h2');
  heading.textContent = '✅ Migration Complete!';

  const description = document.createElement('p');
  description.textContent = 'Your new playlist is available at:';

  container.appendChild(heading);
  container.appendChild(description);

  if (isSafeHttpUrl(playlistUrl)) {
    const link = document.createElement('a');
    link.href = playlistUrl;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.textContent = playlistUrl;
    container.appendChild(link);
  } else {
    const fallback = document.createElement('p');
    fallback.textContent = 'Invalid playlist URL returned.';
    container.appendChild(fallback);
  }

  const failedTracks = Array.isArray(details?.failedTracks) ? details.failedTracks : [];
  if (details?.insertedCount != null) {
    const summaryEl = document.createElement('p');
    summaryEl.className = 'migration-summary';
    const totalPart = details.totalTracks != null ? ` / ${details.totalTracks}` : '';
    const failedCount = details.failedCount ?? failedTracks.length;
    const failedPart = failedCount > 0 ? ` (${failedCount} skipped or failed)` : '';
    summaryEl.textContent = `${details.insertedCount}${totalPart} tracks migrated${failedPart}`;
    container.appendChild(summaryEl);
  }

  if (failedTracks.length > 0) {
    const detailsEl = document.createElement('details');
    detailsEl.className = 'failed-tracks';

    const summary = document.createElement('summary');
    summary.textContent = `${failedTracks.length} track(s) skipped or failed`;
    detailsEl.appendChild(summary);

    const list = document.createElement('ul');
    for (const track of failedTracks) {
      const item = document.createElement('li');
      const artistPrefix = track.artist ? `${track.artist} - ` : '';
      const errorSuffix = track.errorMessage ? `: ${track.errorMessage}` : '';
      item.textContent = `${artistPrefix}${track.trackName} (${track.status}${errorSuffix})`;
      list.appendChild(item);
    }
    detailsEl.appendChild(list);
    container.appendChild(detailsEl);
  }

  container.appendChild(createResetButton());
  app.replaceChildren(container);
}

function showErrorScreen(error) {
  const app = document.getElementById('app');
  const container = document.createElement('div');
  container.className = 'error';

  const heading = document.createElement('h2');
  heading.textContent = "❌ Couldn't complete migration";

  const message = document.createElement('p');
  message.textContent = error || 'An unknown error occurred.';

  container.appendChild(heading);
  container.appendChild(message);
  container.appendChild(createResetButton());
  app.replaceChildren(container);
}

function resumeActiveJobIfPresent() {
  const activeJobId = getActiveJobId();
  if (activeJobId) {
    showLoadingScreen('Resuming migration...');
    return startJobPolling(activeJobId);
  }
  return null;
}

function updateMainToMigration() {
  let migrationModal = '<div style="width: min-content; text-align: center;">' +
    '<h1 class="typewriter">regi_lpf\'s S2Y</h1></div>' +
    '<input type="text" id="spotifyUrl" placeholder="Spotify playlist URL" />' +
    '<p class="form-hint">Public playlists · up to 100 tracks</p>' +
    '<input type="text" id="youtubeUrl" placeholder="YouTube playlist URL (optional)" />' +
    '<button id="migrateBtn" type="button" style="margin-top: 4dvh; margin-bottom: 1dvh;">Migrate Playlist</button>';
  document
    .getElementById('app')
    .innerHTML = migrationModal;
}

function initApp() {
  if (typeof document !== 'undefined' && typeof document.getElementById === 'function') {
    document.getElementById('homeBtn')?.addEventListener('click', updateMainToMigration);
    document.getElementById('migrateBtn')?.addEventListener('click', loginWithYouTube);
  }
  resumeActiveJobIfPresent();
}

if (typeof document !== 'undefined') {
  if (typeof document.addEventListener === 'function' && document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initApp);
  } else {
    initApp();
  }
}

const S2YExports = {
  ACTIVE_JOB_STORAGE_KEY,
  AUTH_TOKEN_STORAGE_KEY,
  OAUTH_HANDOFF_STORAGE_KEY,
  saveActiveJobId,
  getActiveJobId,
  clearActiveJobId,
  saveAuthToken,
  getAuthToken,
  clearAuthToken,
  buildAuthHeaders,
  exchangeAuthCode,
  resolveApiBaseUrl,
  isSafeHttpUrl,
  validateMigrationInputs,
  showFormError,
  clearFormError,
  showLoadingScreen,
  showProgressScreen,
  showQuotaPausedScreen,
  showSuccessScreen,
  showErrorScreen,
  resetAndReload,
  startJobPolling,
  pollJobStatus,
  stopJobPolling,
  resumeActiveJobIfPresent,
  loginWithYouTube,
  startMigration,
};

globalThis.S2Y = S2YExports;

if (typeof module !== 'undefined' && module.exports) {
  module.exports = S2YExports;
}
