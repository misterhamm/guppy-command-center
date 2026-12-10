# Personal Calendar Completion Implementation Plan

> **For Hermes:** Use subagent-driven-development skill to implement this plan task-by-task. If delegation is unavailable, keep the same spec/quality gates in the parent with isolated tests and live read-only verification.

**Goal:** Show all-day and multi-day events, browse any week, and place today's calendar before other Overview content on desktop/mobile, without modifying Google events.

**Architecture:** Preserve the default current-fortnight feed for Overview/Now; request a separately selected fortnight via a validated `weekStart` Monday. Slice each Google event into the 14 intersecting date groups while retaining its original ID and full interval. Share navigation, agenda rendering, and the top Overview widget; retain bounded browsed data for event details without replacing today's feed.

**Tech Stack:** Existing Node/Express/Google REST, React/Vite, native Date/Intl, Node test runner and Playwright. No new credentials, scopes, dependencies, or provider configuration.

---

### Task 1: Date ranges and source projection
**Files:** `server/sources/gcal.js`, `server/tz.js`, new `server/calendar-range.js`, `server/calendar.test.js`.
1. Add failing tests for all-day exclusive end, spanning timed events, midnight boundaries, DST, events crossing either query edge, original-ID preservation, and explicit future weeks.
2. Run `cd server && node --test calendar.test.js` and observe failures.
3. Validate real ISO Mondays (1900–2200); `getCalendar(weekStart)` requests exactly 14 local-calendar days and paginates. Expand only the bounded 14 output dates. Each slice retains `id`, `allDay`, original `startDate/endDate` (inclusive last displayed day), `startAt/endAt` for timed events, `dayISO`, `startMin/endMin`, and continuation flags. All-day `startMin=0,endMin=1440`; sort all-day first.
4. Re-run source tests; confirm no remote mutations.

### Task 2: API integration
**Files:** `server/index.js`, `server/mockData.js`, `web/tests/auth-server.mjs`.
1. Accept optional `GET /api/calendar?weekStart=YYYY-MM-DD`; reject invalid/duplicate/non-Monday values with 400 before calling Google. Keep default response compatible.
2. Cache by validated Monday, cap calendar-range entries, and retain existing Notion event matching. Mock date groups support the same range contract.
3. Browser/live checks must cover invalid queries, source=gcal, default and future 14-day ranges; only GET calendar requests are permitted.

### Task 3: Shared presentation and navigation
**Files:** `web/src/lib/calendar.js`, `enrich.js`, new `calendar-dates.js`, new `state/calendar-navigation.js`, `state/store.jsx`, `api/client.js`, shared `CalendarAgenda.jsx`, `CalendarToolbar.jsx`, and `calendar.css`; desktop/mobile calendar views and event details.
1. Add failing browser tests for All day labels, full interval details, selected-day context on repeated multi-day IDs, excluding all-day entries from Now/Up next, and navigation outside baseline.
2. `currentAndNext` ignores all-day entries. A range label makes repeated day slices understandable. Today's past logic never treats an all-day entry as a timed meeting.
3. Keep selected-week data separate from baseline. Previous/following arrows, This week/Next week shortcuts, and a date picker select Mondays. Ignore late responses to old selections, expose loading/error/retry rather than an empty-week claim. Bound in-memory ranges and never persist private calendar contents in browser storage.
4. Details/reference lookups can see baseline and loaded browsed weeks; event IDs remain Google IDs, not synthetic IDs. Event clicks carry optional day context.
5. Run focused calendar and chat-reference tests.

### Task 4: Calendar first on Overview
**Files:** desktop `TodayView.jsx`, mobile `MobileToday.jsx`, shared `OverviewCalendar.jsx`, `calendar.css`.
1. Test that the Calendar region is the first Overview section, above quick capture/life areas/email/tasks, at desktop and phone sizes.
2. Replace duplicate old strips/now-line with one responsive, accessible Today widget. Display all-day and timed entries, a Week view link, and honest unavailable/loading/empty states.
3. Keep every other task/email section and action intact. Use native theme-aware scrollbars if a busy day's cards need a bounded scroll area.

### Task 5: Regression, publication and live read-back
1. Run server/unit/browser suites and `git diff --check`. Verification builds must use `.test-build`, never overwrite live `dist` outside deployment.
2. Review spec compliance, then source quality/security: timezone/date-only semantics, exclusive ends, bounded caches, stale responses, original IDs, no calendar writes, responsive layout and usable details/links.
3. Commit/push only intended files; wait for exact-head deployment success.
4. Verify public HTTPS with a temporary login session: current/future source=gcal, 14 days, Calendar above other Overview content, no overflow, real existing event detail navigation, no business writes. Revoke the session and retain no test changes to user data.
