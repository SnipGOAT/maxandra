# MAXandra — Feature Implementation Audit

## Purpose

Audit the current state of MAXandra against the original feature plan and identify what is implemented, partial, or missing. This document tracks coverage across the full stack (frontend + backend + infrastructure).

## Stack

- Frontend: Vite + React 19 + TypeScript + Zustand + socket.io-client + Capacitor
- Backend: NestJS 10 + TypeORM + SQLite (WAL mode)
- Real-time: Socket.io gateway (`messages/chats.gateway.ts`)
- Push: FCM (Android) + Web Push (VAPID)
- E2E Encryption: ECDH P-256 + AES-GCM-256
- Deploy: Single container (nginx:80 + NestJS:3000), multi-stage Docker build

## Audit Status

### ✅ Fully Implemented

| Category | Features | Evidence |
|---|---|---|
| Auth | Login/register, JWT (15m access / 7d refresh, rotated), refresh token hashing, 2FA TOTP (speakeasy), 2FA QR, 2FA email recovery/reset, session list + revoke, password change, brute-force throttling | `auth.service.ts`, `main.ts` |
| Chats | Private (reused), group (256 max, owner/admin roles), channels (public + private), secret chats, saved messages, archive/unarchive, folders, public channel discovery, chat preview denormalization | `chats.service.ts` |
| Messages | Text, image, video, voice, file. History (createdAt + rowid cursor). Forward, reply. Edit (48h). Delete for self/all. Reactions. Scheduled. Auto-delete timer. Self-destruct timer. Read receipts. FTS5 search. JSON/TXT export. Pinned messages. Undelivered on reconnect | `messages.service.ts` |
| Real-time | `message:new`, `message:updated`, `message:deleted`, `message:reaction`, `typing:start/stop`, `chat:updated`, message ACK with latency, background message buffering (localStorage), channel subscriber E2E key sharing, full WebRTC call signaling (offer/answer/ICE/busy/reject/end), group calls | `chats.gateway.ts`, `useWebSocket.ts` |
| E2E Encryption | ECDH P-256 keygen, shared key derivation, AES-GCM-256 encrypt/decrypt, per-private-chat key in localStorage, E2E for private chats, E2E for private channels (subscriber key sharing), E2E for location sharing | `crypto.ts`, `useChatStore.ts` |
| Media | Image upload (sharp resize to 1600px, heif/avif/jpeg/png detection), voice upload, video upload, file upload. MIME sniffing by signature. Blocked extensions. Path traversal protection. Size limits (8MB img / 32MB audio/video / 100MB file). 413/400 error responses | `media.service.ts` |
| Push | Web Push (VAPID keys generated + persisted), Web Push subscribe/unsubscribe, FCM token registration (Android via Capacitor), push on new message with DND check, push click → open chat, deep link handling (`maxandra://chat/<id>`) | `push.service.ts`, `usePushNotifications.ts` |
| Calls | Audio/video calls (WebRTC P2P, STUN servers), incoming call modal, call state machine, mute/unmute, camera toggle, active speaker detection (Web Audio API), 30s no-answer timeout, call history records, group calls (mesh), busy/reject/end signaling | `useCall.ts`, `callSession.ts`, `useActiveSpeaker.ts` |
| Emoji | Animated emoji (Lottie), shortcode system, emoji picker, emoji text rendering, 8 seeded emojis | `emoji.service.ts`, `EmojiPicker.tsx` |
| Settings | Theme variants (dark/light/violet/mint/amber/system), theme schedule, accent color, glass fluidity slider, reduced motion, chat wallpaper, font size, bubble density, send-on-enter, show typing, sound notifications + melody, DND, app lock (PIN), save-to-gallery, cache management, i18n (ru + en, 300+ keys) | `SettingsPage.tsx`, `useSettingsStore.ts` |
| UI/Design | macOS Liquid Glass (CSS `--glass-fluidity`), Aurora WebGL background, Framer Motion page transitions, particle overlay for reaction burst, Glass component system (Panel/Button/Input/Slider/Avatar), responsive chat layout | `Glass.tsx`, `Aurora.tsx`, `AppShell.tsx` |
| Profile | Edit nickname/status/birth-date, avatar upload, password change, avatar URL validation (local media only) | `ProfilePage.tsx` |
| Sessions | Session list with device labels, per-session revoke | `SessionsPage.tsx`, `auth.service.ts` |
| Testing | Comprehensive backend audit script (`backend/audit.js`) — 60+ assertions covering auth, messages, media, push, security boundaries | `backend/audit.js` |

### ⚠️ Partial / In Progress

| Category | Feature | Status | Gap |
|---|---|---|---|
| Media | WebP thumbnail generation | Partial | Infrastructure in `file-media.ts`/`video-media.ts`; not fully wired in UI |
| Offline | Background message persistence | Partial | `localStorage` buffer exists in `useChatStore.ts`; no full IndexedDB cache, no background sync |
| Location | Live location sharing | Partial | GPS streaming via WebSocket E2E implemented; `GlassMap.tsx` renders; no location history |
| Calls | Group video calls | Partial | Mesh topology (no SFU); limited scalability but functional |
| UI | Reply preview in compose | Partial | `replyingTo` state exists; visual preview of replied message may be incomplete |
| UI | File drag-and-drop | Partial | Backend accepts files; frontend DnD in ChatPage not confirmed |

---

## Improvements / Next Steps

1. **Replace `setInterval` with `@nestjs/schedule`** — `messages.module.ts` uses raw `setInterval` for maintenance; `@nestjs/schedule` is not even in `package.json` but should be used for proper cron management.

2. **Add TURN server support** — WebRTC uses only Google STUN servers; users behind symmetric NATs will fail to connect.

3. **E2E for group chats** — E2E is only for 1:1 chats and private channels. Group chats have no encryption.

4. **Encrypt E2E private key at rest** — Currently stored in plaintext in `localStorage`. Use PBKDF2 to derive a key from a password and wrap the private key.

5. **Message edit history** — Edited messages overwrite the original. Consider storing edit history or at least a "edited" flag with timestamp.

6. **Per-chat mute** — Only global DND exists; no per-chat notification muting (custom duration).

7. **Chat deletion** — No "delete chat for me" / "delete chat for all" functionality.

8. **Admin transfer** — No way to transfer group ownership to another member.

9. **Background sync** — Service worker has no background sync for messages sent while offline; pending messages in the optimistic layer could be lost on tab close.

10. **Push notification images** — Push notifications don't support image attachments (useful for photos).

11. **Message status indicators** — Backend tracks sent/delivered/read but UI status indicators (single/double check marks) may not be fully wired in `ChatPage.tsx`.
