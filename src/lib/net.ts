import { translate as __t } from "./i18n";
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
  deliveries?: Array<Record<string, unknown>>;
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
  storyLikes?: Array<Record<string, unknown>>;
  blocked?: Array<{ user_id: string; blocked_user_id: string; blocked_at: number }>;
  contactNames?: Array<{ user_id: string; name: string }>;
  commentCounts?: Array<{ post_id: string; count: number }>;
  banned?: Array<{ chat_id: string; user_id: string; banned_by?: string | null; banned_at: number; reason?: string }>;
  mutes?: Array<{ chat_id: string; user_id: string; muted_until: number }>;
  ts?: number;
  /** true, если снапшот инкрементальный (только изменения с since_ts) — импорт без wipe */
  incremental?: boolean;
}

/** Вызывается, когда тяжёлое вложение загружено на сервер и получен его file_ref.
 *  db.ts использует это, чтобы выкинуть большой file_data из локальной БД
 *  (иначе localStorage переполняется и файлы «пропадают» после перезагрузки). */
let onHeavyDone: ((msgId: string, fileRef: string) => void) | null = null;
export function setHeavyDoneHandler(h: (msgId: string, fileRef: string) => void) {
  onHeavyDone = h;
}
let onOutboxSent: ((op: SyncOp) => void) | null = null;
export function setOutboxSentHandler(h: ((op: SyncOp) => void) | null) {
  onOutboxSent = h;
}

interface NetHandlers {
  onSnapshot: (s: Snapshot) => void | Promise<void>;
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
let csrfToken: string | null = null;

/* Получает CSRF-токен с сервера (устанавливает cookie + возвращает значение для заголовка).
   Параллельные запросы делят один in-flight запрос: иначе каждый получает СВОЙ токен,
   cookie в браузере остаётся от последнего ответа, и заголовки остальных запросов
   не совпадают с cookie → массовые 403 на фоне «CSRF token mismatch». */
let csrfFetchPromise: Promise<string> | null = null;
async function fetchCsrfToken(): Promise<string> {
  if (csrfFetchPromise) return csrfFetchPromise;
  csrfFetchPromise = (async () => {
    try {
      const res = await fetch(apiBase + "/api/csrf-token", { method: "GET", credentials: "include" });
      if (res.ok) {
        const body = await res.json();
        csrfToken = body.csrfToken || null;
        return csrfToken ?? "";
      }
    } catch { /* игнорируем, попробуем без куки */ }
    csrfToken = null;
    return "";
  })();
  try {
    return (await csrfFetchPromise) ?? "";
  } finally {
    csrfFetchPromise = null;
  }
}
/** CSRF-заголовок для «сырых» fetch вне apiJson (чанки загрузки, call-notify и т.п.):
    сервер требует совпадающие cookie csrf_token + заголовок X-CSRF-Token на все не-GET запросы. */
export async function csrfHeaders(): Promise<Record<string, string>> {
  if (!csrfToken) await fetchCsrfToken();
  return csrfToken ? { "X-CSRF-Token": csrfToken } : {};
}

let clientId = "";
let ws: WebSocket | null = null;
let wsToken: string | null = null;
let wsRetry = 0;
let wsWasOpen = false;
let handlers: NetHandlers | null = null;
let snapshotPromise: Promise<Snapshot | null> | null = null;
let snapshotWaiters: Array<(ok: boolean) => void> = [];

// Server config (fetch from /api/config after connection)
let serverConfig: { typingTtlMs: number; presenceIntervalMs: number; maxUploadSizeBytes: number } | null = null;

export function getTypingTtlMs(): number {
  return serverConfig?.typingTtlMs ?? 3200;
}
export function getMaxUploadSizeBytes(): number {
  return serverConfig?.maxUploadSizeBytes ?? 10 * 1024 * 1024 * 1024;
}

export async function fetchServerConfig(): Promise<void> {
  if (mode !== "server" || !token) return;
  try {
    serverConfig = await apiJson<{ typingTtlMs: number; presenceIntervalMs: number; maxUploadSizeBytes: number }>("/api/config");
  } catch {
    // Use defaults if config fetch fails
    serverConfig = { typingTtlMs: 3200, presenceIntervalMs: 15000, maxUploadSizeBytes: 10 * 1024 * 1024 * 1024 };
  }
}

try {
  clientId = sessionStorage.getItem("maxandra.client") ?? "";
  if (!clientId) { clientId = Math.random().toString(36).slice(2) + Date.now().toString(36); sessionStorage.setItem("maxandra.client", clientId); }
} catch { clientId = "c" + Date.now().toString(36); }

export function getClientId(): string { return clientId; }
export function isServer(): boolean { return mode === "server"; }
export function getToken(): string | null { return token; }
/** Нативная оболочка (Capacitor/Tauri): сессия всегда переживает перезапуск и обновление приложения. */
export function isNativeShell(): boolean {
  try {
    const w = window as unknown as { __TAURI_INTERNALS__?: unknown; __TAURI__?: unknown; Capacitor?: { isNativePlatform?: () => boolean } };
    return "__TAURI_INTERNALS__" in w || "__TAURI__" in w || !!w.Capacitor?.isNativePlatform?.();
  } catch { return false; }
}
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
    const res = await fetch(base + "/api/health", { signal: ctrl.signal, cache: "no-store" });
    window.clearTimeout(t);
    return ((await res.json()) as { ok?: boolean }).ok === true;
  } catch { return false; }
}
/** Проба сервера с учётом «холодного старта» контейнера и медленного VPN-канала. */
async function tryHealth(base: string): Promise<boolean> {
  if (await tryHealthOnce(base, 6000)) return true;
  await new Promise((r) => window.setTimeout(r, 800));
  return tryHealthOnce(base, 10000);
}

/** Колбueb при истечении сессии (401) — сбрасываем токен и уведомляем UI. */
let onSessionExpired: (() => void) | null = null;
export function setSessionExpiredHandler(fn: (() => void) | null) {
  onSessionExpired = fn;
}

async function apiJson<T>(path: string, opts: RequestInit = {}, forbiddenMessage?: string): Promise<T> {
  const headers: Record<string, string> = { "Content-Type": "application/json", ...(opts.headers as Record<string, string>) };
  if (token) headers.Authorization = "Bearer " + token;
  // CSRF token для state-changing запросов (POST, PUT, DELETE, PATCH)
  const method = (opts.method || "GET").toUpperCase();
  if (method !== "GET" && method !== "HEAD" && method !== "OPTIONS") {
    if (!csrfToken) await fetchCsrfToken();
    if (csrfToken) headers["X-CSRF-Token"] = csrfToken;
  }
  const url = apiBase + path;
  const requestOpts: RequestInit = { ...opts, credentials: "include", headers };
  let res: Response;
  try {
    res = await fetch(url, requestOpts);
  } catch (netErr) {
    /* Кратковременный обрыв/VPN-переключение: один быстрый повтор запроса. */
    if (mode !== "server") throw netErr;
    await new Promise((r) => window.setTimeout(r, 650));
    res = await fetch(url, requestOpts);
  }
  const text = await res.text();
  let body: Record<string, unknown> | null = null;
  try { body = text ? JSON.parse(text) : null; } catch { body = null; }
  const errWithStatus = (msg: string, status: number) => {
    const e = new Error(msg) as Error & { status?: number };
    e.status = status;
    return e;
  };
  /* 401 от самих попыток входа (неверный пароль/код 2FA) — это ошибка формы,
     а не истёкшая сессия: не сбрасываем токен и показываем текст сервера. */
  const isAuthAttempt = /^\/api\/auth\/(login|totp\/verify|register|auto-login|verify-email)$/.test(path);
  if (res.status === 401 && !isAuthAttempt) {
    /* Сессия истекла или недействительна — сбрасываем токен */
    setToken(null);
    onSessionExpired?.();
    throw errWithStatus(__t("Сессия истекла. Войдите заново."), 401);
  }
  if (res.status === 401) {
    throw errWithStatus((body as { error?: string } | null)?.error ?? __t("Неверный логин или пароль"), 401);
  }
  const localizeServerError = (raw: string | undefined, fallback: string) => {
    const key = String(raw || "").trim();
    const map: Record<string, string> = {
      blocked: __t("Пользователь ограничил переписку"),
      "not a member": __t("Нет доступа к этому чату"),
    };
    return map[key] ?? (raw || fallback);
  };
  if (res.status === 403) {
    const serverError = (body as { error?: string } | null)?.error ?? "";
    /* CSRF mismatch — пробуем обновить токен и повторить запрос один раз */
    if (serverError.includes("CSRF") && opts.method !== undefined) {
      csrfToken = null;
      await fetchCsrfToken();
      if (csrfToken) {
        const retryHeaders: Record<string, string> = { "Content-Type": "application/json", ...(opts.headers as Record<string, string>) };
        if (token) retryHeaders.Authorization = "Bearer " + token;
        retryHeaders["X-CSRF-Token"] = csrfToken;
        const retryRes = await fetch(apiBase + path, { ...opts, credentials: "include", headers: retryHeaders });
        const retryText = await retryRes.text();
        let retryBody: Record<string, unknown> | null = null;
        try { retryBody = retryText ? JSON.parse(retryText) : null; } catch { retryBody = null; }
        if (retryRes.ok) return retryBody as T;
        throw errWithStatus((retryBody as { error?: string } | null)?.error ?? __t("Ошибка сервера ({0})", { 0: retryRes.status }), retryRes.status);
      }
    }
    /* Для админ-эндпоинтов показываем понятное «нужны права админа», для
       остальных — текст сервера (например, «Email не подтверждён»). */
    throw errWithStatus(localizeServerError(forbiddenMessage ?? serverError, __t("Доступ запрещён: требуются права администратора")), 403);
  }
  if (!res.ok) throw errWithStatus(localizeServerError((body as { error?: string } | null)?.error, __t("Ошибка сервера ({0})", { 0: res.status })), res.status);
  return body as T;
}

/** Admin API helpers — автоматически добавляют авторизацию и ведут на /api/admin/* */
export async function adminGet<T>(path: string): Promise<T> {
  return apiJson<T>(`/api/admin${path}`, { method: "GET" }, __t("Доступ запрещён: требуются права администратора"));
}

export async function adminPost<T>(path: string, body: Record<string, unknown>): Promise<T> {
  return apiJson<T>(`/api/admin${path}`, { method: "POST", body: JSON.stringify(body) }, __t("Доступ запрещён: требуются права администратора"));
}

export async function adminDelete<T>(path: string): Promise<T> {
  return apiJson<T>(`/api/admin${path}`, { method: "DELETE" }, __t("Доступ запрещён: требуются права администратора"));
}

// Mutex для предотвращения одновременных попыток переподключения
let wsConnecting = false;
let wsReconnectTimeout: number | null = null;

async function connectWs() {
  if (mode !== "server" || !token) return;
  if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) return;
  if (wsConnecting) return; // уже пытаемся подключиться

  // Валидация основного токена перед подключением
  try {
    const payload = JSON.parse(atob(token.split(".")[1]));
    if (payload.exp && Date.now() > payload.exp * 1000) {
      console.warn("[net] Token expired, not reconnecting WebSocket");
      setToken(null);
      onSessionExpired?.();
      return;
    }
  } catch {
    // Если не можем распарсить, продолжаем - сервер вернёт 401
  }

  wsConnecting = true;
  try {
    const u = new URL(apiBase);

    /* Получаем короткоживущий WS-токен (5 мин). Основной JWT в query string
       НЕ передаём: сервер принимает в query только ws-токены. Не удалось
       получить ws-токен — откладываем подключение до следующей попытки. */
    let wsTokenValue = "";
    try {
      const wsResp = await apiJson<{ wsToken: string; expiresAt: number }>("/api/auth/ws-token", {
        method: "POST",
      });
      if (wsResp?.wsToken) wsTokenValue = wsResp.wsToken;
    } catch { /* повторим подключение позже */ }
    if (!wsTokenValue) {
      wsConnecting = false;
      if (mode === "server" && token) {
        wsReconnectTimeout = window.setTimeout(connectWs, 2000 + Math.random() * 1000);
      }
      return;
    }

    const wsUrl = (u.protocol === "https:" ? "wss://" : "ws://") + u.host + "/ws?token=" + encodeURIComponent(wsTokenValue);
    ws = new WebSocket(wsUrl);
    wsToken = wsTokenValue;
    ws.onopen = () => {
      const wasOpen = wsWasOpen;
      wsConnecting = false;
      wsRetry = 0;
      wsWasOpen = true;
      flushDelivered();
      // Сначала досылаем outbox (неудавшиеся операции), затем свежий снапшот.
      void flushOutbox().then((sent) => { if (wasOpen || sent) void loadSnapshot(); }).catch(() => { if (wasOpen) void loadSnapshot(); });
    };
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
        for (const h of [...callHandlers]) { try { h(d); } catch (e) { console.error("[call] handler error:", e); } }
        return;
      }
      if (d.t === "live") {
        for (const h of [...liveHandlers]) { try { h(d); } catch (e) { console.error("[live] handler error:", e); } }
        return;
      }
      handlers.onRt(d);
    };
    ws.onclose = (ev) => {
      ws = null;
      wsToken = null;
      wsConnecting = false;
      /* 4003 — сессия отозвана/аккаунт забанен сервером: не переподключаемся,
         сбрасываем токен (раньше клиент бесконечно долбился в сокет). */
      if (ev && ev.code === 4003) {
        wsWasOpen = false;
        setToken(null);
        /* Бан/отзыв сессии сервером: сразу разлогиниваем UI, иначе вкладка
           продолжает слать операции в пустоту и показывает их отправленными. */
        onSessionExpired?.();
        return;
      }
      if (wsReconnectTimeout) {
        clearTimeout(wsReconnectTimeout);
        wsReconnectTimeout = null;
      }
      if (mode === "server" && token) {
        // Jittered exponential backoff: 1000ms * 2^retry + random(0-500)
        const baseDelay = 1000 * Math.pow(2, Math.min(wsRetry, 6));
        const jitter = Math.random() * 500;
        const delay = baseDelay + jitter;
        wsRetry = Math.min(wsRetry + 1, 6);
        wsReconnectTimeout = window.setTimeout(connectWs, delay);
      }
    };
    ws.onerror = () => { try { ws?.close(); } catch { /* игнорируем */ } };
  } catch (e) {
    wsConnecting = false;
    console.warn("[net] WebSocket connection failed:", e);
    if (mode === "server" && token) {
      const baseDelay = 1000 * Math.pow(2, Math.min(wsRetry, 6));
      const jitter = Math.random() * 500;
      const delay = baseDelay + jitter;
      wsRetry = Math.min(wsRetry + 1, 6);
      wsReconnectTimeout = window.setTimeout(connectWs, delay);
    }
  }
}
function wsSend(msg: unknown) {
  try { if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg)); } catch { /* игнорируем */ }
}
/* После возврата сети/экрана/переключения VPN не ждём экспоненциальный backoff (до 64с). */
if (typeof window !== "undefined") {
  const kickReconnect = () => {
    if (mode !== "server" || !token) return;
    wsRetry = 0;
    if (wsReconnectTimeout) { window.clearTimeout(wsReconnectTimeout); wsReconnectTimeout = null; }
    void connectWs();
    void loadSnapshot();
  };
  window.addEventListener("online", kickReconnect);
  window.addEventListener("maxandra:app-state", (ev) => {
    const active = (ev as CustomEvent<{ active?: boolean }>).detail?.active;
    if (active !== false) kickReconnect();
  });
  document.addEventListener("visibilitychange", () => { if (!document.hidden) kickReconnect(); });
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
        if (token) { void loadSnapshot(); void connectWs(); }
        // Fetch server config (typing TTL, etc.)
        void fetchServerConfig();
        return true;
      }
    }
    mode = "local";
    handlers.onModeChange(false);
    /* Сервер мог лечь на время старта/деплоя: периодически перепробиваем health,
       и когда сервер вернулся — перезагружаемся в серверный режим (локальные
       сообщения этого окна при этом не уйдут на сервер — честный компромисс
       против «вечно локального» приложения после краткого сбоя). */
    let reprobes = 0;
    const iv = window.setInterval(async () => {
      reprobes++;
      try {
        if (await tryHealth(candidateBases()[0])) {
          window.clearInterval(iv);
          window.location.reload();
          return;
        }
      } catch { /* ещё недоступен */ }
      if (reprobes > 240) window.clearInterval(iv);
    }, 15000);
    return false;
  })();
}

/* Разрешено ли хранить долгоживущий JWT в localStorage (переживает закрытие браузера).
   Выставляется из логина/регистрации по чекбоксу «Запомнить меня». При remember=false
   токен лежит только в sessionStorage — кража при XSS ограничена этой вкладкой/сессией. */
let persistTokenLocal = true;
export function setTokenPersistLocal(v: boolean): void {
  persistTokenLocal = v;
  if (!v) {
    try { localStorage.removeItem(TOKEN_KEY); } catch { /* noop */ }
  }
}

export function setToken(t: string | null) {
  if (token !== t) fileTokenCache.clear();
  token = t;
  /* Дублируем токен в sessionStorage: fileUrl читает его для <img>/<video>/скачивания,
     и так вложения остаются видимыми сразу после перезагрузки страницы. */
  try {
    if (t) {
      if (persistTokenLocal) localStorage.setItem(TOKEN_KEY, t);
      else localStorage.removeItem(TOKEN_KEY);
      sessionStorage.setItem(TOKEN_KEY, t);
    }
    else { localStorage.removeItem(TOKEN_KEY); sessionStorage.removeItem(TOKEN_KEY); }
  } catch { /* игнорируем */ }
  /* Новый вход — это не «переподключение»: снапшот уже грузится ниже. */
  if (!t) {
    wsWasOpen = false;
    pendingDelivered = new Set();
    /* Закрываем сокет: иначе после выхода сервер продолжает считать нас онлайн
       (сокет жив), а клиент — получать realtime-операции старого аккаунта. */
    try { ws?.close(); } catch { /* игнорируем */ }
    ws = null;
    wsToken = null;
  }
  /* Смена аккаунта в этой же вкладке: сокет всё ещё привязан к прежнему токену.
     Закрываем его, иначе connectWs увидит живой сокет и не переподключится —
     realtime (typing, presence, доставка) продолжит идти от имени старого
     пользователя, и сервер будет отбрасывать события. */
  if (t && ws && wsToken && wsToken !== t) {
    try { ws.close(); } catch { /* игнорируем */ }
    ws = null;
    wsToken = null;
    wsWasOpen = false;
  }
  if (t && mode === "server") { void loadSnapshot(); void connectWs(); }
}

/* Всегда полный снапшот: инкрементальный (?since_ts) не передаёт удаления
   (msg/chat/friend/pin/…), правки и снятие меток, поэтому после реконнекта
   клиент мог видеть устаревшие/удалённые данные. Полный снапшот ограничен
   сервером (последние 500 сообщений на чат, gzip) и корректен на краевых случаях. */
let lastSnapshotTs = 0;
let lastSnapshotToken = "";

export async function loadSnapshot(): Promise<Snapshot | null> {
  if (mode !== "server" || !token) return null;
  if (lastSnapshotToken !== token) { lastSnapshotToken = token; lastSnapshotTs = 0; }
  const since = 0;
  if (!snapshotPromise) {
    const url = "/api/snapshot";
    snapshotPromise = apiJson<Snapshot>(url)
      .then(async (s) => {
        lastSnapshotTs = Number((s as { ts?: number }).ts) || Date.now();
        await handlers?.onSnapshot(s);
        resolveWaiters(true); return s;
      })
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
 * Любое вложение (фото/видео/голос/файл любого расширения) отправляется кусками
 * и сохраняется отдельным файлом в /data/uploads на постоянном томе. В базе
 * остаётся только ссылка file_ref. Ограничение размера: 10 ГБ. */
const HEAVY_THRESHOLD = 0; // любое непустое file_data уходит на диск
/* Прокси отклоняет большие одиночные запросы, поэтому файл нарезается на куски
   (~440 КБ). Для base64-данных это кратно 4 символам, для Blob — байты. */
const CHUNK_B64_CHARS = 600_000; // ≈ 439 КБ двоичных данных
const CHUNK_BYTES = 450 * 1024;  // для прямой загрузки File/Blob

function nlog(...args: unknown[]) { console.info("[net]", ...args); }

/** Чистая base64-часть data-URL. */
function dataUrlB64(fileData: string): string {
  const i = fileData.indexOf(",");
  return i >= 0 ? fileData.slice(i + 1) : fileData;
}
/** ТОЧНЫЙ размер файла в байтах — без разворачивания base64 в память. */
function dataUrlByteLength(fileData: string): number {
  const b64 = dataUrlB64(fileData);
  let n = Math.floor(b64.length / 4) * 3;
  if (b64.endsWith("==")) n -= 2;
  else if (b64.endsWith("=")) n -= 1;
  return n;
}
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
function b64PieceToBytes(piece: string): Uint8Array {
  const bin = atob(piece);
  const arr = new Uint8Array(bin.length);
  for (let k = 0; k < bin.length; k++) arr[k] = bin.charCodeAt(k);
  return arr;
}

async function postChunk(upId: string, bytes: Uint8Array): Promise<void> {
  let lastErr: unknown = null;
  for (let i = 0; i < 3; i++) {
    try {
      const res = await fetch(apiBase + "/api/upload/chunk", {
        method: "POST",
        credentials: "include",
        headers: {
          Authorization: "Bearer " + (token ?? ""),
          "Content-Type": "application/octet-stream",
          "x-upload-id": upId,
          ...(await csrfHeaders()),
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

async function initUpload(name: string, mime: string, size: number): Promise<string> {
  const initRes = await fetch(apiBase + "/api/upload/init", {
    method: "POST",
    credentials: "include",
    headers: { Authorization: "Bearer " + (token ?? ""), "Content-Type": "application/json", ...(await csrfHeaders()) },
    body: JSON.stringify({ name, mime, size }),
  });
  if (initRes.status === 404 || initRes.status === 405) throw new NoChunkEndpoint();
  if (!initRes.ok) {
    let msg = `HTTP ${initRes.status}`;
    try { msg = ((await initRes.json()) as { error?: string }).error ?? msg; } catch { /* без тела */ }
    throw new Error(msg);
  }
  return ((await initRes.json()) as { id: string }).id;
}

/** Одиночная загрузка файла (dataURL) кусками — тот же пайплайн, что у вложений
 *  сообщений (pushHeavy). Экспортирована для миниатюр фото: thumb грузится
 *  отдельным файлом, в сообщение пишется только его id. */
export async function uploadFile(name: string, mime: string, fileData: string, onProgress?: (frac: number) => void): Promise<string> {
  const b64 = dataUrlB64(fileData);
  const size = b64ExactBytes(b64);
  const upId = await initUpload(name, mime, size);
  try {
    for (let off = 0; off < b64.length; off += CHUNK_B64_CHARS) {
      await postChunk(upId, b64PieceToBytes(b64.slice(off, off + CHUNK_B64_CHARS)));
      onProgress?.(Math.min(1, (off + CHUNK_B64_CHARS) / Math.max(1, b64.length)));
    }
    const done = await apiJson<{ id: string }>("/api/upload/finish", {
      method: "POST",
      body: JSON.stringify({ id: upId }),
    });
    return done.id;
  } catch (e) {
    // Cleanup partial upload on failure
    await cleanupUpload(upId).catch(() => {});
    throw e;
  }
}

/** Загрузка File/Blob кусками без чтения всего файла в память. */
async function uploadBlob(name: string, mime: string, blob: Blob, size: number, onProgress?: (frac: number) => void): Promise<string> {
  const upId = await initUpload(name, mime, size);
  try {
    for (let off = 0; off < size; off += CHUNK_BYTES) {
      const slice = blob.slice(off, Math.min(off + CHUNK_BYTES, size));
      const bytes = new Uint8Array(await slice.arrayBuffer());
      await postChunk(upId, bytes);
      onProgress?.(Math.min(1, (off + CHUNK_BYTES) / Math.max(1, size)));
    }
    const done = await apiJson<{ id: string }>("/api/upload/finish", {
      method: "POST",
      body: JSON.stringify({ id: upId }),
    });
    return done.id;
  } catch (e) {
    // Cleanup partial upload on failure
    await cleanupUpload(upId).catch(() => {});
    throw e;
  }
}

async function cleanupUpload(upId: string): Promise<void> {
  try {
    await fetch(apiBase + "/api/upload/cleanup", {
      method: "POST",
      credentials: "include",
      headers: {
        Authorization: "Bearer " + (token ?? ""),
        "Content-Type": "application/json",
        ...(await csrfHeaders()),
      },
      body: JSON.stringify({ id: upId }),
    });
  } catch { /* ignore cleanup errors */ }
}

type HeavyData = { kind: "b64"; data: string } | { kind: "blob"; blob: Blob; size: number };

async function pushHeavy(op: SyncOp, info: MsgInfo | null, data: HeavyData, field: "row" | "update", onProgress?: (frac: number) => void): Promise<void> {
  const row = (op.row ?? null) as { file_name?: unknown; file_mime?: unknown } | null;
  const name = field === "update" ? String((op as unknown as { fileName?: unknown }).fileName ?? "file") : String(row?.file_name ?? "file");
  const mime = field === "update" ? String((op as unknown as { fileMime?: unknown }).fileMime ?? "application/octet-stream") : String(row?.file_mime ?? "application/octet-stream");
  const sz = data.kind === "b64" ? dataUrlByteLength(data.data) : data.size;
  nlog(__t("вложение"), name, sz, __t("байт"));

  // Retry entire upload up to 3 times with exponential backoff
  let fileId: string;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      fileId = data.kind === "blob"
        ? await uploadBlob(name, mime, data.blob, data.size, onProgress)
        : await uploadFile(name, mime, data.data, onProgress);
      break; // success
    } catch (e) {
      if (attempt === 2) throw e; // last attempt failed
      nlog(__t("вложение загрузка не удалась (попытка {0}/3), повтор через {1}мс", { 0: attempt + 1, 1: 1000 * Math.pow(2, attempt) }), name);
      await new Promise((r) => window.setTimeout(r, 1000 * Math.pow(2, attempt)));
    }
  }

  // fileId is guaranteed to be assigned here (loop throws on failure)
  const finalFileId = fileId!;

  if (field === "update") {
    (op as unknown as { fileRef: string }).fileRef = finalFileId;
    (op as unknown as { fileData: null }).fileData = null;
  } else if (op.row) {
    (op.row as { file_ref: string }).file_ref = finalFileId;
    (op.row as { file_data: null }).file_data = null;
  }

  await apiJson("/api/sync", { method: "POST", body: JSON.stringify({ op, info: info ?? null, src: clientId }) });

  const msgId = field === "update" ? String((op as unknown as { id?: unknown }).id ?? "") : String(((op.row ?? {}) as { id?: unknown }).id ?? "");
  /* file_ref уже ушёл в самом op (row/fileRef): отдельный msg.update не нужен
     и раньше ошибочно помечал вложения как «изменено». */
  if (msgId) onHeavyDone?.(msgId, finalFileId);
  nlog(__t("вложение отправлено"), name, "→", finalFileId);
}

/* ---------- persistent outbox ----------
 * Операции, не дошедшие до сервера за ретраи push(), раньше терялись навсегда:
 * локальный эффект применялся, а при следующем снапшоте серверное состояние
 * молча откатывало удаление/реакцию/голос. Теперь неудавшиеся (лёгкие,
 * сериализуемые) операции копятся в localStorage и уходят при реконнекте. */
const OUTBOX_KEY = "maxandra.outbox.v1";
/* outbox привязан к аккаунту (uid из JWT sub): операции офлайн-пользователя A
   не должны отправляться от имени B после смены аккаунта на том же устройстве. */
function tokenUidOf(t: string | null): string {
  if (!t) return "";
  try {
    const parts = t.split(".");
    if (parts.length !== 3) return "";
    let b64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    while (b64.length % 4) b64 += "=";
    const p = JSON.parse(atob(b64)) as { sub?: unknown };
    return typeof p.sub === "string" ? p.sub : "";
  } catch { return ""; }
}
interface OutboxEntry { op: SyncOp; info: MsgInfo | null; ts: number; uid?: string }
function outboxLoad(): OutboxEntry[] {
  try { const raw = localStorage.getItem(OUTBOX_KEY); const arr = raw ? (JSON.parse(raw) as OutboxEntry[]) : []; return Array.isArray(arr) ? arr : []; }
  catch { return []; }
}
function outboxSave(list: OutboxEntry[]): void {
  try { localStorage.setItem(OUTBOX_KEY, JSON.stringify(list.slice(-300))); } catch { /* переполнение — очередь не критична */ }
}
function outboxKey(op: SyncOp): string {
  try { return `${op.kind}:${JSON.stringify(op)}`; } catch { return `${op.kind}:${Date.now()}`; }
}
function outboxEnqueue(op: SyncOp, info: MsgInfo | null): void {
  try {
    const payload = JSON.stringify({ op, info });
    if (payload.length > 1500000) return; /* тяжёлые тела в очередь не кладём (retry через «!») */
    const uid = tokenUidOf(token);
    if (!uid) return;
    const list = outboxLoad();
    const key = outboxKey(op);
    const filtered = list.filter((e) => outboxKey(e.op) !== key);
    filtered.push({ op, info, ts: Date.now(), uid });
    outboxSave(filtered);
  } catch { /* noop */ }
}
let outboxFlushing = false;
async function flushOutbox(): Promise<boolean> {
  if (outboxFlushing || mode !== "server" || !token) return false;
  outboxFlushing = true;
  let sentAny = false;
  try {
    const me = tokenUidOf(token);
    const flushStarted = Date.now();
    const list = outboxLoad();
    const mine = list.filter((e) => e.uid === me);
    if (!mine.length) return false;
    const origKeys = new Set(mine.map((e) => outboxKey(e.op)));
    const failed: OutboxEntry[] = [];
    for (const e of mine) {
      try {
        await apiJson("/api/sync", { method: "POST", body: JSON.stringify({ op: e.op, info: e.info ?? null, src: clientId }) });
        sentAny = true;
        try { onOutboxSent?.(e.op); } catch { /* noop */ }
      } catch (err) {
        const status = (err as { status?: number }).status;
        /* Постоянные 4xx (кроме 401/429) не ретраим вечно. */
        if (status && status >= 400 && status < 500 && status !== 401 && status !== 429) continue;
        failed.push(e);
      }
    }
    /* Перечитываем актуальный список: новые операции, добавленные во время flush, не теряем. */
    const latest = outboxLoad();
    const preserved = latest.filter((e) => {
      if (!e.uid) return false;
      if (e.uid !== me) return true;
      return e.ts >= flushStarted || !origKeys.has(outboxKey(e.op));
    });
    const preservedKeys = new Set(preserved.map((e) => outboxKey(e.op)));
    for (const f of failed) {
      const k = outboxKey(f.op);
      if (!preservedKeys.has(k)) { preserved.push(f); preservedKeys.add(k); }
    }
    outboxSave(preserved);
  } finally { outboxFlushing = false; }
  return sentAny;
}

/** Отправить операцию на сервер с повторами. Возвращает true при успехе. */
export function push(op: SyncOp, info?: MsgInfo | null, file?: { blob: Blob; size: number } | null, onProgress?: (frac: number) => void): Promise<boolean> {
  if (mode !== "server") return Promise.resolve(true);
  /* В серверном режиме без токена отправка невозможна — нельзя притворяться,
     что сообщение ушло (иначе после бана/выхода остаются «отправленные» пузыри). */
  if (!token) return Promise.resolve(false);
  const row = (op.row ?? null) as { file_data?: unknown } | null;
  const rowData = typeof row?.file_data === "string" ? row.file_data : null;
  const updateData = typeof (op as unknown as { fileData?: unknown }).fileData === "string" ? ((op as unknown as { fileData: string }).fileData) : null;
  const b64Data = rowData ?? updateData;
  const b64Field: "row" | "update" = rowData ? "row" : "update";
  const heavy: HeavyData | null = file && file.size >= 0
    ? { kind: "blob", blob: file.blob, size: file.size }
    : b64Data && b64Data.length > HEAVY_THRESHOLD ? { kind: "b64", data: b64Data } : null;
  const field: "row" | "update" = heavy?.kind === "blob" ? (op.kind === "msg.update" ? "update" : "row") : b64Field;

  const attempt = (left: number): Promise<boolean> => {
    const job = heavy
      ? pushHeavy(op, info ?? null, heavy, field, onProgress)
      : apiJson("/api/sync", { method: "POST", body: JSON.stringify({ op, info: info ?? null, src: clientId }) }).then(() => undefined);
    return job
      .then(() => true)
      .catch((e) => {
        const st = (e as { status?: number }).status;
        const permanent = !!st && st >= 400 && st < 500 && st !== 401 && st !== 429;
        /* Постоянные 4xx (кроме 401/429) не ретраим: незачем ждать 3 попытки. */
        if (left > 0 && !permanent) return new Promise<boolean>((r) => window.setTimeout(() => r(attempt(left - 1)), 1200));
        console.warn("[net] push failed:", e);
        /* Не потеряем операцию: в persistent outbox (лёгкие ops), уйдёт при реконнекте.
           Постоянные 4xx-отказы сервера (кроме 401/429) в очередь не кладём. */
        if (!heavy && !permanent) outboxEnqueue(op, info ?? null);
        onPushFail?.(e instanceof Error ? e.message : __t("Не удалось отправить"));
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
/** Как fetchMessage, но различает «сообщение не найдено» (404) и временный сбой сети. */
export function fetchMessageResult(id: string): Promise<{ row: Record<string, unknown> | null; notFound: boolean }> {
  if (mode !== "server" || !token) return Promise.resolve({ row: null, notFound: false });
  return apiJson<{ message: Record<string, unknown> }>("/api/message/" + encodeURIComponent(id))
    .then((r) => ({ row: r.message ?? null, notFound: false }))
    .catch((e) => ({ row: null, notFound: (e as { status?: number })?.status === 404 }));
}

/** URL вложения, хранящегося на сервере (/data/uploads). 
 *  Использует короткоживущий file access token (15 мин) вместо основного JWT,
 *  чтобы не утекали основные токены доступа в URL файлов.
 *  inline=1 — отдавать без Content-Disposition: attachment (для плееров и картинок). */
const fileTokenCache = new Map<string, { token: string; expires: number }>();

async function getFileToken(fileRef: string): Promise<string | null> {
  if (mode !== "server" || !token) return null;
  const cached = fileTokenCache.get(fileRef);
  const now = Date.now();
  if (cached && cached.expires > now) return cached.token;
  try {
    const res = await apiJson<{ token: string; expiresIn: number }>("/api/file-token?fileRef=" + encodeURIComponent(fileRef));
    if (res.token) {
      const expires = now + res.expiresIn * 1000;
      fileTokenCache.set(fileRef, { token: res.token, expires });
      // Чистим устаревшие записи
      if (fileTokenCache.size > 500) {
        for (const [key, val] of fileTokenCache.entries()) {
          if (val.expires <= now) fileTokenCache.delete(key);
        }
      }


      return res.token;
    }
  } catch (e) {
    console.warn("[net] getFileToken failed:", e);
  }
  return null;
}

export async function fileUrl(fileRef: string): Promise<string> {
  /* Должен работать всегда, даже пока сеть ещё определяется после перезагрузки:
     apiBase берётся из сохранённого, иначе — origin страницы. */
  let base = apiBase;
  if (!base) {
    try { base = localStorage.getItem("maxandra.api")?.replace(/\/$/, "") ?? ""; } catch { base = ""; }
  }
  if (!base) { try { base = window.location.origin; } catch { return ""; } }

  // Только file access token. Без кэша возвращаем "" (отрендеряется placeholder,
  // а после загрузки токена через async fileUrl компонент перерисуется на真实 URL).
  const fileToken = await getFileToken(fileRef);
  if (!fileToken) return "";
  return base + "/api/file/" + encodeURIComponent(fileRef) + "?file_token=" + encodeURIComponent(fileToken) + "&inline=1";
}

/** Синхронная версия для немедленного рендера.
 *  Только кэшированный file access token — основной JWT в URL файлов не светится.
 *  При пустом кэше возвращает "" (placeholder до асинхронной загрузки токена). */
export function fileUrlSync(fileRef: string): string {
  const cached = fileTokenCache.get(fileRef);
  if (!cached || cached.expires <= Date.now()) return "";
  let base = apiBase;
  if (!base) {
    try { base = localStorage.getItem("maxandra.api")?.replace(/\/$/, "") ?? ""; } catch { base = ""; }
  }
  if (!base) { try { base = window.location.origin; } catch { return ""; } }
  return base + "/api/file/" + encodeURIComponent(fileRef) + "?file_token=" + encodeURIComponent(cached.token) + "&inline=1";
}

/* ---------- поиск людей ---------- */
/** Профили вне моих чатов не попадают в снапшот, поэтому ищем их на сервере. */
export function apiSearchChatMessages(chatId: string, q: string): Promise<Array<Record<string, unknown>>> {
  if (mode !== "server" || !token) return Promise.resolve([]);
  return apiJson<{ messages: Array<Record<string, unknown>> }>(`/api/chats/${encodeURIComponent(chatId)}/messages/search?q=${encodeURIComponent(q)}`)
    .then((r) => r.messages || []).catch(() => []);
}
export function apiSearchMessages(q: string): Promise<Array<Record<string, unknown>>> {
  if (mode !== "server" || !token) return Promise.resolve([]);
  return apiJson<{ messages: Array<Record<string, unknown>> }>(`/api/messages/search?q=${encodeURIComponent(q)}`)
    .then((r) => r.messages || []).catch(() => []);
}
export function apiChatExport(chatId: string): Promise<{ messages: Array<Record<string, unknown>>; truncated?: boolean }> {
  if (mode !== "server" || !token) return Promise.resolve({ messages: [] });
  return apiJson<{ messages: Array<Record<string, unknown>>; truncated?: boolean }>(`/api/chats/${encodeURIComponent(chatId)}/messages/export`);
}
/** Реальный размер серверного вложения (для старых сообщений без extra.size). */
export function apiFileSize(fileRef: string): Promise<number> {
  if (mode !== "server" || !token || !fileRef) return Promise.resolve(0);
  return apiJson<{ size?: number }>(`/api/file-info/${encodeURIComponent(fileRef)}`)
    .then((r) => Number(r.size) || 0).catch(() => 0);
}

export interface ChatHistoryResponse {
  messages: Array<Record<string, unknown>>;
  reactions: Array<Record<string, unknown>>;
  votes: Array<Record<string, unknown>>;
  reads: Array<Record<string, unknown>>;
  hasMore: boolean;
}
export function apiChatMessages(chatId: string, beforeTs?: number, beforeId?: string, limit = 100): Promise<ChatHistoryResponse> {
  if (mode !== "server" || !token) return Promise.resolve({ messages: [], reactions: [], votes: [], reads: [], hasMore: false });
  const params = new URLSearchParams({ limit: String(limit) });
  if (beforeTs && beforeTs > 0) params.set("before_ts", String(beforeTs));
  if (beforeId) params.set("before_id", beforeId);
  return apiJson<ChatHistoryResponse>(`/api/chats/${encodeURIComponent(chatId)}/messages?${params.toString()}`);
}

export function apiSearchUsers(q: string): Promise<Array<Record<string, unknown>>> {
  if (mode !== "server" || !token) return Promise.resolve([]);
  return apiJson<unknown>("/api/users/search?q=" + encodeURIComponent(q))
    /* сервер исторически отдаёт массив, новая версия — { users } */
    .then((r) => (Array.isArray(r) ? r : (r as { users?: Array<Record<string, unknown>> })?.users ?? []))
    .catch(() => []);
}

/** Пользователи из моей телефонной книги (номера привязаны к аккаунтам MAXandra).
 *  При ошибке сети/авторизации возвращаем null — вызывающий код не должен стирать
 *  уже показанный список контактов. */
export function apiContactSuggestions(): Promise<Array<Record<string, unknown>> | null> {
  if (mode !== "server" || !token) return Promise.resolve(null);
  return apiJson<{ users?: Array<Record<string, unknown>> }>("/api/contacts/suggestions")
    .then((r) => r.users ?? [])
    .catch(() => null);
}

/* ---------- каналы ---------- */
export function apiCheckChannelLink(link: string): Promise<{ free: boolean }> {
  if (mode !== "server" || !token) return Promise.resolve({ free: false });
  return apiJson<{ free: boolean }>("/api/channels/check-link?link=" + encodeURIComponent(link)).catch(() => ({ free: false }));
}
export interface PublicChannel { id: string; title: string; description: string; avatar: string | null; invite_link: string | null; members: number; joined: number | null }
export function apiPublicChannels(q = ""): Promise<PublicChannel[]> {
  if (mode !== "server" || !token) return Promise.resolve([]);
  const qs = q.trim() ? "?q=" + encodeURIComponent(q.trim()) : "";
  return apiJson<{ channels: PublicChannel[] }>("/api/channels/public" + qs).then((r) => r.channels).catch(() => []);
}
export interface PublicGroup { id: string; title: string; description: string; avatar: string | null; invite_link: string | null; members: number; joined: number | null }
export function apiPublicGroups(q = ""): Promise<PublicGroup[]> {
  if (mode !== "server" || !token) return Promise.resolve([]);
  const qs = q.trim() ? "?q=" + encodeURIComponent(q.trim()) : "";
  return apiJson<{ groups: PublicGroup[] }>("/api/groups/public" + qs).then((r) => r.groups).catch(() => []);
}
export function apiJoinChannel(link: string): Promise<{ chatId: string; title: string } | null> {
  if (mode !== "server" || !token) return Promise.resolve(null);
  return apiJson<{ chatId: string; title: string }>("/api/channels/join", { method: "POST", body: JSON.stringify({ link }) }).catch(() => null);
}

/* ---------- жалобы пользователей ---------- */
export interface ReportPayload {
  target_type: "user" | "chat" | "message";
  target_id: string;
  reason: string;
  details?: string;
  chat_id?: string;
  message_id?: string;
}
export function apiReport(payload: ReportPayload): Promise<{ success: boolean; id?: string }> {
  if (mode !== "server" || !token) {
    return Promise.reject(new Error(__t("Жалобы доступны только при подключении к серверу")));
  }
  return apiJson<{ success: boolean; id?: string }>("/api/reports", {
    method: "POST",
    body: JSON.stringify(payload),
  });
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
export interface SessionInfo { id: string; device: string; platform?: string | null; app?: string; created_at: number; current: boolean }

/** Платформа клиента для точного отображения устройства в сессиях:
    нативные приложения (Tauri/Capacitor) присылают свою платформу при входе,
    сервер хранит её в сессии и показывает «Windows · приложение» и т.п. */
export function getDevicePlatform(): string {
  try {
    const w = window as unknown as Record<string, unknown>;
    const cap = w.Capacitor as { getPlatform?: () => string } | undefined;
    const p = cap?.getPlatform?.();
    if (p === "android") return "capacitor-android";
    if (p === "ios") return "capacitor-ios";
    if ("__TAURI_INTERNALS__" in w || "__TAURI__" in w) {
      const ua = navigator.userAgent || "";
      if (/Windows/i.test(ua)) return "tauri-windows";
      if (/Macintosh|Mac OS X/i.test(ua)) return "tauri-macos";
      if (/Linux/i.test(ua)) return "tauri-linux";
      return "tauri";
    }
  } catch { /* обычный браузер */ }
  return "web";
}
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
export function authRegister(name: string, username: string, password: string, email?: string, termsAccepted?: boolean, privacyAccepted?: boolean, phone?: string): Promise<{ user: Record<string, unknown>; token: string }> {
  return apiJson("/api/auth/register", { method: "POST", body: JSON.stringify({ name, username, password, email, phone, deviceId: getDeviceId(), platform: getDevicePlatform(), termsAccepted, privacyAccepted }) });
}
export function authLogin(username: string, password: string): Promise<{ user: Record<string, unknown>; token: string; totp_required?: boolean; totp_token?: string }> {
  return apiJson("/api/auth/login", { method: "POST", body: JSON.stringify({ username, password, deviceId: getDeviceId(), platform: getDevicePlatform() }) });
}
/* Получить профиль текущего пользователя по токену (для восстановления сессии после перезагрузки).
   С retry и валидацией токена перед запросом. */
export async function authMe(maxRetries = 3): Promise<Record<string, unknown>> {
  // Валидация токена перед запросом
  const tok = token ?? localStorage.getItem(TOKEN_KEY) ?? sessionStorage.getItem(TOKEN_KEY);
  if (!tok) throw new Error("No auth token");
  
  // Проверка expiry (JWT exp claim)
  try {
    const payload = JSON.parse(atob(tok.split(".")[1]));
    if (payload.exp && Date.now() > payload.exp * 1000) {
      throw new Error("Token expired");
    }
  } catch {
    // Если не можем распарсить, продолжаем - сервер вернёт 401
  }

  let lastErr: Error | null = null;
  for (let attempt = 0; attempt < maxRetries; attempt++) {
    try {
      return await apiJson("/api/auth/me", { method: "GET" });
    } catch (e) {
      lastErr = e instanceof Error ? e : new Error(String(e));
      // Не ретраим на 401/403 - токен невалиден
      if (lastErr.message.includes("401") || lastErr.message.includes("403")) {
        throw lastErr;
      }
      if (attempt < maxRetries - 1) {
        const delay = 1000 * Math.pow(2, attempt) + Math.random() * 500; // exponential backoff + jitter
        console.warn(`[net] authMe failed (attempt ${attempt + 1}/${maxRetries}), retrying in ${Math.round(delay)}ms:`, lastErr.message);
        await new Promise((r) => window.setTimeout(r, delay));
      }
    }
  }
  throw lastErr || new Error("authMe failed after retries");
}
/* Запрос ссылки на сброс пароля по email (SMTP). Сервер шлёт письмо со сбросным токеном. */
export function authForgotPassword(username: string): Promise<void> {
  return apiJson("/api/auth/forgot-password", { method: "POST", body: JSON.stringify({ username }) }).then(() => undefined);
}
/* Сброс пароля по сбросному токену из письма (SMTP). */
export function authResetPasswordToken(token: string, newPassword: string): Promise<void> {
  return apiJson("/api/auth/reset-password", { method: "POST", body: JSON.stringify({ token, newPassword }) }).then(() => undefined);
}
/* Запрос повторной отправки письма с подтверждением email. */
export function authRequestVerification(username: string): Promise<void> {
  return apiJson("/api/auth/request-verification", { method: "POST", body: JSON.stringify({ username }) }).then(() => undefined);
}
/* Подтверждение email по ссылке из письма (страница /verify-email).
   Сервер сразу возвращает сессию и одноразовый код для deep link в приложение. */
export interface VerifyEmailResult {
  ok: boolean; code?: string; error?: string;
  token?: string; user?: Record<string, unknown>; deepLinkCode?: string; totpRequired?: boolean;
}
export function authVerifyEmail(token: string): Promise<VerifyEmailResult> {
  return apiJson<{ ok: boolean; token?: string; user?: Record<string, unknown>; deepLinkCode?: string; totp_required?: boolean }>("/api/auth/verify-email", {
    method: "POST",
    body: JSON.stringify({ token, deviceId: getDeviceId(), platform: getDevicePlatform() }),
  })
    .then((r) => ({ ok: true, token: r.token, user: r.user, deepLinkCode: r.deepLinkCode, totpRequired: r.totp_required }))
    .catch((e: unknown) => {
      const msg = e instanceof Error ? e.message : "invalid";
      const code = (e as { code?: string; status?: number })?.code;
      return { ok: false, code: code || (msg.includes(__t("истекла")) ? "expired" : "invalid"), error: msg };
    });
}
export function authAutoLogin(code: string): Promise<{ user: Record<string, unknown>; token: string }> {
  return apiJson<{ user: Record<string, unknown>; token: string }>("/api/auth/auto-login", {
    method: "POST",
    body: JSON.stringify({ code, deviceId: getDeviceId(), platform: getDevicePlatform() }),
  });
}

/* ---------- Номер телефона на аккаунте (только для поиска контактов) ----------
 * SMS-подтверждение убрано: номер записывается как есть (phone_verified не
 * выставляется), вход по телефону не даёт. Пустой телефон — снять номер. */
export function setPhoneNumber(phone: string): Promise<{ ok: boolean; phone: string | null; user?: Record<string, unknown> }> {
  return apiJson("/api/auth/phone/set", { method: "POST", body: JSON.stringify({ phone }) });
}

/* ---------- GIF-поиск (онлайн-библиотека Tenor) ---------- */
export interface GifResult { id: string; title: string; url: string; preview: string; width: number; height: number }
export function apiSearchGifs(q: string): Promise<{ gifs: GifResult[] }> {
  if (mode !== "server" || !token) return Promise.resolve({ gifs: [] });
  return apiJson<{ gifs: GifResult[] }>(`/api/gifs/search?q=${encodeURIComponent(q || "")}`).catch(() => ({ gifs: [] }));
}
/** Последний релиз native-приложения с сервера (публичный кэш GitHub Releases). */
export async function apiAppLatestRelease(): Promise<Record<string, unknown> | null> {
  try {
    const base = apiBase || (typeof window !== "undefined" ? window.location.origin : "");
    if (!base) return null;
    const res = await fetch(base.replace(/\/$/, "") + "/api/app/latest-release");
    if (!res.ok) return null;
    const j = await res.json() as { release?: Record<string, unknown> | null };
    return j && j.release ? j.release : null;
  } catch { return null; }
}

/* ---------- уведомления (Notification Center) ---------- */
export interface Notification {
  id: string;
  type: string;
  title: string;
  body: string | null;
  payload: string | null;
  read: number;
  created_at: number;
}
export interface NotificationsResponse {
  notifications: Notification[];
  unreadCount: number;
}

export interface UserAvatarsResponse { current: string | null; visibility: "all" | "main"; avatars: Array<{ id: string; avatar: string; created_at: number }> }
export function apiUserAvatars(userId: string): Promise<UserAvatarsResponse> {
  if (mode !== "server" || !token) return Promise.resolve({ current: null, visibility: "all", avatars: [] });
  return apiJson<UserAvatarsResponse>(`/api/users/${encodeURIComponent(userId)}/avatars`).catch(() => ({ current: null, visibility: "all", avatars: [] }));
}
export interface PinnedChannelInfo { id: string; title: string; description: string; avatar: string | null; slug: string | null; privacy: string; members: number }
export function apiUserPinnedChannel(userId: string): Promise<{ pinnedChannel: PinnedChannelInfo | null; visibility: string }> {
  if (mode !== "server" || !token) return Promise.resolve({ pinnedChannel: null, visibility: "all" });
  return apiJson<{ pinnedChannel: PinnedChannelInfo | null; visibility: string }>(`/api/users/${encodeURIComponent(userId)}/pinned-channel`).catch(() => ({ pinnedChannel: null, visibility: "all" }));
}
export function apiNotifications(limit = 50, offset = 0, unreadOnly = false): Promise<NotificationsResponse> {
  if (mode !== "server" || !token) return Promise.resolve({ notifications: [], unreadCount: 0 });
  return apiJson<NotificationsResponse>(`/api/notifications?limit=${limit}&offset=${offset}&unreadOnly=${unreadOnly}`);
}

export function apiNotificationRead(ids: string[]): Promise<boolean> {
  if (mode !== "server" || !token) return Promise.resolve(false);
  return apiJson("/api/notifications/read", { method: "POST", body: JSON.stringify({ ids }) })
    .then(() => true)
    .catch(() => false);
}

export function apiNotificationReadChat(chatId: string): Promise<boolean> {
  if (mode !== "server" || !token) return Promise.resolve(false);
  return apiJson("/api/notifications/read", { method: "POST", body: JSON.stringify({ chatId }) })
    .then(() => true)
    .catch(() => false);
}
export function apiNotificationReadAll(): Promise<boolean> {
  if (mode !== "server" || !token) return Promise.resolve(false);
  return apiJson("/api/notifications/read-all", { method: "POST" })
    .then(() => true)
    .catch(() => false);
}

export function apiNotificationDelete(id: string): Promise<boolean> {
  if (mode !== "server" || !token) return Promise.resolve(false);
  return apiJson("/api/notifications/" + encodeURIComponent(id), { method: "DELETE" })
    .then(() => true)
    .catch(() => false);
}

export function apiSupportSend(message: string): Promise<{ id: string; created_at: number } | null> {
  if (mode !== "server" || !token) return Promise.resolve(null);
  return apiJson<{ id: string; created_at: number }>("/api/support/message", {
    method: "POST",
    body: JSON.stringify({ message }),
  }).catch(() => null);
}

/** Получить историю сообщений поддержки пользователя. */
export function apiSupportList(): Promise<{ messages: Array<{ id: string; message: string; created_at: number; sender_id: string }> } | null> {
  if (mode !== "server" || !token) return Promise.resolve(null);
  return apiJson<{ messages: Array<{ id: string; message: string; created_at: number; sender_id: string }> }>("/api/support/messages").catch(() => null);
}

export function apiNotificationsClear(): Promise<boolean> {
  if (mode !== "server" || !token) return Promise.resolve(false);
  return apiJson("/api/notifications", { method: "DELETE" })
    .then(() => true)
    .catch(() => false);
}

/* ================= TOTP (2FA) ================= */
/* Настроить 2FA (сгенерировать секрет + QR-код). Требует аутентификации. */
export function authTOTPSetup(password?: string): Promise<{ secret: string; qrUrl: string }> {
  return apiJson("/api/auth/totp/setup", { method: "POST", body: JSON.stringify(password ? { password } : {}) });
}
/* Включить/перевыпустить 2FA после проверки пароля и кода. */
export function authTOTPEnable(secret: string, code: string, password: string): Promise<void> {
  return apiJson("/api/auth/totp/enable", { method: "POST", body: JSON.stringify({ secret, code, password }) }).then(() => undefined);
}
/* Выключить 2FA. Требует аутентификации. */
export function authTOTPDisable(password: string): Promise<void> {
  return apiJson("/api/auth/totp/disable", { method: "POST", body: JSON.stringify({ password }) }).then(() => undefined);
}
/* Статус 2FA. Требует аутентификации. */
export function authTOTPStatus(): Promise<{ enabled: boolean }> {
  return apiJson("/api/auth/totp/status");
}
/* Подтвердить TOTP код и получить токен (для 2FA). */
export function authVerifyTOTP(userId: string, code: string, totpToken?: string): Promise<{ user: Record<string, unknown>; token: string }> {
  return apiJson("/api/auth/totp/verify", { method: "POST", body: JSON.stringify({ userId, code, totpToken, deviceId: getDeviceId(), platform: getDevicePlatform() }) });
}
/* Безвозвратное удаление своего аккаунта (подтверждение паролем). */
export function apiDeleteAccount(password: string): Promise<{ ok: boolean }> {
  return apiJson("/api/auth/delete-account", { method: "POST", body: JSON.stringify({ password }) });
}
/** Открыт ли WebSocket реалтайма (нужен как fallback-проверка для foreground-пушей). */
export function isRealtimeOpen(): boolean {
  try { return !!ws && ws.readyState === WebSocket.OPEN; } catch { return false; }
}

export function rtPresence(userId: string) { if (mode === "server") wsSend({ t: "presence", userId }); }
export function rtTyping(chatId: string, userId: string, name: string) { if (mode === "server") wsSend({ t: "typing", chatId, userId, name }); }

/* Подтверждения доставки копятся, пока сокет закрыт, и уходят сразу после
   подключения. Так «доставлено» не теряется при переподключении. */
let pendingDelivered = new Set<string>();
function flushDelivered() {
  if (!ws || ws.readyState !== WebSocket.OPEN || !pendingDelivered.size) return;
  const ids = [...pendingDelivered];
  pendingDelivered = new Set();
  for (let i = 0; i < ids.length; i += 500) wsSend({ t: "delivered", ids: ids.slice(i, i + 500) });
}
/** Подтверждение доставки: получатель сообщает серверу, какие сообщения дошли. */
export function rtDelivered(ids: string[]): boolean {
  if (mode !== "server" || !token || !ids.length) return false;
  ids.forEach((id) => pendingDelivered.add(id));
  flushDelivered();
  return true;
}

/* ---------- видеозвонки: WebRTC-сигнализация через WebSocket ---------- */
const callHandlers = new Set<(msg: Record<string, unknown>) => void>();
export function setCallHandler(fn: ((msg: Record<string, unknown>) => void) | null) { callHandlers.clear(); if (fn) callHandlers.add(fn); }
/** Несколько обработчиков сигнализации (1:1 звонки и групповые звонки независимы). */
export function addCallHandler(fn: (msg: Record<string, unknown>) => void): () => void {
  callHandlers.add(fn);
  return () => { callHandlers.delete(fn); };
}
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

/* ---------- прямые трансляции: WebRTC-сигнализация и события через WebSocket ---------- */
const liveHandlers = new Set<(msg: Record<string, unknown>) => void>();
export function addLiveHandler(fn: (msg: Record<string, unknown>) => void): () => void {
  liveHandlers.add(fn);
  return () => { liveHandlers.delete(fn); };
}
export function rtLive(msg: Record<string, unknown>) {
  if (mode !== "server") return;
  wsSend({ ...msg, t: "live" });
}

/* ---------- комментарии, статистика, трансляции ---------- */
export interface ChatStats {
  type: string; title: string; created_at: number; members: number; joined7d: number; joined30d: number;
  posts: number; comments: number; reactions: number; stories: number; liveNow: number; livesTotal: number; banned: number; muted: number;
}
export function apiChatStats(chatId: string): Promise<ChatStats> {
  return apiJson<{ stats: ChatStats }>("/api/chats/" + encodeURIComponent(chatId) + "/stats").then((r) => r.stats);
}
export interface CommentsResponse {
  postId: string;
  comments: Array<Record<string, unknown>>;
  reactions: Array<Record<string, unknown>>;
  votes: Array<Record<string, unknown>>;
  reads: Array<Record<string, unknown>>;
  hasMore: boolean;
}
export function apiMessageComments(postId: string, limit = 200): Promise<CommentsResponse> {
  return apiJson<CommentsResponse>("/api/message/" + encodeURIComponent(postId) + "/comments?limit=" + limit);
}
export interface LiveInfo {
  id: string; chat_id: string; host_id: string; title: string; status: string; started_at: number; ended_at: number; peak_viewers: number;
  host_name?: string; host_avatar?: string | null;
}
export interface LiveComment { id: string; live_id: string; user_id: string; text: string; created_at: number; name?: string; avatar?: string | null }
export function apiGetLive(chatId: string): Promise<{ live: LiveInfo | null; comments: LiveComment[]; viewers: number }> {
  return apiJson("/api/chats/" + encodeURIComponent(chatId) + "/live");
}
export function apiStartLive(chatId: string, title: string): Promise<{ live: LiveInfo }> {
  return apiJson("/api/chats/" + encodeURIComponent(chatId) + "/live/start", { method: "POST", body: JSON.stringify({ title }) });
}
export function apiEndLive(liveId: string): Promise<{ ok: boolean }> {
  return apiJson("/api/live/" + encodeURIComponent(liveId) + "/end", { method: "POST", body: JSON.stringify({}) });
}
export function apiLiveJoin(liveId: string, leave = false): Promise<{ ok: boolean; viewers: number }> {
  return apiJson("/api/live/" + encodeURIComponent(liveId) + "/join", { method: "POST", body: JSON.stringify({ leave }) });
}
export function apiLiveComment(liveId: string, text: string): Promise<{ comment: LiveComment }> {
  return apiJson("/api/live/" + encodeURIComponent(liveId) + "/comment", { method: "POST", body: JSON.stringify({ text }) });
}
export function apiLiveReact(liveId: string, emoji: string): Promise<{ ok: boolean }> {
  return apiJson("/api/live/" + encodeURIComponent(liveId) + "/react", { method: "POST", body: JSON.stringify({ emoji }) });
}

/* ================= ПАПКИ ЧАТОВ ================= */
export function apiChatFolders(): Promise<Record<string, unknown>> {
  return apiJson("/api/chat-folders");
}
export function apiCreateChatFolder(body: Record<string, unknown>): Promise<Record<string, unknown>> {
  return apiJson("/api/chat-folders", { method: "POST", body: JSON.stringify(body) });
}
export function apiDeleteChatFolder(id: string): Promise<Record<string, unknown>> {
  return apiJson(`/api/chat-folders/${encodeURIComponent(id)}`, { method: "DELETE" });
}
export function apiAddChatToFolder(folderId: string, chatId: string): Promise<Record<string, unknown>> {
  return apiJson(`/api/chat-folders/${encodeURIComponent(folderId)}/chats/${encodeURIComponent(chatId)}`, { method: "POST" });
}
export function apiRemoveChatFromFolder(folderId: string, chatId: string): Promise<Record<string, unknown>> {
  return apiJson(`/api/chat-folders/${encodeURIComponent(folderId)}/chats/${encodeURIComponent(chatId)}`, { method: "DELETE" });
}

/* ================= ЗАБЛОКИРОВАННЫЕ ПОЛЬЗОВАТЕЛИ ================= */
export function apiBlockedUsers(): Promise<Record<string, unknown>> {
  return apiJson("/api/blocked-users");
}
export function apiBlockUser(userId: string): Promise<Record<string, unknown>> {
  return apiJson(`/api/blocked-users/${encodeURIComponent(userId)}`, { method: "POST" });
}
export function apiUnblockUser(userId: string): Promise<Record<string, unknown>> {
  return apiJson(`/api/blocked-users/${encodeURIComponent(userId)}`, { method: "DELETE" });
}

/* ================= ПРЕВЬЮ ССЫЛОК ================= */
/* ================= Любимая музыка в профиле ================= */
export interface MusicTrack { id: string; fileRef: string; title: string; artist: string; pinned: boolean; createdAt: number; position: number }
function mapMusicTrack(r: Record<string, unknown>): MusicTrack | null {
  const id = String(r.id || "");
  const fileRef = String(r.fileRef ?? r.file_ref ?? "");
  if (!id || !fileRef) return null;
  return {
    id, fileRef,
    title: String(r.title || __t("Трек")),
    artist: String(r.artist || ""),
    pinned: Number(r.pinned) === 1 || r.pinned === true,
    createdAt: Number(r.createdAt ?? r.created_at) || 0,
    position: Number(r.position) || 0,
  };
}
export function apiUserMusic(userId: string): Promise<MusicTrack[]> {
  if (mode !== "server" || !token) return Promise.resolve([]);
  return apiJson<{ tracks?: Array<Record<string, unknown>> }>("/api/users/" + encodeURIComponent(userId) + "/music")
    .then((r) => (r.tracks || []).map(mapMusicTrack).filter((x): x is MusicTrack => !!x));
}
export function apiAddMusic(fileRef: string, title: string, artist: string, opts?: { pin?: boolean }): Promise<MusicTrack> {
  return apiJson<{ track: Record<string, unknown> }>("/api/music", { method: "POST", body: JSON.stringify({ fileRef, title, artist, pin: !!opts?.pin }) })
    .then((r) => {
      const t = mapMusicTrack(r.track || {});
      if (!t) throw new Error(__t("Некорректный ответ сервера"));
      return t;
    });
}
export function apiAddMusicFromUserTrack(sourceTrackId: string, opts?: { pin?: boolean; title?: string; artist?: string }): Promise<MusicTrack> {
  return apiJson<{ track: Record<string, unknown> }>("/api/music", { method: "POST", body: JSON.stringify({ fromUserTrackId: sourceTrackId, ...opts }) })
    .then((r) => {
      const t = mapMusicTrack(r.track || {});
      if (!t) throw new Error(__t("Некорректный ответ сервера"));
      return t;
    });
}
export function apiReorderMusic(ids: string[]): Promise<MusicTrack[]> {
  return apiJson<{ tracks?: Array<Record<string, unknown>> }>("/api/music/reorder", { method: "POST", body: JSON.stringify({ ids }) })
    .then((r) => (r.tracks || []).map(mapMusicTrack).filter((x): x is MusicTrack => !!x));
}
export interface ProfileStoryItem { id: string; user_id: string; data: string; caption: string | null; created_at: number; duration_h: number; privacy: "all" | "friends" | "private"; saved: boolean }
export function apiProfileStories(userId: string): Promise<ProfileStoryItem[]> {
  if (mode !== "server" || !token) return Promise.resolve([]);
  return apiJson<{ stories?: Array<Record<string, unknown>> }>("/api/users/" + encodeURIComponent(userId) + "/profile-stories")
    .then((r) => (r.stories || []).map((s) => ({
      id: String(s.id || ""),
      user_id: String(s.user_id || ""),
      data: String(s.data || ""),
      caption: s.caption == null ? null : String(s.caption),
      created_at: Number(s.created_at) || 0,
      duration_h: Number(s.duration_h) || 24,
      privacy: (s.privacy === "friends" || s.privacy === "private" ? s.privacy : "all") as ProfileStoryItem["privacy"],
      saved: s.saved === true || Number(s.saved) === 1,
    })).filter((s) => !!s.id))
    .catch(() => []);
}
export function apiPinMusic(id: string): Promise<boolean> {
  return apiJson<{ pinned?: boolean }>("/api/music/" + encodeURIComponent(id) + "/pin", { method: "POST", body: "{}" })
    .then((r) => !!r.pinned);
}
export function apiDeleteMusic(id: string): Promise<void> {
  return apiJson("/api/music/" + encodeURIComponent(id), { method: "DELETE" }).then(() => undefined);
}

export function apiLinkPreview(url: string): Promise<Record<string, unknown>> {
  return apiJson("/api/link-preview", { method: "POST", body: JSON.stringify({ url }) });
}
