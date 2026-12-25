import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import crypto from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const Database = require("better-sqlite3");
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..", "..");
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

let child;
let base;
let dataDir;
let logs = "";
let csrf;
let userSeq = 0;

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const port = srv.address().port;
      srv.close(() => resolve(port));
    });
  });
}

async function waitHealth() {
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    if (child.exitCode != null) throw new Error("server exited early: " + logs.slice(-2000));
    try {
      const r = await fetch(base + "/api/health");
      if (r.ok) return;
    } catch { /* ещё запускается */ }
    await sleep(100);
  }
  throw new Error("server did not become healthy: " + logs.slice(-2000));
}

async function ensureCsrf() {
  if (csrf) return csrf;
  const r = await fetch(base + "/api/csrf-token");
  const j = await r.json();
  const sc = (typeof r.headers.getSetCookie === "function" ? r.headers.getSetCookie().join("; ") : r.headers.get("set-cookie")) || "";
  const m = sc.match(/csrf_token=([^;]+)/);
  csrf = { token: j.csrfToken || "", cookie: m ? `csrf_token=${m[1]}` : "" };
  return csrf;
}

async function api(pathname, { method = "POST", body, token } = {}) {
  const headers = {};
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (token) headers.Authorization = "Bearer " + token;
  if (method !== "GET") {
    const c = await ensureCsrf();
    if (c.token) headers["X-CSRF-Token"] = c.token;
    if (c.cookie) headers.Cookie = c.cookie;
  }
  const r = await fetch(base + pathname, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await r.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* не JSON */ }
  return { status: r.status, json, text };
}

async function register() {
  const n = ++userSeq;
  const username = `reg_${Date.now().toString(36)}_${n}`.slice(0, 24);
  const r = await api("/api/auth/register", {
    body: {
      name: `Regression ${n}`,
      username,
      password: "StrongPass!123",
      email: "",
      phone: `+7999${String(Date.now()).slice(-6)}${String(n).padStart(2, "0")}`,
      termsAccepted: true,
      privacyAccepted: true,
    },
  });
  assert.equal(r.status, 200, r.text);
  return { token: r.json.token, id: r.json.user.id };
}

async function createDirect(a, b) {
  const chatId = `direct-${crypto.randomUUID().slice(0, 18)}`;
  const r = await api("/api/sync", {
    token: a.token,
    body: {
      op: {
        kind: "chat.upsert",
        row: { id: chatId, type: "direct", title: null, avatar: null, created_by: a.id, created_at: Date.now() },
        members: [
          { chat_id: chatId, user_id: a.id, role: "member", joined_at: Date.now() },
          { chat_id: chatId, user_id: b.id, role: "member", joined_at: Date.now() },
        ],
      },
    },
  });
  assert.equal(r.status, 200, r.text);
  return chatId;
}

async function wsConnect(token) {
  const wr = await api("/api/auth/ws-token", { token, body: {} });
  assert.equal(wr.status, 200, wr.text);
  const ws = new WebSocket(base.replace(/^http/, "ws") + "/ws?token=" + encodeURIComponent(wr.json.wsToken));
  const inbox = [];
  ws.onmessage = (ev) => {
    try { inbox.push(JSON.parse(ev.data)); } catch { /* ignore */ }
  };
  await new Promise((resolve, reject) => {
    ws.onopen = resolve;
    ws.onerror = () => reject(new Error("ws error"));
  });
  return { ws, inbox };
}

before(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "maxandra-regressions-"));
  const port = await freePort();
  base = `http://127.0.0.1:${port}`;
  child = spawn(process.execPath, [path.join(ROOT, "server", "index.js")], {
    cwd: ROOT,
    env: {
      ...process.env,
      NODE_ENV: "test",
      PORT: String(port),
      DATA_DIR: dataDir,
      DIST_DIR: path.join(dataDir, "no-dist"),
      JWT_SECRET: "a".repeat(64),
      FILE_TOKEN_SECRET: "b".repeat(64),
      FILE_ENCRYPTION_KEY: "c".repeat(64),
      USER_STORAGE_QUOTA_MB: "1",
      AV_SCAN_ENABLED: "0",
      FIREBASE_PROJECT_ID: "",
      FIREBASE_PRIVATE_KEY: "",
      FIREBASE_CLIENT_EMAIL: "",
      FIREBASE_SERVICE_ACCOUNT_B64: "",
      MAIL_HOST: "",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stdout.on("data", (d) => { logs += d.toString(); });
  child.stderr.on("data", (d) => { logs += d.toString(); });
  await waitHealth();
});

after(async () => {
  if (csrf) { /* соединение fetch не держится */ }
  if (child && child.exitCode == null) {
    child.kill();
    await new Promise((resolve) => {
      const t = setTimeout(() => { try { child.kill("SIGKILL"); } catch { /* ignore */ } resolve(); }, 3000);
      child.once("exit", () => { clearTimeout(t); resolve(); });
    });
  }
  if (dataDir) {
    try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch { /* Windows может держать файл */ }
  }
});

test("правка отложенного сообщения без extra не утекает получателю до срока", async () => {
  const [a, b] = await Promise.all([register(), register()]);
  const chatId = await createDirect(a, b);
  const msgId = `msg-${crypto.randomUUID()}`;
  await sleep(50);
  const send = await api("/api/sync", {
    token: a.token,
    body: {
      op: {
        kind: "msg.upsert",
        row: {
          id: msgId, chat_id: chatId, sender_id: a.id, kind: "text", text: "до срока",
          created_at: Date.now(), extra: JSON.stringify({ scheduledAt: Date.now() + 60000 }),
        },
      },
    },
  });
  assert.equal(send.status, 200, send.text);

  const sockB = await wsConnect(b.token);
  await sleep(300);
  sockB.inbox.length = 0;

  const edit = await api("/api/sync", {
    token: a.token,
    body: { op: { kind: "msg.update", id: msgId, text: "SECRET-BEFORE-DUE" } },
  });
  assert.equal(edit.status, 200, edit.text);
  await sleep(300);

  const leaked = sockB.inbox.find((m) => m.t === "db" && m.op?.kind === "msg.update" && m.op?.id === msgId);
  sockB.ws.close();
  assert.equal(leaked, undefined, "получатель не должен получить правку отложенного сообщения до срока");

  const mine = await api("/api/message/" + encodeURIComponent(msgId), { method: "GET", token: a.token });
  assert.equal(mine.status, 200);
  assert.equal(mine.json?.message?.text ?? mine.json?.text, "SECRET-BEFORE-DUE");
});

test("незавершённая загрузка резервирует квоту хранилища", async () => {
  const a = await register();
  const size = 600 * 1024;
  const first = await api("/api/upload/init", {
    token: a.token,
    body: { name: "first.bin", mime: "application/octet-stream", size },
  });
  assert.equal(first.status, 200, first.text);
  const second = await api("/api/upload/init", {
    token: a.token,
    body: { name: "second.bin", mime: "application/octet-stream", size },
  });
  assert.equal(second.status, 413, "две незавершённые загрузки не должны превышать квоту");
  await api("/api/upload/cleanup", { token: a.token, body: { id: first.json.id } });
});

test("сбой при удалении сообщения откатывает удаление связанных записей", async () => {
  const [a, b] = await Promise.all([register(), register()]);
  const chatId = await createDirect(a, b);
  const msgId = `msg-${crypto.randomUUID()}`;
  const sent = await api("/api/sync", {
    token: a.token,
    body: { op: { kind: "msg.upsert", row: { id: msgId, chat_id: chatId, sender_id: a.id, kind: "text", text: "транзакция", created_at: Date.now() } } },
  });
  assert.equal(sent.status, 200, sent.text);
  const reacted = await api("/api/sync", {
    token: b.token,
    body: { op: { kind: "react.set", message_id: msgId, user_id: b.id, emoji: "👍", created_at: Date.now() } },
  });
  assert.equal(reacted.status, 200, reacted.text);

  const raw = new Database(path.join(dataDir, "maxandra.db"));
  raw.pragma("busy_timeout = 5000");
  raw.exec(`CREATE TRIGGER fail_test_msg_delete BEFORE DELETE ON messages WHEN OLD.id='${msgId}' BEGIN SELECT RAISE(ABORT, 'forced rollback'); END;`);
  try {
    const del = await api("/api/sync", { token: a.token, body: { op: { kind: "msg.delete", id: msgId } } });
    assert.notEqual(del.status, 200, "удаление должно завершиться ошибкой");
    const snap = await api("/api/snapshot", { method: "GET", token: a.token });
    assert.equal(snap.status, 200, snap.text);
    assert.ok(snap.json.messages.some((m) => m.id === msgId), "сообщение должно остаться после отката");
    assert.ok(snap.json.reactions.some((r) => r.message_id === msgId && r.user_id === b.id), "реакция должна остаться после отката");
  } finally {
    raw.exec("DROP TRIGGER IF EXISTS fail_test_msg_delete;");
    raw.close();
  }
});

test("sync ignores spoofed info and builds notifications on server", async () => {
  const [a, b] = await Promise.all([register(), register()]);
  const chatId = await createDirect(a, b);
  const sockB = await wsConnect(b.token);
  await sleep(250);
  sockB.inbox.length = 0;
  const msgId = `msg-${crypto.randomUUID()}`;
  const sent = await api("/api/sync", {
    token: a.token,
    body: {
      op: { kind: "msg.upsert", row: { id: msgId, chat_id: chatId, sender_id: a.id, kind: "text", text: "hello-real", created_at: Date.now() } },
      info: { chatId, senderId: a.id, senderName: "ADMIN-SPOOF", preview: "FAKE-PREVIEW" },
      src: "client",
    },
  });
  assert.equal(sent.status, 200, sent.text);
  await sleep(300);
  sockB.ws.close();
  const info = sockB.inbox.find((m) => m.t === "info");
  assert.ok(info, "recipient must get server-generated info event");
  assert.notEqual(info.info.senderName, "ADMIN-SPOOF");
  assert.equal(info.info.preview, "hello-real");
});

test("blocked user cannot create a direct chat with blocker", async () => {
  const [a, b] = await Promise.all([register(), register()]);
  const blk = await api(`/api/blocked-users/${b.id}`, { token: a.token, body: {} });
  assert.equal(blk.status, 200, blk.text);
  const chatId = `direct-${crypto.randomUUID().slice(0, 18)}`;
  const r = await api("/api/sync", {
    token: b.token,
    body: {
      op: {
        kind: "chat.upsert",
        row: { id: chatId, type: "direct", title: null, avatar: null, created_by: b.id, created_at: Date.now() },
        members: [
          { chat_id: chatId, user_id: b.id, role: "member", joined_at: Date.now() },
          { chat_id: chatId, user_id: a.id, role: "member", joined_at: Date.now() },
        ],
      },
    },
  });
  assert.equal(r.status, 403, r.text);
});

test("friends-only stories require mutual friendship", async () => {
  const [a, b] = await Promise.all([register(), register()]);
  const oneWay = await api("/api/sync", {
    token: b.token,
    body: { op: { kind: "friend.add", row: { user_id: b.id, friend_id: a.id, created_at: Date.now() } } },
  });
  assert.equal(oneWay.status, 200, oneWay.text);
  const storyId = `story-${crypto.randomUUID()}`;
  const add = await api("/api/sync", {
    token: a.token,
    body: { op: { kind: "story.add", row: { id: storyId, user_id: a.id, data: "data:image/png;base64,iVBORw0KGgo=", caption: "SECRET", created_at: Date.now(), duration_h: 24, privacy: "friends", saved: 0 } } },
  });
  assert.equal(add.status, 200, add.text);
  const snapOneWay = await api("/api/snapshot", { method: "GET", token: b.token });
  assert.equal(snapOneWay.status, 200, snapOneWay.text);
  assert.ok(!snapOneWay.json.stories.some((s) => s.id === storyId), "one-way friend must not see friends-only story");
  const back = await api("/api/sync", {
    token: a.token,
    body: { op: { kind: "friend.add", row: { user_id: a.id, friend_id: b.id, created_at: Date.now() } } },
  });
  assert.equal(back.status, 200, back.text);
  const snapMutual = await api("/api/snapshot", { method: "GET", token: b.token });
  assert.equal(snapMutual.status, 200, snapMutual.text);
  assert.ok(snapMutual.json.stories.some((s) => s.id === storyId), "mutual friend must see friends-only story");
});

test("removed stub endpoints return 404 and private push endpoints are rejected", async () => {
  const a = await register();
  for (const path of ["/api/stickers/packs", "/api/scheduled-messages/x", "/api/secret-chats", "/api/e2e/keys/x", "/api/bots/me"]) {
    const r = await api(path, { method: "GET", token: a.token });
    assert.equal(r.status, 404, path + " should be removed: " + r.status);
  }
  for (const endpoint of ["https://127.0.0.1/push", "https://localhost/push", "http://localhost/push", "https://192.168.1.5/push"]) {
    const r = await api("/api/push/register", {
      token: a.token,
      body: { endpoint, keys: { p256dh: "a", auth: "b" }, platform: "web" },
    });
    assert.equal(r.status, 400, endpoint + " must be rejected");
  }
});

test("pinned message is hidden only for its hider and removed for everyone on delete", async () => {
  const [a, b] = await Promise.all([register(), register()]);
  const chatId = await createDirect(a, b);
  const msgId = `msg-${crypto.randomUUID()}`;
  const send = await api("/api/sync", {
    token: a.token,
    body: { op: { kind: "msg.upsert", row: { id: msgId, chat_id: chatId, sender_id: a.id, kind: "text", text: "закреп", created_at: Date.now() } } },
  });
  assert.equal(send.status, 200, send.text);
  const pin = await api("/api/sync", {
    token: a.token,
    body: { op: { kind: "pinmsg.add", row: { id: `pin-${msgId}`, chat_id: chatId, message_id: msgId, pinned_at: Date.now() } } },
  });
  assert.equal(pin.status, 200, pin.text);

  const hide = await api("/api/sync", { token: b.token, body: { op: { kind: "msg.hide", id: msgId } } });
  assert.equal(hide.status, 200, hide.text);
  const snapB = await api("/api/snapshot", { method: "GET", token: b.token });
  assert.equal(snapB.status, 200, snapB.text);
  assert.ok(!snapB.json.messages.some((m) => m.id === msgId), "hidden message must disappear from hider snapshot");
  assert.ok(!snapB.json.pinnedMessages.some((p) => p.message_id === msgId), "hidden message must disappear from hider pins");
  const snapA = await api("/api/snapshot", { method: "GET", token: a.token });
  assert.equal(snapA.status, 200, snapA.text);
  assert.ok(snapA.json.messages.some((m) => m.id === msgId), "other participant still sees the message");
  assert.ok(snapA.json.pinnedMessages.some((p) => p.message_id === msgId), "other participant still sees the pin");

  const del = await api("/api/sync", { token: a.token, body: { op: { kind: "msg.delete", id: msgId } } });
  assert.equal(del.status, 200, del.text);
  const snapAfter = await api("/api/snapshot", { method: "GET", token: a.token });
  assert.equal(snapAfter.status, 200, snapAfter.text);
  assert.ok(!snapAfter.json.pinnedMessages.some((p) => p.message_id === msgId), "deleted message must be unpinned for everyone");
});

test("email verify auto-login: code is one-time, GET redirect leaks no code, TOTP is not bypassed", async () => {
  const a = await register();
  const raw = new Database(path.join(dataDir, "maxandra.db"));
  raw.pragma("busy_timeout = 5000");
  const vt = `vt-${crypto.randomUUID()}`;
  raw.prepare("UPDATE users SET email='a@example.test', email_verified=0, verification_token=?, verification_expires=? WHERE id=?").run(vt, Date.now() + 600000, a.id);
  // GET-совместимость: редирект на страницу без кода/сессии в URL
  const getRes = await fetch(base + "/api/auth/verify-email?token=" + encodeURIComponent(vt), { redirect: "manual" });
  assert.equal(getRes.status, 302);
  const loc = String(getRes.headers.get("location") || "");
  assert.ok(loc.includes("status=success"), loc);
  assert.ok(!/[?&]code=/.test(loc), "GET redirect must not leak auto-login code");

  // POST: обычный аккаунт получает сессию и одноразовый код
  const vt2 = `vt-${crypto.randomUUID()}`;
  raw.prepare("UPDATE users SET verification_token=?, verification_expires=? WHERE id=?").run(vt2, Date.now() + 600000, a.id);
  const post = await api("/api/auth/verify-email", { body: { token: vt2 } });
  assert.equal(post.status, 200, post.text);
  assert.ok(post.json.token, "browser session token expected");
  const code = post.json.deepLinkCode;
  assert.ok(code && code.length >= 32, "deep link code expected");
  const al1 = await api("/api/auth/auto-login", { body: { code } });
  assert.equal(al1.status, 200, al1.text);
  assert.ok(al1.json.token);
  const al2 = await api("/api/auth/auto-login", { body: { code } });
  assert.equal(al2.status, 401, "auto-login code must be single-use");

  // TOTP-аккаунт: подтверждение email не выдаёт сессию/код в обход второго фактора
  const vt3 = `vt-${crypto.randomUUID()}`;
  raw.prepare("UPDATE users SET email_verified=0, verification_token=?, verification_expires=?, totp_enabled=1, totp_secret='JBSWY3DPEHPK3PXP' WHERE id=?").run(vt3, Date.now() + 600000, a.id);
  const totpPost = await api("/api/auth/verify-email", { body: { token: vt3 } });
  assert.equal(totpPost.status, 200, totpPost.text);
  assert.equal(totpPost.json.totp_required, true);
  assert.equal(totpPost.json.token, undefined);
  assert.equal(totpPost.json.deepLinkCode, undefined);
  raw.close();
});

test("contact names sync across devices and resolve phone-book names", async () => {
  const [a, b] = await Promise.all([register(), register()]);
  const raw = new Database(path.join(dataDir, "maxandra.db"));
  raw.pragma("busy_timeout = 5000");
  const phone = raw.prepare("SELECT phone FROM users WHERE id=?").get(b.id)?.phone || "";
  raw.close();
  assert.ok(phone, "registered user must have phone");
  const setAlias = await api("/api/sync", {
    token: a.token,
    body: { op: { kind: "contact.set", row: { user_id: b.id, name: "Лучший друг" } } },
  });
  assert.equal(setAlias.status, 200, setAlias.text);
  const setPhone = await api("/api/sync", {
    token: a.token,
    body: { op: { kind: "phonecontact.set", row: { phone, name: "Из телефонной книги" } } },
  });
  assert.equal(setPhone.status, 200, setPhone.text);
  const snapA = await api("/api/snapshot", { method: "GET", token: a.token });
  assert.equal(snapA.status, 200, snapA.text);
  const alias = (snapA.json.contactNames || []).find((c) => c.user_id === b.id);
  assert.ok(alias, "contactNames must include resolved alias");
  assert.equal(alias.name, "Из телефонной книги", "latest phone-book name wins");
  const snapB = await api("/api/snapshot", { method: "GET", token: b.token });
  assert.ok(!(snapB.json.contactNames || []).some((c) => c.user_id === b.id), "aliases are private to owner");
  const search = await api("/api/users/search?q=" + encodeURIComponent("телефонной"), { method: "GET", token: a.token });
  assert.equal(search.status, 200, search.text);
  const found = search.json.find((u) => u.id === b.id);
  assert.ok(found, "search by contact alias must find user");
  assert.equal(found.contact_name, "Из телефонной книги");
  const clear = await api("/api/sync", {
    token: a.token,
    body: { op: { kind: "phonecontact.set", row: { phone, name: "" } } },
  });
  assert.equal(clear.status, 200, clear.text);
  const snapA2 = await api("/api/snapshot", { method: "GET", token: a.token });
  const alias2 = (snapA2.json.contactNames || []).find((c) => c.user_id === b.id);
  assert.equal(alias2?.name, "Лучший друг", "explicit alias survives phone contact removal");
});

async function createChat(owner, type, title, members = []) {
  const chatId = `${type}-${crypto.randomUUID().slice(0, 18)}`;
  const r = await api("/api/sync", {
    token: owner.token,
    body: {
      op: {
        kind: "chat.upsert",
        row: { id: chatId, type, title, avatar: null, created_by: owner.id, created_at: Date.now(), privacy: "public", invite_link: `slug_${crypto.randomUUID().slice(0, 8)}` },
        members: [
          { chat_id: chatId, user_id: owner.id, role: "owner", joined_at: Date.now() },
          ...members.map((m) => ({ chat_id: chatId, user_id: m.id, role: "member", joined_at: Date.now() })),
        ],
      },
    },
  });
  assert.equal(r.status, 200, r.text);
  return chatId;
}

test("channel: admins post, subscribers comment, mute/ban/unban, stats, stories, live", async () => {
  const [a, b, c] = await Promise.all([register(), register(), register()]);
  const d = await register();
  const chatId = await createChat(a, "channel", "Test Channel", [b, c]);
  const postId = `post-${crypto.randomUUID()}`;
  const post = await api("/api/sync", {
    token: a.token,
    body: { op: { kind: "msg.upsert", row: { id: postId, chat_id: chatId, sender_id: a.id, kind: "text", text: "Пост канала", created_at: Date.now() } } },
  });
  assert.equal(post.status, 200, post.text);
  // Подписчик не может публиковать посты, но может комментировать
  const bPost = await api("/api/sync", {
    token: b.token,
    body: { op: { kind: "msg.upsert", row: { id: `p-${crypto.randomUUID()}`, chat_id: chatId, sender_id: b.id, kind: "text", text: "самозваный пост", created_at: Date.now() } } },
  });
  assert.equal(bPost.status, 403, bPost.text);
  const commentId = `c-${crypto.randomUUID()}`;
  const bComment = await api("/api/sync", {
    token: b.token,
    body: { op: { kind: "msg.upsert", row: { id: commentId, chat_id: chatId, sender_id: b.id, kind: "text", text: "Комментарий подписчика", created_at: Date.now(), thread_post_id: postId } } },
  });
  assert.equal(bComment.status, 200, bComment.text);
  const comments = await api(`/api/message/${postId}/comments`, { method: "GET", token: b.token });
  assert.equal(comments.status, 200, comments.text);
  assert.equal(comments.json.comments.length, 1);
  assert.equal(comments.json.comments[0].id, commentId);
  const snapB = await api("/api/snapshot", { method: "GET", token: b.token });
  assert.ok(snapB.json.messages.some((m) => m.id === postId), "post must be in snapshot");
  assert.ok(!snapB.json.messages.some((m) => m.id === commentId), "comments are loaded on demand, not in main snapshot");
  assert.equal((snapB.json.commentCounts || []).find((x) => x.post_id === postId)?.count, 1);

  // Мьют: смотрит посты, но не пишет комментарии
  const mute = await api("/api/sync", { token: a.token, body: { op: { kind: "chat.mute", row: { chat_id: chatId, user_id: b.id, muted_until: 0 } } } });
  assert.equal(mute.status, 200, mute.text);
  const mutedComment = await api("/api/sync", {
    token: b.token,
    body: { op: { kind: "msg.upsert", row: { id: `c-${crypto.randomUUID()}`, chat_id: chatId, sender_id: b.id, kind: "text", text: "нельзя", created_at: Date.now(), thread_post_id: postId } } },
  });
  assert.equal(mutedComment.status, 403, mutedComment.text);
  assert.ok((await api("/api/snapshot", { method: "GET", token: b.token })).json.chats.some((ch) => ch.id === chatId), "muted user still sees the channel");
  const unmute = await api("/api/sync", { token: a.token, body: { op: { kind: "chat.unmute", chat_id: chatId, user_id: b.id } } });
  assert.equal(unmute.status, 200, unmute.text);

  // Бан: удаляет из чата и запрещает возвращаться
  const ban = await api("/api/sync", { token: a.token, body: { op: { kind: "chat.ban", row: { chat_id: chatId, user_id: b.id } } } });
  assert.equal(ban.status, 200, ban.text);
  const snapBan = await api("/api/snapshot", { method: "GET", token: b.token });
  assert.ok(!snapBan.json.chats.some((ch) => ch.id === chatId), "banned user loses chat");
  const rejoin = await api("/api/sync", {
    token: b.token,
    body: { op: { kind: "member.add", row: { chat_id: chatId, user_id: b.id, role: "member", joined_at: Date.now() } } },
  });
  assert.equal(rejoin.status, 403, rejoin.text);
  const banList = await api("/api/chats/" + chatId + "/stats", { method: "GET", token: a.token });
  assert.equal(banList.status, 200, banList.text);
  assert.equal(banList.json.stats.banned, 1);
  assert.ok(banList.json.stats.posts >= 1 && banList.json.stats.comments >= 1);
  const statsForbidden = await api("/api/chats/" + chatId + "/stats", { method: "GET", token: d.token });
  assert.equal(statsForbidden.status, 403);
  const unban = await api("/api/sync", { token: a.token, body: { op: { kind: "chat.unban", chat_id: chatId, user_id: b.id } } });
  assert.equal(unban.status, 200, unban.text);
  const rejoin2 = await api("/api/sync", {
    token: b.token,
    body: { op: { kind: "member.add", row: { chat_id: chatId, user_id: b.id, role: "member", joined_at: Date.now() } } },
  });
  assert.equal(rejoin2.status, 200, rejoin2.text);

  // История от лица канала: только менеджер публикует, видят только участники
  const storyId = `story-${crypto.randomUUID()}`;
  const badStory = await api("/api/sync", {
    token: b.token,
    body: { op: { kind: "story.add", row: { id: `story-${crypto.randomUUID()}`, data: "data:image/png;base64,iVBORw0KGgo=", created_at: Date.now(), duration_h: 24, chat_id: chatId } } },
  });
  assert.equal(badStory.status, 403, badStory.text);
  const okStory = await api("/api/sync", {
    token: a.token,
    body: { op: { kind: "story.add", row: { id: storyId, data: "data:image/png;base64,iVBORw0KGgo=", caption: "от канала", created_at: Date.now(), duration_h: 24, chat_id: chatId } } },
  });
  assert.equal(okStory.status, 200, okStory.text);
  assert.ok((await api("/api/snapshot", { method: "GET", token: b.token })).json.stories.some((s) => s.id === storyId), "member sees channel story");
  assert.ok(!(await api("/api/snapshot", { method: "GET", token: d.token })).json.stories.some((s) => s.id === storyId), "non-member does not see channel story");

  // Прямой эфир: менеджер запускает, участники смотрят/комментируют, не-участник — нет
  const liveStartForbidden = await api(`/api/chats/${chatId}/live/start`, { token: b.token, body: { title: "нельзя" } });
  assert.equal(liveStartForbidden.status, 403, liveStartForbidden.text);
  const liveStart = await api(`/api/chats/${chatId}/live/start`, { token: a.token, body: { title: "Эфир тест" } });
  assert.equal(liveStart.status, 200, liveStart.text);
  const liveId = liveStart.json.live.id;
  const liveView = await api(`/api/chats/${chatId}/live`, { method: "GET", token: b.token });
  assert.equal(liveView.status, 200, liveView.text);
  assert.equal(liveView.json.live?.id, liveId);
  const liveComment = await api(`/api/live/${liveId}/comment`, { token: b.token, body: { text: "Привет с эфира" } });
  assert.equal(liveComment.status, 200, liveComment.text);
  const liveCommentForbidden = await api(`/api/live/${liveId}/comment`, { token: d.token, body: { text: "чужой" } });
  assert.equal(liveCommentForbidden.status, 403, liveCommentForbidden.text);
  const liveReact = await api(`/api/live/${liveId}/react`, { token: b.token, body: { emoji: "🔥" } });
  assert.equal(liveReact.status, 200, liveReact.text);
  const liveEnd = await api(`/api/live/${liveId}/end`, { token: a.token, body: {} });
  assert.equal(liveEnd.status, 200, liveEnd.text);
  const liveAfter = await api(`/api/chats/${chatId}/live`, { method: "GET", token: b.token });
  assert.equal(liveAfter.json.live, null);

  // Удаление поста удаляет комментарии под ним
  const delPost = await api("/api/sync", { token: a.token, body: { op: { kind: "msg.delete", id: postId } } });
  assert.equal(delPost.status, 200, delPost.text);
  const commentsAfter = await api(`/api/message/${postId}/comments`, { method: "GET", token: a.token });
  assert.equal(commentsAfter.status, 404);
});

test("blocked user cannot edit old messages or react in direct chat", async () => {
  const [a, b] = await Promise.all([register(), register()]);
  const chatId = await createDirect(a, b);
  const msgId = `msg-${crypto.randomUUID()}`;
  const sent = await api("/api/sync", {
    token: b.token,
    body: { op: { kind: "msg.upsert", row: { id: msgId, chat_id: chatId, sender_id: b.id, kind: "text", text: "до блокировки", created_at: Date.now() } } },
  });
  assert.equal(sent.status, 200, sent.text);
  const blk = await api(`/api/blocked-users/${b.id}`, { token: a.token, body: {} });
  assert.equal(blk.status, 200, blk.text);
  const edit = await api("/api/sync", { token: b.token, body: { op: { kind: "msg.update", id: msgId, text: "после блокировки" } } });
  assert.equal(edit.status, 403, edit.text);
  const react = await api("/api/sync", { token: b.token, body: { op: { kind: "react.set", message_id: msgId, emoji: "👍" } } });
  assert.equal(react.status, 403, react.text);
  const send = await api("/api/sync", {
    token: b.token,
    body: { op: { kind: "msg.upsert", row: { id: `msg-${crypto.randomUUID()}`, chat_id: chatId, sender_id: b.id, kind: "text", text: "нельзя", created_at: Date.now() } } },
  });
  assert.equal(send.status, 403, send.text);
});

test("link preview rejects private/loopback addresses (SSRF)", async () => {
  const a = await register();
  for (const target of ["http://127.0.0.1:" + new URL(base).port + "/api/health", "http://169.254.169.254/latest/meta-data/", "http://[::1]/", "javascript:alert(1)"]) {
    const r = await api("/api/link-preview", { token: a.token, body: { url: target } });
    if (r.status === 200) {
      assert.equal(r.json.preview, null, target + " must not return a preview");
    } else {
      assert.equal(r.status, 400, target + " must be rejected: " + r.text);
    }
  }
});
