# playlist-migrator-frontend

[![Vercel Deployment](https://img.shields.io/vercel/https/regi-lpf-s2y.vercel.app?style=for-the-badge&label=Frontend)](https://regi-lpf-s2y.vercel.app)
[![Render Deployment](https://img.shields.io/badge/Backend-Render-blue?style=for-the-badge)](https://render.com)
[![License](https://img.shields.io/github/license/regilpf/playlist-migrator-frontend?style=for-the-badge)](LICENSE)

**Frontend for the Spotify-to-YouTube playlist migrator**

**S2Y** is a personal project created to deepen my understanding of JavaScript and Node.js. It allows you to "clone" any public Spotify playlist and recreate it in your YouTube account.

---

### 🛠 Tech Stack

- 🎨 **Frontend:** HTML, CSS, JavaScript  
- ⚙️ **Backend:** Node.js  
- 🔐 **APIs:** Google OAuth 2.0, YouTube Data API v3  
- 🧰 **Tooling:** `googleapis`, `@regi_lpf/s2y-spotify`, `@regi_lpf/s2y-query` (custom-built NPM packages inspired by *aiotube*)

---

### 📋 Scope & Known Limitations

- **Supported Playlists:** S2Y migrates **public Spotify playlists up to 100 tracks**. Private, collaborative-restricted, or tracks beyond the 100-track window are not supported.
- **Why Spotify Embed SSR (`@regi_lpf/s2y-spotify`):** After Spotify restricted Developer Mode Web API usage to paid Premium app owners, S2Y adopted zero-credential Spotify Embed SSR (`@regi_lpf/s2y-spotify`) for deterministic, low-maintenance reliability rather than brittle reverse-engineered pagination tokens.

---

### 🚀 Live Demo

👉 [**Try it out here**](https://regi-lpf-s2y.vercel.app)

---

### 🔐 Authentication

- **Single-Use OAuth Handoff:** After Google OAuth completes in the popup, `youtube-auth-success.html` extracts the single-use handoff `#code`, scrubs the URL via `history.replaceState`, and delivers it to the opener via `postMessage` / `BroadcastChannel` (with a short-lived `s2y_oauth_handoff` `localStorage` fallback for COOP environments).
- **`sessionStorage` Bearer Token:** The frontend exchanges the single-use handoff code at `POST /auth/exchange` (`credentials: 'include'`) and stores the resulting session token in `sessionStorage` (`s2y_auth_session_token`). Authenticated requests (`/check-auth`, `POST /migrate/spotify-to-youtube`, `GET /jobs/:jobId`) send both `credentials: 'include'` and an `Authorization: Bearer <token>` header, clearing the token automatically on `401`.

---

### 🔄 Async Migration Flow & Resumability

- **Async Job Submission:** `POST /migrate/spotify-to-youtube` returns `202` with `{ jobId, status, totalTracks }` (with backward-compatible fallback for legacy `200` `{ youtubePlaylistUrl }` responses). If the backend responds with `429` and an active `jobId`, the UI automatically attaches to and resumes tracking that job.
- **Live Progress Polling:** The frontend polls `GET /jobs/:jobId` (with `credentials: 'include'` and the `sessionStorage` Bearer token when present) every `2500ms` while the job is `queued` or `running`, rendering a live progress bar and migrated/failed track counters.
- **Quota-Paused Handling (`paused_quota`):** When daily YouTube Data API quota is exhausted, the UI displays a quota-paused screen showing progress so far, the formatted `resumeAfter` timestamp, a partial playlist link (when available), a **Check Status Now** button, and slows background polling to every `30000ms` without losing progress.
- **Completion & Skipped Tracks Summary:** On completion, any skipped or failed tracks are shown in a collapsible `<details>` summary using safe DOM text rendering (`textContent`).
- **`localStorage` Resumability:** Active job IDs are persisted under `s2y_active_job_id` so reloading the page automatically resumes polling. Storage is cleared on job completion, failure, `404` expiration, or clicking **Migrate Another Playlist** / **Start New Migration**.

---

### ⚙️ API URL Configuration

`resolveApiBaseUrl()` determines the backend base URL in this order:
1. `window.S2Y_API_BASE_URL` override (set to `""` for same-origin serving from the backend, or a full origin URL without trailing slash).
2. Automatic localhost detection (`localhost` / `127.0.0.1` → `http://localhost:3000`).
3. Production fallback (`https://playlist-migrator-backend.onrender.com`).

---

### 🧪 Verification

Run syntax checks and the Node unit test suite (`node:test`):

```bash
npm run check
npm test
```

---

### 🌐 Deployment

| Layer     | Platform |
|-----------|----------|
| Frontend  | [Vercel](https://vercel.com) |
| Backend   | [Render](https://render.com) |

> I plan to consolidate or migrate the deployment setup in future iterations.

---

### 📌 Status

This is a **work-in-progress** project I develop during my free time. It’s functional and may be useful to others, but still subject to ongoing improvement.

---

### 💡 Feedback & Contribution

Feel free to explore, open issues, suggest improvements, or contribute if you find this helpful!

---

© 2025 [@regilpf](https://github.com/regilpf)
