# MAXandra Part 133: Contacts, Notifications and Full Audit Plan

> **For agentic workers:** Execute task-by-task, verify each fix, and do not push to Amvera or origin. Preserve existing uncommitted work in the working tree.

**Goal:** Make phone contacts automatically discoverable/addable/messageable without friendship, make notifications immediate with OS sound and background/closed delivery, and audit/fix the whole messenger without regressions.

**Architecture:** Keep the existing React/Vite client, Node/SQLite server, Capacitor/Tauri shells and sync operations. Reuse `phone_contacts`, `/api/contacts/suggestions`, existing direct-chat creation and push infrastructure. Fix at root cause with minimal diffs and regression tests.

**Tech Stack:** React 18, TypeScript, Vite 6, Node 22 ESM, Express, better-sqlite3, ws, Capacitor 7, Tauri 2, Flutter pilot, Android Gradle, Playwright/ADB.

**Spec:** User request 2026-12-26 (contacts auto-discovery + write without friendship; immediate notifications without visiting settings; OS notification sound; background/closed delivery; repeat full audit of all messenger subsystems; test on connected phone and PC; no push).

## Global Constraints

- Do not push to Amvera or origin/main.
- Preserve existing uncommitted changes (contacts sync, privacy fixes, reducedMotion prefs).
- Fix only confirmed root causes; add regression coverage for non-trivial changes.
- No destructive DB/account operations on user production data; test against isolated local server/DB or existing dev containers only.
- Use explicit model `foreverbest/deepseek-flash` for subagents.

## Review Focus

- Contact phone normalization (`8` vs `+7`, 10-digit tails), duplicate contacts, missing names and privacy/block filtering.
- Notification opt-in defaults and legacy stored `notifications=false`/`sound=false` behavior, plus permission prompts on first login.
- Android notification channel sound, `POST_NOTIFICATIONS`, FCM background/terminated delivery, data payload handling and OS DND/sound settings.
- Direct chat creation/messaging to non-friends and blocked-user enforcement.
- Push registration/token lifecycle across logout/login and multiple devices.

---

### Task 1: Baseline and preserve current work

**Files:**
- Inspect: `git diff`, `git status`, `package.json`, `server/index.js`, existing uncommitted contact work.
- Verify: `npx tsc --noEmit`, `npm test`, `node --check server/index.js`, existing blackbox/regression suites.

- [ ] Record current diff and run baseline checks.
- [ ] Identify failures caused by existing uncommitted changes.

### Task 2: Phone contacts auto-discovery and write-without-friendship

**Files:**
- Modify: `src/components/FriendsScreen.tsx`, `src/lib/contacts.ts`, `src/lib/net.ts`, `src/lib/db.ts`, `server/index.js`.
- Test: new/extended Vitest + server/API regression tests.

**Interfaces:**
- `listPhoneContacts()` returns `PickedPhoneContact[]`.
- `importPhoneContactsToServer(contacts)` pushes `phonecontacts.sync` and stores local names.
- `net.apiContactSuggestions()` returns public user rows with `contact_name`.
- Contacts screen shows discovered users in main list with «В друзья» and «Написать»; `openDirectChat` works without friendship.

- [ ] Write failing tests for phone normalization/suggestions/privacy and non-friend direct chat.
- [ ] Wire automatic phone-book sync (Capacitor permission prompt, web picker on user gesture), suggestions loading and UI rows.
- [ ] Ensure server sync validation, blocked/self filtering, no phone/email leaks, and response shape.
- [ ] Verify typecheck/tests and local API flow.

### Task 3: Immediate notifications, OS sound, background/closed delivery

**Files:**
- Inspect/modify: `src/components/SettingsScreen.tsx`, `src/state/store.tsx`, `src/lib/db.ts`, `src/lib/tauri-adapter.ts`, `src/lib/push.ts`, `server/index.js`, `android/**`, `ios/**`, `src-tauri/**`, `public/sw-push.js`.
- Test: Vitest/store prefs tests + notification/blackbox tests + Android/ADB checks.

- [ ] Trace root cause of toggles being off by default and server-side notification/push gates.
- [ ] Ensure fresh accounts get notifications+sound enabled and initial login requests permission/registers push.
- [ ] Verify/fix Android channel creation with sound, FCM background/terminated payloads, local notification sound, web SW/Web Push.
- [ ] Add failing tests first, apply minimal fixes, verify.

### Task 4: Full parallel audit and fixes

**Domains (read-only subagents in parallel, model `foreverbest/deepseek-flash`):**
- Backend security/DB/auth/admin/support/email/encryption.
- Backend realtime/WS/calls/live/notifications/push.
- Frontend settings/privacy/friends/chat/players/animations.
- Native Android/iOS/Tauri/Flutter/auto-update/release.

- [ ] Collect findings with file:line, root cause, repro, minimal fix.
- [ ] Verify each finding in code/runtime; fix confirmed Critical/High/Medium issues with tests/checks.
- [ ] Re-run full test matrix.

### Task 5: PC and connected phone verification

- [ ] Build frontend; run isolated local server; exercise key flows in browser/Playwright on PC.
- [ ] Build/install test Android APK if required; verify via ADB (launch, permissions, channels, logcat, contacts/notification flows) without touching production.
- [ ] Verify no fatal errors and summarize what could/could not be verified.

### Task 6: Final verification and local save

- [ ] `git diff --check`, typecheck, unit tests, server checks, blackbox suites, build.
- [ ] Save changes locally (local commit only if appropriate); do not push.
- [ ] Update memory/docs with concise part 133 results.
