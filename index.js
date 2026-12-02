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

    const data = await res.json();

    if (res.ok) {
      showSuccessScreen(data.youtubePlaylistUrl);
    } else {
      throw new Error(data.error || 'Migration failed');
    }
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

function createResetButton() {
  const button = document.createElement('button');
  button.style.marginTop = '4dvh';
  button.style.marginBottom = '1dvh';
  button.textContent = 'Migrate Another Playlist';
  button.addEventListener('click', () => {
    if (typeof window !== 'undefined' && window.location && typeof window.location.reload === 'function') {
      window.location.reload();
    } else if (typeof location !== 'undefined' && typeof location.reload === 'function') {
      location.reload();
    }
  });
  return button;
}

function showLoadingScreen(message) {
  const app = document.getElementById('app');
  const container = document.createElement('div');
  container.className = 'loading';
  container.textContent = message;
  app.replaceChildren(container);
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

const S2YExports = {
  resolveApiBaseUrl,
  isSafeHttpUrl,
  showLoadingScreen,
  showSuccessScreen,
  showErrorScreen,
  loginWithYouTube,
  startMigration,
};

globalThis.S2Y = S2YExports;

if (typeof module !== 'undefined' && module.exports) {
  module.exports = S2YExports;
}
