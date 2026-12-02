let tracks = [];

const skewItemContainer = document.querySelector(".skew");
const skewItem = document.querySelector(".skew__item").getBoundingClientRect();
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

async function loginWithYouTube() {
  const apiBaseUrl = 'https://playlist-migrator-backend.onrender.com';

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
    const res = await fetch('https://playlist-migrator-backend.onrender.com/migrate/spotify-to-youtube', {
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

function showLoadingScreen(message) {
  document.getElementById('app').innerHTML = `
    <div class="loading">${message}</div>
  `;
}

function showSuccessScreen(playlistUrl) {
  document.getElementById('app').innerHTML = `
    <div class="success">
      <h2>✅ Migration Complete!</h2>
      <p>Your new playlist is available at:</p>
      <a href="${playlistUrl}" target="_blank">${playlistUrl}</a>
      <button style="margin-top: 4dvh; margin-bottom: 1dvh;" onclick="location.reload()">Migrate Another Playlist</button>
    </div>
  `;
}

function showErrorScreen(error) {
  document.getElementById('app').innerHTML = `
    <div class="error">
      <h2>❌ Couldn't complete migration</h2>
      <p>${error || "An unknown error occurred."}</p>
      <button style="margin-top: 4dvh; margin-bottom: 1dvh;" onclick="location.reload()">Migrate Another Playlist</button>
    </div>
  `;
}
