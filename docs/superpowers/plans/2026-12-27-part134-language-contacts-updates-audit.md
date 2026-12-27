# MAXandra Part 134 Implementation Plan

> **For agentic workers:** Execute task-by-task in the current local repo. Keep all changes local; do NOT push to `origin/main` or deploy to Amvera without explicit user confirmation. Preserve working features and add regression tests for non-trivial changes.

**Goal:** Restore RU/EN language switching, verify/fix encryption and security, complete contacts/friends sync and phone normalization, make notifications reliable in foreground/background/closed states, add elapsed timers for calls/live, add native download location setting, fix pre-login theme persistence and registration phone linking, expand animated emoji, implement auto update download/refusal UX, and rerun the full audit on PC + Android emulator + Docker DB.

**Architecture:** Keep existing React/Vite frontend, Node/SQLite server, Capacitor/Tauri wrappers and sync operations. Add a lightweight i18n module keyed by Russian source strings, store language in `settings.prefs.language`, and sync it through existing settings flow. Store phone/email in local sql.js users table with migrations and preserve them in snapshots. Add an Android Capacitor `FileDownload` plugin for native save destination; use File System Access API/fallback on desktop Tauri/web. Extend push notification helper to cover reaction/friend/update notifications and auto-download update flow with a refusal banner.

**Tech Stack:** React 18, TypeScript, Vite 6, Node 22 ESM, Express, better-sqlite3, ws, Capacitor 7 Android, Tauri 2, Docker Desktop, Playwright, Android emulator.

**Spec:** User request 2026-12-27 (language switch, encryption check, contacts/friends names, notifications sound/background/closed, call/live timers, native download location, tab title, phone normalization/linking, theme persistence, animated emojis, auto-update download/decline, old OS support, full audit; no push).

## Global Constraints

- No push to `origin/main` / Amvera. Local commits only after verification if needed.
- Do not destroy existing Docker volume or production data; use isolated DB/container for tests.
- Keep existing APIs backward compatible; new fields optional with defaults.
- Use sequential read-only subagents (AGENTS.md rule: never parallel subagents), model `foreverbest/deepseek-flash#high`.
- Verify with typecheck, unit/server tests, blackbox/security probes, Playwright PC UI, Android emulator, Docker health.

## Review Focus

- Room/phone normalization: `8XXXXXXXXXX`, `+7XXXXXXXXXX`, 10-digit numbers all resolve to one canonical `+7` identity; legacy records still match by 10-digit tail.
- Pre-login theme/language/glass selection overrides account defaults after login/register but does not erase other account prefs.
- Notification opt-out/default migration and OS permission/channel state; all notification types (message/mention/reaction/call/live/update) delivered with sound in background/closed.
- Auto-update refusal stops download/install and shows warning; permission return retries install automatically; update notification click opens prompt/download.
- Encryption: verify AES-256-GCM file/TOTP/transport; document and close any message-encryption gap without breaking search/sync.

---

### Task 1: Baseline and local test infrastructure
- [ ] Record status (clean except bugreport). Start Docker Desktop DB container isolated from old volume; run baseline Vitest/server tests.
- [ ] Re-confirm requirements and existing order-proof features (part 133).

### Task 2: Tab title, language switcher and i18n base
**Files:** `index.html`, `src/App.tsx`, `src/lib/i18n.ts` (new), `src/lib/db.ts`, `src/state/store.tsx`, `src/components/AuthScreen.tsx`, `src/components/SettingsScreen.tsx`, `src/components/FriendsScreen.tsx`, `src/components/ChatsList.tsx`, `src/components/ChatView.tsx`, `src/components/NotificationBell.tsx`, `src/components/CallUI.tsx`, `src/components/GroupCallUI.tsx`, `src/components/LiveModal.tsx`, `src/components/AppUpdatePrompt.tsx`, tests.
- [ ] `document.title` and `index.html` exactly `MAXandra` (unread badge `(N) MAXandra` allowed).
- [ ] Add prefs `language: "ru" | "en"` default `"ru"`, persisted in settings and pre-login appearance; `useI18n()` store/subscription; RU/EN toggle button in AuthScreen and Settings (and compact toggle where appropriate).
- [ ] Translate main UI surfaces RU/EN with fallback to Russian; test toggle + persistence after reload/login.

### Task 3: Registration phone linking, phone normalization, contact-name sync
**Files:** `server/index.js`, `src/lib/db.ts`, `src/lib/utils.ts`/`contacts.ts`, `src/components/AuthScreen.tsx`, tests.
- [ ] Add local users columns `phone`, `phone_verified`, `email` migrations; import/cache/register/restore preserve phone.
- [ ] Canonicalize phone `8XXXXXXXXXX` / `7XXXXXXXXXX` / 10-digit -> `+7XXXXXXXXXX` on server and client; duplicate check uses canonical.
- [ ] Fix `buildContactAliases`/suggestions/contact matching to compare 10-digit tails; after phonebook sync, matched registered users get contact names everywhere (chats, friends, suggestions, notifications, profiles).
- [ ] Add server/client tests for phone linking after snapshot reload, duplicate 8/+7 rejection, alias matching.

### Task 4: Pre-login theme/language persistence
**Files:** `src/state/store.tsx`, `src/lib/db.ts`, `src/components/AuthScreen.tsx`, tests.
- [ ] Login/loginWithToken/verifyTotp merge pre-login appearance (theme/glass/language/bgMotion) into account settings and save to server; register keeps same behavior; avoid stale appearance overriding later account changes.
- [ ] Add test/Playwright check: select theme before login -> login -> theme remains and snapshot settings match.

### Task 5: Notifications, OS sound, background/closed, all types
**Files:** `server/index.js`, `src/lib/tauri-adapter.ts`, `src/lib/net.ts`, `src/lib/push.ts`, `src/App.tsx`, android native (existing), `public/sw-push.js`, tests.
- [ ] Ensure fresh/default settings notifications/sound ON; OS permission requested at startup/login; push token retries on resume and after permission; native channels with sound created before FCM.
- [ ] Add push delivery for reaction and friend-request notifications (not only in-app WS), honoring settings/mute/sound; update click opens chat.
- [ ] Verify foreground WS fallback, background/process-killed FCM on emulator for message + reaction + call/test notification, and OS sound/channel state (silent when toggle off).
- [ ] Re-check Web Push payload + service worker.

### Task 6: Call/live elapsed timers
**Files:** `src/components/CallUI.tsx`, `GroupCallUI.tsx`, `LiveModal.tsx`, tests.
- [ ] Verify 1:1/group timers tick and reset (fix initial tick if needed).
- [ ] Add live broadcast timer based on `live.started_at` shown for host/viewer with `H:MM:SS`/`M:SS`; update every second; hide before start/after end.

### Task 7: Animated emoji expansion
**Files:** `src/components/ChatView.tsx`, `src/lib/stickers.ts`, `src/index.css`, tests.
- [ ] Expand emoji palette under smile button to many more emojis with varied animations (respect reducedMotion/energy saving), keep Lottie stickers available.
- [ ] Ensure emoji insert/send works and test render.

### Task 8: Native download save-location setting
**Files:** `src/lib/db.ts`, `src/lib/fileSave.ts` (new), `src/components/SettingsScreen.tsx`, `src/components/ChatView.tsx`, `android/.../FileDownloadPlugin.java` (new), `MainActivity.java`, `src-tauri` (if needed), tests.
- [ ] Add prefs `downloadLocation: "ask" | "downloads" | "documents"` default `"ask"`; UI row only native (Capacitor/Tauri).
- [ ] Android plugin: SAF picker for `ask`, MediaStore Downloads/Documents for direct; download URL/data with auth token; register plugin.
- [ ] JS helper saves downloads natively respecting choice; web behavior unchanged; Tauri uses File System Access API/fallback.
- [ ] Test on emulator: download a file with each option/at least downloads/ask and verify file created.

### Task 9: Auto-update notification, auto-download, refusal banner, install retry
**Files:** `src/components/AppUpdatePrompt.tsx`, `src/lib/appUpdate.ts`, `src/lib/tauri-adapter.ts`, `android/UpdatePlugin.java`, tests.
- [ ] On login/start (autoUpdate on): check update, show update notification; auto-start download after short countdown/banner; clicking update notification opens prompt and starts download.
- [ ] Banner with progress + «Отказаться от скачивания» button; refusing cancels auto-download, shows warning that new changes/features won't work until update, keeps manual option.
- [ ] Android: retry `installApk` automatically after returning from unknown-sources permission; reset cache on failure; ensure first-time install flow completes without extra download click.
- [ ] Tauri/iOS fallbacks; test pure helpers + Playwright native mocked UI.

### Task 10: Encryption review and hardening
**Files:** `server/index.js`, `src/lib/crypto.ts`, docs, tests.
- [ ] Audit AES-GCM file streaming/S3/TOTP/key handling, TLS/auth/file tokens; fix any confirmed bug (range/decrypt edge, key rotation/validation).
- [ ] Document message storage encryption reality; if feasible add safe at-rest protection without breaking search/backups? Otherwise document gap and ensure no plaintext leaks via API/admin/files.
- [ ] Add regression test for encrypted file roundtrip/tamper detection.

### Task 11: Full audit (sequential subagents + local checks)
- [ ] Dispatch sequential read-only subagents: backend security/DB, realtime/notifications/calls/live, frontend/settings/players/animations, native/old OS/updater.
- [ ] Verify fixes on Docker Desktop DB; run full unit/server/blackbox/security tests; PC Playwright; Android emulator (contacts, notifications foreground/background/killed, download location, update banner/permissions). Check Android old API behavior via minSdk/manifest review and emulator; iOS old OS compatibility via plist/deployment target review.
- [ ] Final build, tests, local commit only (no push), update memory.

## Verification Matrix
- `npx tsc --noEmit`, `npm test`, `npm --prefix server test`, `node --check server/index.js`, `npm run build`.
- Docker container health + blackbox full/realtime/call/security + server regressions.
- Playwright: language toggle, theme pre-login/login, phone registration/restart, contacts name sync, settings download location visibility, update banner/refusal.
- Android emulator: debug APK with local server (adb reverse) — contacts/name sync, notification channels/sound/background/killed response, reaction/call push, download save location, update UI.

## Execution status (2026-12-27)
- Done: title `MAXandra`; RU/EN switch on auth + settings + main screens; pre-login theme/language merge on login/register; phone canonicalization + local users phone schema + contact alias tail matching; contact names refresh after login; expanded animated emoji palette (128 with varied animations); live broadcast elapsed timer; Android FileDownload plugin + download location setting; AppUpdate auto-download + decline warning banner + cancel + permission resume; server reaction/friend push notifications; AES-GCM file tag pre-verification before streaming; tests.
- Verified: `npx tsc --noEmit` clean; `npm test` 44 files/246 tests pass; `npm --prefix server test` 48/48; blackbox full 25/25, realtime 20/20, calls 15/15, security 26/26; Playwright UI 23/23; Docker build+health+full blackbox 25/25; Android compileDebugJavaWithJavac + emulator native 13/13 (FileDownload downloads/documents/ask, download location UI, AppUpdate.canInstall, title, plugins, notification channels/sound).
## Audit follow-up (fixes after read-only subagent review)
- Explicit `+` international numbers preserved (no forced `+7`), canonical duplicate migration skips conflicting accounts; phone_contacts migrated to full canonical E.164; client phonebook sync keeps country code; contact matching compares full E.164 (no cross-country tail collisions).
- Tauri update resource cleared after cancel; Android UpdatePlugin serializes download attempts; FileDownload SAF path downloads to cache temp before writing destination and preserves picker activation on Tauri; data:/blob: URLs fall back to browser download.
- Encrypted S3 objects now also GCM-verified in a pre-pass before streaming (extra GET); friend web-push notifications carry type and route to /friends; download-location setting limited to Android/Tauri; i18n missing/typo keys fixed.
- Re-verified after fixes: tsc clean, Vitest 246/246, server 48/48, Docker build + health + blackbox 25/25, Playwright 23/23, Android compile + emulator native 13/13.

## Known limitations
- Messages are stored server-side in plaintext SQLite by design (disclosed in legal docs/secret chats screen); files at rest are AES-256-GCM, TOTP encrypted.
- S3 encrypted downloads perform an extra full GetObject pre-pass for GCM verification (security tradeoff; local files stream twice from disk).
- Tauri native build not run locally (Rust toolchain not installed); desktop folder picker uses WebView File System Access API with fallback.
- iOS has no native download-location implementation (setting hidden there); notification permission/push channel verified on Android emulator and unit tests; physical phone disconnected.

