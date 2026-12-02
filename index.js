const ACTIVE_JOB_STORAGE_KEY = 's2y_active_job_id';
const ACTIVE_POLL_INTERVAL_MS = 2500;
const QUOTA_POLL_INTERVAL_MS = 30000;

let activePollTimerId = null;
let activePollIntervalMs = null;
let activePollJobId = null;
let pollGeneration = 0;
let isPollingRequestInFlight = false;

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
    const skewItem = skewItemElement.getBoundingClientRect();
    const imageCenterX = skewItem.left + skewItem.width / 2;
    const imageCenterY = skewItem.top + skewItem.height / 2;
    skewItemContainer.addEventListener("mousemove", function(e) {
      const clientX = e.clientX;
      const clientY = e.clientY;
      const xCalc = (clientX - imageCenterX) * 0.00000075;
      const yCalc = (clientY - imageCenterY) * 0.0000015;
      skewItemContainer.style.setProperty("--x-translate", `${xCalc}`);
      skewItemContainer.style.setProperty("--y-translate", `${yCalc}`);
    });
  }
}

async function loginWithYouTube() {
  const apiBaseUrl = resolveApiBaseUrl();

  let isAuthenticated = false;
  try {
    const authRes = await fetch(`${apiBaseUrl}/check-auth`, {
      credentials: 'include',
    });
    isAuthenticated = authRes.ok;
  } catch {
    isAuthenticated = false;
  }

  if (isAuthenticated) {
    try {
      await startMigration();
    } catch (err) {
      showErrorScreen(err.message);
    }
    return;
  }

  const authWindow = window.open(
    `${apiBaseUrl}/auth/youtube`,
    'YouTube Login',
    'width=500,height=600'
  );

  if (!authWindow) {
    showErrorScreen('Popup was blocked. Please allow popups for this site and try again.');
    return;
  }

  let completed = false;
  let interval = null;

  const cleanup = () => {
    window.removeEventListener('message', handleMessage);
    if (interval !== null) {
      clearInterval(interval);
      interval = null;
    }
  };

  const completeAuth = async () => {
    if (completed) {
      return;
    }
    completed = true;
    cleanup();
    try {
      await startMigration();
    } catch (err) {
      showErrorScreen(err.message);
    }
  };

  const handleMessage = (event) => {
    if (event.origin === window.location.origin && event.data?.type === 'youtube-auth-success') {
      completeAuth();
    }
  };

  window.addEventListener('message', handleMessage);

  if (!completed) {
    interval = setInterval(() => {
      if (authWindow.closed) {
        completeAuth();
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
      headers: { 'Content-Type': 'application/json' },
      body: body
    });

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

function showQuotaPausedScreen(job, _onCheckNow) {
  showProgressScreen(job);
}

function stopJobPolling() {
  pollGeneration += 1;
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
      const errData = await res.json().catch(() => ({}));
      stopJobPolling();
      clearActiveJobId();
      showErrorScreen(errData.error || 'Authentication required to check migration status.');
      return null;
    }

    if (!res.ok) {
      return null;
    }

    const job = await res.json();

    if (generation !== pollGeneration) {
      return null;
    }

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

function showSuccessScreen(playlistUrl) {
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

if (typeof document !== 'undefined') {
  if (typeof document.addEventListener === 'function' && document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
      resumeActiveJobIfPresent();
    });
  } else {
    resumeActiveJobIfPresent();
  }
}

const S2YExports = {
  ACTIVE_JOB_STORAGE_KEY,
  saveActiveJobId,
  getActiveJobId,
  clearActiveJobId,
  resolveApiBaseUrl,
  isSafeHttpUrl,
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
