/**
 * Сетевой слой MAXandra.
 * При запуске приложение проверяет сервер (/api/health):
 *  - доступен → «облачный» режим: авторитетная база на сервере, снапшот + REST + WebSocket;
 *  - недоступен → автономный режим: локальный sql.js (localStorage + BroadcastChannel).
 * net.ts НЕ импортирует db.ts (без циклической зависимости): db.ts регистрирует обработчики.
 */

export type SyncOp = { kind: string } & Record<string, unknown>;
export type MsgInfo = { chatId: string; senderId: string; senderName: string; preview: string; kind?: string };

export interface Snapshot {
  users: Array<Record<string, unknown>>;
  chats: Array<Record<string, unknown>>;
  members: Array<Record<string, unknown>>;
  messages: Array<Record<string, unknown>>;
  reads: Array<Record<string, unknown>>;
  reactions: Array<Record<string, unknown>>;
  settings: Array<Record<string, unknown>>;
  pinned: Array<Record<string, unknown>>;
  drafts: Array<Record<string, unknown>>;
  votes?: Array<Record<string, unknown>>;
  pinnedMessages?: Array<Record<string, unknown>>;
  archived?: Array<Record<string, unknown>>;
  muted?: Array<Record<string, unknown>>;
  friends?: Array<Record<string, unknown>>;
  stories?: Array<Record<string, unknown>>;
  storyViews?: Array<Record<string, unknown>>;
}

/** Вызывается, когда тяжёлое вложение загружено на сервер и получен его file_ref.
 *  db.ts использует это, чтобы выкинуть большой file_data из локальной БД
 *  (иначе localStorage переполняется и файлы «пропадают» после перезагрузки). */
let onHeavyDone: ((msgId: string, fileRef: string) => void) | null = null;
export function setHeavyDoneHandler(h: (msgId: string, fileRef: string) => void) {
  onHeavyDone = h;
}

interface NetHandlers {
  onSnapshot: (s: Snapshot) => void;
  onOp: (op: SyncOp) => void;
  onInfo: (info: MsgInfo) => void;
  onPresence: (online: string[], lastSeen: Record<string, number>) => void;
  onRt: (msg: Record<string, unknown>) => void;
  onRefetch: (msgId: string) => void;
  onModeChange: (server: boolean) => void;
}

const TOKEN_KEY = "maxandra.token";
let mode: "detecting" | "local" | "server" = "detecting";
let apiBase = "";
let token: string | null = null;
let clientId = "";
let ws: WebSocket | null = null;
let wsRetry = 0;
let handlers: NetHandlers | null = null;
let snapshotPromise: Promise<Snapshot | null> | null = null;
let snapshotWaiters: Array<(ok: boolean) => void> = [];

try {
  clientId = sessionStorage.getItem("maxandra.client") ?? "";
  if (!clientId) { clientId = Math.random().toString(36).slice(2) + Date.now().toString(36); sessionStorage.setItem("maxandra.client", clientId); }
} catch { clientId = "c" + Date.now().toString(36); }

export function getClientId(): string { return clientId; }
export function isServer(): boolean { return mode === "server"; }
export function getToken(): string | null { return token; }
export function getApiBase(): string { return apiBase; }

function candidateBases(): string[] {
  const list: string[] = [];
  /* 1) Runtime-переопределение (для нативных приложений и нестандартных развёртываний):
        localStorage["maxandra.api"] = "https://ваш-домен.amvera.io" */
  try {
    const rt = localStorage.getItem("maxandra.api");
    if (rt) list.push(rt.replace(/\/$/, ""));
  } catch { /* игнорируем */ }
  /* 2) Адрес, вшитый при сборке (VITE_API_URL) */
  const env = (import.meta as unknown as { env?: Record<string, string> }).env?.VITE_API_URL;
  if (env) list.push(env.replace(/\/$/, ""));
  /* 3) Тот же домен, откуда открыт сайт */
  try {
    const origin = window.location.origin;
    if (origin && origin !== "null") list.push(origin);
  } catch { /* игнорируем */ }
  return list;
}

async function tryHealthOnce(base: string, timeoutMs: number): Promise<boolean> {
  try {
    const ctrl = new AbortController();
    const t = window.setTimeout(() => ctrl.abort(), timeoutMs);
    const res = await fetch(base + "/api/health", { signal: ctrl.signal });
    window.clearTimeout(t);
    return ((await res.json()) as { ok?: boolean }).ok === true;
  } catch { return false; }
}
/** Проба сервера с учётом «холодного старта» контейнера. */
async function tryHealth(base: string): Promise<boolean> {
  if (await tryHealthOnce(base, 3500)) return true;
  await new Promise((r) => window.setTimeout(r, 700));
  return tryHealthOnce(base, 5000);
}

async function apiJson<T>(path: string, opts: RequestInit = {}): Promise<T> {
  const headers: Record<string, string> = { "Content-Type": "application/json", ...(opts.headers as Record<string, string>) };
  if (token) headers.Authorization = "Bearer " + token;
  const res = await fetch(apiBase + path, { ...opts, headers });
  const text = await res.text();
  let body: unknown = null;
  try { body = text ? JSON.parse(text) : null; } catch { body = null; }
  if (!res.ok) throw new Error((body as { error?: string } | null)?.error ?? `Ошибка сервера (${res.status})`);
  return body as T;
}

function connectWs() {
  if (mode !== "server" || !token) return;
  if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) return;
  try {
    const u = new URL(apiBase);
    const wsUrl = (u.protocol === "https:" ? "wss://" : "ws://") + u.host + "/ws?token=" + encodeURIComponent(token);
    ws = new WebSocket(wsUrl);
    ws.onopen = () => { wsRetry = 0; };
    ws.onmessage = (ev) => {
      let d: Record<string, unknown>;
      try { d = JSON.parse(String(ev.data)) as Record<string, unknown>; } catch { return; }
      if (!handlers) return;
      if (d.t === "db") { if (d.src !== clientId && d.op) handlers.onOp(d.op as SyncOp); return; }
      if (d.t === "info") { if (d.src !== clientId && d.info) handlers.onInfo(d.info as MsgInfo); return; }
      if (d.t === "presence-all") { handlers.onPresence((d.online as string[]) ?? [], (d.lastSeen as Record<string, number>) ?? {}); return; }
      if (d.t === "db-refetch") { if (d.src !== clientId && typeof d.msgId === "string") handlers.onRefetch(d.msgId); return; }
      if (d.t === "resync") { void loadSnapshot(); return; }
      if (d.t === "call") {
        console.log(`[call] Received signal from WebSocket:`, d);
        callHandler?.(d);
        return;
      }
      handlers.onRt(d);
    };
    ws.onclose = () => {
      ws = null;
      if (mode === "server" && token) { wsRetry = Math.min(wsRetry + 1, 6); window.setTimeout(connectWs, 1000 * wsRetry); }
    };
    ws.onerror = () => { try { ws?.close(); } catch { /* игнорируем */ } };
  } catch { /* игнорируем */ }
}
function wsSend(msg: unknown) {
  try { if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg)); } catch { /* игнорируем */ }
}

/* ================= ПУБЛИЧНОЕ API ================= */
export function init(h: NetHandlers): Promise<boolean> {
  handlers = h;
  try { token = localStorage.getItem(TOKEN_KEY) ?? sessionStorage.getItem(TOKEN_KEY); } catch { token = null; }
  return (async () => {
    for (const base of candidateBases()) {
      if (await tryHealth(base)) {
        apiBase = base;
        mode = "server";
        handlers.onModeChange(true);
        if (token) { void loadSnapshot(); connectWs(); }
        return true;
      }
    }
    mode = "local";
    handlers.onModeChange(false);
    return false;
  })();
}

export function setToken(t: string | null) {
  token = t;
  /* Дублируем токен в sessionStorage: fileUrl читает его для <img>/<video>/скачивания,
     и так вложения остаются видимыми сразу после перезагрузки страницы. */
  try {
    if (t) { localStorage.setItem(TOKEN_KEY, t); sessionStorage.setItem(TOKEN_KEY, t); }
    else { localStorage.removeItem(TOKEN_KEY); sessionStorage.removeItem(TOKEN_KEY); }
  } catch { /* игнорируем */ }
  if (t && mode === "server") { void loadSnapshot(); connectWs(); }
}

export async function loadSnapshot(): Promise<Snapshot | null> {
  if (mode !== "server" || !token) return null;
  if (!snapshotPromise) {
    snapshotPromise = apiJson<Snapshot>("/api/snapshot")
      .then((s) => { handlers?.onSnapshot(s); resolveWaiters(true); return s; })
      .catch((e: unknown) => {
        if (e instanceof Error && /401|unauthorized/i.test(e.message)) setToken(null);
        resolveWaiters(false);
        return null;
      })
      .finally(() => { snapshotPromise = null; });
  }
  return snapshotPromise;
}
function resolveWaiters(ok: boolean) {
  const w = snapshotWaiters; snapshotWaiters = [];
  w.forEach((fn) => fn(ok));
}
/** Дождаться первичного снапшота (или таймаута) — используется при старте. */
export function waitForSnapshot(timeoutMs: number): Promise<boolean> {
  if (mode !== "server" || !token) return Promise.resolve(false);
  void loadSnapshot();
  return new Promise((resolve) => {
    let done = false;
    const finish = (ok: boolean) => { if (done) return; done = true; resolve(ok); };
    snapshotWaiters.push(finish);
    window.setTimeout(() => finish(false), timeoutMs);
  });
}

/** Колбэк для уведомления UI об ошибках отправки (регистр. в db.init). */
let onPushFail: ((msg: string) => void) | null = null;
export function setPushFailHandler(fn: ((msg: string) => void) | null) {
  onPushFail = fn;
}

/* ---------- загрузка вложений на диск сервера (/data/uploads) ----------
 * ЛЮБОЕ вложение (фото/видео/голос/файл любого расширения и ЛЮБОГО размера)
 * отправляется одним запросом и сохраняется отдельным файлом в /data/uploads
 * на постоянном томе. В базе остаётся только ссылка file_ref.
 * Ограничений на размер нет. */
const HEAVY_THRESHOLD = 0; // любое непустое file_data уходит на диск
/* Прокси Amvera отклоняет одиночные запросы больше своего лимита («payload too
   large»), и поднять этот лимит из кода нельзя. Поэтому файл нарезается на куски
   по ~440 КБ — такие запросы гарантированно проходят любой прокси, — а сервер
   собирает их в один файл в /data/uploads. Это внутренняя механика: для
   пользователя ограничений на размер и тип файла нет. */
const CHUNK_B64_CHARS = 600_000; // кратно 4 символам ≈ 439 КБ двоичных данных за запрос

function nlog(...args: unknown[]) { console.info("[net]", ...args); }

/** Чистая base64-часть data-URL. */
function dataUrlB64(fileData: string): string {
  const i = fileData.indexOf(",");
  return i >= 0 ? fileData.slice(i + 1) : fileData;
}
/** ТОЧНЫЙ размер файла в байтах — без разворачивания base64 в память.
 *  ВАЖНО: base64 дополняется паддингом «=»/«==», поэтому «длина/4*3» даёт
 *  завышенное значение для ~2/3 файлов (размер не кратен 3). Вычитаем паддинг —
 *  иначе сервер отклоняет файл проверкой целостности («получен не полностью»). */
function dataUrlByteLength(fileData: string): number {
  const b64 = dataUrlB64(fileData);
  let n = Math.floor(b64.length / 4) * 3;
  if (b64.endsWith("==")) n -= 2;
  else if (b64.endsWith("=")) n -= 1;
  return n;
}
/** Точный размер для уже выделенной base64-строки. */
function b64ExactBytes(b64: string): number {
  let n = Math.floor(b64.length / 4) * 3;
  if (b64.endsWith("==")) n -= 2;
  else if (b64.endsWith("=")) n -= 1;
  return n;
}
/** Сервер без кусковых эндпоинтов загрузки (устаревшая сборка). */
class NoChunkEndpoint extends Error {
  constructor() { super("no-chunk-endpoint"); }
}
/** Декодирует один срез base64 (кратно 4 символам). */
function b64PieceToBytes(piece: string): Uint8Array {
  const bin = atob(piece);
  const arr = new Uint8Array(bin.length);
  for (let k = 0; k < bin.length; k++) arr[k] = bin.charCodeAt(k);
  return arr;
}

/** Отправка одного куска с повторами — прокси изредка рвёт соединения. */
async function postChunk(upId: string, bytes: Uint8Array): Promise<void> {
  let lastErr: unknown = null;
  for (let i = 0; i < 3; i++) {
    try {
      const res = await fetch(apiBase + "/api/upload/chunk", {
        method: "POST",
        headers: {
          Authorization: "Bearer " + (token ?? ""),
          "Content-Type": "application/octet-stream",
          "x-upload-id": upId,
        },
        body: bytes as unknown as BodyInit,
      });
      if (res.ok) return;
      let msg = `HTTP ${res.status}`;
      try { msg = ((await res.json()) as { error?: string }).error ?? msg; } catch { /* без тела */ }
      lastErr = new Error(msg);
    } catch (e) { lastErr = e; }
    await new Promise((r) => window.setTimeout(r, 700 * (i + 1)));
  }
  throw lastErr;
}

/** Загрузка файла кусками → /data/uploads/<id>. Возвращает id файла.
 *  В памяти держится только текущий кусок (~440 КБ), поэтому файлы любого
 *  размера (хоть гигабайты) отправляются без ограничений. */
async function uploadFile(name: string, mime: string, fileData: string): Promise<string> {
  const b64 = dataUrlB64(fileData);
  const size = b64ExactBytes(b64); // точный размер (с учётом паддинга)

  /* init — raw fetch, чтобы отличить 404 (устаревший сервер) от прочих ошибок */
  const initRes = await fetch(apiBase + "/api/upload/init", {
    method: "POST",
    headers: { Authorization: "Bearer " + (token ?? ""), "Content-Type": "application/json" },
    body: JSON.stringify({ name, mime, size }),
  });
  if (initRes.status === 404 || initRes.status === 405) throw new NoChunkEndpoint();
  if (!initRes.ok) {
    let msg = `HTTP ${initRes.status}`;
    try { msg = ((await initRes.json()) as { error?: string }).error ?? msg; } catch { /* без тела */ }
    throw new Error(msg);
  }
  const upId = ((await initRes.json()) as { id: string }).id;

  for (let off = 0; off < b64.length; off += CHUNK_B64_CHARS) {
    await postChunk(upId, b64PieceToBytes(b64.slice(off, off + CHUNK_B64_CHARS)));
  }
  const done = await apiJson<{ id: string }>("/api/upload/finish", {
    method: "POST",
    body: JSON.stringify({ id: upId }),
  });
  return done.id;
}

async function pushHeavy(op: SyncOp, info: MsgInfo | null, fileData: string, field: "row" | "update"): Promise<void> {
  const row = (op.row ?? null) as { file_name?: unknown; file_mime?: unknown } | null;
  const name = field === "update" ? String((op as unknown as { fileName?: unknown }).fileName ?? "file") : String(row?.file_name ?? "file");
  const mime = field === "update" ? String((op as unknown as { fileMime?: unknown }).fileMime ?? "application/octet-stream") : String(row?.file_mime ?? "application/octet-stream");
  nlog("вложение", name, dataUrlByteLength(fileData), "байт");

  let fileId: string;
  try {
    fileId = await uploadFile(name, mime, fileData);
  } catch (e) {
    if (e instanceof NoChunkEndpoint) {
      /* Сервер устарел (нет кусковой загрузки — сборка не прошла, см. ошибку 503).
         Небольшой файл ещё можно отправить инлайн; большой требует пересборки сервера. */
      if (fileData.length <= 900_000) {
        nlog("сервер без кусковой загрузки — отправляю инлайн", name);
        await apiJson("/api/sync", { method: "POST", body: JSON.stringify({ op, info: info ?? null, src: clientId }) });
        return;
      }
      throw new Error(
        "Сервер ещё не обновлён до версии с кусковой загрузкой, поэтому большие файлы не проходят. " +
        "Пересоберите приложение в Amvera (кнопка «Пересобрать»). Если сборка падает с ошибкой 503 — " +
        "это временный сбой реестра, просто повторите сборку через 2–5 минут. " +
        "Проверить версию сервера: откройте /api/debug — должно быть \"uploads\": \"chunked-v1\"."
      );
    }
    throw e;
  }

  /* Файл на сервере — подставляем ссылку вместо данных */
  if (field === "update") {
    (op as unknown as { fileRef: string }).fileRef = fileId;
    (op as unknown as { fileData: null }).fileData = null;
  } else if (op.row) {
    (op.row as { file_ref: string }).file_ref = fileId;
    (op.row as { file_data: null }).file_data = null;
  }

  /* СНАЧАЛА синхронизируем сообщение (оно должно оказаться на сервере),
     и только ПОТОМ выкидываем локальную тяжёлую копию — иначе при сбое
     синхронизации файл «пропадёт» после перезагрузки. */
  await apiJson("/api/sync", { method: "POST", body: JSON.stringify({ op, info: info ?? null, src: clientId }) });

  const msgId = field === "update" ? String((op as unknown as { id?: unknown }).id ?? "") : String(((op.row ?? {}) as { id?: unknown }).id ?? "");
  if (msgId) onHeavyDone?.(msgId, fileId);
  nlog("вложение отправлено", name, "→", fileId);
}

/** Отправить операцию на сервер с повторами. Возвращает true при успехе —
 *  по false клиент помечает сообщение «не отправлено» (значок «!») и даёт повторить. */
export function push(op: SyncOp, info?: MsgInfo | null): Promise<boolean> {
  if (mode !== "server" || !token) return Promise.resolve(true); // локальный режим — всегда «доставлено»
  const row = (op.row ?? null) as { file_data?: unknown } | null;
  const rowData = typeof row?.file_data === "string" ? row.file_data : null;
  const updateData = typeof (op as unknown as { fileData?: unknown }).fileData === "string" ? ((op as unknown as { fileData: string }).fileData) : null;
  const bigData = rowData && rowData.length > HEAVY_THRESHOLD ? rowData : updateData && updateData.length > HEAVY_THRESHOLD ? updateData : null;
  const field: "row" | "update" = rowData ? "row" : "update";

  const attempt = (left: number): Promise<boolean> => {
    const job = bigData
      ? pushHeavy(op, info ?? null, bigData, field)
      : apiJson("/api/sync", { method: "POST", body: JSON.stringify({ op, info: info ?? null, src: clientId }) }).then(() => undefined);
    return job
      .then(() => true)
      .catch((e) => {
        if (left > 0) return new Promise<boolean>((r) => window.setTimeout(() => r(attempt(left - 1)), 1200));
        console.warn("[net] push failed:", e);
        onPushFail?.(e instanceof Error ? e.message : "Не удалось отправить");
        return false;
      });
  };
  return attempt(2);
}

export function fetchMessage(id: string): Promise<Record<string, unknown> | null> {
  if (mode !== "server" || !token) return Promise.resolve(null);
  return apiJson<{ message: Record<string, unknown> }>("/api/message/" + encodeURIComponent(id))
    .then((r) => r.message)
    .catch(() => null);
}

/** URL вложения, хранящегося на сервере (/data/uploads). Токен — в query,
 *  т.к. <img>/<video>/<a download> не могут послать заголовок Authorization.
 *  inline=1 — отдавать без Content-Disposition: attachment (для плееров и картинок). */
export function fileUrl(fileRef: string): string {
  /* Должен работать всегда, даже пока сеть ещё определяется после перезагрузки:
     apiBase берётся из сохранённого, иначе — origin страницы; токен — из localStorage.
     Иначе вложения «исчезают» из чата на время health-пробы. */
  let tok = token;
  if (!tok) { try { tok = localStorage.getItem(TOKEN_KEY) ?? sessionStorage.getItem(TOKEN_KEY); } catch { tok = null; } }
  if (!tok) return "";
  let base = apiBase;
  if (!base) {
    try { base = localStorage.getItem("maxandra.api")?.replace(/\/$/, "") ?? ""; } catch { base = ""; }
  }
  if (!base) { try { base = window.location.origin; } catch { return ""; } }
  return base + "/api/file/" + encodeURIComponent(fileRef) + "?token=" + encodeURIComponent(tok) + "&inline=1";
}

/* ---------- каналы ---------- */
export function apiCheckChannelLink(link: string): Promise<{ free: boolean }> {
  if (mode !== "server" || !token) return Promise.resolve({ free: false });
  return apiJson<{ free: boolean }>("/api/channels/check-link?link=" + encodeURIComponent(link)).catch(() => ({ free: false }));
}
export interface PublicChannel { id: string; title: string; description: string; avatar: string | null; members: number; joined: number | null }
export function apiPublicChannels(): Promise<PublicChannel[]> {
  if (mode !== "server" || !token) return Promise.resolve([]);
  return apiJson<{ channels: PublicChannel[] }>("/api/channels/public").then((r) => r.channels).catch(() => []);
}
export function apiJoinChannel(link: string): Promise<{ chatId: string; title: string } | null> {
  if (mode !== "server" || !token) return Promise.resolve(null);
  return apiJson<{ chatId: string; title: string }>("/api/channels/join", { method: "POST", body: JSON.stringify({ link }) }).catch(() => null);
}
export interface ChannelPreview {
  id: string; title: string; description: string; avatar: string | null;
  privacy: "public" | "private"; type: "channel" | "group"; members: number; joined: number;
  posts: Array<{ id: string; kind: string; text: string; created_at: number }>;
}
export function apiChannelByLink(link: string): Promise<ChannelPreview | null> {
  if (mode !== "server" || !token) return Promise.resolve(null);
  return apiJson<{ channel: ChannelPreview }>("/api/channels/by-link?link=" + encodeURIComponent(link))
    .then((r) => r.channel)
    .catch(() => null);
}

/* ---------- управление сессиями ---------- */
export interface SessionInfo { id: string; device: string; created_at: number; current: boolean }
export function apiSessions(): Promise<SessionInfo[]> {
  if (mode !== "server" || !token) return Promise.resolve([]);
  return apiJson<{ sessions: SessionInfo[] }>("/api/sessions").then((r) => r.sessions).catch(() => []);
}
export function apiRevokeSession(id: string): Promise<boolean> {
  if (mode !== "server" || !token) return Promise.resolve(false);
  return apiJson("/api/session/" + encodeURIComponent(id), { method: "DELETE" }).then(() => true).catch(() => false);
}
export function apiRevokeOthers(): Promise<boolean> {
  if (mode !== "server" || !token) return Promise.resolve(false);
  return apiJson("/api/sessions/revoke-others", { method: "POST" }).then(() => true).catch(() => false);
}
export function apiLogout(): Promise<void> {
  if (mode !== "server" || !token) return Promise.resolve();
  return apiJson("/api/auth/logout", { method: "POST" }).then(() => undefined).catch(() => undefined);
}
/** Стабильный идентификатор устройства (один на браузер/устройство, переживает входы). */
export function getDeviceId(): string {
  try {
    let id = localStorage.getItem("maxandra.device");
    if (!id) {
      id = "dev-" + Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
      localStorage.setItem("maxandra.device", id);
    }
    return id;
  } catch {
    return "dev-" + clientId;
  }
}
export function authRegister(name: string, username: string, password: string): Promise<{ user: Record<string, unknown>; token: string }> {
  return apiJson("/api/auth/register", { method: "POST", body: JSON.stringify({ name, username, password, deviceId: getDeviceId() }) });
}
export function authLogin(username: string, password: string): Promise<{ user: Record<string, unknown>; token: string }> {
  return apiJson("/api/auth/login", { method: "POST", body: JSON.stringify({ username, password, deviceId: getDeviceId() }) });
}
export function authResetPassword(username: string, password: string): Promise<void> {
  return apiJson("/api/auth/reset-password", { method: "POST", body: JSON.stringify({ username, password }) }).then(() => undefined);
}
export function rtPresence(userId: string) { if (mode === "server") wsSend({ t: "presence", userId }); }
export function rtTyping(chatId: string, userId: string, name: string) { if (mode === "server") wsSend({ t: "typing", chatId, userId, name }); }

/* ---------- видеозвонки: WebRTC-сигнализация через WebSocket ---------- */
let callHandler: ((msg: Record<string, unknown>) => void) | null = null;
export function setCallHandler(fn: ((msg: Record<string, unknown>) => void) | null) { callHandler = fn; }
export function rtCall(to: string, data: unknown) {
  if (mode !== "server") {
    console.log(`[call] Local mode: sending to ${to}`);
    // В локальном режиме сигнализация не работает без BroadcastChannel
    // Это будет обрабатываться через calls.ts напрямую
    return;
  }
  const msg = typeof data === "object" && data ? { ...data, to, t: "call" } : { to, t: "call" };
  console.log(`[call] Sending signal to ${to}:`, msg);
  wsSend(msg);
}
