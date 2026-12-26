/**
 * Black-box проверка пушей на работающем сервере (по умолчанию http://localhost:8080).
 * Проверяет:
 *  1. Пуш уходит только получателям, не отправителю.
 *  2. settings.notifications=0 отключает пуши.
 *  3. prefs.notifPreview=false убирает текст из пуша.
 *  4. Регистрация iOS-токена (platform=ios) работает.
 *  5. Мьют чата (muted_chats) отключает пуши только для этого чата.
 *
 * Эндпоинты подписок — домен .invalid: web-push падает по DNS мгновенно,
 * подписка при этом не удаляется (нет 404/410), поэтому проверки шагов не зависят друг от друга.
 */
import { execSync } from "node:child_process";
import crypto from "node:crypto";
const sha16 = (s) => crypto.createHash("sha256").update(String(s)).digest("hex").slice(0, 16);

const BASE = process.env.BASE || "http://localhost:8080";
const CONTAINER = process.env.CONTAINER || "maxandra";
const uniq = Date.now().toString(36);
const results = [];
const ok = (name, cond, extra = "") => {
  results.push({ name, pass: !!cond, extra });
  console.log(`${cond ? "✅" : "❌"} ${name}${extra ? " — " + extra : ""}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const logs = (since = "25s") => execSync(`docker logs ${CONTAINER} --since ${since} 2>&1`).toString();
/** Хвост логов после последнего вхождения маркера (текста отправленного сообщения). */
const after = (text, marker) => {
  const i = text.lastIndexOf(marker);
  return i < 0 ? "" : text.slice(i);
};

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
  return { status: res.status, json: await res.json().catch(() => null) };
}

const fakeSub = (u) => ({
  endpoint: `https://push.invalid/${u}-${uniq}`,
  keys: { p256dh: "BFakeFakeFakeFakeFakeFakeFakeFakeFakeFakeFakeFakeFakeFakeFakeFakeFakeFakeFakeFakeFAKE", auth: "FAKEAUTH" },
  platform: "web",
});

const A = { name: "Notif A", username: `na_${uniq}`.slice(0, 24) };
const B = { name: "Notif B", username: `nb_${uniq}`.slice(0, 24) };

const regA = (await api("/api/auth/register", { ...A, password: "pass1234", email: "", phone: `+7999${String(Date.now()).slice(-6)}21`, termsAccepted: true, privacyAccepted: true })).json;
const regB = (await api("/api/auth/register", { ...B, password: "pass1234", email: "", phone: `+7999${String(Date.now()).slice(-6)}22`, termsAccepted: true, privacyAccepted: true })).json;
ok("регистрация A и B", !!regA?.token && !!regB?.token, JSON.stringify({ a: regA?.error, b: regB?.error }));
if (!regA?.token || !regB?.token) process.exit(1);
const AID = regA.user.id;
const BID = regB.user.id;

ok("web-push подписка A", (await api("/api/push/register", fakeSub("A"), regA.token)).status === 200);
ok("web-push подписка B", (await api("/api/push/register", fakeSub("B"), regB.token)).status === 200);
ok("iOS-токен B (platform=ios)", (await api("/api/push/register", { token: `ios-fake-token-${uniq}-padding-padding`, platform: "ios" }, regB.token)).status === 200);

const chatId = `chat-${uniq}`;
const chatRes = await api("/api/sync", {
  op: {
    kind: "chat.upsert",
    row: { id: chatId, type: "direct", title: null, avatar: null, created_by: AID, created_at: Date.now() },
    members: [
      { chat_id: chatId, user_id: AID, role: "owner", joined_at: Date.now() },
      { chat_id: chatId, user_id: BID, role: "member", joined_at: Date.now() },
    ],
  },
}, regA.token);
ok("чат A↔B создан", chatRes.status === 200, JSON.stringify(chatRes.json));

let seq = 0;
async function send(who, text) {
  const id = `msg-${uniq}-${++seq}`;
  const res = await api("/api/sync", {
    op: { kind: "msg.upsert", row: { id, chat_id: chatId, sender_id: who === "A" ? AID : BID, kind: "text", text, created_at: Date.now() } },
  }, who === "A" ? regA.token : regB.token);
  await sleep(3000);
  return { id, status: res.status, error: res.json?.error };
}

// 1. A пишет B: пуш только B
let r1 = await send("A", "Привет, это тест уведомлений");
ok("сообщение A доставлено на сервер", r1.status === 200, JSON.stringify(r1));
let L = logs();
ok("получатель пуша — только B", L.includes(`Получатели: ${BID}`), `A=${AID} B=${BID}`);
ok("пуш A не отправлялся", !L.includes(`У пользователя ${AID} найдено`));
ok("web-push ушёл на endpoint B", L.includes(`Отправляем Web Push пользователю ${BID}`));
ok("FCM-пуш ушёл на iOS-токен B", L.includes(`Отправляем FCM Push пользователю ${BID} (platform=ios)`));
/* Сервер не пишет текст сообщения в логи: проверяем совпадение sha256-хеша тела (16 hex). */
ok("текст сообщения попал в payload", L.includes(`bodyHash=${sha16("Привет, это тест уведомлений")}`));

// 2. B выключает уведомления
const offB = await api("/api/sync", { op: { kind: "settings.upsert", row: { user_id: BID, theme: "midnight", sound: 1, notifications: 0, glass: 1, calls_seen: 0, prefs: "{}" } } }, regB.token);
ok("settings B: notifications=0 сохранено", offB.status === 200, JSON.stringify(offB.json));
const r2 = await send("A", "Второе сообщение при выключенных уведомлениях");
L = after(logs(), r2.id);
ok("пуш пропущен: уведомления выключены", L.includes(`Уведомления выключены пользователем ${BID}`));
ok("текст второго сообщения не ушёл в пуш", !L.includes("bodyHash="));

// 3. B включает уведомления, но выключает превью текста
const onB = await api("/api/sync", { op: { kind: "settings.upsert", row: { user_id: BID, theme: "midnight", sound: 1, notifications: 1, glass: 1, calls_seen: 0, prefs: JSON.stringify({ notifPreview: false }) } } }, regB.token);
ok("settings B: notifPreview=false сохранено", onB.status === 200, JSON.stringify(onB.json));
const r3 = await send("A", "Секретный текст третьего сообщения");
L = after(logs(), r3.id);
ok("пуш отправлен без текста", L.includes(`bodyHash=${sha16("Новое сообщение")}`));
ok("секретный текст не попал в пуш", !L.includes(sha16("Секретный текст третьего сообщения")));

// 4. Мьют чата у B: пуши в этот чат не идут
const mute = await api("/api/sync", { op: { kind: "mute.set", user_id: BID, chat_id: chatId } }, regB.token);
ok("чат замучен у B", mute.status === 200, JSON.stringify(mute.json));
const r4 = await send("A", "Сообщение в замученный чат");
L = after(logs(), r4.id);
ok("мьют: пуш пропущен", L.includes(`заглушил чат ${chatId}`));

// 5. B отвечает: пуш получает A (мьют был только на чат, и он снят)
const un = await api("/api/sync", { op: { kind: "mute.del", user_id: BID, chat_id: chatId } }, regB.token);
ok("мьют снят", un.status === 200, JSON.stringify(un.json));
const r5 = await send("B", "Ответ от B");
L = after(logs(), r5.id);
ok("ответ B: пуш пошёл A", L.includes(`Отправляем Web Push пользователю ${AID}`));
ok("ответ B: себе пуш не ушёл", !L.includes(`У пользователя ${BID} найдено`));

// 6. Снапшот: подписки на месте (не удалены из-за .invalid)
const dbg = await api("/api/push/debug", undefined, regB.token);
const summary = JSON.stringify(dbg.json);
ok("push/debug: web-подписка B на месте (невалидный iOS-токен вычищается после ошибки FCM)", /"platform":"web"/.test(summary) && (summary.match(/"platform"/g) || []).length >= 1, summary.slice(0, 300));

// 7. /api/call-notify: доступ только для авторизованных, без «звонка самому себе»
const anon = await fetch(`${BASE}/api/call-notify`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ userId: BID, callId: "c1" }) });
/* без токена запрос режется ещё на CSRF-middleware (403) до auth — оба кода означают отказ */
ok("call-notify без токена — отказ (401/403)", anon.status === 401 || anon.status === 403, `status=${anon.status}`);
const self = await api("/api/call-notify", { userId: AID, callId: "c1" }, regA.token);
ok("call-notify себе — 400", self.status === 400, JSON.stringify(self.json));
const badId = await api("/api/call-notify", { userId: BID, callId: "не-валидный <id>" }, regA.token);
ok("call-notify с плохим callId — 400", badId.status === 400, JSON.stringify(badId.json));
const ghost = await api("/api/call-notify", { userId: "00000000-0000-0000-0000-000000000000", callId: "c1" }, regA.token);
ok("call-notify несуществующему — 404", ghost.status === 404, JSON.stringify(ghost.json));
const good = await api("/api/call-notify", { userId: BID, callId: "call-ok-1" }, regA.token);
ok("call-notify существующему — 200", good.status === 200, JSON.stringify(good.json));
let limited = 0;
for (let i = 0; i < 32; i++) {
  const r = await api("/api/call-notify", { userId: BID, callId: `call-flood-${i}` }, regA.token);
  if (r.status === 429) limited++;
}
ok("call-notify: флуд ограничен (429)", limited > 0, `429=${limited}`);

const failed = results.filter((x) => !x.pass);
console.log(`\n==== ИТОГ: ${results.length - failed.length}/${results.length} ====`);
if (failed.length) { console.log("ПРОВАЛЕНО:"); failed.forEach((f) => console.log(" -", f.name, f.extra)); }
process.exit(failed.length ? 1 : 0);