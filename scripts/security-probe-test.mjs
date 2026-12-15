/**
 * Security/limits probe against http://localhost:8080 (temp, not committed).
 * Checks: unauth matrix, traversal, SQLi, headers, upload limits + 150MB roundtrip,
 * file IDOR, call-notify stranger abuse, mention notification delivery.
 */
import crypto from "node:crypto";

const BASE = "http://localhost:8080";
const uniq = Date.now().toString(36);
const results = [];
const ok = (name, cond, extra = "") => { results.push({ name, pass: !!cond }); console.log(`${cond ? "✅" : "❌"} ${name}${extra ? " — " + extra : ""}`); };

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
  const res = await fetch(BASE + path, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  const text = await res.text();
  let json = null; try { json = JSON.parse(text); } catch {}
  return { status: res.status, json, text, headers: res.headers };
}
const GET = (p, t) => api(p, undefined, t, "GET");
let regSeq = 40;
const reg = async (name, un) => {
  const phone = `+7999${String(Date.now()).slice(-6)}${String(regSeq++).padStart(2, "0")}`;
  const r = await api("/api/auth/register", { name, username: un, password: "StrongPass!123", email: "", phone, termsAccepted: true, privacyAccepted: true });
  return { token: r.json?.token, id: r.json?.user?.id, status: r.status };
};

// ---------- HEADERS / TRAVERSAL / SQLi ----------
{
  const home = await fetch(BASE + "/");
  const h = home.headers;
  ok("security headers present", !!(h.get("content-security-policy") || h.get("x-frame-options") || h.get("x-content-type-options")), `csp=${!!h.get("content-security-policy")} xfo=${h.get("x-frame-options")} nosniff=${h.get("x-content-type-options")}`);
  for (const p of ["/data/maxandra.db", "/.env", "/server/index.js", "/api/file/../../maxandra.db", "/%2e%2e%2fdata%2fmaxandra.db", "/api/snapshot"]) {
    const r = await fetch(BASE + p).catch(() => null);
    const txt = r ? await r.text().catch(() => "") : "";
    const leaked = txt.includes("SQLite format 3") || txt.includes("JWT_SECRET=") || txt.includes("better-sqlite3") || txt.includes("express()");
    /* SPA-fallback отдаёт index.html с 200 на любой путь — утечкой считается только реальный контент файлов */
    ok(`traversal/closed ${p}`, !leaked, `status=${r?.status} ct=${r?.headers.get("content-type")}`);
  }
  const sqli = await api("/api/auth/login", { username: "' OR 1=1 --", password: "x" });
  ok("SQLi login generic 401", sqli.status === 401, `status=${sqli.status} err=${sqli.json?.error}`);
  const shortPw = await api("/api/auth/register", { name: "Short", username: `short_${uniq}`, password: "123", email: "", phone: "+79990000001", termsAccepted: true, privacyAccepted: true });
  ok("short password rejected", shortPw.status >= 400, `status=${shortPw.status}`);
}

// ---------- USERS A B C ----------
const A = await reg("Probe A", `pa_${uniq}`.slice(0, 24));
const B = await reg("Probe B", `pb_${uniq}`.slice(0, 24));
const C = await reg("Probe C", `pc_${uniq}`.slice(0, 24));
ok("probe users registered", !!(A.token && B.token && C.token));

// ---------- UPLOAD LIMITS ----------
{
  const big = await api("/api/upload/init", { name: "huge.bin", mime: "application/octet-stream", size: 11 * 1024 * 1024 * 1024 }, A.token);
  ok("declared 11GB rejected (413)", big.status === 413, `status=${big.status} err=${big.json?.error}`);
  const neg = await api("/api/upload/init", { name: "neg.bin", mime: "application/octet-stream", size: -5 }, A.token);
  ok("negative declared size rejected", neg.status >= 400, `status=${neg.status}`);
  const exe = await api("/api/upload/init", { name: "evil.exe", mime: "application/octet-stream", size: 10 }, A.token);
  ok("dangerous extension rejected", exe.status >= 400, `status=${exe.status}`);
  const noauth = await fetch(BASE + "/api/upload/init", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: "x.bin", size: 1 }) });
  ok("upload init without auth rejected", noauth.status === 401 || noauth.status === 403, `status=${noauth.status}`);
}

// ---------- BIG FILE 150MB roundtrip ----------
let bigFileId = null;
{
  const SIZE = 150 * 1024 * 1024;
  const buf = crypto.randomBytes(SIZE);
  const sha = crypto.createHash("sha256").update(buf).digest("hex");
  const init = await api("/api/upload/init", { name: "big150.bin", mime: "application/octet-stream", size: SIZE }, A.token);
  ok("150MB init", init.status === 200 && !!init.json?.id, `status=${init.status}`);
  bigFileId = init.json?.id;
  const c = await ensureCsrf();
  let allOk = true;
  const CH = 1024 * 1024;
  for (let off = 0; off < SIZE; off += CH) {
    const slice = buf.subarray(off, Math.min(off + CH, SIZE));
    const r = await fetch(BASE + "/api/upload/chunk", {
      method: "POST",
      headers: { Authorization: "Bearer " + A.token, "X-CSRF-Token": c.token, Cookie: c.cookie, "X-Upload-Id": bigFileId, "Content-Type": "application/octet-stream" },
      body: slice,
    });
    if (!r.ok) { allOk = false; console.log("chunk fail at", off, r.status, await r.text()); break; }
  }
  ok("150MB chunks uploaded", allOk);
  const fin = await api("/api/upload/finish", { id: bigFileId }, A.token);
  ok("150MB finish size match", fin.status === 200 && fin.json?.size === SIZE, `status=${fin.status} size=${fin.json?.size}`);
  // download as owner (streaming decrypt) and hash-compare
  const dl = await fetch(BASE + `/api/file/${bigFileId}`, { headers: { Authorization: "Bearer " + A.token } });
  const dlBuf = Buffer.from(await dl.arrayBuffer());
  const sha2 = crypto.createHash("sha256").update(dlBuf).digest("hex");
  ok("150MB download hash match", dl.status === 200 && sha2 === sha && dlBuf.length === SIZE, `status=${dl.status} len=${dlBuf.length}`);
}

// ---------- DIRECT CHAT + FILE IDOR + MENTION ----------
const directId = `direct-${uniq}`;
await api("/api/sync", { op: { kind: "chat.upsert", row: { id: directId, type: "direct", title: null, avatar: null, created_by: A.id, created_at: Date.now() }, members: [{ chat_id: directId, user_id: A.id, role: "owner", joined_at: Date.now() }, { chat_id: directId, user_id: B.id, role: "member", joined_at: Date.now() }] } }, A.token);
const fileMsgId = `fmsg-${uniq}`;
const sendFile = await api("/api/sync", { op: { kind: "msg.upsert", row: { id: fileMsgId, chat_id: directId, sender_id: A.id, kind: "file", file_name: "big150.bin", file_mime: "application/octet-stream", file_ref: bigFileId, created_at: Date.now(), extra: JSON.stringify({ size: 150 * 1024 * 1024 }) } } }, A.token);
ok("file message in direct chat", sendFile.status === 200, JSON.stringify(sendFile.json));
{
  const stranger = await GET(`/api/file/${bigFileId}`, C.token);
  ok("stranger C cannot download A's chat file (403)", stranger.status === 403, `status=${stranger.status}`);
  const member = await GET(`/api/file/${bigFileId}`, B.token);
  ok("chat member B can download", member.status === 200, `status=${member.status}`);
  const snapC = await GET("/api/snapshot", C.token);
  const hasChat = JSON.stringify(snapC.json || {}).includes(directId);
  ok("stranger snapshot has no foreign chat", !hasChat);
}

// ---------- CALL-NOTIFY STRANGER ABUSE ----------
{
  const r = await api("/api/call-notify", { userId: A.id, callId: "probe-" + uniq }, C.token);
  ok("stranger call-notify blocked (403)", r.status === 403, `status=${r.status} body=${JSON.stringify(r.json)}`);
  const r2 = await api("/api/call-notify", { userId: B.id, callId: "probe2-" + uniq }, A.token);
  ok("chat-partner call-notify allowed (200)", r2.status === 200, `status=${r2.status}`);
}

// ---------- MENTION NOTIFICATION ----------
const groupId = `group-${uniq}`;
await api("/api/sync", { op: { kind: "chat.upsert", row: { id: groupId, type: "group", title: "ProbeGroup", avatar: null, created_by: A.id, created_at: Date.now() }, members: [{ chat_id: groupId, user_id: A.id, role: "owner", joined_at: Date.now() }, { chat_id: groupId, user_id: B.id, role: "member", joined_at: Date.now() }, { chat_id: groupId, user_id: C.id, role: "member", joined_at: Date.now() }] } }, A.token);
const bUser = (await GET("/api/auth/me", B.token)).json;
const mentionText = `hello @${bUser.username} ping`;
const mm = await api("/api/sync", { op: { kind: "msg.upsert", row: { id: `mm-${uniq}`, chat_id: groupId, sender_id: A.id, kind: "text", text: mentionText, created_at: Date.now() } } }, A.token);
ok("mention message sent", mm.status === 200);
await new Promise((r) => setTimeout(r, 800));
/* Уведомления живут в GET /api/notifications (в снапшот не входят) */
const notifRes = await GET("/api/notifications", B.token);
const notifs = notifRes.json?.notifications || [];
const hasMention = notifs.some((n) => n.type === "mention");
ok("mentioned user got in-app notification", hasMention, `notifs=${notifs.length} types=${notifs.map((n) => n.type).join(",")}`);

const failed = results.filter((x) => !x.pass);
console.log(`\n==== PROBE: ${results.length - failed.length}/${results.length} ====`);
failed.forEach((f) => console.log("FAIL:", f.name));
process.exit(failed.length ? 1 : 0);
