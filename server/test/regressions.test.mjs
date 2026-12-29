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
  const phone = `+799${String(Date.now()).slice(-6)}${String(n).padStart(2, "0")}`;
  const r = await api("/api/auth/register", {
    body: {
      name: `Regression ${n}`,
      username,
      password: "StrongPass!123",
      email: "",
      phone,
      termsAccepted: true,
      privacyAccepted: true,
    },
  });
  assert.equal(r.status, 200, r.text);
  return { token: r.json.token, id: r.json.user.id, username, phone, password: "StrongPass!123" };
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
      AV_SCAN_ENABLED: "0",
      /* В тестах десятки регистраций с одного 127.0.0.1 — не упираемся в лимит. */
      AUTH_RATE_LIMIT_MAX: "10000",
      ADMIN_USERNAME: "testadmin",
      ADMIN_PASSWORD: "AdminTestPass!123",
      ADMIN_EMAIL: "admin@test.local",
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

test("общей квоты на пользователя нет, лимит на один файл остаётся", async () => {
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
  assert.equal(second.status, 200, "вторая загрузка не должна упираться в общую квоту: " + second.text);
  const huge = await api("/api/upload/init", {
    token: a.token,
    body: { name: "huge.bin", mime: "application/octet-stream", size: 10 * 1024 * 1024 * 1024 + 1 },
  });
  assert.equal(huge.status, 413, "файл больше 10 ГБ должен отклоняться");
  await api("/api/upload/cleanup", { token: a.token, body: { id: first.json.id } });
  await api("/api/upload/cleanup", { token: a.token, body: { id: second.json.id } });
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
  const mutedLive = await api(`/api/chats/${chatId}/live/start`, { token: a.token, body: { title: "Эфир для заглушённых" } });
  assert.equal(mutedLive.status, 200, mutedLive.text);
  const mutedLiveComment = await api(`/api/live/${mutedLive.json.live.id}/comment`, { token: b.token, body: { text: "нельзя" } });
  assert.equal(mutedLiveComment.status, 403, mutedLiveComment.text);
  const mutedLiveReact = await api(`/api/live/${mutedLive.json.live.id}/react`, { token: b.token, body: { emoji: "🔥" } });
  assert.equal(mutedLiveReact.status, 403, mutedLiveReact.text);
  assert.equal((await api(`/api/live/${mutedLive.json.live.id}/end`, { token: a.token, body: {} })).status, 200);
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

test("live start notifications respect muted chats and disabled notifications", async () => {
  const [a, b, c, d] = await Promise.all([register(), register(), register(), register()]);
  const chatId = await createChat(a, "group", "Live Notify Group", [b, c, d]);
  let r = await api("/api/sync", { token: b.token, body: { op: { kind: "mute.set", row: { user_id: b.id, chat_id: chatId } } } });
  assert.equal(r.status, 200, r.text);
  r = await api("/api/sync", {
    token: c.token,
    body: { op: { kind: "settings.upsert", row: { user_id: c.id, theme: "midnight", sound: 1, notifications: 0, glass: 1, calls_seen: 0, prefs: "{}" } } },
  });
  assert.equal(r.status, 200, r.text);
  r = await api(`/api/chats/${chatId}/live/start`, { token: a.token, body: { title: "Notify check" } });
  assert.equal(r.status, 200, r.text);
  await sleep(150);
  const notified = async (u) => (await api("/api/notifications?limit=50", { method: "GET", token: u.token })).json.notifications.filter((n) => n.type === "live");
  assert.equal((await notified(b)).length, 0, "muted member must not get live notification");
  assert.equal((await notified(c)).length, 0, "notifications disabled must not get live notification");
  assert.equal((await notified(d)).length, 1, "ordinary member gets live notification");
  await api(`/api/live/${r.json.live.id}/end`, { token: a.token, body: {} });
});

test("legacy group/channel creator is promoted to owner", () => {
  const { ensureChatOwners } = require("../chat-roles.cjs");
  const mem = new Database(":memory:");
  mem.exec("CREATE TABLE chats(id TEXT PRIMARY KEY, type TEXT, created_by TEXT); CREATE TABLE chat_members(chat_id TEXT, user_id TEXT, role TEXT);");
  const insChat = mem.prepare("INSERT INTO chats(id,type,created_by) VALUES(?,?,?)");
  const insMem = mem.prepare("INSERT INTO chat_members(chat_id,user_id,role) VALUES(?,?,?)");
  insChat.run("g1", "group", "u1"); insMem.run("g1", "u1", "member"); insMem.run("g1", "u2", "admin");
  insChat.run("c1", "channel", "u3"); insMem.run("c1", "u3", "member");
  insChat.run("c2", "channel", "u5"); insMem.run("c2", "u5", "admin"); insMem.run("c2", "u4", "owner");
  insChat.run("d1", "direct", "u6"); insMem.run("d1", "u6", "member");
  const changed = ensureChatOwners(mem);
  const role = (chat, user) => mem.prepare("SELECT role FROM chat_members WHERE chat_id=? AND user_id=?").get(chat, user)?.role;
  assert.equal(role("g1", "u1"), "owner");
  assert.equal(role("g1", "u2"), "admin");
  assert.equal(role("c1", "u3"), "owner");
  assert.equal(role("c2", "u5"), "admin", "existing owner must not be overwritten");
  assert.equal(role("c2", "u4"), "owner");
  assert.equal(role("d1", "u6"), "member");
  assert.equal(changed, 2);
  mem.close();
});

test("blocked users cannot see or react to each other's stories", async () => {
  const [a, b] = await Promise.all([register(), register()]);
  const storyId = `story-block-${crypto.randomUUID()}`;
  let r = await api("/api/sync", {
    token: a.token,
    body: { op: { kind: "story.add", row: { id: storyId, data: "data:image/png;base64,iVBORw0KGgo=", caption: "public story", created_at: Date.now(), duration_h: 24, privacy: "all" } } },
  });
  assert.equal(r.status, 200, r.text);
  let snapB = await api("/api/snapshot", { method: "GET", token: b.token });
  assert.ok(snapB.json.stories.some((s) => s.id === storyId), "public story visible before block");
  r = await api(`/api/blocked-users/${a.id}`, { token: b.token, body: {} });
  assert.equal(r.status, 200, r.text);
  snapB = await api("/api/snapshot", { method: "GET", token: b.token });
  assert.ok(!snapB.json.stories.some((s) => s.id === storyId), "blocked author's story must disappear from snapshot");
  const snapA = await api("/api/snapshot", { method: "GET", token: a.token });
  assert.ok(snapA.json.stories.some((s) => s.id === storyId), "owner still sees own story");
  r = await api("/api/sync", { token: b.token, body: { op: { kind: "storyview.add", row: { story_id: storyId } } } });
  assert.equal(r.status, 403, r.text);
  r = await api("/api/sync", { token: b.token, body: { op: { kind: "storylike.set", row: { story_id: storyId, liked: 1 } } } });
  assert.equal(r.status, 403, r.text);
  r = await api(`/api/blocked-users/${a.id}`, { method: "DELETE", token: b.token });
  assert.equal(r.status, 200, r.text);
  snapB = await api("/api/snapshot", { method: "GET", token: b.token });
  assert.ok(snapB.json.stories.some((s) => s.id === storyId), "story visible again after unblock");
});

test("chat and user avatars can be cleared", async () => {
  const [a] = await Promise.all([register()]);
  const chatId = await createChat(a, "group", "Avatar Group", []);
  const png = "data:image/png;base64,iVBORw0KGgo=";
  let r = await api("/api/sync", { token: a.token, body: { op: { kind: "chat.meta", row: { chat_id: chatId, avatar: png } } } });
  assert.equal(r.status, 200, r.text);
  let snap = await api("/api/snapshot", { method: "GET", token: a.token });
  assert.equal(snap.json.chats.find((c) => c.id === chatId)?.avatar, png);
  r = await api("/api/sync", { token: a.token, body: { op: { kind: "chat.meta", row: { chat_id: chatId, avatar: null } } } });
  assert.equal(r.status, 200, r.text);
  snap = await api("/api/snapshot", { method: "GET", token: a.token });
  assert.equal(snap.json.chats.find((c) => c.id === chatId)?.avatar, null, "chat avatar cleared");
  r = await api("/api/sync", { token: a.token, body: { op: { kind: "user.patch", row: { id: a.id, avatar: png } } } });
  assert.equal(r.status, 200, r.text);
  snap = await api("/api/snapshot", { method: "GET", token: a.token });
  assert.equal(snap.json.users.find((u) => u.id === a.id)?.avatar, png);
  r = await api("/api/sync", { token: a.token, body: { op: { kind: "user.patch", row: { id: a.id, avatar: null } } } });
  assert.equal(r.status, 200, r.text);
  snap = await api("/api/snapshot", { method: "GET", token: a.token });
  assert.equal(snap.json.users.find((u) => u.id === a.id)?.avatar, null, "user avatar cleared");
});

test("admin role change and member removal reach online clients", async () => {
  const login = await api("/api/auth/login", { body: { username: "testadmin", password: "AdminTestPass!123" } });
  assert.equal(login.status, 200, login.text);
  const adminToken = login.json.token;
  assert.ok(adminToken, "admin token issued");
  const [a, b] = await Promise.all([register(), register()]);
  const chatId = await createChat(a, "group", "Admin Sync Group", [b]);
  const sockB = await wsConnect(b.token);
  let r = await api(`/api/admin/chats/${chatId}/members/${b.id}/role`, { token: adminToken, body: { role: "moderator" } });
  assert.equal(r.status, 200, r.text);
  await sleep(200);
  assert.ok(sockB.inbox.some((ev) => ev.t === "db" && ev.op?.kind === "member.role" && ev.op?.chat_id === chatId && ev.op?.user_id === b.id && ev.op?.role === "moderator"), "role update delivered via WS");
  let snap = await api("/api/snapshot", { method: "GET", token: b.token });
  assert.equal(snap.json.members.find((m) => m.chat_id === chatId && m.user_id === b.id)?.role, "moderator");
  r = await api(`/api/admin/chats/${chatId}/members/${b.id}/remove`, { token: adminToken, body: {} });
  assert.equal(r.status, 200, r.text);
  await sleep(200);
  assert.ok(sockB.inbox.some((ev) => ev.t === "db" && ev.op?.kind === "member.remove" && ev.op?.chat_id === chatId && ev.op?.user_id === b.id), "member.remove delivered to removed user");
  snap = await api("/api/snapshot", { method: "GET", token: b.token });
  assert.ok(!snap.json.chats.some((c) => c.id === chatId), "removed member no longer has chat in snapshot");
  r = await api("/api/sync", { token: b.token, body: { op: { kind: "msg.upsert", row: { id: `msg-${crypto.randomUUID()}`, chat_id: chatId, sender_id: b.id, kind: "text", text: "after remove", created_at: Date.now() } } } });
  assert.equal(r.status, 403, r.text);
  sockB.ws.close();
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
  const snapBefore = await api("/api/snapshot", { method: "GET", token: b.token });
  assert.ok(Number(snapBefore.json.users.find((u) => u.id === a.id)?.last_seen || 0) > 0, "direct partner last_seen is visible before block");
  const blk = await api(`/api/blocked-users/${b.id}`, { token: a.token, body: {} });
  assert.equal(blk.status, 200, blk.text);
  const snapBlocked = await api("/api/snapshot", { method: "GET", token: b.token });
  assert.equal(snapBlocked.json.users.find((u) => u.id === a.id)?.last_seen, 0, "blocked direct partner must not see last_seen");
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

test("birth date privacy: API and realtime profile updates respect display mode", async () => {
  const [a, b] = await Promise.all([register(), register()]);
  await createDirect(a, b);
  const sockB = await wsConnect(b.token);
  await sleep(250);
  const lastPatchOp = () => sockB.inbox.filter((m) => m.t === "db" && m.op?.kind === "user.patch" && m.op?.row?.id === a.id).at(-1);

  sockB.inbox.length = 0;
  let r = await api("/api/sync", { token: a.token, body: { op: { kind: "user.patch", row: { id: a.id, birth_date: "1980-03-15", birth_date_display: "dayMonth" } } } });
  assert.equal(r.status, 200, r.text);
  await sleep(300);
  assert.equal(lastPatchOp()?.op?.row?.birth_date, "2000-03-15", "dayMonth must not expose the real year over WS");
  let snap = await api("/api/snapshot", { method: "GET", token: b.token });
  assert.equal(snap.json.users.find((u) => u.id === a.id)?.birth_date, "2000-03-15");

  sockB.inbox.length = 0;
  r = await api("/api/sync", { token: a.token, body: { op: { kind: "user.patch", row: { id: a.id, birth_date_display: "age" } } } });
  assert.equal(r.status, 200, r.text);
  await sleep(300);
  const now = new Date();
  let expectedAge = now.getFullYear() - 1980;
  if (now.getMonth() + 1 < 3 || (now.getMonth() + 1 === 3 && now.getDate() < 15)) expectedAge--;
  const expectedAgeDate = `${now.getFullYear() - expectedAge}-01-01`;
  assert.equal(lastPatchOp()?.op?.row?.birth_date, expectedAgeDate, "age mode must not expose month/day over WS");
  snap = await api("/api/snapshot", { method: "GET", token: b.token });
  assert.equal(snap.json.users.find((u) => u.id === a.id)?.birth_date, expectedAgeDate);

  sockB.inbox.length = 0;
  r = await api("/api/sync", { token: a.token, body: { op: { kind: "user.patch", row: { id: a.id, birth_date_display: "hidden" } } } });
  assert.equal(r.status, 200, r.text);
  await sleep(300);
  assert.ok(lastPatchOp() && lastPatchOp().op.row.birth_date === null, "hidden mode must clear cached date over WS");
  snap = await api("/api/snapshot", { method: "GET", token: b.token });
  assert.ok(!("birth_date" in snap.json.users.find((u) => u.id === a.id)), "hidden mode must omit birth_date in snapshot");

  sockB.inbox.length = 0;
  r = await api("/api/sync", { token: a.token, body: { op: { kind: "user.patch", row: { id: a.id, birth_date_display: "full" } } } });
  assert.equal(r.status, 200, r.text);
  await sleep(300);
  assert.equal(lastPatchOp()?.op?.row?.birth_date, "1980-03-15", "full mode returns the real date");
  sockB.ws.close();
});

test("stories: channel stories stay out of profile; duplicate id cannot be hijacked", async () => {
  const [a, b, c] = await Promise.all([register(), register(), register()]);
  const chatId = await createChat(a, "channel", "Story Channel", [b]);
  const channelStoryId = `story-${crypto.randomUUID()}`;
  let r = await api("/api/sync", {
    token: a.token,
    body: { op: { kind: "story.add", row: { id: channelStoryId, data: "data:image/png;base64,iVBORw0KGgo=", caption: "CHANNEL-ONLY", created_at: Date.now(), duration_h: 24, chat_id: chatId } } },
  });
  assert.equal(r.status, 200, r.text);
  for (const viewer of [b, a]) {
    const ps = await api(`/api/users/${a.id}/profile-stories`, { method: "GET", token: viewer.token });
    assert.equal(ps.status, 200, ps.text);
    assert.ok(!ps.json.stories.some((s) => s.id === channelStoryId), "channel story must not leak through profile stories API");
  }

  const globalId = `story-${crypto.randomUUID()}`;
  const publicStory = { id: globalId, data: "data:image/png;base64,iVBORw0KGgo=", caption: "ORIGINAL", created_at: Date.now(), duration_h: 24, privacy: "all" };
  r = await api("/api/sync", { token: a.token, body: { op: { kind: "story.add", row: publicStory } } });
  assert.equal(r.status, 200, r.text);
  const hijack = await api("/api/sync", {
    token: b.token,
    body: { op: { kind: "story.add", row: { ...publicStory, user_id: b.id, caption: "HIJACK" } } },
  });
  assert.equal(hijack.status, 409, hijack.text);
  const retry = await api("/api/sync", { token: a.token, body: { op: { kind: "story.add", row: publicStory } } });
  assert.equal(retry.status, 200, retry.text);
  assert.equal(retry.json.duplicate, true);
  const snap = await api("/api/snapshot", { method: "GET", token: c.token });
  const saved = snap.json.stories.find((s) => s.id === globalId);
  assert.equal(saved?.caption, "ORIGINAL");
  assert.equal(saved?.user_id, a.id);
});

test("account export excludes messages hidden by the user", async () => {
  const [a, b] = await Promise.all([register(), register()]);
  const chatId = await createDirect(a, b);
  const msgId = `msg-${crypto.randomUUID()}`;
  let r = await api("/api/sync", { token: b.token, body: { op: { kind: "msg.upsert", row: { id: msgId, chat_id: chatId, sender_id: b.id, kind: "text", text: "скрытое у меня", created_at: Date.now() } } } });
  assert.equal(r.status, 200, r.text);
  r = await api("/api/sync", { token: a.token, body: { op: { kind: "msg.hide", row: { id: msgId } } } });
  assert.equal(r.status, 200, r.text);
  const expA = await api("/api/auth/export", { method: "GET", token: a.token });
  assert.equal(expA.status, 200, expA.text);
  assert.ok(!expA.json.messages.some((m) => m.id === msgId), "hidden message must not be exported to hider");
  const expB = await api("/api/auth/export", { method: "GET", token: b.token });
  assert.ok(expB.json.messages.some((m) => m.id === msgId), "other participant export remains intact");
});

test("chat.upsert cannot re-add banned users or elevate roles without owner", async () => {
  const [a, b, c] = await Promise.all([register(), register(), register()]);
  const chatId = await createChat(a, "group", "Guard Group", [b]);
  let r = await api("/api/sync", { token: a.token, body: { op: { kind: "member.role", row: { chat_id: chatId, user_id: b.id, role: "admin" } } } });
  assert.equal(r.status, 200, r.text);
  r = await api("/api/sync", {
    token: b.token,
    body: { op: { kind: "chat.upsert", row: { id: chatId, type: "group" }, members: [{ chat_id: chatId, user_id: c.id, role: "moderator", joined_at: Date.now() }] } },
  });
  assert.equal(r.status, 200, r.text);
  let snap = await api("/api/snapshot", { method: "GET", token: b.token });
  const added = snap.json.members.find((m) => m.chat_id === chatId && m.user_id === c.id);
  assert.equal(added?.role, "member", "admin cannot assign moderator via chat.upsert");
  r = await api("/api/sync", {
    token: b.token,
    body: { op: { kind: "chat.upsert", row: { id: chatId, type: "group" }, members: [{ chat_id: chatId, user_id: b.id, role: "owner", joined_at: Date.now() }] } },
  });
  assert.equal(r.status, 200, r.text);
  snap = await api("/api/snapshot", { method: "GET", token: b.token });
  assert.equal(snap.json.members.find((m) => m.chat_id === chatId && m.user_id === b.id)?.role, "admin", "admin cannot promote self to owner");

  r = await api("/api/sync", { token: a.token, body: { op: { kind: "chat.ban", row: { chat_id: chatId, user_id: c.id } } } });
  assert.equal(r.status, 200, r.text);
  r = await api("/api/sync", {
    token: b.token,
    body: { op: { kind: "chat.upsert", row: { id: chatId, type: "group" }, members: [{ chat_id: chatId, user_id: c.id, role: "member", joined_at: Date.now() }] } },
  });
  assert.equal(r.status, 403, "banned user cannot be re-added through chat.upsert");
});

test("group and channel owner has full admin rights and cannot be demoted", async () => {
  const [a, b, c] = await Promise.all([register(), register(), register()]);
  for (const type of ["group", "channel"]) {
    const chatId = await createChat(a, type, `Owner ${type}`, [b]);
    let snap = await api("/api/snapshot", { method: "GET", token: a.token });
    assert.equal(snap.json.members.find((m) => m.chat_id === chatId && m.user_id === a.id)?.role, "owner");
    let r = await api("/api/sync", { token: a.token, body: { op: { kind: "member.add", row: { chat_id: chatId, user_id: c.id, role: "member" } } } });
    assert.equal(r.status, 200, r.text);
    r = await api("/api/sync", { token: a.token, body: { op: { kind: "member.role", row: { chat_id: chatId, user_id: b.id, role: "admin" } } } });
    assert.equal(r.status, 200, r.text);
    r = await api("/api/sync", { token: b.token, body: { op: { kind: "chat.mute", row: { chat_id: chatId, user_id: c.id, muted_until: 0 } } } });
    assert.equal(r.status, 200, r.text);
    for (const [kind, row] of [
      ["chat.mute", { chat_id: chatId, user_id: a.id, muted_until: 0 }],
      ["chat.ban", { chat_id: chatId, user_id: a.id }],
      ["member.role", { chat_id: chatId, user_id: a.id, role: "member" }],
      ["member.remove", { chat_id: chatId, user_id: a.id }],
      ["chat.delete", { chat_id: chatId, id: chatId }],
    ]) {
      r = await api("/api/sync", { token: b.token, body: { op: { kind, row } } });
      assert.equal(r.status, 403, `${type}: admin must not ${kind} owner`);
    }
    r = await api("/api/sync", { token: a.token, body: { op: { kind: "member.role", row: { chat_id: chatId, user_id: a.id, role: "member" } } } });
    assert.equal(r.status, 403, "owner cannot demote self");
    r = await api("/api/sync", { token: a.token, body: { op: { kind: "chat.rename", row: { id: chatId, chat_id: chatId, title: `Renamed ${type}` } } } });
    assert.equal(r.status, 200, r.text);
    r = await api("/api/sync", { token: a.token, body: { op: { kind: "member.tag", row: { chat_id: chatId, user_id: c.id, tag: "VIP" } } } });
    assert.equal(r.status, 200, r.text);
    r = await api("/api/sync", { token: a.token, body: { op: { kind: "chat.ban", row: { chat_id: chatId, user_id: c.id } } } });
    assert.equal(r.status, 200, r.text);
    r = await api("/api/sync", { token: a.token, body: { op: { kind: "chat.unban", chat_id: chatId, user_id: c.id } } });
    assert.equal(r.status, 200, r.text);
    r = await api(`/api/chats/${chatId}/stats`, { method: "GET", token: a.token });
    assert.equal(r.status, 200, r.text);
    if (type === "channel") {
      const postId = `post-${crypto.randomUUID()}`;
      r = await api("/api/sync", { token: a.token, body: { op: { kind: "msg.upsert", row: { id: postId, chat_id: chatId, sender_id: a.id, kind: "text", text: "owner post", created_at: Date.now() } } } });
      assert.equal(r.status, 200, r.text);
      const storyId = `story-${crypto.randomUUID()}`;
      r = await api("/api/sync", { token: a.token, body: { op: { kind: "story.add", row: { id: storyId, data: "data:image/png;base64,iVBORw0KGgo=", created_at: Date.now(), duration_h: 24, chat_id: chatId } } } });
      assert.equal(r.status, 200, r.text);
      r = await api(`/api/chats/${chatId}/live/start`, { token: a.token, body: { title: "owner live" } });
      assert.equal(r.status, 200, r.text);
      assert.equal((await api(`/api/live/${r.json.live.id}/end`, { token: a.token, body: {} })).status, 200);
    }
    snap = await api("/api/snapshot", { method: "GET", token: a.token });
    assert.equal(snap.json.members.find((m) => m.chat_id === chatId && m.user_id === a.id)?.role, "owner");
  }
});

test("chat delete and account purge clean related rows", async () => {
  const [a, b, c, d] = await Promise.all([register(), register(), register(), register()]);
  const chatId = await createChat(a, "group", "Cleanup Group", [b]);
  const msgId = `msg-${crypto.randomUUID()}`;
  let r = await api("/api/sync", { token: a.token, body: { op: { kind: "msg.upsert", row: { id: msgId, chat_id: chatId, sender_id: a.id, kind: "text", text: "cleanup", created_at: Date.now() } } } });
  assert.equal(r.status, 200, r.text);
  r = await api("/api/sync", { token: b.token, body: { op: { kind: "msg.hide", row: { id: msgId } } } });
  assert.equal(r.status, 200, r.text);
  r = await api(`/api/chats/${chatId}/live/start`, { token: a.token, body: { title: "cleanup live" } });
  assert.equal(r.status, 200, r.text);
  const liveId = r.json.live.id;
  r = await api(`/api/live/${liveId}/comment`, { token: b.token, body: { text: "comment" } });
  assert.equal(r.status, 200, r.text);
  r = await api("/api/sync", { token: a.token, body: { op: { kind: "chat.mute", row: { chat_id: chatId, user_id: b.id, muted_until: 0 } } } });
  assert.equal(r.status, 200, r.text);
  r = await api("/api/sync", { token: a.token, body: { op: { kind: "chat.ban", row: { chat_id: chatId, user_id: b.id } } } });
  assert.equal(r.status, 200, r.text);
  r = await api("/api/sync", { token: a.token, body: { op: { kind: "chat.delete", row: { chat_id: chatId, id: chatId } } } });
  assert.equal(r.status, 200, r.text);

  const chat2 = await createChat(c, "group", "Purge Group", [d]);
  const folderId = `folder-${crypto.randomUUID()}`;
  r = await api("/api/chat-folders", { token: c.token, body: { id: folderId, title: "Cleanup folder", emoji: "📁" } });
  assert.equal(r.status, 200, r.text);
  r = await api(`/api/chat-folders/${folderId}/chats/${chat2}`, { token: c.token, body: {} });
  assert.equal(r.status, 200, r.text);
  r = await api(`/api/chats/${chat2}/live/start`, { token: c.token, body: { title: "purge live" } });
  assert.equal(r.status, 200, r.text);
  const live2 = r.json.live.id;
  r = await api(`/api/live/${live2}/comment`, { token: d.token, body: { text: "comment2" } });
  assert.equal(r.status, 200, r.text);
  r = await api("/api/sync", { token: c.token, body: { op: { kind: "chat.mute", row: { chat_id: chat2, user_id: d.id, muted_until: 0 } } } });
  assert.equal(r.status, 200, r.text);
  r = await api("/api/auth/delete-account", { token: c.token, body: { password: "StrongPass!123" } });
  assert.equal(r.status, 200, r.text);

  const raw = new Database(path.join(dataDir, "maxandra.db"));
  raw.pragma("busy_timeout = 5000");
  const count = (sql, ...args) => Number(raw.prepare(sql).get(...args)?.n || 0);
  assert.equal(count("SELECT COUNT(*) n FROM chats WHERE id=?", chatId), 0);
  assert.equal(count("SELECT COUNT(*) n FROM messages WHERE chat_id=?", chatId), 0);
  assert.equal(count("SELECT COUNT(*) n FROM chat_members WHERE chat_id=?", chatId), 0);
  assert.equal(count("SELECT COUNT(*) n FROM chat_lives WHERE chat_id=?", chatId), 0);
  assert.equal(count("SELECT COUNT(*) n FROM live_comments WHERE live_id=?", liveId), 0);
  assert.equal(count("SELECT COUNT(*) n FROM chat_mutes WHERE chat_id=?", chatId), 0);
  assert.equal(count("SELECT COUNT(*) n FROM chat_bans WHERE chat_id=?", chatId), 0);
  assert.equal(count("SELECT COUNT(*) n FROM message_hides WHERE message_id=?", msgId), 0);
  assert.equal(count("SELECT COUNT(*) n FROM users WHERE id=?", c.id), 0);
  assert.equal(count("SELECT COUNT(*) n FROM messages WHERE sender_id=?", c.id), 0);
  assert.equal(count("SELECT COUNT(*) n FROM chat_lives WHERE host_id=?", c.id), 0);
  assert.equal(count("SELECT COUNT(*) n FROM live_comments WHERE live_id=?", live2), 0);
  assert.equal(count("SELECT COUNT(*) n FROM chat_folders WHERE user_id=?", c.id), 0);
  assert.equal(count("SELECT COUNT(*) n FROM chat_folder_chats WHERE folder_id=?", folderId), 0);
  assert.equal(count("SELECT COUNT(*) n FROM chat_mutes WHERE chat_id=? AND muted_by=?", chat2, c.id), 0);
  raw.close();
});

test("removing an admin requires the owner", async () => {
  const [owner, adm1, adm2] = await Promise.all([register(), register(), register()]);
  const chatId = await createChat(owner, "group", "Admin removal", [adm1, adm2]);
  for (const u of [adm1, adm2]) {
    const r = await api("/api/sync", {
      token: owner.token,
      body: { op: { kind: "member.role", row: { chat_id: chatId, user_id: u.id, role: "admin" } } },
    });
    assert.equal(r.status, 200, r.text);
  }
  let r = await api("/api/sync", {
    token: adm1.token,
    body: { op: { kind: "member.remove", row: { chat_id: chatId, user_id: adm2.id } } },
  });
  assert.equal(r.status, 403, "admin must not remove another admin");
  r = await api("/api/sync", {
    token: owner.token,
    body: { op: { kind: "member.remove", row: { chat_id: chatId, user_id: adm1.id } } },
  });
  assert.equal(r.status, 200, r.text);
});

test("account deletion transfers ownership of groups and channels", async () => {
  const [a, b, c, d, e] = await Promise.all([register(), register(), register(), register(), register()]);
  const transferGroup = await createChat(a, "group", "Transfer ownership", [b]);
  const soloGroup = await createChat(a, "group", "Solo owner", []);
  let r = await api("/api/auth/delete-account", { token: a.token, body: { password: "StrongPass!123" } });
  assert.equal(r.status, 200, r.text);

  let raw = new Database(path.join(dataDir, "maxandra.db"));
  raw.pragma("busy_timeout = 5000");
  const ownerRow = raw.prepare("SELECT role FROM chat_members WHERE chat_id=? AND user_id=?").get(transferGroup, b.id);
  assert.equal(ownerRow?.role, "owner", "remaining member should become owner");
  assert.equal(Number(raw.prepare("SELECT COUNT(*) n FROM chats WHERE id=?").get(soloGroup).n), 0, "empty group should be removed with its owner");
  raw.close();

  const adminLogin = await api("/api/auth/login", { body: { username: "testadmin", password: "AdminTestPass!123" } });
  assert.equal(adminLogin.status, 200, adminLogin.text);
  const channelId = await createChat(c, "channel", "Admin delete owner", [d, e]);
  r = await api(`/api/admin/users/${c.id}/delete`, { token: adminLogin.json.token, body: {} });
  assert.equal(r.status, 200, r.text);

  raw = new Database(path.join(dataDir, "maxandra.db"));
  raw.pragma("busy_timeout = 5000");
  const newOwner = raw.prepare("SELECT user_id, role FROM chat_members WHERE chat_id=? AND role='owner'").all(channelId);
  assert.equal(newOwner.length, 1, "channel must still have exactly one owner");
  assert.ok([d.id, e.id].includes(newOwner[0].user_id), "ownership should pass to a remaining member");
  raw.close();
});

test("admin deletion of a channel post also removes its thread comments", async () => {
  const [owner, subscriber] = await Promise.all([register(), register()]);
  const chatId = await createChat(owner, "channel", "Comment cascade", [subscriber]);
  const postId = `post-${crypto.randomUUID()}`;
  let r = await api("/api/sync", {
    token: owner.token,
    body: { op: { kind: "msg.upsert", row: { id: postId, chat_id: chatId, sender_id: owner.id, kind: "text", text: "post", created_at: Date.now() } } },
  });
  assert.equal(r.status, 200, r.text);
  const commentId = `comment-${crypto.randomUUID()}`;
  r = await api("/api/sync", {
    token: subscriber.token,
    body: { op: { kind: "msg.upsert", row: { id: commentId, chat_id: chatId, sender_id: subscriber.id, kind: "text", text: "comment", created_at: Date.now(), thread_post_id: postId } } },
  });
  assert.equal(r.status, 200, r.text);
  r = await api("/api/sync", {
    token: subscriber.token,
    body: { op: { kind: "react.set", message_id: commentId, emoji: "👍", created_at: Date.now() } },
  });
  assert.equal(r.status, 200, r.text);
  const adminLogin = await api("/api/auth/login", { body: { username: "testadmin", password: "AdminTestPass!123" } });
  assert.equal(adminLogin.status, 200, adminLogin.text);
  r = await api(`/api/admin/messages/${postId}/delete`, { token: adminLogin.json.token, body: {} });
  assert.equal(r.status, 200, r.text);

  const raw = new Database(path.join(dataDir, "maxandra.db"));
  raw.pragma("busy_timeout = 5000");
  const count = (sql, ...args) => Number(raw.prepare(sql).get(...args)?.n || 0);
  assert.equal(count("SELECT COUNT(*) n FROM messages WHERE id IN (?,?)", postId, commentId), 0);
  assert.equal(count("SELECT COUNT(*) n FROM reactions WHERE message_id=?", commentId), 0);
  raw.close();
});

test("public channel link preview does not expose thread comments as posts", async () => {
  const [owner, subscriber, stranger] = await Promise.all([register(), register(), register()]);
  const chatId = `channel-${crypto.randomUUID().slice(0, 18)}`;
  const slug = `slug_${crypto.randomUUID().slice(0, 8)}`;
  let r = await api("/api/sync", {
    token: owner.token,
    body: {
      op: {
        kind: "chat.upsert",
        row: { id: chatId, type: "channel", title: "Public preview", avatar: null, created_by: owner.id, created_at: Date.now(), privacy: "public", invite_link: slug },
        members: [
          { chat_id: chatId, user_id: owner.id, role: "owner", joined_at: Date.now() },
          { chat_id: chatId, user_id: subscriber.id, role: "member", joined_at: Date.now() },
        ],
      },
    },
  });
  assert.equal(r.status, 200, r.text);
  const postId = `post-${crypto.randomUUID()}`;
  r = await api("/api/sync", {
    token: owner.token,
    body: { op: { kind: "msg.upsert", row: { id: postId, chat_id: chatId, sender_id: owner.id, kind: "text", text: "public post", created_at: Date.now() } } },
  });
  assert.equal(r.status, 200, r.text);
  await sleep(10);
  r = await api("/api/sync", {
    token: subscriber.token,
    body: { op: { kind: "msg.upsert", row: { id: `comment-${crypto.randomUUID()}`, chat_id: chatId, sender_id: subscriber.id, kind: "text", text: "SECRET-COMMENT", created_at: Date.now(), thread_post_id: postId } } },
  });
  assert.equal(r.status, 200, r.text);
  const preview = await api(`/api/channels/by-link?link=${encodeURIComponent(slug)}`, { method: "GET", token: stranger.token });
  assert.equal(preview.status, 200, preview.text);
  const texts = (preview.json.channel.posts || []).map((p) => p.text);
  assert.ok(texts.includes("public post"), "top-level post should stay in preview");
  assert.ok(!texts.some((t) => String(t).includes("SECRET-COMMENT")), "thread comment must not leak into link preview");
});

test("TOTP secret is encrypted at rest and still verifies", async () => {
  const a = await register();
  const setup = await api("/api/auth/totp/setup", { token: a.token, body: {} });
  assert.equal(setup.status, 200, setup.text);
  const secret = setup.json.secret;
  assert.ok(secret && secret.length >= 16);
  const b32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const key = [];
  let bits = 0, value = 0;
  for (const ch of secret.toUpperCase()) {
    const idx = b32.indexOf(ch);
    if (idx < 0) continue;
    value = (value << 5) | idx; bits += 5;
    if (bits >= 8) { key.push((value >>> (bits - 8)) & 255); bits -= 8; }
  }
  const totp = (counter) => {
    const buf = Buffer.alloc(8); buf.writeBigUInt64BE(BigInt(counter), 0);
    const h = crypto.createHmac("sha1", Buffer.from(key)).update(buf).digest();
    const off = h[h.length - 1] & 15;
    return String((((h[off] & 127) << 24) | (h[off + 1] << 16) | (h[off + 2] << 8) | h[off + 3]) % 1000000).padStart(6, "0");
  };
  const counter = Math.floor(Date.now() / 30000);
  let r = await api("/api/auth/totp/enable", { token: a.token, body: { secret, code: totp(counter), password: "StrongPass!123" } });
  assert.equal(r.status, 200, r.text);
  let raw = new Database(path.join(dataDir, "maxandra.db"));
  raw.pragma("busy_timeout = 5000");
  const stored = raw.prepare("SELECT totp_secret FROM users WHERE id=?").get(a.id)?.totp_secret || "";
  raw.close();
  assert.ok(stored.startsWith("enc:v1:"), "TOTP secret must be encrypted at rest: " + stored);
  assert.ok(!stored.includes(secret), "plaintext TOTP secret must not be stored");

  const login = await api("/api/auth/login", { body: { username: (await api("/api/auth/me", { method: "GET", token: a.token })).json.username, password: "StrongPass!123" } });
  assert.equal(login.status, 200, login.text);
  assert.equal(login.json.totp_required, true, login.text);
  r = await api("/api/auth/totp/verify", { body: { userId: a.id, totpToken: login.json.totp_token, code: totp(counter + 1) } });
  assert.equal(r.status, 200, r.text);
  assert.ok(r.json.token, "TOTP verification should issue session token");
});

test("email verification tokens are stored hashed", async () => {
  const a = await register();
  const me = await api("/api/auth/me", { method: "GET", token: a.token });
  assert.equal(me.status, 200, me.text);
  let raw = new Database(path.join(dataDir, "maxandra.db"));
  raw.pragma("busy_timeout = 5000");
  raw.prepare("UPDATE users SET email='hash-test@example.test', email_verified=0 WHERE id=?").run(a.id);
  const r = await api("/api/auth/request-verification", { body: { username: me.json.username } });
  assert.equal(r.status, 200, r.text);
  const stored = raw.prepare("SELECT verification_token FROM users WHERE id=?").get(a.id)?.verification_token || "";
  raw.close();
  assert.match(stored, /^[0-9a-f]{64}$/, "verification token should be stored as SHA-256 hash");
});

test("invalid web push subscription is removed after permanent send failure", async () => {
  const [a, b] = await Promise.all([register(), register()]);
  const chatId = await createDirect(a, b);
  const pr = await api("/api/push/register", {
    token: b.token,
    body: { endpoint: "https://example.com/maxandra-invalid-push", keys: { p256dh: "abc", auth: "def" }, platform: "web" },
  });
  assert.equal(pr.status, 200, pr.text);
  const msgId = `msg-${crypto.randomUUID()}`;
  const sent = await api("/api/sync", {
    token: a.token,
    body: { op: { kind: "msg.upsert", row: { id: msgId, chat_id: chatId, sender_id: a.id, kind: "text", text: "push cleanup", created_at: Date.now() } } },
  });
  assert.equal(sent.status, 200, sent.text);
  await sleep(800);
  const dbg = await api("/api/push/debug", { method: "GET", token: b.token });
  assert.equal(dbg.status, 200, dbg.text);
  assert.equal(dbg.json.count, 0, "invalid subscription should be pruned: " + dbg.text);
});

test("non-object prefs and extra are rejected and legacy poisoned rows do not break snapshots or deletion", async () => {
  const [a, b] = await Promise.all([register(), register()]);
  let r = await api("/api/sync", { token: a.token, body: { op: { kind: "settings.upsert", row: { user_id: a.id, theme: "midnight", prefs: "null" } } } });
  assert.equal(r.status, 400, r.text);
  r = await api("/api/sync", { token: a.token, body: { op: { kind: "settings.upsert", row: { user_id: a.id, prefs: "[1,2]" } } } });
  assert.equal(r.status, 400, r.text);
  const chatId = await createChat(a, "group", "Poison delete", [b]);
  r = await api("/api/sync", { token: a.token, body: { op: { kind: "msg.upsert", row: { id: `m-${crypto.randomUUID()}`, chat_id: chatId, sender_id: a.id, kind: "text", text: "bad extra", created_at: Date.now(), extra: "null" } } } });
  assert.equal(r.status, 400, r.text);
  const msgId = `legacy-${crypto.randomUUID()}`;
  r = await api("/api/sync", { token: a.token, body: { op: { kind: "msg.upsert", row: { id: msgId, chat_id: chatId, sender_id: a.id, kind: "text", text: "legacy poison", created_at: Date.now() } } } });
  assert.equal(r.status, 200, r.text);
  const raw = new Database(path.join(dataDir, "maxandra.db"));
  raw.pragma("busy_timeout = 5000");
  raw.prepare("UPDATE settings SET prefs='null' WHERE user_id=?").run(a.id);
  raw.prepare("UPDATE messages SET extra='null' WHERE id=?").run(msgId);
  raw.close();
  const snap = await api("/api/snapshot", { method: "GET", token: b.token });
  assert.equal(snap.status, 200, snap.text);
  const del = await api("/api/sync", { token: a.token, body: { op: { kind: "chat.delete", row: { chat_id: chatId, id: chatId } } } });
  assert.equal(del.status, 200, del.text);
});

test("reports ignore injected foreign chat_id and message_id", async () => {
  const [a, b] = await Promise.all([register(), register()]);
  const victimChat = await createChat(b, "group", "Victim report chat", []);
  const victimMsg = `vm-${crypto.randomUUID()}`;
  let r = await api("/api/sync", { token: b.token, body: { op: { kind: "msg.upsert", row: { id: victimMsg, chat_id: victimChat, sender_id: b.id, kind: "text", text: "victim message", created_at: Date.now() } } } });
  assert.equal(r.status, 200, r.text);
  r = await api("/api/reports", { token: a.token, body: { target_type: "user", target_id: b.id, reason: "spam", chat_id: victimChat, message_id: victimMsg } });
  assert.equal(r.status, 200, r.text);
  const raw = new Database(path.join(dataDir, "maxandra.db"));
  raw.pragma("busy_timeout = 5000");
  const row = raw.prepare("SELECT chat_id, message_id FROM spam_reports WHERE id=?").get(r.json.id);
  raw.close();
  assert.equal(row.chat_id, null);
  assert.equal(row.message_id, null);
});

test("channel pinning requires a manager role", async () => {
  const [owner, subscriber] = await Promise.all([register(), register()]);
  const chatId = await createChat(owner, "channel", "Pin channel", [subscriber]);
  const postId = `post-${crypto.randomUUID()}`;
  let r = await api("/api/sync", { token: owner.token, body: { op: { kind: "msg.upsert", row: { id: postId, chat_id: chatId, sender_id: owner.id, kind: "text", text: "pin target", created_at: Date.now() } } } });
  assert.equal(r.status, 200, r.text);
  r = await api("/api/sync", { token: subscriber.token, body: { op: { kind: "pinmsg.add", row: { id: `pin-${crypto.randomUUID()}`, chat_id: chatId, message_id: postId } } } });
  assert.equal(r.status, 403, r.text);
  r = await api("/api/sync", { token: owner.token, body: { op: { kind: "pinmsg.add", row: { id: `pin-${crypto.randomUUID()}`, chat_id: chatId, message_id: postId } } } });
  assert.equal(r.status, 200, r.text);
});

test("chat.auto_delete broadcasts to chat members and blocked friends do not get realtime stories", async () => {
  const [a, b] = await Promise.all([register(), register()]);
  const chatId = await createChat(a, "channel", "Audience channel", [b]);
  const sockB = await wsConnect(b.token);
  await sleep(250);
  sockB.inbox.length = 0;
  let r = await api("/api/sync", { token: a.token, body: { op: { kind: "chat.auto_delete", row: { chat_id: chatId, auto_delete_timer: 3600 } } } });
  assert.equal(r.status, 200, r.text);
  await sleep(300);
  assert.ok(sockB.inbox.some((m) => m.t === "db" && m.op?.kind === "chat.auto_delete"), "auto_delete op should reach members");
  sockB.inbox.length = 0;
  r = await api(`/api/blocked-users/${b.id}`, { token: a.token, body: {} });
  assert.equal(r.status, 200, r.text);
  await sleep(250);
  assert.equal(sockB.inbox.some((m) => m.t === "resync"), false, "blocked user must not be notified about the block");
  sockB.inbox.length = 0;
  r = await api("/api/sync", { token: a.token, body: { op: { kind: "story.add", row: { id: `story-${crypto.randomUUID()}`, data: "data:image/png;base64,iVBORw0KGgo=", created_at: Date.now(), duration_h: 24, privacy: "all" } } } });
  assert.equal(r.status, 200, r.text);
  await sleep(300);
  const leaked = sockB.inbox.find((m) => m.t === "db" && m.op?.kind === "story.add" && String(m.op?.row?.data || m.op?.data || "").includes("iVBORw0KGgo"));
  sockB.ws.close();
  assert.equal(leaked, undefined, "blocked user must not receive story data over WS");
});

test("partial settings.upsert preserves existing theme, sound and notification flags", async () => {
  const a = await register();
  let r = await api("/api/sync", {
    token: a.token,
    body: { op: { kind: "settings.upsert", row: { user_id: a.id, theme: "emerald", sound: 0, notifications: 0, glass: 0, calls_seen: 7, prefs: JSON.stringify({ hideLastSeen: true, vibration: false }) } } },
  });
  assert.equal(r.status, 200, r.text);
  r = await api("/api/sync", {
    token: a.token,
    body: { op: { kind: "settings.upsert", row: { user_id: a.id, prefs: JSON.stringify({ hideLastSeen: true, vibration: false, notifPreview: false }) } } },
  });
  assert.equal(r.status, 200, r.text);
  const snap = await api("/api/snapshot", { method: "GET", token: a.token });
  const row = snap.json.settings.find((s) => s.user_id === a.id);
  assert.equal(row.theme, "emerald");
  assert.equal(Number(row.sound), 0);
  assert.equal(Number(row.notifications), 0);
  assert.equal(Number(row.glass), 0);
  assert.equal(Number(row.calls_seen), 7);
  const prefs = JSON.parse(row.prefs);
  assert.equal(prefs.hideLastSeen, true);
  assert.equal(prefs.notifPreview, false);
});

test("uploaded temporary metadata is created with owner-only permissions", async () => {
  const a = await register();
  const r = await api("/api/upload/init", { token: a.token, body: { name: "perm.bin", mime: "application/octet-stream", size: 16 } });
  assert.equal(r.status, 200, r.text);
  const meta = path.join(dataDir, "uploads", "tmp", r.json.id + ".meta");
  if (process.platform !== "win32") {
    assert.equal(fs.statSync(meta).mode & 0o777, 0o600);
  }
  await api("/api/upload/cleanup", { token: a.token, body: { id: r.json.id } });
});

test("user.upsert WS broadcast hides last_seen from group-only members", async () => {
  const a = await register();
  const b = await register();
  const c = await register();
  await createDirect(a, c);
  const groupId = `grp-${crypto.randomUUID().slice(0, 18)}`;
  let r = await api("/api/sync", {
    token: a.token,
    body: {
      op: {
        kind: "chat.upsert",
        row: { id: groupId, type: "group", title: "G", created_by: a.id, created_at: Date.now() },
        members: [
          { chat_id: groupId, user_id: a.id, role: "owner", joined_at: Date.now() },
          { chat_id: groupId, user_id: b.id, role: "member", joined_at: Date.now() },
        ],
      },
    },
  });
  assert.equal(r.status, 200, r.text);
  const bSock = await wsConnect(b.token);
  const cSock = await wsConnect(c.token);
  try {
    const snap = await api("/api/snapshot", { method: "GET", token: a.token });
    const aRow = snap.json.users.find((u) => u.id === a.id);
    assert.ok(aRow);
    r = await api("/api/sync", {
      token: a.token,
      body: { op: { kind: "user.upsert", row: { ...aRow, name: "Renamed A" } } },
    });
    assert.equal(r.status, 200, r.text);
    await sleep(250);
    const pick = (sock) => sock.inbox.map((m) => m.op).find((op) => op && (op.kind === "user.upsert" || op.kind === "user.patch") && op.row?.id === a.id);
    const bOp = pick(bSock);
    const cOp = pick(cSock);
    assert.ok(bOp, "group member must receive profile update");
    assert.ok(cOp, "direct partner must receive profile update");
    assert.equal(Number(bOp.row.last_seen || 0), 0, "group-only member must not learn last_seen");
    assert.ok(Number(cOp.row.last_seen) > 0, "direct partner keeps last_seen");
  } finally {
    bSock.ws.close();
    cSock.ws.close();
  }
});

test("dangerous upload extensions with trailing dot or spaces are rejected", async () => {
  const a = await register();
  for (const name of ["payload.exe.", "payload.exe ", "PAYLOAD.EXE", "script.bat.."]) {
    const r = await api("/api/upload/init", { token: a.token, body: { name, mime: "application/octet-stream", size: 16 } });
    assert.equal(r.status, 400, `${name} must be rejected: ${r.text}`);
  }
  const ok = await api("/api/upload/init", { token: a.token, body: { name: "report.pdf", mime: "application/pdf", size: 16 } });
  assert.equal(ok.status, 200, ok.text);
  await api("/api/upload/cleanup", { token: a.token, body: { id: ok.json.id } });
});

test("account export never includes inline file_data but marks it", async () => {
  const [a, b] = await Promise.all([register(), register()]);
  const chatId = await createDirect(a, b);
  const msgId = `img-${crypto.randomUUID()}`;
  const payload = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
  const r = await api("/api/sync", {
    token: a.token,
    body: { op: { kind: "msg.upsert", row: { id: msgId, chat_id: chatId, sender_id: a.id, kind: "image", file_data: payload, file_mime: "image/png", created_at: Date.now() } } },
  });
  assert.equal(r.status, 200, r.text);
  const exp = await api("/api/auth/export", { method: "GET", token: a.token });
  assert.equal(exp.status, 200, exp.text);
  const m = exp.json.messages.find((x) => x.id === msgId);
  assert.ok(m, "image message must be exported");
  assert.equal(Number(m.has_inline_file), 1);
  assert.ok(!Object.prototype.hasOwnProperty.call(m, "file_data"), "export must not carry file_data");
  assert.ok(!exp.text.includes("iVBORw0KGgoAAAANSUhEUg"), "export payload must not contain inline base64");
});

test("login lockout resets after expiry and re-locks after five fresh failures", async () => {
  const a = await register();
  const login = (password) => api("/api/auth/login", { body: { username: a.username, password } });
  const dbPath = path.join(dataDir, "maxandra.db");
  const read = () => {
    const raw = new Database(dbPath);
    raw.pragma("busy_timeout = 5000");
    const row = raw.prepare("SELECT failed_logins, locked_until FROM users WHERE id=?").get(a.id);
    raw.close();
    return row;
  };
  for (let i = 0; i < 5; i++) {
    const r = await login("WrongPass!123");
    assert.equal(r.status, 401, r.text);
  }
  let row = read();
  assert.ok(row.locked_until > Date.now(), "account must be locked after 5 failures");
  assert.equal(Number(row.failed_logins), 0);
  const blocked = await login(a.password);
  assert.equal(blocked.status, 423, blocked.text);

  const raw = new Database(dbPath);
  raw.pragma("busy_timeout = 5000");
  raw.prepare("UPDATE users SET locked_until=? WHERE id=?").run(Date.now() - 1000, a.id);
  raw.close();
  let r = await login("WrongPass!123");
  assert.equal(r.status, 401, r.text);
  row = read();
  assert.equal(Number(row.failed_logins), 1, "expired lock starts a fresh failure counter");
  assert.equal(Number(row.locked_until), 0);
  for (let i = 0; i < 4; i++) {
    r = await login("WrongPass!123");
    assert.equal(r.status, 401, r.text);
  }
  row = read();
  assert.ok(row.locked_until > Date.now(), "five fresh failures must lock again");
  assert.equal(Number(row.failed_logins), 0);
});

test("push subscriptions are bound to session and cleaned on revoke-others and logout", async () => {
  const a = await register();
  const login2 = await api("/api/auth/login", {
    body: { username: a.username, password: a.password, deviceId: "push-test-device-2", platform: "web" },
  });
  assert.equal(login2.status, 200, login2.text);
  const login3 = await api("/api/auth/login", {
    body: { username: a.username, password: a.password, deviceId: "push-test-device-3", platform: "web" },
  });
  assert.equal(login3.status, 200, login3.text);
  const token2 = login2.json.token;
  const t1 = "f".repeat(30) + "1";
  const t2 = "f".repeat(30) + "2";
  let r = await api("/api/push/register", { token: token2, body: { token: t1, platform: "android" } });
  assert.equal(r.status, 200, r.text);
  r = await api("/api/push/register", { token: login3.json.token, body: { token: t2, platform: "android" } });
  assert.equal(r.status, 200, r.text);
  const dbPath = path.join(dataDir, "maxandra.db");
  let raw = new Database(dbPath);
  raw.pragma("busy_timeout = 5000");
  let rows = raw.prepare("SELECT token, sid FROM push_subscriptions WHERE user_id=?").all(a.id);
  assert.equal(rows.length, 2);
  assert.ok(rows.every((row) => typeof row.sid === "string" && row.sid.length > 8), "each push row must store its session sid");
  raw.close();

  r = await api("/api/sessions/revoke-others", { token: login3.json.token, body: {} });
  assert.equal(r.status, 200, r.text);
  raw = new Database(dbPath);
  raw.pragma("busy_timeout = 5000");
  rows = raw.prepare("SELECT token FROM push_subscriptions WHERE user_id=?").all(a.id);
  raw.close();
  assert.deepEqual(rows.map((x) => x.token), [t2], "revoke-others must drop subscriptions of revoked sessions");

  r = await api("/api/auth/logout", { token: login3.json.token, body: {} });
  assert.equal(r.status, 200, r.text);
  raw = new Database(dbPath);
  raw.pragma("busy_timeout = 5000");
  rows = raw.prepare("SELECT token FROM push_subscriptions WHERE user_id=?").all(a.id);
  raw.close();
  assert.equal(rows.length, 0, "logout must remove push subscriptions of that session");
});

test("contacts suggestions match 8/+7 phones, hide private fields, and allow messaging without friendship", async () => {
  const a = await register();
  const b = await register();
  const localPhone = "8" + b.phone.replace(/\D/g, "").slice(-10);
  let r = await api("/api/sync", {
    token: a.token,
    body: { op: { kind: "phonecontacts.sync", contacts: [{ phone: localPhone, name: "Друг из книги" }] } },
  });
  assert.equal(r.status, 200, r.text);
  r = await api("/api/contacts/suggestions", { method: "GET", token: a.token });
  assert.equal(r.status, 200, r.text);
  const hit = (r.json.users || []).find((u) => u.id === b.id);
  assert.ok(hit, "contact from phone book must be returned");
  assert.equal(hit.contact_name, "Друг из книги");
  assert.equal(hit.phone, undefined, "foreign phone must not leak");
  assert.equal(hit.is_admin, undefined, "is_admin must not leak");
  assert.equal(hit.email, undefined, "foreign email must not leak");

  r = await api("/api/blocked-users/" + b.id, { token: a.token, body: {} });
  assert.equal(r.status, 200, r.text);
  r = await api("/api/contacts/suggestions", { method: "GET", token: a.token });
  assert.equal((r.json.users || []).some((u) => u.id === b.id), false, "blocked user must be filtered");
  r = await api("/api/blocked-users/" + b.id, { method: "DELETE", token: a.token });
  assert.equal(r.status, 200, r.text);

  const chatId = await createDirect(a, b);
  r = await api("/api/sync", {
    token: a.token,
    body: { op: { kind: "msg.upsert", row: { id: "nf-" + crypto.randomUUID(), chat_id: chatId, sender_id: a.id, kind: "text", text: "Привет без дружбы", created_at: Date.now() } } },
  });
  assert.equal(r.status, 200, r.text);
});

test("NULL notification settings do not suppress in-app notifications", async () => {
  const a = await register();
  const b = await register();
  const dbPath = path.join(dataDir, "maxandra.db");
  const raw = new Database(dbPath);
  raw.pragma("busy_timeout = 5000");
  raw.prepare("UPDATE settings SET notifications=NULL, sound=NULL WHERE user_id=?").run(b.id);
  raw.close();
  const chatId = await createDirect(a, b);
  const r = await api("/api/sync", {
    token: a.token,
    body: { op: { kind: "msg.upsert", row: { id: "notif-" + crypto.randomUUID(), chat_id: chatId, sender_id: a.id, kind: "text", text: "Проверка уведомления", created_at: Date.now() } } },
  });
  assert.equal(r.status, 200, r.text);
  const list = await api("/api/notifications", { method: "GET", token: b.token });
  assert.equal(list.status, 200, list.text);
  assert.ok((list.json.notifications || []).some((n) => n.type === "message"), "message notification must be created for NULL defaults");
});

test("phone registration is canonical (+7 == 8 == 10 digits) and contact names resolve by tail", async () => {
  const tag = String(Date.now()).slice(-6);
  const localPhone = `8 (999) 123-45-${tag.slice(-2)}`;
  const canonical = `+7 (999) 123-45-${tag.slice(-2)}`.replace(/\D/g, "");
  let r = await api("/api/auth/register", {
    body: { name: "Phone Canon", username: `phc_${tag}`, password: "StrongPass!123", email: "", phone: localPhone, termsAccepted: true, privacyAccepted: true },
  });
  assert.equal(r.status, 200, r.text);
  const expected = "+" + canonical;
  assert.equal(r.json.user.phone, expected, "register response must carry canonical phone");
  const a = { token: r.json.token, id: r.json.user.id };
  let dup = await api("/api/auth/register", {
    body: { name: "Phone Dup", username: `phd_${tag}`, password: "StrongPass!123", email: "", phone: `+7${canonical.slice(1)}`, termsAccepted: true, privacyAccepted: true },
  });
  assert.equal(dup.status, 409, "8-number and +7-number must be the same account identity");
  dup = await api("/api/auth/register", {
    body: { name: "Phone Dup2", username: `phe_${tag}`, password: "StrongPass!123", email: "", phone: canonical.slice(1), termsAccepted: true, privacyAccepted: true },
  });
  assert.equal(dup.status, 409, "10-digit number must match +7 number");

  r = await api("/api/snapshot", { method: "GET", token: a.token });
  assert.equal(r.json.users.find((u) => u.id === a.id)?.phone, expected, "snapshot must retain self phone");
  const b = await register();
  r = await api("/api/sync", {
    token: a.token,
    body: { op: { kind: "phonecontacts.sync", contacts: [{ phone: "8" + b.phone.replace(/\D/g, "").slice(-10), name: "Имя Из Телефонной Книги" }] } },
  });
  assert.equal(r.status, 200, r.text);
  r = await api("/api/snapshot", { method: "GET", token: a.token });
  assert.equal(r.json.contactNames.find((x) => x.user_id === b.id)?.name, "Имя Из Телефонной Книги", "contact alias must match 8/+7 tails");

  /* Международные номера не переписываются в +7 и не путаются по хвосту. */
  const tail = "912" + String(Date.now()).slice(-7);
  const intl1 = await api("/api/auth/register", {
    body: { name: "Intl US", username: `intl1_${tag}`, password: "StrongPass!123", email: "", phone: "+1" + tail, termsAccepted: true, privacyAccepted: true },
  });
  assert.equal(intl1.status, 200, intl1.text);
  assert.equal(intl1.json.user.phone, "+1" + tail);
  const intl2 = await api("/api/auth/register", {
    body: { name: "Intl RU", username: `intl2_${tag}`, password: "StrongPass!123", email: "", phone: "+7" + tail, termsAccepted: true, privacyAccepted: true },
  });
  assert.equal(intl2.status, 200, intl2.text);
  assert.equal(intl2.json.user.phone, "+7" + tail);
  const intlBr = await api("/api/auth/register", {
    body: { name: "Intl BR", username: `intl3_${tag}`, password: "StrongPass!123", email: "", phone: "+84 912 345 678", termsAccepted: true, privacyAccepted: true },
  });
  assert.equal(intlBr.status, 200, intlBr.text);
  assert.equal(intlBr.json.user.phone, "+84912345678", "explicit plus must preserve country code");
  r = await api("/api/sync", {
    token: a.token,
    body: { op: { kind: "phonecontacts.sync", contacts: [{ phone: "+1" + tail, name: "US Contact" }] } },
  });
  assert.equal(r.status, 200, r.text);
  r = await api("/api/snapshot", { method: "GET", token: a.token });
  assert.equal(r.json.contactNames.find((x) => x.user_id === intl1.json.user.id)?.name, "US Contact", "same full canonical number must match");
  assert.equal(r.json.contactNames.find((x) => x.user_id === intl2.json.user.id)?.name, undefined, "+7 and +1 numbers with the same tail must not collide");
});

test("blocked users cannot see each other's group messages in snapshot/history/search or forged WS edits", async () => {
  const a = await register();
  const b = await register();
  const c = await register();
  const chatId = `group-block-${crypto.randomUUID().slice(0, 12)}`;
  const nowTs = Date.now();
  let r = await api("/api/sync", {
    token: a.token,
    body: {
      op: {
        kind: "chat.upsert",
        row: { id: chatId, type: "group", title: "Blocked group", created_by: a.id, created_at: nowTs },
        members: [
          { chat_id: chatId, user_id: a.id, role: "owner", joined_at: nowTs },
          { chat_id: chatId, user_id: b.id, role: "member", joined_at: nowTs },
          { chat_id: chatId, user_id: c.id, role: "member", joined_at: nowTs },
        ],
      },
    },
  });
  assert.equal(r.status, 200, r.text);
  const secretId = `blk-secret-${crypto.randomUUID()}`;
  r = await api("/api/sync", {
    token: b.token,
    body: { op: { kind: "msg.upsert", row: { id: secretId, chat_id: chatId, sender_id: b.id, kind: "text", text: "blocked group secret", created_at: Date.now() } } },
  });
  assert.equal(r.status, 200, r.text);
  const blockerMsgId = `blk-own-${crypto.randomUUID()}`;
  r = await api("/api/sync", {
    token: a.token,
    body: { op: { kind: "msg.upsert", row: { id: blockerMsgId, chat_id: chatId, sender_id: a.id, kind: "text", text: "blocker own message", created_at: Date.now() } } },
  });
  assert.equal(r.status, 200, r.text);
  r = await api(`/api/blocked-users/${b.id}`, { token: a.token, body: {} });
  assert.equal(r.status, 200, r.text);

  const sockA = await wsConnect(a.token);
  await sleep(200);
  sockA.inbox.length = 0;

  const forged = await api("/api/sync", {
    token: b.token,
    body: { op: { kind: "msg.update", row: { id: secretId, sender_id: c.id, text: "blocked group secret edited" } } },
  });
  assert.equal(forged.status, 200, forged.text);
  await sleep(300);
  const leakedEdit = sockA.inbox.find((m) => m.t === "db" && m.op?.kind === "msg.update" && (m.op?.id === secretId || m.op?.row?.id === secretId));
  sockA.ws.close();
  assert.equal(leakedEdit, undefined, "forged sender_id must not bypass blocked WS filtering");

  const snapA = await api("/api/snapshot", { method: "GET", token: a.token });
  assert.equal(snapA.status, 200, snapA.text);
  assert.equal((snapA.json.messages || []).some((m) => m.id === secretId), false, "blocked user's message must not appear in snapshot");
  const snapB = await api("/api/snapshot", { method: "GET", token: b.token });
  assert.equal((snapB.json.messages || []).some((m) => m.id === blockerMsgId), false, "blocker's message must not appear for blocked user");

  const histA = await api(`/api/chats/${chatId}/messages?limit=100`, { method: "GET", token: a.token });
  assert.equal(histA.status, 200, histA.text);
  assert.equal((histA.json.messages || []).some((m) => m.id === secretId), false, "blocked message must not appear in history");
  const searchA = await api(`/api/chats/${chatId}/messages/search?q=secret`, { method: "GET", token: a.token });
  assert.equal(searchA.status, 200, searchA.text);
  assert.equal((searchA.json.messages || []).some((m) => m.id === secretId), false, "blocked message must not appear in chat search");
  const globalA = await api("/api/messages/search?q=secret", { method: "GET", token: a.token });
  assert.equal(globalA.status, 200, globalA.text);
  assert.equal((globalA.json.messages || []).some((m) => m.id === secretId), false, "blocked message must not appear in global search");
});

test("uploaded files are encrypted at rest with AES-GCM and roundtrip on download", async () => {
  const a = await register();
  const plaintext = "ENCRYPTION-ROUNDTRIP-" + crypto.randomBytes(80).toString("hex");
  const bytes = Buffer.from(plaintext, "utf8");
  let r = await api("/api/upload/init", {
    token: a.token,
    body: { name: "secret.txt", mime: "text/plain", size: bytes.length },
  });
  assert.equal(r.status, 200, r.text);
  const uploadId = r.json.id;
  const c = await ensureCsrf();
  const headers = {
    Authorization: "Bearer " + a.token,
    "Content-Type": "application/octet-stream",
    "X-Upload-Id": uploadId,
  };
  if (c.token) headers["X-CSRF-Token"] = c.token;
  if (c.cookie) headers.Cookie = c.cookie;
  let chunk = await fetch(base + "/api/upload/chunk", { method: "POST", headers, body: bytes });
  assert.equal(chunk.status, 200, await chunk.text());
  r = await api("/api/upload/finish", { token: a.token, body: { id: uploadId } });
  assert.equal(r.status, 200, r.text);

  const storedPath = path.join(dataDir, "uploads", uploadId);
  const storedRaw = fs.readFileSync(storedPath);
  assert.equal(storedRaw.includes(Buffer.from("ENCRYPTION-ROUNDTRIP-")), false, "plaintext must not exist on disk");
  const meta = JSON.parse(fs.readFileSync(storedPath + ".meta", "utf8"));
  assert.equal(meta.encrypted, true, "meta must mark file encrypted");
  assert.equal(storedRaw.length, bytes.length + 28, "IV(12)+tag(16)+ciphertext");

  const dl = await fetch(base + "/api/file/" + uploadId, { headers: { Authorization: "Bearer " + a.token } });
  assert.equal(dl.status, 200);
  const got = Buffer.from(await dl.arrayBuffer());
  assert.deepEqual(got, bytes, "download must decrypt back to original bytes");

  /* Повреждение шифротекста (подмена байта) должно ломать аутентификацию GCM:
     клиент не получает исходный открытый текст. */
  const tampered = Buffer.from(storedRaw);
  tampered[tampered.length - 1] ^= 0xff;
  fs.writeFileSync(storedPath, tampered);
  let tamperedText = "";
  try {
    const bad = await fetch(base + "/api/file/" + uploadId, { headers: { Authorization: "Bearer " + a.token } });
    tamperedText = Buffer.from(await bad.arrayBuffer()).toString("utf8");
  } catch { /* обрыв потока при ошибке GCM — тоже корректный отказ */ }
  assert.equal(tamperedText.includes("ENCRYPTION-ROUNDTRIP-"), false, "tampered ciphertext must not yield plaintext");
});

test("friend requests and reactions create respect notification settings", async () => {
  const [a, b] = await Promise.all([register(), register()]);
  let r = await api("/api/sync", {
    token: a.token,
    body: { op: { kind: "friend.add", row: { user_id: a.id, friend_id: b.id, created_at: Date.now() } } },
  });
  assert.equal(r.status, 200, r.text);
  await sleep(150);
  let nb = await api("/api/notifications?limit=50", { method: "GET", token: b.token });
  const friendNotif = (nb.json.notifications || []).find((n) => n.type === "friend");
  assert.ok(friendNotif, "recipient must get friend request notification");
  assert.match(String(friendNotif.body), /друзья|заявк/i);

  const chatId = await createDirect(a, b);
  const msgId = `msg-${crypto.randomUUID()}`;
  await api("/api/sync", { token: a.token, body: { op: { kind: "msg.upsert", row: { id: msgId, chat_id: chatId, sender_id: a.id, kind: "text", text: "реакция", created_at: Date.now() } } } });
  await sleep(100);
  await api("/api/sync", { token: b.token, body: { op: { kind: "react.set", row: { message_id: msgId, user_id: b.id, emoji: "🔥", created_at: Date.now() } } } });
  await sleep(150);
  let na = await api("/api/notifications?limit=50", { method: "GET", token: a.token });
  const reactionNotif = (na.json.notifications || []).find((n) => n.type === "reaction");
  assert.ok(reactionNotif, "author must get reaction notification");
  assert.match(String(reactionNotif.body), /реагировал/i);

  /* Выключенные уведомления подавляют и новые типы (reaction/friend) */
  await api("/api/sync", { token: b.token, body: { op: { kind: "settings.upsert", row: { user_id: b.id, theme: "midnight", sound: 1, notifications: 0, glass: 1, calls_seen: 0, prefs: "{}" } } } });
  const msgB = `msg-${crypto.randomUUID()}`;
  await api("/api/sync", { token: b.token, body: { op: { kind: "msg.upsert", row: { id: msgB, chat_id: chatId, sender_id: b.id, kind: "text", text: "мой вопрос", created_at: Date.now() } } } });
  await sleep(100);
  await api("/api/sync", { token: a.token, body: { op: { kind: "react.set", row: { message_id: msgB, user_id: a.id, emoji: "❤️", created_at: Date.now() } } } });
  await sleep(150);
  nb = await api("/api/notifications?limit=50", { method: "GET", token: b.token });
  assert.equal((nb.json.notifications || []).filter((n) => n.type === "reaction").length, 0, "disabled notifications must suppress reaction notifications");
});

test("notification type prefs and per-chat mute suppress only matching notifications", async () => {
  const [a, b] = await Promise.all([register(), register()]);
  const chatId = await createDirect(a, b);
  const setPrefs = async (user, patch) => {
    const r = await api("/api/sync", {
      token: user.token,
      body: { op: { kind: "settings.upsert", row: { user_id: user.id, theme: "midnight", sound: 1, notifications: 1, glass: 1, calls_seen: 0, prefs: JSON.stringify(patch) } } },
    });
    assert.equal(r.status, 200, r.text);
  };
  const sendMsg = async (id, text) => {
    const r = await api("/api/sync", {
      token: a.token,
      body: { op: { kind: "msg.upsert", row: { id, chat_id: chatId, sender_id: a.id, kind: "text", text, created_at: Date.now() } } },
    });
    assert.equal(r.status, 200, r.text);
  };
  const hasPayload = (list, id) => (list || []).some((n) => String(n.payload || "").includes(id));

  /* b отключает только реакции: сообщения продолжают приходить, реакция — нет */
  await setPrefs(b, { notifyReactions: false });
  const m1 = `msg-${crypto.randomUUID()}`;
  await sendMsg(m1, "первое");
  await sleep(120);
  let nb = await api("/api/notifications?limit=50", { method: "GET", token: b.token });
  assert.ok(hasPayload(nb.json.notifications, m1), "message notification must arrive when only reactions are off");
  const mReact = `msg-${crypto.randomUUID()}`;
  await api("/api/sync", { token: b.token, body: { op: { kind: "msg.upsert", row: { id: mReact, chat_id: chatId, sender_id: b.id, kind: "text", text: "ответ", created_at: Date.now() } } } });
  await sleep(100);
  await api("/api/sync", { token: a.token, body: { op: { kind: "react.set", row: { message_id: mReact, user_id: a.id, emoji: "🔥", created_at: Date.now() } } } });
  await sleep(150);
  nb = await api("/api/notifications?limit=50", { method: "GET", token: b.token });
  assert.equal((nb.json.notifications || []).filter((n) => n.type === "reaction").length, 0, "notifyReactions=false must suppress reaction notifications");

  /* b отключает тип «Сообщения»: новая запись не создаётся */
  await setPrefs(b, { notifyMessages: false });
  const m2 = `msg-${crypto.randomUUID()}`;
  await sendMsg(m2, "второе");
  await sleep(150);
  nb = await api("/api/notifications?limit=50", { method: "GET", token: b.token });
  assert.equal(hasPayload(nb.json.notifications, m2), false, "notifyMessages=false must suppress message notifications");

  /* b включает сообщения и глушит чат: уведомлений нет */
  await setPrefs(b, {});
  let r = await api("/api/sync", { token: b.token, body: { op: { kind: "mute.set", user_id: b.id, chat_id: chatId } } });
  assert.equal(r.status, 200, r.text);
  const m3 = `msg-${crypto.randomUUID()}`;
  await sendMsg(m3, "третье");
  await sleep(150);
  nb = await api("/api/notifications?limit=50", { method: "GET", token: b.token });
  assert.equal(hasPayload(nb.json.notifications, m3), false, "muted chat must suppress notifications");

  /* снятие мьюта возвращает уведомления */
  r = await api("/api/sync", { token: b.token, body: { op: { kind: "mute.del", user_id: b.id, chat_id: chatId } } });
  assert.equal(r.status, 200, r.text);
  const m4 = `msg-${crypto.randomUUID()}`;
  await sendMsg(m4, "четвёртое");
  await sleep(150);
  nb = await api("/api/notifications?limit=50", { method: "GET", token: b.token });
  assert.ok(hasPayload(nb.json.notifications, m4), "unmuted chat must deliver notifications again");
});

test("group owner leaves: admin becomes owner, last member leaves: chat is deleted", async () => {
  const a = await register();
  const b = await register();
  const c = await register();
  const g1 = `grp-${crypto.randomUUID().slice(0, 18)}`;
  let r = await api("/api/sync", {
    token: a.token,
    body: { op: { kind: "chat.upsert", row: { id: g1, type: "group", title: "G1", created_by: a.id, created_at: Date.now() },
      members: [
        { chat_id: g1, user_id: a.id, role: "owner", joined_at: 1 },
        { chat_id: g1, user_id: b.id, role: "admin", joined_at: 2 },
        { chat_id: g1, user_id: c.id, role: "member", joined_at: 3 },
      ] } },
  });
  assert.equal(r.status, 200, r.text);
  /* конфликт типа/id: чужой chat.upsert с тем же id не перезаписывает группу */
  r = await api("/api/sync", { token: b.token, body: { op: { kind: "chat.upsert", row: { id: g1, type: "channel", title: "Hijack", created_by: b.id, created_at: Date.now() }, members: [{ chat_id: g1, user_id: b.id, role: "owner", joined_at: 1 }] } } });
  assert.ok(r.status === 403 || r.status === 409, `duplicate id must be rejected (${r.status}: ${r.text})`);
  r = await api("/api/sync", { token: a.token, body: { op: { kind: "member.remove", chat_id: g1, user_id: a.id } } });
  assert.equal(r.status, 200, r.text);
  /* админ b стал владельцем и может менять чат */
  r = await api("/api/sync", { token: b.token, body: { op: { kind: "chat.meta", chat_id: g1, title: "Renamed" } } });
  assert.equal(r.status, 200, r.text);
  await api("/api/sync", { token: c.token, body: { op: { kind: "member.remove", chat_id: g1, user_id: c.id } } });
  let snap = await api("/api/snapshot", { method: "GET", token: b.token });
  assert.ok((snap.json.chats || []).some((x) => x.id === g1), "group survives while an admin/owner remains");
  await api("/api/sync", { token: b.token, body: { op: { kind: "member.remove", chat_id: g1, user_id: b.id } } });
  snap = await api("/api/snapshot", { method: "GET", token: b.token });
  assert.ok(!(snap.json.chats || []).some((x) => x.id === g1), "last member leaving deletes the group");

  /* создатель без админов уходит — чат удаляется */
  const g2 = `grp-${crypto.randomUUID().slice(0, 18)}`;
  r = await api("/api/sync", {
    token: a.token,
    body: { op: { kind: "chat.upsert", row: { id: g2, type: "group", title: "G2", created_by: a.id, created_at: Date.now() },
      members: [{ chat_id: g2, user_id: a.id, role: "owner", joined_at: 1 }, { chat_id: g2, user_id: c.id, role: "member", joined_at: 2 }] } },
  });
  assert.equal(r.status, 200, r.text);
  r = await api("/api/sync", { token: a.token, body: { op: { kind: "member.remove", chat_id: g2, user_id: a.id } } });
  assert.equal(r.status, 200, r.text);
  snap = await api("/api/snapshot", { method: "GET", token: c.token });
  assert.ok(!(snap.json.chats || []).some((x) => x.id === g2), "owner without admins leaving deletes group for remaining members");
});

test("direct chat delete: for me hides only me, new message reopens; for all removes for both", async () => {
  const a = await register();
  const b = await register();
  const chatId = await createDirect(a, b);
  const m1 = `m-${crypto.randomUUID()}`;
  const m2 = `m-${crypto.randomUUID()}`;
  const m3 = `m-${crypto.randomUUID()}`;
  await api("/api/sync", { token: a.token, body: { op: { kind: "msg.upsert", row: { id: m1, chat_id: chatId, sender_id: a.id, kind: "text", text: "old message", created_at: Date.now() } } } });
  let r = await api("/api/sync", { token: b.token, body: { op: { kind: "chat.delete", chat_id: chatId, scope: "me", user_id: b.id } } });
  assert.equal(r.status, 200, r.text);
  let sb = await api("/api/snapshot", { method: "GET", token: b.token });
  assert.ok(!(sb.json.chats || []).some((x) => x.id === chatId), "deleted-for-me chat hidden for initiator");
  assert.ok(!(sb.json.messages || []).some((m) => m.chat_id === chatId), "deleted-for-me history hidden for initiator");
  let sa = await api("/api/snapshot", { method: "GET", token: a.token });
  assert.ok((sa.json.chats || []).some((x) => x.id === chatId), "counterpart still sees direct chat");
  assert.ok((sa.json.messages || []).some((m) => m.id === m1), "counterpart keeps history");
  r = await api("/api/sync", { token: a.token, body: { op: { kind: "msg.upsert", row: { id: m2, chat_id: chatId, sender_id: a.id, kind: "text", text: "new message", created_at: Date.now() } } } });
  assert.equal(r.status, 200, r.text);
  await sleep(80);
  sb = await api("/api/snapshot", { method: "GET", token: b.token });
  assert.ok((sb.json.chats || []).some((x) => x.id === chatId), "new message reopens direct chat for me");
  assert.ok((sb.json.messages || []).some((m) => m.id === m2), "new message visible after reopen");
  assert.ok(!(sb.json.messages || []).some((m) => m.id === m1), "old history stays deleted for me");
  r = await api("/api/sync", { token: b.token, body: { op: { kind: "chat.delete", chat_id: chatId, scope: "all" } } });
  assert.equal(r.status, 200, r.text);
  sa = await api("/api/snapshot", { method: "GET", token: a.token });
  assert.ok(!(sa.json.chats || []).some((x) => x.id === chatId), "delete for all removes direct chat for both");
  /* для группы «удалить у меня» запрещено */
  const gid = `grp-${crypto.randomUUID().slice(0, 18)}`;
  r = await api("/api/sync", { token: a.token, body: { op: { kind: "chat.upsert", row: { id: gid, type: "group", title: "G", created_by: a.id, created_at: Date.now() }, members: [{ chat_id: gid, user_id: a.id, role: "owner", joined_at: 1 }] } } });
  assert.equal(r.status, 200, r.text);
  r = await api("/api/sync", { token: a.token, body: { op: { kind: "chat.delete", chat_id: gid, scope: "me" } } });
  assert.equal(r.status, 403, "delete for me allowed only for direct chats");
  void m3;
});

test("contact registration notification includes profile payload and does not duplicate", async () => {
  const owner = await register();
  const phone = `+7998${String(Date.now()).slice(-6)}${String(++userSeq).padStart(2, "0").slice(-2)}`;
  let r = await api("/api/sync", { token: owner.token, body: { op: { kind: "phonecontacts.sync", contacts: [{ phone, name: "Book Alice" }] } } });
  assert.equal(r.status, 200, r.text);
  const username = `new_${Date.now().toString(36)}_${userSeq}`.slice(0, 24);
  r = await api("/api/auth/register", { body: { name: "Newcomer", username, password: "StrongPass!123", email: "", phone, termsAccepted: true, privacyAccepted: true } });
  assert.equal(r.status, 200, r.text);
  await sleep(200);
  let n = await api("/api/notifications?limit=50", { method: "GET", token: owner.token });
  const contacts = (n.json.notifications || []).filter((x) => x.type === "contact");
  assert.equal(contacts.length, 1, "one contact notification created");
  const payload = JSON.parse(contacts[0].payload || "{}");
  assert.equal(payload.userId, r.json.user.id);
  assert.equal(payload.username, username);
  assert.ok(contacts[0].title && contacts[0].body);
  await api("/api/sync", { token: owner.token, body: { op: { kind: "phonecontacts.sync", contacts: [{ phone, name: "Book Alice" }] } } });
  await sleep(150);
  n = await api("/api/notifications?limit=50", { method: "GET", token: owner.token });
  assert.equal((n.json.notifications || []).filter((x) => x.type === "contact").length, 1, "contact sync does not duplicate notification");
});

test("multiple pinned messages in one chat and unpin one keeps the other", async () => {
  const a = await register();
  const b = await register();
  const chatId = await createDirect(a, b);
  const m1 = `pin-m-${crypto.randomUUID()}`;
  const m2 = `pin-m-${crypto.randomUUID()}`;
  for (const [id, rowid] of [[m1, 1], [m2, 2]]) {
    const r = await api("/api/sync", { token: a.token, body: { op: { kind: "msg.upsert", row: { id, chat_id: chatId, sender_id: a.id, kind: "text", text: "pin " + rowid, created_at: Date.now() + rowid } } } });
    assert.equal(r.status, 200, r.text);
  }
  for (const [mid, pid] of [[m1, `pm-${crypto.randomUUID()}`], [m2, `pm-${crypto.randomUUID()}`]]) {
    const r = await api("/api/sync", { token: a.token, body: { op: { kind: "pinmsg.add", row: { id: pid, chat_id: chatId, message_id: mid, pinned_by: a.id, pinned_at: Date.now() } } } });
    assert.equal(r.status, 200, r.text);
  }
  let snap = await api("/api/snapshot", { method: "GET", token: b.token });
  let pins = (snap.json.pinnedMessages || []).filter((p) => p.chat_id === chatId);
  assert.equal(pins.length, 2, "both pinned messages are returned");
  let r = await api("/api/sync", { token: a.token, body: { op: { kind: "pinmsg.del", chat_id: chatId, message_id: m1 } } });
  assert.equal(r.status, 200, r.text);
  snap = await api("/api/snapshot", { method: "GET", token: b.token });
  pins = (snap.json.pinnedMessages || []).filter((p) => p.chat_id === chatId);
  assert.equal(pins.length, 1);
  assert.equal(pins[0].message_id, m2);
});

test("poll: multiple choice, anonymous snapshot and add-option persist", async () => {
  const a = await register();
  const b = await register();
  const chatId = await createDirect(a, b);
  const pollId = `poll-${crypto.randomUUID()}`;
  const extra = { poll: { question: "Multi?", options: [{ id: "o0", text: "One" }, { id: "o1", text: "Two" }], multiple: true, anonymous: true, allowAddOptions: true } };
  let r = await api("/api/sync", { token: a.token, body: { op: { kind: "msg.upsert", row: { id: pollId, chat_id: chatId, sender_id: a.id, kind: "poll", text: "", extra: JSON.stringify(extra), created_at: Date.now() } } } });
  assert.equal(r.status, 200, r.text);
  for (const oid of ["o0", "o1"]) {
    r = await api("/api/sync", { token: b.token, body: { op: { kind: "vote.set", message_id: pollId, user_id: b.id, option_id: oid, created_at: Date.now() } } });
    assert.equal(r.status, 200, r.text);
  }
  r = await api("/api/sync", { token: b.token, body: { op: { kind: "poll.addOption", message_id: pollId, option_id: "o2", text: "Three" } } });
  assert.equal(r.status, 200, r.text);
  r = await api("/api/sync", { token: a.token, body: { op: { kind: "vote.set", message_id: pollId, user_id: a.id, option_id: "o2", created_at: Date.now() } } });
  assert.equal(r.status, 200, r.text);
  const snapB = await api("/api/snapshot", { method: "GET", token: b.token });
  const votesB = (snapB.json.votes || []).filter((v) => v.message_id === pollId);
  assert.equal(votesB.filter((v) => v.user_id === b.id).length, 2, "b votes for both options and still sees own id");
  const ownA = votesB.filter((v) => v.user_id === a.id);
  const anonA = votesB.filter((v) => String(v.user_id).startsWith("anon:"));
  assert.equal(ownA.length, 0, "other user's vote is not exposed by real id in anonymous poll");
  assert.equal(anonA.length, 1, "other user's vote is anonymized");
  const pollRow = (snapB.json.messages || []).find((m) => m.id === pollId);
  const ex = JSON.parse(pollRow.extra).poll;
  assert.ok(ex.options.some((o) => o.id === "o2" && o.text === "Three"), "added option persisted");
  // single-choice replaces previous vote
  const singleId = `poll1-${crypto.randomUUID()}`;
  r = await api("/api/sync", { token: a.token, body: { op: { kind: "msg.upsert", row: { id: singleId, chat_id: chatId, sender_id: a.id, kind: "poll", text: "", extra: JSON.stringify({ poll: { question: "Single", options: [{ id: "a", text: "A" }, { id: "b", text: "B" }] } }), created_at: Date.now() } } } });
  assert.equal(r.status, 200, r.text);
  for (const oid of ["a", "b"]) {
    r = await api("/api/sync", { token: b.token, body: { op: { kind: "vote.set", message_id: singleId, user_id: b.id, option_id: oid, created_at: Date.now() } } });
    assert.equal(r.status, 200, r.text);
  }
  const snapB2 = await api("/api/snapshot", { method: "GET", token: b.token });
  const sv = (snapB2.json.votes || []).filter((v) => v.message_id === singleId);
  assert.equal(sv.length, 1);
  assert.equal(sv[0].option_id, "b");
});

test("avatar history and pinned public channel respect owner and privacy", async () => {
  const a = await register();
  const b = await register();
  const av1 = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
  const av2 = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
  let r = await api("/api/sync", { token: a.token, body: { op: { kind: "user.patch", row: { id: a.id, avatar: av1 } } } });
  assert.equal(r.status, 200, r.text);
  r = await api("/api/sync", { token: a.token, body: { op: { kind: "user.patch", row: { id: a.id, avatar: av2 } } } });
  assert.equal(r.status, 200, r.text);
  let av = await api(`/api/users/${a.id}/avatars`, { method: "GET", token: b.token });
  assert.equal(av.status, 200, av.text);
  assert.equal(av.json.avatars.length, 1);
  assert.equal(av.json.avatars[0].avatar, av1);
  r = await api("/api/sync", { token: a.token, body: { op: { kind: "user.patch", row: { id: a.id, profile_avatars_visibility: "main" } } } });
  assert.equal(r.status, 200, r.text);
  av = await api(`/api/users/${a.id}/avatars`, { method: "GET", token: b.token });
  assert.equal(av.json.avatars.length, 0);
  av = await api(`/api/users/${a.id}/avatars`, { method: "GET", token: a.token });
  assert.equal(av.json.avatars.length, 1, "owner still sees own history");
  const chId = `pubch-${crypto.randomUUID().slice(0, 12)}`;
  const t = Date.now();
  r = await api("/api/sync", { token: a.token, body: { op: { kind: "chat.upsert", row: { id: chId, type: "channel", title: "Pinned", description: "d", avatar: null, privacy: "public", invite_link: "pub_" + crypto.randomUUID().slice(0, 8), created_by: a.id, created_at: t }, members: [{ chat_id: chId, user_id: a.id, role: "owner", joined_at: t }] } } });
  assert.equal(r.status, 200, r.text);
  r = await api("/api/sync", { token: a.token, body: { op: { kind: "user.patch", row: { id: a.id, pinned_channel_id: chId, pinned_channel_visibility: "all" } } } });
  assert.equal(r.status, 200, r.text);
  r = await api("/api/sync", { token: b.token, body: { op: { kind: "user.patch", row: { id: b.id, pinned_channel_id: chId } } } });
  assert.equal(r.status, 403, "cannot pin someone else's channel");
  let pc = await api(`/api/users/${a.id}/pinned-channel`, { method: "GET", token: b.token });
  assert.equal(pc.json.pinnedChannel?.id, chId);
  assert.equal(pc.json.pinnedChannel?.members, 1);
  r = await api("/api/sync", { token: a.token, body: { op: { kind: "user.patch", row: { id: a.id, pinned_channel_visibility: "none" } } } });
  assert.equal(r.status, 200, r.text);
  pc = await api(`/api/users/${a.id}/pinned-channel`, { method: "GET", token: b.token });
  assert.equal(pc.json.pinnedChannel, null);
});

test("notifications read by chatId clears unread even if client missed WS frame", async () => {
  const a = await register();
  const b = await register();
  const chatId = await createDirect(a, b);
  const r = await api("/api/sync", { token: b.token, body: { op: { kind: "msg.upsert", row: { id: `msg-${crypto.randomUUID()}`, chat_id: chatId, sender_id: b.id, kind: "text", text: "hello", created_at: Date.now() } } } });
  assert.equal(r.status, 200, r.text);
  await sleep(250);
  let n = await api("/api/notifications?unreadOnly=true", { method: "GET", token: a.token });
  assert.ok(n.json.unreadCount >= 1, "notification created for recipient");
  const rr = await api("/api/notifications/read", { token: a.token, body: { chatId } });
  assert.equal(rr.status, 200, rr.text);
  assert.ok(rr.json.marked >= 1);
  n = await api("/api/notifications?unreadOnly=true", { method: "GET", token: a.token });
  assert.equal(n.json.unreadCount, 0, "chat notifications marked read server-side");
});
