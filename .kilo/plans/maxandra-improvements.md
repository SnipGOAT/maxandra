# MAXandra — Improvement Suggestions

## Priority: Critical

### 1. Replace `setInterval` with `@nestjs/schedule`

**File:** `backend/src/messages/messages.module.ts:26-34`

`MessagesModule` uses raw `setInterval` for background maintenance (scheduled messages, auto-delete, expired secrets). This has several issues:
- Not testable in unit tests (raw timer, no DI)
- No graceful shutdown integration
- `@nestjs/schedule` is not in `backend/package.json` dependencies

**Suggestion:**
```bash
npm install @nestjs/schedule
```
Then use `SchedulerRegistry` with `@Cron('*/10 * * * * *')` for each task. This gives proper DI, testability, and shutdown hooks.

---

### 2. Add TURN Server Support for WebRTC

**Files:** `frontend/src/hooks/useCall.ts:57-61`, `frontend/src/lib/callSession.ts:4`

Only STUN servers (Google public) are configured. Users behind symmetric NATs (common in corporate networks, some mobile carriers) cannot establish P2P connections.

**Suggestion:** Add a TURN server (e.g., Coturn, Twilio Network Traversal Service) to the ICE configuration:
```typescript
const iceServers = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'turn:turn.maxandra.ru:3478', username: '...', credential: '...' },
]
```
Also configure the same in `chats.gateway.ts` if the backend acts as a signaling server that provides ICE servers.

---

### 3. Encrypt E2E Private Key at Rest

**File:** `frontend/src/store/useChatStore.ts:9`

The E2E private key is stored in plaintext in `localStorage` (`e2e_private_key`). If this is a shared computer, another user can extract the private key and decrypt all messages.

**Suggestion:** Use `SubtleCrypto` to derive a key from a user password (PBKDF2) and encrypt the private key before storage. Decrypt on app unlock (PIN or password):
```typescript
const salt = crypto.getRandomValues(new Uint8Array(16))
const key = await crypto.subtle.importKey('raw', await crypto.subtle.deriveKey(
  { name: 'PBKDF2', salt, iterations: 100000, hash: 'SHA-256' },
  passwordKey, { name: 'AES-KW', length: 256 }, false, ['wrapKey', 'unwrapping']
))
```

---

### 4. E2E Encryption for Group Chats

**Files:** `frontend/src/store/useChatStore.ts:205-224`, `backend/src/messages/messages.service.ts:124`

E2E is implemented only for 1:1 private chats and private channels. Group chats messages are stored in plaintext on the server.

**Suggestion:** Implement the "Sender Key" pattern (as used by Signal):
- The chat creator generates a group master key
- Master key is encrypted with each member's E2E public key and sent via `channel:key-share`
- Each message is encrypted with the master key (AES-GCM)
- New members receive the master key via the same mechanism as channel subscribers

---

## Priority: High

### 5. Message Edit History / "Edited" Flag

**File:** `backend/src/messages/messages.service.ts:49`

Edited messages overwrite the original without tracking. Users can't see what was changed.

**Suggestion:** Add an `editedAt` column to `message.entity.ts` and emit a `message:edited` WebSocket event with the edit timestamp. Optionally store a `previousText` field for full history.

---

### 6. Per-Chat Mute (Custom Duration)

**Files:** `backend/src/users/entities/user.entity.ts:30` (only global `dnd` boolean), `frontend/src/store/useSettingsStore.ts`

Only global DND exists. No per-chat notification muting with custom durations (e.g., 1 hour, 8 hours, forever).

**Suggestion:**
- Add `ChatMember.mutedUntil` column (datetime, nullable)
- Add `mutedUntil` to the chat fetch response
- UI: long-press chat → "Mute" → duration picker

---

### 7. Chat Deletion

**File:** `backend/src/chats/chats.controller.ts`

No endpoint to delete a chat (for me / for all). Users can only archive.

**Suggestion:**
- `DELETE /chats/:id?mode=me` — hides chat for the user (soft delete via `ChatMember` flag)
- `DELETE /chats/:id?mode=all` — admin/owner only, hard delete (clears all messages)

---

### 8. Admin Transfer (Group Ownership)

**File:** `backend/src/chats/chats.service.ts:226-245` (`groupChat`)

No way to transfer group ownership. The owner can only add admins but cannot pass the crown.

**Suggestion:**
- Add `PATCH /chats/:id/transfer` endpoint
- Add `role: 'owner'` check in `assertMember` or a dedicated `assertOwner`
- Update `ChatMember.role` cascade: demote current owner to 'admin', promote target to 'owner'

---

## Priority: Medium

### 9. Background Sync for Offline Messages

**File:** `frontend/src/background.js`

Service worker exists but has no background sync. Messages sent while offline are lost if the tab is closed before the WebSocket reconnects.

**Suggestion:** Use the `SyncManager` API to queue optimistic messages and replay them on `sync` event:
```javascript
navigator.serviceWorker.ready.then(reg => reg.sync.register('send-messages'))
```

---

### 10. Push Notification with Image

**File:** `backend/src/push/push.service.ts:51-53`

Push notifications only include text. Photo messages should include a thumbnail image (supported by FCM and Web Push).

**Suggestion:** Extract the first image attachment URL from the message and include it in the push `notification.image` field (FCM) or as a `data.image` field (Web Push).

---

### 11. Message Status Indicators in UI

**File:** `frontend/src/pages/ChatPage.tsx`

Backend tracks `sent` / `delivered` / `read` statuses and emits `message:updated` for status changes, but it's unclear if ChatPage renders checkmark indicators.

**Suggestion:** Verify ChatPage renders status icons (✓ sent, ✓✓ delivered, ✓✓ blue read) on each message. The store already has the data (`Message.status`).

---

### 12. Voice Message Compression

**File:** `frontend/src/hooks/useVoiceRecorder.ts`

Voice messages are uploaded as raw WebM/Opus recordings without compression or noise reduction.

**Suggestion:** Apply compression using `DynamicsCompressorNode` and optional noise suppression via `AudioContext` before recording, or use `MediaRecorder` with `audioBitsPerSecond: 32000` (32kbps Opus is typically sufficient for speech).

---

### 13. File Drag-and-Drop in Chat

**File:** `frontend/src/pages/ChatPage.tsx`

The frontend API supports file uploads (`mediaApi.uploadFile`), but there's no drag-and-drop handler in the chat composer area.

**Suggestion:** Add `onDragOver` / `onDrop` handlers to the message input area that convert dropped files to base64 and send them as attachments.

---

### 14. Web Share Target API

**File:** `frontend/src/App.tsx`

No Web Share Target API integration. Users cannot share content (text, images) from other apps directly to MAXandra.

**Suggestion:** Add a `/share` endpoint with manifest `share_target` that accepts POST form data and creates a new message.

---

### 15. Keyboard Shortcuts

**File:** `frontend/src/pages/ChatPage.tsx`

No keyboard shortcuts for common actions (send, archive, delete, search).

**Suggestion:** Add global keyboard listeners for `Ctrl/Cmd + K` (search), `Ctrl/Cmd + Enter` (send), `Ctrl/Cmd + Shift + A` (archive), `Delete` (delete message).
