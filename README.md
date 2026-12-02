# playlist-migrator-frontend

[![Vercel Deployment](https://img.shields.io/vercel/https/regi-lpf-s2y.vercel.app?style=for-the-badge&label=Frontend)](https://regi-lpf-s2y.vercel.app)
[![Render Deployment](https://img.shields.io/badge/Backend-Render-blue?style=for-the-badge)](https://playlist-migrator-backend.onrender.com)
[![License](https://img.shields.io/github/license/regi-lpf/playlist-migrator-frontend?style=for-the-badge)](LICENSE)

Zero-dependency static browser client (HTML, CSS, classic JavaScript) for the S2Y Spotify-to-YouTube playlist migrator.

Live deployment: [https://regi-lpf-s2y.vercel.app](https://regi-lpf-s2y.vercel.app)

---

## File Responsibilities

- **`index.html`**: Entry form (`#spotifyUrl` with `.form-hint` scope copy, optional `#youtubeUrl`, `#migrateBtn`) mounting `#app`.
- **`youtube-auth-success.html`**: OAuth popup callback page that reads `#code`, scrubs the URL via `history.replaceState`, sends the handoff code to the opener via `postMessage` / `BroadcastChannel`, and writes a short-lived `localStorage` fallback for `Cross-Origin-Opener-Policy` (COOP) isolation.
- **`index.js`**: Client-side URL validation, OAuth popup flow with re-entrancy guard, `POST /auth/exchange` Bearer token management, adaptive job polling state machine, and XSS-safe DOM rendering (`replaceChildren`, `textContent`, `isSafeHttpUrl`).
- **`styles.css`**: Form layout, status/progress views, `.form-error` / `.form-hint` / `.poll-warning` styles, and responsive breakpoints (`1200px`, `768px`, `480px`).
- **`test/frontend-auth-xss.test.js`**: Zero-dependency `node:test` suite covering OAuth handoff, COOP fallback, XSS prevention, URL validation, polling error backoff, and quota-pause recovery.

---

## Authentication & Storage Contract

| Key | Storage | Purpose |
|---|---|---|
| `s2y_auth_session_token` | `sessionStorage` | Bearer token obtained from `POST /auth/exchange`; sent as `Authorization: Bearer <token>` alongside `credentials: 'include'`, and cleared automatically on `401`. |
| `s2y_oauth_handoff` | `localStorage` | Ephemeral single-use handoff fallback (`60000ms` max age) consumed when COOP severs `window.opener`, then immediately deleted. |
| `s2y_active_job_id` | `localStorage` | Active migration `jobId` used to resume polling automatically across reloads; cleared on `completed`, `failed`, `404`, or starting a new migration. |

---

## Polling & State Transitions

- **`queued` / `running`**: Polls `GET /jobs/:jobId` every `2500ms` while updating progress counters.
- **Transient Poll Errors**: After `3` consecutive network or `5xx` errors, displays `.poll-warning` and backs off polling to `10000ms`, recovering automatically on the next `200` response.
- **`paused_quota`**: Renders progress so far, the formatted `resumeAfter` timestamp, a partial playlist link (when available), a **Check Status Now** button, and slows polling to `30000ms`.
- **`429` Conflict on Submit**: If `POST /migrate/spotify-to-youtube` returns `429` with an active `jobId`, the UI attaches to and resumes polling that job.

---

## Backend URL Resolution (`resolveApiBaseUrl`)

`resolveApiBaseUrl()` selects the backend origin in this order:
1. `window.S2Y_API_BASE_URL` override (set `""` for same-origin serving, or an origin URL without trailing slash).
2. Automatic local development detection (`localhost` or `127.0.0.1` → `http://localhost:3000`).
3. Production fallback (`https://playlist-migrator-backend.onrender.com`).

---

## Scope & Trade-Offs

S2Y migrates **public Spotify playlists up to 100 tracks**. Because Spotify restricted Developer Mode Web API credentials to paid Premium app owners, the backend reads public playlists via `@regi_lpf/s2y-spotify` Embed SSR rather than relying on fragile reverse-engineered pagination tokens.

---

## Local Preview & Verification

Serve the static files locally (for example `npx serve .`) alongside a running backend on `http://localhost:3000`, and run syntax checks and unit tests with:

```bash
npm run check
npm test
```

---

© Reginaldo Filho ([@regi-lpf](https://github.com/regi-lpf)) · MIT License
