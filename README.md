# Guppy Command Center

A private, authenticated personal command center for Chris: a fast visual dashboard over tasks, calendar, life areas, and the Guppy assistant.

Built from the design handoff in [`design_handoff_command_center/`](design_handoff_command_center/README.md) — see `design-brief.md` there for the product spec.

## Structure

- **`web/`** — React + Vite SPA. One responsive app: desktop layout (sidebar nav) at ≥900px, the mobile composition (bottom nav, sheet stack, swipe actions) below. Ships as static files. PWA manifest included for home-screen install.
- **`server/`** — small Node/Express API that the SPA talks to:
  - `GET /api/tasks` · `POST /api/tasks` · `PATCH /api/tasks/:id`
  - `GET /api/projects` (read-only)
  - `GET /api/calendar` (this week + next week, Mon–Fri)
  - `POST /api/guppy/chat`
  - `GET /api/health`
- **`design_handoff_command_center/`** — the design reference (prototypes, screenshots, seed data). Not production code.

## Running locally

```bash
# terminal 1 — API (port 8787)
cd server && npm install && npm start

# terminal 2 — web app (port 5173, proxies /api to 8787)
cd web && npm install && npm run dev
```

Before starting the API, configure authentication as described below. Open http://localhost:5173.

## Data sources — current state

The deployed API selects configured adapters automatically. Unconfigured adapters use the built-in mock source (`server/mockData.js`), which re-bases the handoff's seed data around the clock. The browser does not receive integration credentials:

| Source | Adapter | Wire-up |
| --- | --- | --- |
| Notion (tasks + projects) | `server/sources/notion.js` | Set `NOTION_TOKEN` + DB ids; normalize "Master To Do" and "Project Check-ins" into the shapes in `mockData.js`. Personal-mode fields such as Area, Energy, Estimate, and Context are optional and discovered at runtime. |
| Google Calendar (read-only) | `server/sources/gcal.js` | Set `GOOGLE_CALENDAR_ID` + server-side credentials. Extract conferencing links for join chips; `Placeholder:` titles get the placeholder treatment. |
| Guppy / Hermes chat | `server/sources/guppy.js` | Set `GUPPY_API_URL` (+ `GUPPY_API_KEY`). Inspect the Hermes server's conversation endpoint and proxy to it, flagging messages as coming from the dashboard. Until then the route returns deterministic canned replies flagged `source: 'mock'`. |

Each route automatically switches from mock to the real adapter once its env vars are set — no client changes needed.

## Product rules ported from the handoff

`web/src/lib/` holds the agreed derived logic, parameterized by the real clock:

- `dates.js` — `dueMeta` (due labels + lateness), day/time formatting
- `logic.js` — cadence staleness (`isStale`, `nextLate`), radar severity ordering (`defaultRadarOrder`), **custom-order reconciliation** (`reconcileRadarOrder` slots newly synced projects into the user's saved order by severity — never appends blindly or resets), `parseQuickAdd` (deterministic NL capture, no LLM)
- `themes.js` — light/dark palettes (kept in sync with the CSS variables in `styles.css`)

Client-side persisted state: `cc-theme`, `cc-radar-order`, `cc-sweep-done` (localStorage).

## Authentication and deployment

Production: https://dashboard.misterhamm.com, served by Caddy with the Node API bound to `127.0.0.1:8787`. The login page is public; all `/api/*` routes except `/api/auth/login`, `/api/auth/session`, and `/api/auth/logout` require a valid server-side session. Those auth endpoints never expose integration data. Caddy no longer uses Basic Auth for this site. Authentication on other sites is independent and unchanged.

- `POST /api/auth/login`: `{ username, password, remember: boolean }`
- `GET /api/auth/session`: `{ user: { username }, expiresAt }`, or HTTP 401
- `POST /api/auth/logout`: revokes the session and clears its cookie
- `POST /api/auth/password`: authenticated `{ currentPassword, newPassword, confirmPassword }`. Verifies the current password, requires a different matching new password of at least 15 Unicode characters and at most 72 UTF-8 bytes (bcrypt's input limit). Limited to 5 attempts per IP per 15 minutes. On success, atomically replaces the hash with bcrypt cost 12, immediately invalidates all existing sessions, clears the cookie, and requires a new sign-in. No plaintext passwords are written to disk or browser storage.
- **Change password** is available above Sign out in the desktop sidebar and beneath Sign out in the mobile header. The keyboard-accessible dialog supports cancel/Escape, password reveal, confirmation, and error feedback.
- Default: browser-session cookie, with a maximum session lifetime of 12 hours. “Remember me” creates a persistent cookie with a 30-day absolute lifetime.
- Production cookie: `__Host-cc_session`, `HttpOnly`, `Secure`, `SameSite=Strict`, `Path=/`, no `Domain`. No passwords or bearer tokens are stored in browser storage.
- Login is rate-limited to 10 failed attempts per IP per 15 minutes. All write requests require an exact matching `Origin`, including login and logout.
- Private API responses are `no-store`. UI data is not requested before sign-in; logout/expiry unmounts the private store. Logout synchronizes across browser tabs.

### Server configuration

The API fails closed if auth configuration is missing or invalid. Keep the JSON file **outside the repository**, owned by the service user, mode `0600`, in a private directory:

```json
{
  "username": "YOUR_USERNAME",
  "passwordHash": "A_BCRYPT_HASH_NOT_A_PLAINTEXT_PASSWORD",
  "sessionSecret": "AT_LEAST_64_RANDOM_CHARACTERS",
  "origin": "https://dashboard.misterhamm.com"
}
```

- `CC_AUTH_FILE` defaults to `/etc/guppy-command-center/auth.json`. Its parent directory must also be writable by the service user for atomic password-file replacement; keep the directory private (`0700`). Password changes through the UI take effect immediately and survive restarts.
- `CC_SESSION_DIR` defaults to `/var/lib/guppy-command-center/sessions`. Session files persist across API restarts; the directory must be private (`0700`) and writable by the service user.
- Preserve the session secret across deploys. Changing the secret, username, or password hash invalidates existing sessions. Restart the API after changing the auth file.
- The initial migration reuses the existing dashboard username and bcrypt hash, without changing the password or reading plaintext credentials.
- For local development **only**, set `CC_INSECURE_LOCAL=true`, use a local auth/session path, and set the configured origin to `http://localhost:5173`. This uses a non-Secure `cc_session` cookie on localhost. Never enable this setting in production.
- `/healthz` is a minimal loopback-only deployment probe; it is not proxied by the public Caddy API route. `/api/health` remains authenticated.
- `/usr/local/bin/deploy-guppy-command-center` installs dependencies, builds the frontend, restarts `guppy-command-center.service`, and probes `/healthz`.

### Verification

```bash
cd server && npm ci && npm test
cd ../web && npm ci && npx playwright install chromium && npm run test:e2e
npm run build
```

Browser tests build to `web/.test-build`, run a dedicated loopback fixture on port 8799, and use test-only credentials and data. They never contact live Notion/Google or mutate production data. Tests cover desktop/mobile login, reload, logout, browser back, remember-me cookies, failed/network requests, session expiry, cross-tab logout, and login/session-check races. API tests additionally cover origin checks, rotation, absolute expiry, rate limiting, persistent sessions, and credential-change revocation. Password-change tests cover current-password verification, confirmation, UTF-8 byte limits, all-session revocation, new/old login behavior, persistence through restart, file permissions, write failure, concurrent changes, desktop/mobile dialogs, focus restoration, cross-tab sign-out, and ambiguous network failures.

Known dependency audit findings outside the auth additions: the Google client chain retains a moderate `gaxios`/`uuid` advisory; the existing Vite 5 development server has Vite/esbuild advisories requiring a major upgrade. No new auth dependency advisories were reported. The production frontend is a static build, not a Vite server.
