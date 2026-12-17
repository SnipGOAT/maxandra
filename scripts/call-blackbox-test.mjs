/**
 * Black-box проверка звонков на запущенном сервере (по умолчанию :8080).
 * Сценарий:
 *  1. Регистрация двух пользователей.
 *  2. WebSocket-соединения обоих.
 *  3. offer A→B, answer B→A, ICE-обмен, end.
 *  4. Сигнал офлайн-пользователю (должен тихо игнорироваться).
 *  5. /api/call-notify (push о звонке).
 *  6. Регистрация fake web-push подписки и проверка ответа.
 */
const BASE = process.env.BASE || "http://localhost:8080";
const WS = BASE.replace(/^http/, "ws") + "/ws";
const uniq = Date.now().toString(36);
const results = [];
const ok = (name, cond, extra = "") => {
  results.push({ name, pass: !!cond, extra });
  console.log(`${cond ? "✅" : "❌"} ${name}${extra ? " — " + extra : ""}`);
};

/* CSRF double-submit: все не-GET /api/* требуют cookie csrf_token + заголовок X-CSRF-Token */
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
    ws.onerror = (e) => reject(new Error("ws error"));
  });
}
const send = (sock, obj) => sock.ws.send(JSON.stringify(obj));
const waitFor = (sock, pred, timeoutMs = 4000) => new Promise((resolve) => {
  const t0 = Date.now();
  const iv = setInterval(() => {
    const found = sock.inbox.find(pred);
    if (found) { clearInterval(iv); resolve(found); }
    else if (Date.now() - t0 > timeoutMs) { clearInterval(iv); resolve(null); }
  }, 100);
});

(async () => {
  // 1. Регистрация
  const u1 = { name: "Call Test 1", username: `calltest1_${uniq}`.slice(0, 24), password: "testpass1", email: "", phone: `+7999${String(Date.now()).slice(-6)}11`, termsAccepted: true, privacyAccepted: true };
  const u2 = { name: "Call Test 2", username: `calltest2_${uniq}`.slice(0, 24), password: "testpass2", email: "", phone: `+7999${String(Date.now()).slice(-6)}12`, termsAccepted: true, privacyAccepted: true };
  const r1 = await api("/api/auth/register", u1);
  const r2 = await api("/api/auth/register", u2);
  ok("регистрация пользователя A", r1.status === 200 && !!r1.json?.token, `status=${r1.status}`);
  ok("регистрация пользователя B", r2.status === 200 && !!r2.json?.token, `status=${r2.status}`);
  if (!r1.json?.token || !r2.json?.token) { process.exit(1); }
  const A = r1.json, B = r2.json;
  ok("ID пользователей различаются", A.user.id !== B.user.id);
  /* Звонки теперь требуют ВЗАИМНЫХ отношений (дружба в обе стороны или личный чат) —
     добавляем дружбу в обе стороны, иначе hasCallRelation вернёт false и звонок будет отвергнут. */
  await api("/api/sync", { op: { kind: "friend.add", row: { user_id: A.user.id, friend_id: B.user.id, created_at: Date.now() } } }, r1.json.token);
  await api("/api/sync", { op: { kind: "friend.add", row: { user_id: B.user.id, friend_id: A.user.id, created_at: Date.now() } } }, r2.json.token);
  await new Promise((r) => setTimeout(r, 400)); // дать дружбе примениться

  // 2. WebSocket
  const sA = await wsConnect(r1.json.token);
  const sB = await wsConnect(r2.json.token);
  ok("WS A подключён", sA.ws.readyState === 1);
  ok("WS B подключён", sB.ws.readyState === 1);
  await new Promise((r) => setTimeout(r, 800)); // дать presence-all прийти

  // 3. offer A → B
  const callId = "call-" + uniq;
  send(sA, { t: "call", to: B.user.id, callId, data: { type: "offer", sdp: "v=0\r\no=- 1 1 IN IP4 127.0.0.1\r\n", callType: "video" } });
  const gotOffer = await waitFor(sB, (m) => m.t === "call" && m.callId === callId && m.data?.type === "offer");
  ok("offer A→B доставлен", !!gotOffer, gotOffer ? `from=${gotOffer.from}` : "B ничего не получил");
  ok("offer содержит callType", gotOffer?.data?.callType === "video", `callType=${gotOffer?.data?.callType}`);

  // answer B → A
  send(sB, { t: "call", to: A.user.id, callId, data: { type: "answer", sdp: "v=0\r\no=- 2 2 IN IP4 127.0.0.1\r\n" } });
  const gotAnswer = await waitFor(sA, (m) => m.t === "call" && m.callId === callId && m.data?.type === "answer");
  ok("answer B→A доставлен", !!gotAnswer);

  // ICE A → B
  send(sA, { t: "call", to: B.user.id, callId, data: { type: "ice", candidate: { candidate: "candidate:1 1 UDP 1 127.0.0.1 5000 typ host", sdpMid: "0" } } });
  const gotIce = await waitFor(sB, (m) => m.t === "call" && m.callId === callId && m.data?.type === "ice");
  ok("ICE A→B доставлен", !!gotIce);

  // end B → A
  send(sB, { t: "call", to: A.user.id, callId, data: { type: "end" } });
  const gotEnd = await waitFor(sA, (m) => m.t === "call" && m.callId === callId && m.data?.type === "end");
  ok("end B→A доставлен", !!gotEnd);

  // reject при busy
  send(sA, { t: "call", to: B.user.id, callId: callId + "-2", data: { type: "offer", sdp: "v=0", callType: "audio" } });
  const gotOffer2 = await waitFor(sB, (m) => m.t === "call" && m.callId === callId + "-2");
  send(sB, { t: "call", to: A.user.id, callId: callId + "-2", data: { type: "reject", reason: "busy" } });
  const gotReject = await waitFor(sA, (m) => m.t === "call" && m.callId === callId + "-2" && m.data?.type === "reject");
  ok("reject(busy) доставлен", !!gotReject);

  // 4. Офлайн-получатель: сигнал уходит в никуда
  const r3 = await api("/api/auth/register", { name: "Call Offline", username: `calloff_${uniq}`.slice(0, 24), password: "testpass3", email: "", phone: `+7999${String(Date.now()).slice(-6)}13`, termsAccepted: true, privacyAccepted: true });
  send(sA, { t: "call", to: r3.json.user.id, callId: "offline-call", data: { type: "offer", sdp: "v=0", callType: "video" } });
  await new Promise((r) => setTimeout(r, 600));
  ok("офлайн-сигнал не ломает соединение", sA.ws.readyState === 1, "сокет A жив; push офлайн НЕ отправляется (ожидаемо — баг)");

  // 5. /api/call-notify
  const cn = await api("/api/call-notify", { userId: B.user.id, fromName: A.user.name, callId }, r1.json.token);
  ok("/api/call-notify отвечает", cn.status === 200, `status=${cn.status}`);

  // 6. push register (fake web endpoint — регистрация должна пройти)
  const pr = await api("/api/push/register", { endpoint: "https://fcm.googleapis.com/fcm/send/fake-" + uniq, keys: { p256dh: "BFakeFakeFakeFakeFakeFakeFakeFakeFakeFakeFakeFakeFakeFakeFakeFakeFakeFakeFakeFakeFAKE", auth: "FAKEAUTH1234567890" }, platform: "web" }, r2.json.token);
  ok("/api/push/register отвечает 200", pr.status === 200, `status=${pr.status} ${pr.text.slice(0, 80)}`);

  // vapid-key доступен
  const vk = await api("/api/push/vapid-key");
  ok("VAPID ключ отдаётся", vk.status === 200 && !!vk.json?.publicKey, `status=${vk.status}`);

  sA.ws.close(); sB.ws.close();
  const failed = results.filter((r) => !r.pass);
  console.log(`\n==== ИТОГ: ${results.length - failed.length}/${results.length} пройдено ====`);
  if (failed.length) { console.log("ПРОВАЛЕНО:"); failed.forEach((f) => console.log(" -", f.name, f.extra)); }
  process.exit(failed.length ? 1 : 0);
})().catch((e) => { console.error("FATAL", e); process.exit(1); });