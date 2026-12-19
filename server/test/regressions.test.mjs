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
