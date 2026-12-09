# Integrated Chat Workspace Implementation Plan

> **For Hermes:** Use subagent-driven-development skill to implement this plan task-by-task.

**Goal:** Replace floating chat with optional dock/full-page chat, collapsible navigation, private durable drafts, stable reading position, and explicit dashboard references while preserving the existing conversation.

**Architecture:** Keep the existing authenticated Hermes chat transport and source systems. Add a private account/device-bound, revisioned draft workspace endpoint that does not invoke Hermes. Keep composer and reference state in the authenticated provider, not layout components; persist only non-sensitive layout metadata locally. Desktop uses independent navigation/chat controls and a minimum workspace width, with full-page fallback on smaller windows; mobile gets a Chat tab.

**Tech Stack:** Existing React 18/Vite, Express, Node test runner and Playwright. No Hermes configuration or tool changes, real task/calendar/mail mutations, or production conversation test submissions.

---

## Acceptance criteria
- Sidebar expands/collapses to an accessible icon rail, including permanent Chat control, utility menu, and visible sync failures.
- Docked desktop chat shares layout rather than covering data, resizes accessibly, and cannot crush the main workspace. Full-page chat available; mobile Chat tab replaces popup sheet/bubble.
- Navigation collapse, chat visibility/width preferences are independent and per browser/device. No unexpected auto-expansion when closing chat.
- Same authenticated saved conversation, approvals, clarification, Stop, reconnect, logout and session expiry remain functional.
- Draft text/reference chips survive layout close, navigation and reload. No draft/transcript text in localStorage/sessionStorage. Save failures/conflicts are explicit; pending saves cannot resurrect sent text or overwrite another tab silently. User/device-isolated storage; revisions enforce stale-write rejection. Clear authenticated memory on logout.
- Transcript follows new output only at bottom. Reading an older answer is not interrupted; Jump to latest available. Reading position survives layout changes/reload using metadata only.
- Explicit Ask GUPPI actions on tasks, emails and calendar details attach removable type/id/title references, open chat and do not submit. References do not change as navigation changes. Send sanitizes/bounds reference context; labels remain untrusted data. Reference chips can reopen existing items. Safe response links can point back to attached items; no HTML execution.
- Existing email completion/archive and ordinary dashboard operations unchanged. No new classifier, new task store, separate conversation threads or scheduled changes.

## Task 1: Private durable workspace API
Files: server/chat-workspace.js (new), server/chat-router.js, server/chat-service.js, server/chat.test.js, server/chat-workspace.test.js (new), server/package.json.
1. Write isolated Node tests for authenticated GET/PUT workspace, exact-origin writes, validation, restart persistence, username/device isolation, revision conflict and bounded references.
2. Run `node --test chat-workspace.test.js chat.test.js` and capture RED.
3. Add workspace GET/PUT methods independent of RPC. GET /api/guppy/workspace?deviceId=<uuid>; PUT body {deviceId,revision,text,references}. Return {revision,text,references}. Empty workspace revision 0; successful writes increment revision. Restrict references to at most three {type: task|email|event,id,title}, strip unknown fields and controls, bound ID/title lengths. Use private atomic disk storage and serialized synchronous CAS, no client-provided paths/usernames.
4. Allow sanitized references plus view chat in dashboardContext, and safe internal reference link convention #ref/<type>/<encoded-id> in prompt context.
5. Run focused tests to GREEN, then full server tests. Parent reviews and commits integrated changes.

## Task 2: Provider-owned draft and reading state
Files: web/src/state/guppy.js, web/src/api/client.js, web/tests/auth-server.mjs.
1. Add GET/PUT client methods and isolated fixture implementation with revision reset/conflict tests.
2. Move draft/ref state to useGuppyChat; assign non-secret persistent device ID cc-workspace-device. Load/save privately through API; debounce saves, serialize in-flight operations, version each local edit, clear confirmed submitted text only if unchanged, and persist that clear in order. Preserve errors and offer retry/conflict recovery instead of overwriting. Flush on close (provider remains mounted) and pagehide with keepalive where possible. Never persist text in browser storage.
3. Expose shared UI contract: draft, setDraft, references, attachReference, removeReference, workspaceReady, draftStatus, draftError, retryDraft, reloadDraft, openChat, openRequest, readingPosition, saveReadingPosition. openChat(reference?) increments openRequest and attaches an explicit reference if supplied. send(text?,extra?) includes current references and clears only the exact confirmed draft, retaining references until explicitly removed. All callbacks stable where used by effects.
4. Reading metadata only stored in sessionStorage under cc-reading-position, account-scoped and removed on authenticated provider unmount.
5. Verify browser draft close/reload, failed save/submission, conflict and no sensitive storage tests.

## Task 3: Responsive integrated surfaces and explicit references
Files: web/src/components/desktop/{DesktopApp,Sidebar,GuppyPanel}.jsx; web/src/components/mobile/{MobileApp,Sheets}.jsx; web/src/components/shared/{GuppyConversation,EmailSection}.jsx; web/src/components/shared/guppy.css; task/event detail components; web/tests/chat-workspace.spec.js.
1. Write a failing Playwright collapse/dock test and run against existing UI.
2. Build accessible compact nav with visible labelled toggle and utility menu, with existing Sign out/Change password remaining reachable. Store only layout preferences locally under cc-layout key.
3. Add optional right-hand in-flow dock, independent collapse and keyboard/pointer resize. Main workspace minimum width; offer full-page chat when dock cannot fit. Mobile Chat bottom-tab opens same full-page conversation, not a sheet. Existing test helper Open GUPPI chat accessible control remains possible. Close returns to previous view without clearing composer.
4. Shared conversation uses provider draft/references, explicit save status and errors, reference reopening, safe internal/external response links, non-stealing transcript scroll and Jump to latest. Persist reading anchor metadata, not text.
5. Add Ask GUPPI to task, email and event details, never auto-submit. Keep selected context explicit rather than inferred from changing navigation.
6. Run build and focused UI tests after parent hook/fixture integration, then broader suite. Child does not deploy, push or mutate live integrations.

## Task 4: Reviews, regression and deployment
1. Spec reviewer checks complete acceptance criteria; address gaps before quality review.
2. Quality reviewer checks races, persistence/privacy, auth, responsive geometry, focus/keyboard and source-system invariants. Fix important findings and re-review.
3. Run `npm test` in server; `npm run test:unit && npm run test:e2e` plus build in web; `git diff --check`.
4. Commit/push exact reviewed head; use existing deployment workflow. If SSH transport fails, use existing local deployment script without changing infrastructure.
5. Verify live auth/read-only chat history, reference navigation, sidebar/dock geometry, mobile composer/viewport and draft endpoint GET, without sending to the real conversation or altering real drafts/tasks/mail/calendar. Temporary auth sessions revoked. Verify service health and remote head; report actual tests and limitations.
