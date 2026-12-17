/**
 * Всесторонняя black-box проверка мессенджера на http://localhost:8080.
 * Проверяет: auth, безопасность БД/аккаунтов, админ-эндпоинты (защита),
 * маршрутизацию, WebSocket, отправку разного контента, закрытые эндпоинты.
 */
const BASE = "http://localhost:8080";
const WS = BASE.replace(/^http/, "ws") + "/ws";
const uniq = Date.now().toString(36);
const results = [];
const ok = (name, cond, extra = "") => {
  results.push({ name, pass: !!cond, extra });
  console.log(`${cond ? "✅" : "❌"} ${name}${extra ? " — " + extra : ""}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* CSRF double-submit для не-GET /api/* */
let csrfCache = null;
async function ensureCsrf() {
  if (csrfCache) return csrfCache;
  const r = await fetch(BASE + "/api/csrf-token");
  const j = await r.json().catch(() => ({}));
  const sc = (typeof r.headers.getSetCookie === "function" ? r.headers.getSetCookie().join("; ") : r.headers.get("set-cookie")) || "";
  const m = sc.match(/csrf_token=([^;]+)/);
  csrfCache = { token: j.csrfToken || "", cookie: m ? `csrf_token=${m[1]}` : "" };
  return csrfCache;
}

async function api(path, body, token, method = "POST") {
  const headers = { "Content-Type": "application/json", ...(token ? { Authorization: "Bearer " + token } : {}) };
  if (method !== "GET") {
    const c = await ensureCsrf();
    if (c.token) headers["X-CSRF-Token"] = c.token;
    if (c.cookie) headers.Cookie = c.cookie;
  }
  const res = await fetch(BASE + path, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* ignore */ }
  return { status: res.status, json, text };
}
const GET = (p, t) => api(p, undefined, t, "GET");

async function wsConnect(token) {
  /* Сервер принимает в query только короткоживущий ws-токен (не основной JWT). */
  const wr = await api("/api/auth/ws-token", {}, token);
  const wsToken = wr.json && wr.json.wsToken ? wr.json.wsToken : "";
  if (!wsToken) throw new Error("ws-token failed: " + wr.status + " " + String(wr.text).slice(0, 80));
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(WS + "?token=" + encodeURIComponent(wsToken));
    const inbox = [];
    ws.onmessage = (ev) => { try { inbox.push(JSON.parse(ev.data)); } catch { inbox.push({ raw: ev.data }); } };
    ws.onopen = () => resolve({ ws, inbox });
    ws.onerror = () => reject(new Error("ws error"));
  });
}
const waitFor = (sock, pred, timeoutMs = 5000) => new Promise((resolve) => {
  const t0 = Date.now();
  const iv = setInterval(() => {
    const found = sock.inbox.find(pred);
    if (found) { clearInterval(iv); resolve(found); }
    else if (Date.now() - t0 > timeoutMs) { clearInterval(iv); resolve(null); }
  }, 100);
});

// ---------- 1. AUTH ----------
const A = { name: "FullTest A", username: `fta_${uniq}`.slice(0, 24), password: "StrongPass!123", email: "", phone: `+7999${String(Date.now()).slice(-6)}01`, termsAccepted: true, privacyAccepted: true };
const rA = await api("/api/auth/register", A);
ok("регистрация A", rA.status === 200 && !!rA.json?.token, `status=${rA.status}`);
if (!rA.json?.token) process.exit(1);
let ATOK = rA.json.token; const AID = rA.json.user.id;

const dup = await api("/api/auth/register", { ...A, username: A.username, email: "" });
ok("duplicate username blocked", dup.status === 409, `status=${dup.status}`);

const login = await api("/api/auth/login", { username: A.username, password: A.password });
ok("логин A", login.status === 200 && !!login.json?.token, "status=" + login.status);
/* Сервер: одна сессия на устройство/UA — логин заменяет сессионный токен,
   JWT от регистрации после этого недействителен. Дальше ходим с токеном логина. */
if (login.json?.token) ATOK = login.json.token;

const badLogin = await api("/api/auth/login", { username: A.username, password: "wrong" });
ok("неверный пароль отклонён", badLogin.status === 401, `status=${badLogin.status}`);

// ---------- 2. CONTACTS ----------
const B = { name: "FullTest B", username: `ftb_${uniq}`.slice(0, 24), password: "StrongPass!123", email: "", phone: `+7999${String(Date.now()).slice(-6)}02`, termsAccepted: true, privacyAccepted: true };
const rB = await api("/api/auth/register", B);
ok("регистрация B", rB.status === 200 && !!rB.json?.token, `status=${rB.status}`);
if (!rB.json?.token) process.exit(1);
const BTOK = rB.json.token, BID = rB.json.user.id;

const addF = await api("/api/sync", { op: { kind: "friend.add", user_id: BID } }, ATOK);
ok("добавление друга A→B", addF.status === 200, JSON.stringify(addF.json));
await sleep(600);

// ---------- 3. CHATS (direct + group) ----------
const directId = `direct-${uniq}`;
const chat = await api("/api/sync", {
  op: {
    kind: "chat.upsert",
    row: { id: directId, type: "direct", title: null, avatar: null, created_by: AID, created_at: Date.now() },
    members: [
      { chat_id: directId, user_id: AID, role: "owner", joined_at: Date.now() },
      { chat_id: directId, user_id: BID, role: "member", joined_at: Date.now() },
    ],
  },
}, ATOK);
ok("личный чат создан", chat.status === 200, JSON.stringify(chat.json));

const snap = await GET("/api/snapshot", ATOK);
ok("снапшот с чатами", snap.status === 200 && !!snap.json && Array.isArray(snap.json.chats), `status=${snap.status} chats=${snap.json?.chats?.length}`);

const groupId = `group-${uniq}`;
const group = await api("/api/sync", {
  op: { kind: "chat.upsert", row: { id: groupId, type: "group", title: "FT группа", avatar: null, created_by: AID, created_at: Date.now() },
    members: [
      { chat_id: groupId, user_id: AID, role: "owner", joined_at: Date.now() },
      { chat_id: groupId, user_id: BID, role: "member", joined_at: Date.now() },
    ] },
}, ATOK);
ok("группа создана", group.status === 200, JSON.stringify(group.json));

// ---------- 4. WEBSOCKET ----------
const sock = await wsConnect(ATOK);
await sleep(700);
ok("WS подключён", sock.ws.readyState === 1);
ok("presence-all пришёл", sock.inbox.some((m) => m.t === "presence-all"));

// ---------- 5. MESSAGES: text ----------
const msgId = `msg-${uniq}-1`;
const m1 = await api("/api/sync", { op: { kind: "msg.upsert", row: { id: msgId, chat_id: directId, sender_id: AID, kind: "text", text: "Привет текст", created_at: Date.now() } } }, ATOK);
ok("текстовое сообщение отправлено", m1.status === 200, JSON.stringify(m1.json));

// ---------- 6. MESSAGES: non-text content ----------
const msgImg = `msg-${uniq}-2`;
const m2 = await api("/api/sync", { op: { kind: "msg.upsert", row: { id: msgImg, chat_id: directId, sender_id: AID, kind: "image", file_name: "pic.png", file_mime: "image/png", file_data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", created_at: Date.now() } } }, ATOK);
ok("изображение отправлено", m2.status === 200, JSON.stringify(m2.json));

const msgFile = `msg-${uniq}-3`;
const m3 = await api("/api/sync", { op: { kind: "msg.upsert", row: { id: msgFile, chat_id: directId, sender_id: AID, kind: "file", file_name: "doc.txt", file_mime: "text/plain", file_data: "RG9jdW1lbnQ=", created_at: Date.now() } } }, ATOK);
ok("файл отправлен", m3.status === 200, JSON.stringify(m3.json));

const msgVoice = `msg-${uniq}-4`;
const m4 = await api("/api/sync", { op: { kind: "msg.upsert", row: { id: msgVoice, chat_id: directId, sender_id: AID, kind: "voice", file_name: "voice.ogg", file_mime: "audio/ogg", file_data: "TW9jayBhdWRpbyA=", created_at: Date.now() } } }, ATOK);
ok("голосовое отправлено", m4.status === 200, JSON.stringify(m4.json));

// ---------- 7. READS / DELIVERIES / REACTIONS ----------
const read = await api("/api/sync", { op: { kind: "read.add", rows: [{ message_id: msgId, user_id: BID, read_at: Date.now() }] } }, BTOK);
ok("прочтение (B)", read.status === 200, JSON.stringify(read.json));
await sleep(600);

const dlvSock = await wsConnect(BTOK);
await sleep(700);
dlvSock.ws.send(JSON.stringify({ t: "delivered", ids: [msgId] }));
await sleep(700);
const gotDlv = sock.inbox.some((m) => m.t === "db" && m.op?.kind === "delivery.add");
ok("доставка (B через WS)", gotDlv);
dlvSock.ws.close();
sock.ws.close();

const react = await api("/api/sync", { op: { kind: "react.set", message_id: msgId, user_id: BID, emoji: "👍", created_at: Date.now() } }, BTOK);
ok("реакция поставлена", react.status === 200, JSON.stringify(react.json));

// ---------- 8. SECURITY: stranger cannot touch others' chat ----------
const outsider = { name: "Outsider", username: `out_${uniq}`.slice(0, 24), password: "StrongPass!123", email: "", phone: `+7999${String(Date.now()).slice(-6)}03`, termsAccepted: true, privacyAccepted: true };
const rO = await api("/api/auth/register", outsider);
const OTOK = rO.json?.token, OID = rO.json?.user.id;
ok("регистрация постороннего", rO.status === 200 && !!OTOK, `status=${rO.status}`);
if (!OTOK) process.exit(1);

const hack = await api("/api/sync", { op: { kind: "read.add", rows: [{ message_id: msgId, user_id: OID, read_at: Date.now() }] } }, OTOK);
ok("посторонний не может прочитать чужое сообщение", hack.status === 403 || hack.json?.skipped === true, `status=${hack.status}`);

const hackChat = await api("/api/sync", { op: { kind: "msg.upsert", row: { id: `msg-hack-${uniq}`, chat_id: directId, sender_id: OID, kind: "text", text: "взлом", created_at: Date.now() } } }, OTOK);
ok("посторонний не может писать в чужой чат", hackChat.status === 403, `status=${hackChat.status}`);

// ---------- 9. CLOSED ENDPOINTS ----------
const anonChats = await GET("/api/chats");
ok("/api/chats без токена — 404 (маршрут отсутствует, данные через /api/sync)", anonChats.status === 404, `status=${anonChats.status}`);

const anonSync = await api("/api/sync", { op: { kind: "ping" } });
ok("/api/sync без токена — 401", anonSync.status === 401, `status=${anonSync.status}`);

// ---------- 10. ADMIN ENDPOINTS PROTECTED ----------
const anonAdmin = await GET("/api/admin/stats");
ok("/api/admin/stats без токена — 401", anonAdmin.status === 401, `status=${anonAdmin.status}`);

const badAdmin = await GET("/api/admin/users", ATOK);
ok("/api/admin/users без прав админа — отказ (401/403)", badAdmin.status === 401 || badAdmin.status === 403, `status=${badAdmin.status}`);

const failed = results.filter((x) => !x.pass);
console.log(`\n==== ИТОГ: ${results.length - failed.length}/${results.length} ====`);
if (failed.length) { console.log("ПРОВАЛЕНО:"); failed.forEach((f) => console.log(" -", f.name, f.extra)); }
process.exit(failed.length ? 1 : 0);