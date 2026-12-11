# Guppy Command Center

A private, authenticated personal command center for Chris: a fast visual dashboard over tasks, calendar, life areas, and the Guppy assistant.

Built from the design handoff in [`design_handoff_command_center/`](design_handoff_command_center/README.md) — see `design-brief.md` there for the product spec.

## Structure

- **`web/`** — React + Vite SPA. One responsive app: desktop layout (sidebar nav) at ≥900px, the mobile composition (bottom nav, sheet stack, swipe actions) below. Ships as static files. PWA manifest included for home-screen install.
- **`server/`** — small Node/Express API that the SPA talks to:
  - `GET /api/tasks` · `POST /api/tasks` · `PATCH /api/tasks/:id`
  - `GET /api/projects` (read-only)
  - `GET /api/calendar` (this week + next week, Mon–Sun); optional `?weekStart=YYYY-MM-DD` selects a real Monday
  - `POST /api/guppy/voice-test` (isolated free audio diagnostic)
  - `POST /api/guppy/voice/transcribe` · `POST /api/guppy/voice/send` · `GET /api/guppy/voice/reply?admissionId=ID` · `POST /api/guppy/voice/speak`
  - `GET /api/guppy/chat` · `POST /api/guppy/chat` · `GET /api/guppy/events` (SSE) · `POST /api/guppy/stop` · `POST /api/guppy/respond`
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
| Google Calendar (read-only) | `server/sources/gcal.js` | Set `GOOGLE_CALENDAR_ID` + server-side credentials. Both weeks include Monday through Sunday, using dashboard-timezone midnight boundaries and all Google result pages. All-day and timed multi-day events appear on each intersecting date, keeping original Google IDs and full intervals. All-day Google end dates remain exclusive when projecting the inclusive displayed range. Extract conferencing links for join chips; `Placeholder:` titles get the placeholder treatment. |
| GUPPI / Hermes chat | `server/hermes-rpc.js`, `server/chat-service.js` | Uses the existing default-profile Hermes native gateway over loopback, with single-use tickets obtained server-side through `hermes gateway attach --json`. Same configured agent, memory and tools; a dedicated Command Center conversation, separate from Telegram. No canned fallback. |

Task/calendar routes select configured adapters automatically. Chat always requires the real local Hermes gateway and returns an explicit unavailable error if it cannot connect.

## Product rules ported from the handoff

`web/src/lib/` holds the agreed derived logic, parameterized by the real clock:

- `dates.js` — `dueMeta` (due labels + lateness), day/time formatting
- `logic.js` — cadence staleness (`isStale`, `nextLate`), radar severity ordering (`defaultRadarOrder`), **custom-order reconciliation** (`reconcileRadarOrder` slots newly synced projects into the user's saved order by severity — never appends blindly or resets), `parseQuickAdd` (deterministic NL capture, no LLM)
- `themes.js` — light/dark palettes (kept in sync with the CSS variables in `styles.css`)

Main workspace, mobile content, sidebar, and chat transcript use slim, theme-aware native scrollbars, with a standards fallback and native forced-colors behavior. Collapsed navigation controls are 44px squares with centered SVGs; the chat activity badge is positioned independently so it cannot shift the icon.

Client-side persisted state: theme/text-size preferences, `cc-radar-order`, `cc-sweep-done`, and non-sensitive layout/device metadata described below (localStorage).

## Personal calendar

Calendar is the first Overview section on desktop and mobile, ahead of quick capture, life areas, email, and tasks. Today's all-day/timed entries share event cards with the full agenda, including conferencing links, AM/PM times, continuation labels, and full multi-day date spans. Overnight details include both endpoint times and the configured timezone abbreviation. Busy days use bounded native scrolling rather than an unbounded dashboard section.

The Calendar tab has previous/following week arrows, This week/Next week shortcuts, and Go to date (opens that date's Monday). Navigation supports 1900–2200 without modifying Google events. Mobile Add task lives in this toolbar instead of floating over event text. Calendar remains read-only; editing events stays in Google Calendar.

- `GET /api/calendar?weekStart=YYYY-MM-DD` requires one valid Monday. Invalid/non-Monday/duplicate selectors are 400s before provider access. Both returned weeks have seven date groups; the query uses timezone-aware, exclusive midnight boundaries and every Google result page.
- Each event retains its original `id`, full `startDate/endDate` (inclusive last date), and, for timed entries, `startAt/endAt`. Day slices carry `dayISO`, `startMin/endMin` clamped to 0–1440, and continuation flags. Expansion is bounded to the 14 returned dates, including events overlapping either query edge.
- All-day entries sort first and never occupy timed Now/Up next. Valid zero-duration appointments retain their original timestamp, show one time, and do not acquire an invented duration or Now slot. Empty states say No events only for loaded groups; loading and failed fetches remain explicit, with Retry for browsed weeks.
- Today's default feed remains separate from browsing, so jumping into another month cannot change Overview/Now. Late responses from abandoned selections are ignored. The server retains at most 16 cached calendar ranges; the browser keeps eight loaded weeks in memory, not browser storage. Loaded browsed events remain resolvable from details and explicit chat references. Ordinary clicks retain the selected date for repeated multi-day IDs.

## Free voice check (diagnostic)

Open Chat, then **Voice check** in its connection header. Tap **Start recording**, allow the microphone, say a short sentence, and **Stop and check**. The check shows a transcript and speaks a labelled diagnostic echo; it does not submit an agent turn, answer calendar/task questions, modify tasks, or consume the private chat draft. **Play reply** remains available if the browser blocks autoplay.

- Authenticated same-origin `POST /api/guppy/voice-test`, mounted before the chat JSON parser. No browser-selected profile, provider, path, URL, text prompt, or Hermes credential.
- Existing default-profile Hermes audio APIs only, over loopback. Local transcription and free Edge synthesis must be selected before each speech stage; other provider settings are refused rather than switched or silently billed. No paid live-session endpoint is used, and no Hermes settings/dependencies were changed.
- The dialog discloses that audio is transcribed on the server and the transcript is sent to Microsoft's free Edge speech service. Audio/transcripts are not saved by this app or added to chat. Existing provider retention policies still apply.
- Maximum 12-second recording, 1 MiB upload, one processing slot and ten checks per ten minutes. Pipe-only ffmpeg decoding validates the media and caps decoded duration before transcription; no upload files are retained by the app. Recheck account validity before returning a private result.
- Close, Cancel, page hiding and unmount stop microphone tracks/playback, abort requests and ignore late grants/results. The dialog restores focus to its opener. Timing distinguishes reply readiness from actual browser playback start.
- Automated browser runs use explicit fake capture/audio fixtures. Live synthetic speech verifies the deployed backend and media path, not the user's physical microphone, speakers, noise conditions or actual Comet build. This is not continuous conversation, wake-word or background mode.

## Foreground hands-free voice

Open **Chat → Voice → Start hands-free** once. Qualified speech followed by about 1.4 seconds of quiet sends automatically through the same voice admission/speech path. After the actual spoken reply finishes, a short echo-tail delay re-arms listening. Manual **Record message / Stop and send** remains available, and **Send now** can end an automatic capture early. **Pause / Resume / End hands-free** control local capture and playback, not already admitted work.

- A self-hosted AudioWorklet collects microphone PCM locally, with a small pre-roll to preserve the first syllable. An energy/noise-floor detector requires sustained voiced evidence and ignores silence/brief bursts. It is not speaker recognition: background conversation/TV and some noises can still trigger a turn. The dialog warns about this; use Pause when needed. Natural pauses and real room noise require user testing.
- Idle audio is never uploaded. Utterances are bounded to twelve seconds and encoded as mono 16 kHz WAV for the existing authenticated decoder. The cap stops for explicit transcription/review, never automatic admission; it pauses the loop. A minute without qualified speech pauses listening. No new dependency, provider, Hermes setting or voice-provider fee is introduced.
- The microphone is closed during transcription, model/tool work, approval/clarification, synthesis and playback. No interruption-by-speaking/barge-in, wake word, background or locked-screen operation is included. Only actual playback completion may re-arm; ready-but-blocked audio does not count as played. Existing approval/clarification cards remain explicit and usable.
- Close/hide/logout/unmount, user pause/end, lost/interrupted capture, connection/conversation changes, failed or uncertain requests and autoplay denial cannot silently re-arm. Late grants/results are generation-guarded. Speech-only retry does not resubmit a model request. A paused user session requires an explicit Resume; previously admitted work still appears in ordinary chat.
- Browser tests use controlled synthetic microphone PCM through the real worklet to exercise multiple automatic turns, short noise, no-mic-while-working, approvals, limits, failures, late grants, autoplay and short/enlarged phone controls. A separate isolated proof uses actual synthesized speech, local transcription, two owned native model replies and real Edge synthesis/browser playback. These prove software/media transport, not a user's hardware/noise behavior. Production smoke tests must not admit synthetic commands into the user's active conversation.

## Speaking readiness and latency diagnostics

The Voice dialog keeps a prominent, sticky **Your turn / Thinking / Speaking / Paused / Mic off** indicator. Your turn is gated on actual microphone PCM arriving, not merely permission or graph construction. An optional **Ready sound** is generated locally in the already-running capture AudioContext; it makes no provider request and opens no extra microphone/context. Turning it off leaves visual guidance. The mic remains off during agent work and speech; this does not add barge-in.

**Timing breakdown** shows ephemeral monotonic wall-clock stages: end-of-speech pause, transcription/network, admission, GUPPI/completion delivery, speech preparation/network, audio start and total to actual first audio. Total starts at the detected speech end (or manual recording stop), not after transcription. Waiting phases show elapsed seconds. Model/tool work, network, user review and retries can contribute; this is not a model-only inference benchmark. No metrics/audio/text/IDs are written to browser storage by this instrumentation.

Completion snapshots wake a single-flight check of the exact owned receipt immediately, with a bounded timer fallback for missed frames. A hint or latest bubble is never a completed/spoken answer. Cancellation removes timers/listeners and ignores late results. Ordinary voice conversation carries a per-turn request to answer directly without nonessential diagnostics/note maintenance; requested work and required tools/skills/approvals are unchanged. No model, history, provider, dependencies or Hermes settings change.

Benchmark short synthetic speech before/after in isolated native conversations, preserve both samples, and distinguish endpoint/polling overhead from variable agent time. Do not claim the user's reported delay is solved or the whole loop is faster when measured samples do not support that conclusion. Long shared development history and tool work remain relevant to real conversational latency. Hardware/noise and actual ready-sound experience require user confirmation.

## Manual voice and shared admission/speech safeguards

Open Chat and **Voice**, then **Record message** → **Stop and send**. GUPPI answers through the same conversation/model/memory/tools and speaks its completed response. Record again to continue. This manual fallback uses foreground-only, explicit turn-taking rather than hands-free endpoint detection. At twelve seconds recording stops for transcription/review; it does not automatically send. Browser autoplay restrictions leave audio controls and **Play reply** available.

- Uses the existing local transcription and free Edge speech, with no provider, dependency or Hermes configuration changes. This adds no paid voice service; the existing chat model/provider is unchanged. Spoken messages remain in normal chat history; audio is not retained by this app. The dialog discloses server-side transcription and Microsoft's handling of synthesized reply text.
- Voice sends bypass draft consumption and never attach draft images. Typed text, images and explicit reference chips remain intact; pinned references still accompany voice context. A per-turn presentation hint requests natural concise speech without replacing the session/system prompt. Approval and clarification cards remain usable inside the dialog, including Allow once/Deny and free-text answers. **Stop GUPPI** still targets the current turn.
- The account's private mapping keeps at most 256 voice admission bindings, with a payload hash for restart-safe replay. Reply/speech endpoints accept only an admission ID, never arbitrary text or a native session/profile/model/RPC selector. The authoritative `prompt.receipt` must identify the owned session/admission, be terminal with outcome completed, and supply `result.final_response`. Pending/unknown/interrupted/failed results, the latest unrelated bubble, partial text, tools and hidden reasoning cannot become spoken success.
- Speech is formatting-cleaned and bounded to a short excerpt, with an explicit full-reply-in-chat note for long answers. Speech-only retry never resubmits the model request. Each speech/send route is rate-limited to 60 requests per fifteen minutes, and provider gates, media limits, no-store responses and post-processing authentication rechecks also apply.
- Closing, hiding the page, cancelling capture, logout or unmount stop microphone tracks and playback, invalidate late permission grants/results, and abort speech requests. Already admitted work continues in normal chat. Nothing reconnects or resends an uncertain message automatically.
- Browser fixtures cover desktop/phone/short-screen layout, draft/image/reference preservation, approval/clarification, capture cleanup and autoplay. A separate real synthetic-audio proof transcribes, admits a harmless tool-free request in a uniquely created native conversation, synthesizes its exact completed reply, and checks restart/replay. This is not proof of a particular user's physical microphone, speakers or browser build. Live verification must not insert test prompts into the user's active conversation.

## GUPPI chat

The composer uses matched 44px attachment/Send/Stop controls and a vertically centered single-line input. Text expands automatically for multiline drafts up to its 140px cap, then scrolls; width/font changes recalculate the fit without clearing the draft or resetting its reading position. Draft status is one centered line below the composer, without the repeated conversation-identity footer.

Use **Chat** in desktop navigation or the mobile bottom bar. Desktop chat docks beside the workspace, with pointer/keyboard resizing and a full-page option. Collapse the left navigation into an icon rail to reclaim width; its utilities menu keeps account/theme/text controls accessible and sync failures remain visible. If the split cannot preserve the main workspace minimum width, chat uses the full-page layout instead. Mobile chat is a full-page tab, not a dismissible sheet. Text replies stream live, conversations persist in Hermes across refreshes and Command Center API restarts, and all tabs share the same per-account conversation. The default Hermes profile supplies the agent, model, memories, skills, and integrations; this does not merge the Telegram transcript.

- Requires Node 22+ (native WebSocket client) and a running compatible Hermes native gateway advertising `durable-admission-v1`. No additional Node dependencies, API key, public port, or Hermes configuration change is needed.
- `CC_HERMES_CLI` optionally overrides the Hermes executable, which defaults to the installed VPS launcher `/usr/local/lib/hermes-agent/.hermes/bin/hermes`. The launcher discovers the current gateway port, so gateway restarts do not require hardcoding a port.
- `CC_CHAT_DIR` defaults to `/var/lib/guppy-command-center/chat`. Private `0700` directory, `0600` per-account mappings store durable session/create-request IDs and private image-turn caption/attachment bindings; the transcript lives in Hermes, not localStorage. Preserve this directory across deploys. Browser requests never choose arbitrary Hermes session IDs.
- A message includes a bounded, allowlisted context sidecar: current view, browser timezone, open-task count, and up to three explicitly attached task/email/event references. **Ask GUPPI** adds a removable reference without sending a message; navigation does not silently replace it. Legacy clients can still supply selected-task context. All labels are explicitly untrusted data; the agent still uses its integrations to retrieve current details. The clean user text remains the visible transcript.
- Approval cards expose **Allow once** and **Deny**, never permanent permission. Clarification cards support choices and free-text answers. **Stop** interrupts the current execution generation. Native secret/sudo prompts and other unsupported UI interactions are refused rather than silently auto-approved.
- All routes reuse the Command Center session and origin checks. SSE streams check the persistent login store before every event/heartbeat, including credential-version revocation; logging out/expiry removes private UI and closes its stream. Tool argument/result bodies and hidden reasoning are not forwarded into chat UI.
- Reconnect resumes the same stored session, does not automatically resend user messages, and never substitutes a fabricated assistant answer. Only server transcript snapshots mark replies as completed. The UI shows the latest 200 user/assistant messages; earlier history remains in Hermes.
- Private drafts and pinned references live in `/var/lib/guppy-command-center/chat-workspaces/`, scoped to the authenticated account and a non-secret browser/device UUID. Preserve this private directory across deploys. `GET /api/guppy/workspace?deviceId=UUID` reads; `PUT /api/guppy/workspace` saves `{deviceId,revision,text,references,images}` (image IDs, not pixels) with atomic fsynced writes and stale-revision rejection. These routes never invoke Hermes. Draft text is never stored in localStorage/sessionStorage. Status/error/retry/conflict UI makes failed saves explicit; a confirmed prompt consumes only its exact saved draft revision, never newer text typed during submission. Drafts remain device-specific rather than overwriting the phone draft from a desktop.
- `cc-layout`, `cc-mobile-view`, and `cc-workspace-device` contain only local layout settings and a random identifier. Account-scoped `cc-reading-position:*` sessionStorage holds only message-anchor/offset metadata, clears with authenticated provider unmount, and survives ordinary reloads. Transcript output follows only when the reader is at the bottom; otherwise **Jump to latest** is available. Layout close/reopen never discards composer state.
- Reference chips reopen current dashboard items. Assistant links using `[title](#ref/task/ENCODED_ID)` (also `email`/`event`) open only known local entities; unavailable items show a notice, not a mutation. HTTPS response links open with opener isolation. HTML and unsupported link schemes remain inert text.
- Both user and assistant messages (including streaming replies) render Markdown through `react-markdown`, `remark-gfm`, and `remark-breaks`: headings, emphasis, lists, quotes, fenced/inline code, tables, disabled task-list checkboxes, and safe links. Raw HTML is never executed; remote image URLs render descriptions without network requests. Internal reference links keep the existing entity checks. Formatting is display-only: saved message/draft text is unchanged. Completed Markdown messages are memoized so streamed tokens do not repeatedly parse the entire history. Composer and messages share a text-size variable; mobile retains a 16px base to avoid input-focus zoom.
- Paste images into the composer or use **Attach image** (also a mobile fallback). Preview/remove before Send; image-only messages are supported. Up to four PNG/JPEG/WebP images, 5 MiB input each. Wait for **Draft saved** before closing/reloading. Images persist in the account/device draft, and sent thumbnails survive reconnect/restart. Capturing the turn before autosave prevents typing the next draft from silently dropping the image on the submitted one.
- `POST /api/guppy/images` validates and normalizes image bytes using the existing Hermes Pillow runtime, strips embedded metadata, and returns only an opaque account-bound ID. `GET /api/guppy/images/:id` requires the current login, enforces account ownership, sends no-store/nosniff headers, and never accepts filesystem paths or remote image URLs. Private `CC_CHAT_DIR/images/` storage has a 256 MiB / 2,000-file per-account cap, 25-megapixel decoding limit, serialized bounded decoding, and rate-limited uploads. Removing a thumbnail detaches it from the draft; it is not a secure erase of uploaded server storage. No automatic expiry deletes saved drafts or sent images.
- Only Send stages validated bytes with native `image.attach_bytes`, then binds the returned `{path,mime}` entries to that exact `prompt.submit`. Upload/preview alone never submits a prompt. Private durable bindings project thumbnails into the native transcript without exposing gateway paths. History reads use bounded `session.transcript` pages with `inline_images:false`, not repeated inline/base64 image payloads. The image validator resolves Hermes's installed runtime through its machine launcher boundary; it does not pin a disposable dependency generation or install a separate image library.
- This version supports text, raster images and manual/hands-free foreground voice, not arbitrary file uploads, conversation switching, or an arbitrary Hermes administration/RPC endpoint.

## Curated email review and check-off

The Overview's **Important email** section (up to six items) and desktop/mobile
**Email** tab share `GET /api/email-review`. The authenticated read-only adapter
projects the existing scheduled review's `state.json` and completed-run sender
metadata under `/root/.hermes/email-review/`; it does not scan Gmail or run the
triage helper. Only action/read/waiting/optional findings are presented as important,
not generic retained `hold` mail. Existing closed queues are hidden.
The Email tab uses one full-width row per message, grouped by disposition, with
check-off on the left and Gmail/task links on the right on desktop. Actions wrap
below the summary on mobile; full summaries remain readable. The Overview keeps
its separate card layout.

Live Notion task status, title and due date override the scheduled snapshot.
Done/Cancelled and missing/archived tasks stay hidden; manually tracked obligations
without a verified Gmail source remain in To-do rather than being presented as
email. The Notion `Link` URL property is read, not modified. Gmail links appear on
email cards, task rows/cards and task editors. Multiple original sources are retained;
URLs are restricted to HTTPS `mail.google.com` without embedded credentials.
Legacy `/mail/u/email-address/` URLs are translated only at the rendering boundary
to `/mail/?authuser=email-address`, preserving the original message fragment and
source records. Google returns 404 for the old email-address path. This fixes the
web URL; it does not promise native Gmail-app routing.

Both email surfaces have a check-off button. `POST /api/email-review/complete`
accepts only the existing item ID. Task-linked items mark that exact Notion task
Done and independently read it back; already terminal tasks are not reopened or
rewritten. Other curated items use the existing locked `pilot.py close --key`
command and verify `queue[key].closed` from disk, so the scheduled triage also
stops resurfacing them. Generic holds and unknown IDs cannot be checked off through
this completion-only endpoint. No Gmail mark-read, archiving, sending or deletion occurs
through the ordinary check-off control.

Cards remain visible and disabled while saving, disappear from both views only
after verified success, and show an inline retryable error on failure. Task cache
invalidation and client mutation revisions keep old refreshes from resurrecting
completed items. The write shares the existing login/origin guard. Tests use
isolated queue files and fake Notion tasks; production verification never completes
an arbitrary real obligation merely to test the button.

The page shows the last completed scan time, unfinished-run and stale-review warnings,
and explicit unavailable/empty states. Previously identified items are not claimed to
be new or confirmed incomplete. Refresh/polling reads findings only; it never marks
mail read, archives/dismisses messages, creates tasks, or changes triage schedules,
classifications, state, or delivery. Sender metadata is shown only when available.

Regression coverage: `server/email-review.test.js`, `server/email-completion.test.js`,
`web/tests/email.spec.js` and `web/tests/email-completion.spec.js`.
Browser fixtures are isolated from live integrations; production verification should
read the actual authenticated endpoint and both responsive layouts without mutating
Gmail or Notion.

### Explicit Complete & archive

A separate **Complete & archive** button on both email surfaces completes the
existing task/queue first, then removes only `INBOX` from its exact source messages.
It does not change `UNREAD`, other labels, threads, future replies, scheduled
classification rules, or OAuth scopes. The backend verifies the Gmail account and
every target's message/thread identity. Review links are **thread** URLs: they are
never treated as message IDs. Exact IDs come from committed run inputs + decisions
bound to that obligation, or the audited baseline manifest. If provenance is missing,
the action fails before completion and ordinary check-off remains available.

- `POST /api/email-review/archive`: `{ id }`, never client-supplied message IDs.
- `GET /api/email-review/archive-actions`: latest ten durable action summaries plus all unresolved recovery actions, which never age out of the recent-success cap.
- `POST /api/email-review/archive/:operationId/retry`: `{}`.
- `POST /api/email-review/archive/:operationId/undo`: `{}`.

Write-ahead journals live outside the repo in
`/var/lib/guppy-command-center/email-actions/` (directory 0700, files 0600), with
atomic, fsynced updates before each Gmail effect. The single Node service serializes
these actions. Retries reconcile read-backs and never repeat verified completion.
Already archived messages are not added to Inbox by Undo. Undo only restores Inbox
membership affected by this operation, preserving subsequent label changes and
never reopening the completed task/queue. Interrupted or partial archive/restore
results remain available in **Recent archive actions** at the bottom of the Email
tab, collapsed by default, including after reload/restart. Overview never displays
the full receipt history. Successful actions show an eight-second notification with
Undo when available; recovery stays in the durable history after the notification
expires. Incomplete/error results keep a compact persistent notice with a direct
link that opens and scrolls to Retry/Undo controls.
The ordinary check-off continues to have no Gmail effect.

Tests use isolated journals and an explicit fake Gmail transport for label mutations;
read-only live checks verify account access, exact source plans, and deployed routes.
Do not complete/archive an arbitrary real obligation merely to test the controls.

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
cd ../web && npm ci && npx playwright install chromium && npm run test:unit && npm run test:e2e
npm run build
```

Browser tests build to `web/.test-build`, run a dedicated loopback fixture on port 8799, and use test-only credentials and data. They never contact live Notion/Google or mutate production data. Tests cover desktop/mobile login, reload, logout, browser back, remember-me cookies, failed/network requests, session expiry, cross-tab logout, and login/session-check races. API tests additionally cover origin checks, rotation, absolute expiry, rate limiting, persistent sessions, and credential-change revocation. Password-change tests cover current-password verification, confirmation, UTF-8 byte limits, all-session revocation, new/old login behavior, persistence through restart, file permissions, write failure, concurrent changes, desktop/mobile dialogs, focus restoration, cross-tab sign-out, and ambiguous network failures.

Chat unit/API tests use a fake RPC transport and browser tests use an explicitly isolated fixture. Separate live checks verify actual model streaming, tool execution, dashboard context, clarification answers, restart persistence, and the production HTTPS route.

Known dependency audit findings outside the auth additions: the Google client chain retains a moderate `gaxios`/`uuid` advisory; the existing Vite 5 development server has Vite/esbuild advisories requiring a major upgrade. No new auth dependency advisories were reported. The production frontend is a static build, not a Vite server.
