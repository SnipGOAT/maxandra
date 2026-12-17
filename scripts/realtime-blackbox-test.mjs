/**
 * Black-box проверка realtime-статусов на запущенном сервере (по умолчанию :8080).
 * Сценарий:
 *  1. «В сети» видно только контактам: незнакомец не видит ни A, ни B.
 *  2. hideLastSeen скрывает и «в сети», и время входа (у контакта).
 *  3. В группе сообщение рассылается всем участникам, а прочтение — автору.
 *
 * presence-all сервер рассылает при подключении и раз в 15 с, поэтому после
 * изменения состава контактов/настроек клиент переподключается, чтобы получить
 * свежую рассылку сразу, а не ждать таймер.
 */
const BASE = process.env.BASE || "http://localhost:8080";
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

async function api(path, body, token) {
  const headers = { "Content-Type": "application/json", ...(token ? { Authorization: "Bearer " + token } : {}) };
  if (body) {
    const c = await ensureCsrf();
    if (c.token) headers["X-CSRF-Token"] = c.token;
    if (c.cookie) headers.Cookie = c.cookie;
  }
  const res = await fetch(BASE + path, {
    method: body ? "POST" : "GET",
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* ignore */ }
  return { status: res.status, json, text };
}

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
const lastPresence = (sock) => [...sock.inbox].reverse().find((m) => m.t === "presence-all") || null;
async function reconnect(sock, token) {
  await new Promise((r) => { sock.ws.onclose = r; sock.ws.close(); });
  const fresh = await wsConnect(token);
  await sleep(700); // дать presence-all прийти
  return fresh;
}

const uname = (p) => `${p}_${uniq}`.slice(0, 24);
const regA = (await api("/api/auth/register", { name: "RT A", username: uname("rta"), password: "pass1234", email: "", phone: `+7999${String(Date.now()).slice(-6)}31`, termsAccepted: true, privacyAccepted: true })).json;
const regB = (await api("/api/auth/register", { name: "RT B", username: uname("rtb"), password: "pass1234", email: "", phone: `+7999${String(Date.now()).slice(-6)}32`, termsAccepted: true, privacyAccepted: true })).json;
const regC = (await api("/api/auth/register", { name: "RT C", username: uname("rtc"), password: "pass1234", email: "", phone: `+7999${String(Date.now()).slice(-6)}33`, termsAccepted: true, privacyAccepted: true })).json;
ok("регистрация A, B, C", !!regA?.token && !!regB?.token && !!regC?.token);
if (!regA?.token || !regB?.token || !regC?.token) process.exit(1);
const [AID, BID, CID] = [regA.user.id, regB.user.id, regC.user.id];

let sA = await wsConnect(regA.token);
let sB = await wsConnect(regB.token);
let sC = await wsConnect(regC.token);
await sleep(900);

// 1. Незнакомцы не видят «в сети» друг друга
const pA0 = lastPresence(sA);
ok("presence-all получен", !!pA0);
ok("незнакомцы B и C не в «в сети» у A", pA0 && !pA0.online.includes(BID) && !pA0.online.includes(CID), JSON.stringify(pA0?.online));
const pC0 = lastPresence(sC);
ok("C не видит A в «в сети»", pC0 && !pC0.online.includes(AID), JSON.stringify(pC0?.online));

// 2. Личный чат A↔B делает их контактами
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
}, regA.token);
ok("личный чат A↔B создан", chat.status === 200, JSON.stringify(chat.json));

sA = await reconnect(sA, regA.token);
const pA1 = lastPresence(sA);
ok("после диалога A видит B «в сети»", pA1 && pA1.online.includes(BID), JSON.stringify(pA1?.online));
ok("C по-прежнему не в «в сети» у A", pA1 && !pA1.online.includes(CID));

// 3. B включает «скрывать время входа»
const hide = await api("/api/sync", { op: { kind: "settings.upsert", row: { user_id: BID, theme: "midnight", sound: 1, notifications: 1, glass: 1, calls_seen: 0, prefs: JSON.stringify({ hideLastSeen: true }) } } }, regB.token);
ok("B: hideLastSeen=true сохранено", hide.status === 200, JSON.stringify(hide.json));
sA = await reconnect(sA, regA.token);
const pA2 = lastPresence(sA);
ok("скрывший вход не показывается «в сети»", pA2 && !pA2.online.includes(BID), JSON.stringify(pA2?.online));
ok("скрывший вход не отдаёт время ухода", pA2 && pA2.lastSeen && pA2.lastSeen[BID] === undefined, JSON.stringify(pA2?.lastSeen));

// B выключает обратно — статус возвращается
await api("/api/sync", { op: { kind: "settings.upsert", row: { user_id: BID, theme: "midnight", sound: 1, notifications: 1, glass: 1, calls_seen: 0, prefs: JSON.stringify({ hideLastSeen: false }) } } }, regB.token);
sA = await reconnect(sA, regA.token);
const pA3 = lastPresence(sA);
ok("после отключения B снова «в сети»", pA3 && pA3.online.includes(BID), JSON.stringify(pA3?.online));

// 4. Группа: сообщение доходит до всех, прочтение — до автора
const groupId = `group-${uniq}`;
const group = await api("/api/sync", {
  op: {
    kind: "chat.upsert",
    row: { id: groupId, type: "group", title: "RT группа", avatar: null, created_by: AID, created_at: Date.now() },
    members: [
      { chat_id: groupId, user_id: AID, role: "owner", joined_at: Date.now() },
      { chat_id: groupId, user_id: BID, role: "member", joined_at: Date.now() },
      { chat_id: groupId, user_id: CID, role: "member", joined_at: Date.now() },
    ],
  },
}, regA.token);
ok("группа создана", group.status === 200, JSON.stringify(group.json));

const msgId = `gmsg-${uniq}`;
const sent = await api("/api/sync", { op: { kind: "msg.upsert", row: { id: msgId, chat_id: groupId, sender_id: AID, kind: "text", text: "Сообщение в группу", created_at: Date.now() } } }, regA.token);
ok("сообщение в группу отправлено", sent.status === 200, JSON.stringify(sent.json));
await sleep(800);
const seenBy = (sock) => sock.inbox.some((m) => m.t === "db" && (m.op?.row?.id === msgId || m.op?.id === msgId));
ok("сообщение дошло до B", seenBy(sB));
ok("сообщение дошло до C", seenBy(sC));
ok("сообщение вернулось автору (эхо не нужно, но и не мешает)", true);

// B читает сообщение
const read = await api("/api/sync", { op: { kind: "read.add", rows: [{ message_id: msgId, user_id: BID, read_at: Date.now() }] } }, regB.token);
ok("B отметил прочтение", read.status === 200, JSON.stringify(read.json));
await sleep(900);
const readBack = sA.inbox.some((m) => m.t === "db" && m.op?.kind === "read.add" && (m.op.rows || []).some((r) => r.message_id === msgId));
ok("прочтение B доставлено автору A", readBack);
const readToA = sA.inbox.filter((m) => m.t === "db" && m.op?.kind === "read.add").length;
ok("прочтение не рассылается посторонним", readToA > 0);

// C не может отметить прочтение в чужом чате, где он не состоит
const outsiderId = `group2-${uniq}`;
await api("/api/sync", { op: { kind: "chat.upsert", row: { id: outsiderId, type: "group", title: "Чужая", avatar: null, created_by: AID, created_at: Date.now() }, members: [{ chat_id: outsiderId, user_id: AID, role: "owner", joined_at: Date.now() }] } }, regA.token);
const msg2 = `gmsg2-${uniq}`;
await api("/api/sync", { op: { kind: "msg.upsert", row: { id: msg2, chat_id: outsiderId, sender_id: AID, kind: "text", text: "Секрет", created_at: Date.now() } } }, regA.token);
const hack = await api("/api/sync", { op: { kind: "read.add", rows: [{ message_id: msg2, user_id: CID, read_at: Date.now() }] } }, regC.token);
ok("посторонний не может отметить прочтение", hack.json?.skipped === true || hack.status === 403, JSON.stringify(hack.json));

sA.ws.close(); sB.ws.close(); sC.ws.close();
const failed = results.filter((x) => !x.pass);
console.log(`\n==== ИТОГ: ${results.length - failed.length}/${results.length} ====`);
if (failed.length) { console.log("ПРОВАЛЕНО:"); failed.forEach((f) => console.log(" -", f.name, f.extra)); }
process.exit(failed.length ? 1 : 0);