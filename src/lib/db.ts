/**
 * Слой данных MAXandra.
 * Настоящая SQLite (sql.js — официальный SQLite в WASM).
 * Режимы: облачный (сервер — авторитетная копия, снапшот + WebSocket) и
 * автономный (localStorage + BroadcastChannel между окнами).
 */
import initSqlJs from "sql.js";
import type { Database, SqlValue } from "sql.js";
import wasmUrl from "sql.js/dist/sql-wasm.wasm?url";
import { b64decode, b64encode, uid, sanitizeDisplayName } from "./utils";
import { onlyVisibleReads, groupAllRead } from "./realtime";
import { hashPassword, randomSaltHex } from "./crypto";
import * as net from "./net";

const DB_KEY = "maxandra.db.v1";
const SETTINGS_CACHE = "maxandra.settings.cache";

/* ======================= ТИПЫ ======================= */
export interface UserRow {
  id: string; name: string; username: string; avatar: string | null;
  status: string; created_at: number; last_seen: number;
  /** Согласие с Пользовательским соглашением */
  terms_accepted: number;
  /** Согласие с Политикой конфиденциальности */
  privacy_accepted: number;
  /** Версия принятых документов */
  legal_version: string;
  /** Timestamp принятия */
  legal_accepted_at: number;
  /** Администратор */
  is_admin: number;
}
export type ThemeId = "midnight" | "light" | "emerald" | "sunset" | "amethyst" | "auto";
export interface Prefs {
  themeMode: ThemeId;
  wallpaper: "none" | "w1" | "w2" | "w3" | "w4";
  enterSend: boolean;
  bgMotion: "off" | "calm" | "lively";
  vibration: boolean;
  hideLastSeen: boolean;
  readReceipts: boolean;
  notifPreview: boolean;
  fontScale: number;
  reducedMotion: boolean;
}
export const DEFAULT_PREFS: Prefs = {
  themeMode: "midnight", wallpaper: "none", enterSend: true,
  bgMotion: "lively", vibration: true, hideLastSeen: false, readReceipts: true, notifPreview: true,
  fontScale: 1,
  reducedMotion: false,
};
export interface SettingsRow {
  theme: ThemeId; sound: boolean; notifications: boolean; glass: number; calls_seen: number; prefs: Prefs;
}
export interface MessageRow {
  id: string; chat_id: string; sender_id: string;
  kind: "text" | "image" | "file" | "voice" | "video" | "poll" | "audio";
  text: string; file_name: string | null; file_mime: string | null; file_data: string | null;
  /** Ссылка на вложение, хранящееся файлом на сервере (/data/uploads). Приоритетнее file_data. */
  file_ref: string | null;
  created_at: number; reply_to: string | null; edited: number; forwarded_from: string | null; extra: string | null;
}
export interface ReactionRow { message_id: string; user_id: string; emoji: string; created_at: number }
export interface VoteRow { message_id: string; user_id: string; option_id: string; created_at: number }
export interface PinnedMessageRow { id: string; chat_id: string; message_id: string; pinned_by: string; pinned_at: number }
export interface ChatListItem {
  id: string; type: "direct" | "group" | "channel"; title: string; avatar: string | null; created_at: number;
  last: MessageRow | null; unread: number; other: UserRow | null;
  /** Последнее сообщение — моё: прочитано/доставлено хотя бы одним собеседником. */
  lastRead: boolean; lastDelivered: boolean;
  pinned: boolean; draft: string; archived: boolean; muted: boolean;
}
export interface ChatMeta {
  id: string; type: "direct" | "group" | "channel"; title: string; avatar: string | null;
  description: string; privacy: "public" | "private"; inviteLink: string | null;
  myRole: "owner" | "admin" | "member" | null;
  other: UserRow | null; members: Array<UserRow & { role: string }>;
}
export interface StoryRow {
  id: string; user_id: string; data: string; caption: string | null;
  created_at: number; duration_h: number; privacy: "all" | "friends" | "private"; saved: boolean;
}
export interface StoryViewRow { story_id: string; user_id: string; viewed_at: number }
export interface FriendRow { user_id: string; friend_id: string; created_at: number }
export interface NotificationRow {
  id: string; user_id: string; type: string; title: string; body: string | null;
  payload: string | null; read: number; created_at: number;
}
export interface MsgInfo { chatId: string; senderId: string; senderName: string; preview: string; kind?: string }

/* ======================= ЯДРО ======================= */
let SQL: Awaited<ReturnType<typeof initSqlJs>> | null = null;
let db: Database | null = null;
let version = 0;
let serverMode = false;
const listeners = new Set<() => void>();
let channel: BroadcastChannel | null = null;
let currentUser: string | null = null;

function emit() { version++; listeners.forEach((fn) => fn()); }
export function subscribe(fn: () => void): () => void { listeners.add(fn); return () => listeners.delete(fn); }
export function getVersion(): number { return version; }
export function isServer(): boolean { return serverMode; }
export function setCurrentUser(id: string | null) { currentUser = id; }
export function getCurrentUser(): string | null { return currentUser; }

function persist() {
  if (!db) return;
  try { localStorage.setItem(DB_KEY, b64encode(db.export())); } catch { /* переполнение */ }
}

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY, name TEXT NOT NULL, username TEXT NOT NULL UNIQUE,
    pass_hash TEXT NOT NULL, salt TEXT NOT NULL, avatar TEXT, status TEXT DEFAULT '', created_at INTEGER NOT NULL, last_seen INTEGER DEFAULT 0,
    terms_accepted INTEGER DEFAULT 0, privacy_accepted INTEGER DEFAULT 0, legal_version TEXT DEFAULT '', legal_accepted_at INTEGER DEFAULT 0,
    is_admin INTEGER DEFAULT 0);
  CREATE TABLE IF NOT EXISTS chats(id TEXT PRIMARY KEY, type TEXT NOT NULL CHECK(type IN ('direct','group','channel')),
    title TEXT, avatar TEXT, description TEXT DEFAULT '', privacy TEXT DEFAULT 'public', invite_link TEXT,
    created_by TEXT, created_at INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS chat_members(chat_id TEXT NOT NULL, user_id TEXT NOT NULL, role TEXT DEFAULT 'member',
    joined_at INTEGER NOT NULL, PRIMARY KEY(chat_id, user_id));
  CREATE TABLE IF NOT EXISTS messages(id TEXT PRIMARY KEY, chat_id TEXT NOT NULL, sender_id TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'text', text TEXT, file_name TEXT, file_mime TEXT, file_data TEXT, file_ref TEXT, created_at INTEGER NOT NULL,
    reply_to TEXT, edited INTEGER DEFAULT 0, forwarded_from TEXT, extra TEXT);
  CREATE TABLE IF NOT EXISTS message_reads(message_id TEXT NOT NULL, user_id TEXT NOT NULL, read_at INTEGER NOT NULL, PRIMARY KEY(message_id, user_id));
  CREATE TABLE IF NOT EXISTS message_deliveries(message_id TEXT NOT NULL, user_id TEXT NOT NULL, delivered_at INTEGER NOT NULL, PRIMARY KEY(message_id, user_id));
  CREATE TABLE IF NOT EXISTS reactions(message_id TEXT NOT NULL, user_id TEXT NOT NULL, emoji TEXT NOT NULL, created_at INTEGER NOT NULL, PRIMARY KEY(message_id, user_id));
  CREATE TABLE IF NOT EXISTS settings(user_id TEXT PRIMARY KEY, theme TEXT DEFAULT 'midnight', sound INTEGER DEFAULT 1,
    notifications INTEGER DEFAULT 1, glass INTEGER DEFAULT 1, calls_seen INTEGER DEFAULT 0, prefs TEXT DEFAULT '{}');
  CREATE TABLE IF NOT EXISTS pinned_chats(user_id TEXT NOT NULL, chat_id TEXT NOT NULL, pinned_at INTEGER NOT NULL, PRIMARY KEY(user_id, chat_id));
  CREATE TABLE IF NOT EXISTS drafts(user_id TEXT NOT NULL, chat_id TEXT NOT NULL, text TEXT, updated_at INTEGER NOT NULL, PRIMARY KEY(user_id, chat_id));
  CREATE TABLE IF NOT EXISTS poll_votes(message_id TEXT NOT NULL, user_id TEXT NOT NULL, option_id TEXT NOT NULL, created_at INTEGER NOT NULL, PRIMARY KEY(message_id, user_id));
  CREATE TABLE IF NOT EXISTS pinned_messages(id TEXT PRIMARY KEY, chat_id TEXT NOT NULL, message_id TEXT NOT NULL, pinned_by TEXT, pinned_at INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS archived_chats(user_id TEXT NOT NULL, chat_id TEXT NOT NULL, archived_at INTEGER NOT NULL, PRIMARY KEY(user_id, chat_id));
  CREATE TABLE IF NOT EXISTS muted_chats(user_id TEXT NOT NULL, chat_id TEXT NOT NULL, PRIMARY KEY(user_id, chat_id));
  CREATE TABLE IF NOT EXISTS friends(user_id TEXT NOT NULL, friend_id TEXT NOT NULL, created_at INTEGER NOT NULL, PRIMARY KEY(user_id, friend_id));
  CREATE TABLE IF NOT EXISTS stories(id TEXT PRIMARY KEY, user_id TEXT NOT NULL, data TEXT NOT NULL, caption TEXT,
    created_at INTEGER NOT NULL, duration_h INTEGER DEFAULT 24, privacy TEXT DEFAULT 'all', saved INTEGER DEFAULT 0);
  CREATE TABLE IF NOT EXISTS story_views(story_id TEXT NOT NULL, user_id TEXT NOT NULL, viewed_at INTEGER NOT NULL, PRIMARY KEY(story_id, user_id));
  CREATE TABLE IF NOT EXISTS notifications(id TEXT PRIMARY KEY, user_id TEXT NOT NULL, type TEXT NOT NULL,
    title TEXT NOT NULL, body TEXT, payload TEXT, read INTEGER DEFAULT 0, created_at INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS files(id TEXT PRIMARY KEY, name TEXT, mime TEXT, size INTEGER DEFAULT 0,
    created_at INTEGER NOT NULL, owner_id TEXT);
  CREATE INDEX IF NOT EXISTS idx_messages_chat ON messages(chat_id, created_at);
  CREATE INDEX IF NOT EXISTS idx_members_user ON chat_members(user_id);
  CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, created_at);
  CREATE INDEX IF NOT EXISTS idx_notifications_unread ON notifications(user_id, read, created_at);
  CREATE INDEX IF NOT EXISTS idx_files_owner ON files(owner_id);
`;

function schema(d: Database) {
  d.run(SCHEMA);
  for (const sql of [
    "ALTER TABLE messages ADD COLUMN reply_to TEXT",
    "ALTER TABLE messages ADD COLUMN edited INTEGER DEFAULT 0",
    "ALTER TABLE messages ADD COLUMN forwarded_from TEXT",
    "ALTER TABLE messages ADD COLUMN extra TEXT",
    "ALTER TABLE settings ADD COLUMN prefs TEXT DEFAULT '{}'",
    "ALTER TABLE stories ADD COLUMN saved INTEGER DEFAULT 0",
    "ALTER TABLE chats ADD COLUMN description TEXT DEFAULT ''",
    "ALTER TABLE chats ADD COLUMN privacy TEXT DEFAULT 'public'",
    "ALTER TABLE chats ADD COLUMN invite_link TEXT",
  ]) {
    try { d.run(sql); } catch { /* колонка уже есть */ }
  }
}

function openLocal(): Database {
  if (!SQL) throw new Error("SQLite ещё не инициализирован");
  const saved = localStorage.getItem(DB_KEY);
  if (saved) {
    try { return new SQL.Database(b64decode(saved)); } catch { /* пересоздаём */ }
  }
  const fresh = new SQL.Database();
  schema(fresh);
  return fresh;
}

export interface RtHandlers {
  onInfo?: (info: MsgInfo) => void;
  onPresence?: (online: string[], lastSeen: Record<string, number>) => void;
  onRt?: (msg: Record<string, unknown>) => void;
  onPushFail?: (msg: string) => void;
}
export async function initDatabase(rt?: RtHandlers): Promise<void> {
  if (db) return;
  net.setPushFailHandler((m) => rt?.onPushFail?.(m));
  /* Когда тяжёлое вложение загружено на сервер — выкидываем большой file_data из
     локальной БД и оставляем file_ref. Иначе localStorage переполняется, и файлы
     «пропадают» после перезагрузки страницы. */
  net.setHeavyDoneHandler((msgId, ref) => {
    if (!db) return;
    try {
      db.run("UPDATE messages SET file_ref=?, file_data=NULL WHERE id=?", [ref, msgId]);
      persist();
      emit();
    } catch { /* игнорируем */ }
  });
  const server = await net.init({
    onSnapshot: (s) => { importSnapshot(s); },
    onOp: (op) => { applyRemoteOp(op); },
    onInfo: (info) => rt?.onInfo?.(info),
    onPresence: (online, ls) => rt?.onPresence?.(online, ls),
    onRt: (msg) => rt?.onRt?.(msg),
    onRefetch: (msgId) => { void refetchMessage(msgId); },
    onModeChange: (isSrv) => { serverMode = isSrv; },
  });
  SQL = await initSqlJs({ locateFile: () => wasmUrl });
  if (server) {
    serverMode = true;
    db = new SQL.Database();
    schema(db);
    if (net.getToken()) await net.waitForSnapshot(8000);
  } else {
    db = openLocal();
    /* Догоняем схему для уже сохранённой локальной базы: иначе новые таблицы
       (например, message_deliveries) появлялись бы только у новых установок. */
    schema(db);
    persist();
    
    // Cross-tab sync: BroadcastChannel with localStorage fallback
    // BroadcastChannel works in most modern browsers but not Safari < 15.4, Firefox private mode
    // Fallback: custom event system using localStorage + same-tab event dispatch
    if (typeof BroadcastChannel !== "undefined") {
      channel = new BroadcastChannel("maxandra-db");
      channel.onmessage = (ev: MessageEvent) => {
        const d = ev.data as { src?: string } | null;
        if (d && d.src !== net.getClientId()) reloadRemote();
      };
    } else {
      // Fallback: use localStorage + custom events for same-tab + cross-tab
      const LOCAL_STORAGE_EVENT = "maxandra-db-change";
      
      // Listen for storage events from OTHER tabs
      window.addEventListener("storage", (e) => {
        if (e.key === DB_KEY) reloadRemote();
      });
      
      // Listen for custom events from SAME tab (when we trigger persist)
      window.addEventListener(LOCAL_STORAGE_EVENT, () => reloadRemote());
      
      // Override persist to also dispatch custom event
      const originalPersist = persist;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (window as any).__maxandraPersist = () => {
        originalPersist();
        // Dispatch custom event for same-tab listeners
        window.dispatchEvent(new Event(LOCAL_STORAGE_EVENT));
      };
    }
  }
  startScheduledPoller();
  emit();
}

export function reloadRemote(): void {
  if (!SQL || serverMode) return;
  try {
    const fresh = openLocal();
    db?.close();
    db = fresh;
    emit();
  } catch { /* игнорируем */ }
}

export function mutate<T>(fn: (d: Database) => T, info?: MsgInfo): T {
  if (!db) throw new Error("База данных недоступна");
  if (!serverMode) reloadRemote();
  const res = fn(db);
  if (!serverMode) {
    // Use new persist mechanism that works with BroadcastChannel fallback
    if (typeof BroadcastChannel !== "undefined" && channel) {
      persist();
      try { channel.postMessage({ t: "db", src: net.getClientId() }); } catch { /* игнорируем */ }
    } else {
      // Fallback: use custom event system
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (window as any).__maxandraPersist?.();
    }
  }
  emit();
  return res;
}

/** Подтянуть свежий снапшот с сервера (после входа/восстановления сессии). */
export async function resyncNow(): Promise<void> {
  if (!serverMode) return;
  await net.loadSnapshot();
}

async function refetchMessage(msgId: string): Promise<void> {
  const row = await net.fetchMessage(msgId);
  if (!row || !db) return;
  try {
    applyOpLocal({ kind: "msg.upsert", row } as unknown as SyncOpLike, db);
    emit();
  } catch (e) { console.warn("[db] refetch failed:", e); }
}

/* ======================= ЗАПРОСЫ ======================= */
function all<T>(sql: string, params: SqlValue[] = []): T[] {
  if (!db) return [];
  const stmt = db.prepare(sql);
  stmt.bind(params);
  const rows: T[] = [];
  while (stmt.step()) rows.push(stmt.getAsObject() as unknown as T);
  stmt.free();
  return rows;
}
function get<T>(sql: string, params: SqlValue[] = []): T | null {
  const rows = all<T>(sql, params);
  return rows[0] ?? null;
}

type RawUser = UserRow & { avatar: unknown; status: unknown; last_seen: unknown };
function toUser(r: RawUser): UserRow {
  return { ...r, avatar: typeof r.avatar === "string" ? r.avatar : null, status: typeof r.status === "string" ? r.status : "", last_seen: Number(r.last_seen) || 0 };
}
function normMsg(m: Record<string, unknown>): MessageRow {
  return {
    id: String(m.id), chat_id: String(m.chat_id), sender_id: String(m.sender_id),
    kind: (m.kind as MessageRow["kind"]) ?? "text",
    text: m.text == null ? "" : String(m.text),
    file_name: m.file_name == null ? null : String(m.file_name),
    file_mime: m.file_mime == null ? null : String(m.file_mime),
    file_data: m.file_data == null ? null : String(m.file_data),
    file_ref: m.file_ref == null ? null : String(m.file_ref),
    created_at: Number(m.created_at) || 0,
    reply_to: m.reply_to == null ? null : String(m.reply_to),
    edited: Number(m.edited) || 0,
    forwarded_from: m.forwarded_from == null ? null : String(m.forwarded_from),
    extra: m.extra == null ? null : String(m.extra),
  };
}

/** URL вложения для <img>/<video>/<audio>/<a download>:
 *  file_ref (файл на сервере) имеет приоритет, иначе инлайн-data (локальный режим).
 *  Синхронная версия использует основной JWT для немедленного рендера. */
export function attachmentUrl(m: { file_ref?: string | null; file_data?: string | null }): string | null {
  if (m.file_ref) {
    const u = net.fileUrlSync(m.file_ref);
    if (u) return u;
  }
  return m.file_data ?? null;
}

/** Асинхронная версия: получает короткоживущий file access token (15 мин) вместо JWT. */
export async function getAttachmentUrl(m: { file_ref?: string | null; file_data?: string | null }): Promise<string | null> {
  if (m.file_ref) {
    const u = await net.fileUrl(m.file_ref);
    if (u) return u;
  }
  return m.file_data ?? null;
}

/* ---------- пользователи ---------- */
export async function registerUser(name: string, username: string, password: string, email?: string, termsAccepted?: boolean, privacyAccepted?: boolean): Promise<UserRow> {
  const n = sanitizeDisplayName(name);
  const u = username.trim().toLowerCase();
  const mail = String(email || "").trim().toLowerCase();
  if (n.length < 2) throw new Error("Введите имя (минимум 2 символа)");
  if (!/^[a-z0-9_.-]{4,24}$/.test(u)) throw new Error("Логин: 4–24 символа, латиница, цифры, «_», «.» и «-»");
  if (password.length < 6) throw new Error("Пароль: минимум 6 символов");
  if (mail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(mail)) throw new Error("Некорректный email");
  // При регистрации через сервер согласия передаются отдельно, здесь — только локальный режим
  if (serverMode) {
    const r = await net.authRegister(n, u, password, mail || undefined, termsAccepted, privacyAccepted);
    net.setToken(r.token);
    const user = r.user as unknown as RawUser;
    return toUser(user);
  }
  if (get("SELECT id FROM users WHERE username=?", [u])) throw new Error("Этот логин уже занят");
  const salt = randomSaltHex();
  const passHash = await hashPassword(password, salt);
  const id = uid();
  const nowTs = Date.now();
  const legalVersion = "1.0.0"; // версия документов
  const row = { id, name: n, username: u, pass_hash: passHash, salt, avatar: null, status: "", created_at: nowTs, last_seen: nowTs, terms_accepted: termsAccepted ? 1 : 0, privacy_accepted: privacyAccepted ? 1 : 0, legal_version: legalVersion, legal_accepted_at: nowTs, is_admin: 0 };
  mutate((d) => {
    d.run("INSERT INTO users(id,name,username,pass_hash,salt,avatar,status,created_at,last_seen,terms_accepted,privacy_accepted,legal_version,legal_accepted_at,is_admin) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)", [id, n, u, passHash, salt, null, "", nowTs, nowTs, termsAccepted ? 1 : 0, privacyAccepted ? 1 : 0, legalVersion, nowTs, 0]);
    d.run("INSERT OR IGNORE INTO settings(user_id) VALUES(?)", [id]);
  });
  net.push({ kind: "user.upsert", row });
  return { id, name: n, username: u, avatar: null, status: "", created_at: nowTs, last_seen: nowTs, terms_accepted: termsAccepted ? 1 : 0, privacy_accepted: privacyAccepted ? 1 : 0, legal_version: legalVersion, legal_accepted_at: nowTs, is_admin: 0 };
}

export async function loginUser(username: string, password: string): Promise<{ user: UserRow; totp_required: boolean }> {
  const u = username.trim().toLowerCase();
  if (serverMode) {
    const r = await net.authLogin(u, password);
    if (r.totp_required) {
      return { user: toUser(r.user as unknown as RawUser), totp_required: true };
    }
    net.setToken(r.token);
    return { user: toUser(r.user as unknown as RawUser), totp_required: false };
  }
  const row = get<RawUser & { pass_hash: string; salt: string }>("SELECT * FROM users WHERE username=?", [u]);
  if (!row) throw new Error("Пользователь с таким логином не найден");
  const hash = await hashPassword(password, row.salt);
  if (hash !== row.pass_hash) throw new Error("Неверный пароль");
  mutate((d) => d.run("UPDATE users SET last_seen=? WHERE id=?", [Date.now(), row.id]));
  return { user: toUser(row), totp_required: false };
}

export function logoutLocal(): void { currentUser = null; }

/** Запрос ссылки на сброс пароля по email (сервер шлёт письмо со сбросным токеном). */
export async function resetPasswordRequest(username: string): Promise<void> {
  if (!serverMode) throw new Error("Восстановление пароля доступно только при подключении к серверу");
  await net.authForgotPassword(username);
}

/** Подтверждение сброса пароля по сбросному токену из письма. */
export async function resetPasswordConfirm(token: string, newPassword: string): Promise<void> {
  if (!serverMode) throw new Error("Восстановление пароля доступно только при подключении к серверу");
  if (newPassword.length < 6) throw new Error("Пароль: минимум 6 символов");
  await net.authResetPasswordToken(token, newPassword);
}

/* Старый сброс по логину+паролю удалён на сервере — используйте email-поток выше. */

export function getUser(id: string): UserRow | null {
  const r = get<RawUser>("SELECT * FROM users WHERE id=?", [id]);
  return r ? toUser(r) : null;
}
/* Профили вне моих чатов больше не приходят в снапшоте, поэтому поиск
   дополняется серверным запросом. Локальный результат отдаём сразу, а
   найденные на сервере профили кэшируем и перерисовываем список. */
let userSearchTimer: number | null = null;
let lastUserSearch = "";
let lastUserSearchAt = 0;

export function cachePublicUsers(rows: Array<Record<string, unknown>>): void {
  if (!db || !rows.length) return;
  mutate((d) => {
    for (const r of rows) {
      const id = str(r.id);
      if (!id) continue;
      d.run(
        `INSERT INTO users(id,name,username,pass_hash,salt,avatar,status,created_at,last_seen,terms_accepted,privacy_accepted,legal_version,legal_accepted_at,is_admin)
         VALUES(?,?,?,'','',?,?,?,?,?,?,?,?,?)
         ON CONFLICT(id) DO UPDATE SET name=excluded.name, username=excluded.username,
           avatar=excluded.avatar, status=excluded.status, last_seen=excluded.last_seen`,
        [id, str(r.name) ?? "", str(r.username) ?? "", str(r.avatar), str(r.status) ?? "",
          num(r.created_at), num(r.last_seen), num(r.terms_accepted), num(r.privacy_accepted),
          str(r.legal_version) ?? "", num(r.legal_accepted_at), num(r.is_admin)]
      );
    }
  });
}

function scheduleUserSearch(q: string) {
  if (!serverMode || typeof window === "undefined") return;
  const term = q.trim();
  if (!term) return;
  if (term === lastUserSearch && Date.now() - lastUserSearchAt < 5000) return;
  if (userSearchTimer !== null) window.clearTimeout(userSearchTimer);
  userSearchTimer = window.setTimeout(() => {
    userSearchTimer = null;
    if (!serverMode) return;
    lastUserSearch = term;
    lastUserSearchAt = Date.now();
    void net.apiSearchUsers(term).then((rows) => cachePublicUsers(rows));
  }, 250);
}

export function searchUsers(q: string, excludeId: string): UserRow[] {
  scheduleUserSearch(q);
  const s = `%${q.trim().toLowerCase()}%`;
  return all<RawUser>("SELECT * FROM users WHERE id<>? AND (LOWER(name) LIKE ? OR LOWER(username) LIKE ?) ORDER BY name LIMIT 30", [excludeId, s, s]).map(toUser);
}
export function updateUserProfile(id: string, patch: { name?: string; username?: string; status?: string; avatar?: string | null }): void {
  mutate((d) => {
    if (patch.name !== undefined) d.run("UPDATE users SET name=? WHERE id=?", [sanitizeDisplayName(patch.name), id]);
    if (patch.username !== undefined) d.run("UPDATE users SET username=? WHERE id=?", [patch.username.trim().toLowerCase(), id]);
    if (patch.status !== undefined) d.run("UPDATE users SET status=? WHERE id=?", [patch.status, id]);
    if (patch.avatar !== undefined) d.run("UPDATE users SET avatar=? WHERE id=?", [patch.avatar, id]);
  });
  net.push({
    kind: "user.patch",
    row: { id, name: patch.name, username: patch.username, status: patch.status, avatar: patch.avatar, last_seen: null },
  });
}
export function touchLastSeen(id: string): void {
  if (!db) return;
  try { db.run("UPDATE users SET last_seen=? WHERE id=?", [Date.now(), id]); } catch { /* игнорируем */ }
}

/* ---------- чат поддержки ----------
 * Находит или создаёт личный чат между пользователем и админом.
 * Используется при нажатии кнопки "Поддержка" в списке чатов. */
export function findOrCreateSupportChat(userId: string): string | null {
  if (!db) return null;
  try {
    /* Запрет ЛС с админом для обычных пользователей — поддержка через отдельную форму. */
    const me = (db.prepare("SELECT is_admin FROM users WHERE id=?") as any).get(userId) as { is_admin: number } | undefined;
    if (!me || me.is_admin !== 1) return null;
    const admin = (db.prepare("SELECT id FROM users WHERE is_admin=1 LIMIT 1") as any).get() as { id: string } | null;
    if (!admin) return null;
    const adminId = admin.id;
    
    // Проверяем, есть ли уже прямой чат между пользователем и админом
    const existing = (db.prepare(`
      SELECT c.id FROM chats c
      JOIN chat_members m1 ON m1.chat_id = c.id AND m1.user_id = ?
      JOIN chat_members m2 ON m2.chat_id = c.id AND m2.user_id = ?
      WHERE c.type = 'direct'
      LIMIT 1
    `) as any).get(userId, adminId) as { id: string } | null;
    
    if (existing) return existing.id;
    
    // Создаём новый прямой чат
    const chatId = uid();
    const nowTs = Date.now();
    db.run("INSERT INTO chats(id, type, created_at, created_by) VALUES(?,?,?,?)", [chatId, "direct", nowTs, userId]);
    db.run("INSERT INTO chat_members(chat_id, user_id, role, joined_at) VALUES(?,?,?,?)", [chatId, userId, "member", nowTs]);
    db.run("INSERT INTO chat_members(chat_id, user_id, role, joined_at) VALUES(?,?,?,?)", [chatId, adminId, "member", nowTs]);
    // Снапшотне не нужен — операция пойдёт через sync
    return chatId;
  } catch (e) {
    console.error("findOrCreateSupportChat error:", e);
    return null;
  }
}

/* ---------- контактные имена (локальные псевдонимы для других пользователей) ----------
 * Позволяют переименовать друга/собеседника для удобства — изменение хранится
 * только локально (в localStorage), не синхронизируется на сервер и не видно другим. */
const CONTACT_NAMES_KEY = "maxandra.contactNames";
function loadContactNames(): Record<string, string> {
  try {
    const raw = localStorage.getItem(CONTACT_NAMES_KEY);
    return raw ? (JSON.parse(raw) as Record<string, string>) : {};
  } catch { return {}; }
}
function saveContactNames(map: Record<string, string>): void {
  try { localStorage.setItem(CONTACT_NAMES_KEY, JSON.stringify(map)); } catch { /* игнорируем */ }
}
/** Возвращает локальное контактное имя пользователя, если задано. */
export function getContactName(userId: string): string | null {
  const v = loadContactNames()[userId];
  return v && v.trim() ? v.trim() : null;
}
/** Устанавливает локальное контактное имя для пользователя. Пустая строка — сброс. */
export function setContactName(userId: string, name: string | null): void {
  const map = loadContactNames();
  const v = name?.trim() ?? "";
  if (v) map[userId] = v;
  else delete map[userId];
  saveContactNames(map);
}
/** Отображаемое имя пользователя: контактное (если задано) или реальное. */
export function displayName(user: { id: string; name: string }): string {
  return getContactName(user.id) ?? user.name;
}

/* ---------- настройки ---------- */
function cachedSettings(): SettingsRow | null {
  try {
    const raw = localStorage.getItem(SETTINGS_CACHE);
    if (!raw) return null;
    const j = JSON.parse(raw) as { theme?: ThemeId; prefs?: Partial<Prefs> };
    return {
      theme: j.theme ?? "midnight", sound: true, notifications: true, glass: 1, calls_seen: 0,
      prefs: { ...DEFAULT_PREFS, ...(j.prefs ?? {}) },
    };
  } catch { return null; }
}
/** Предпочтения пользователя строго из БД (без локального кэша текущего устройства).
 *  Нужны, чтобы читать чужие приватные флаги — иначе настройки этого устройства
 *  «протекали» бы в профили других людей. */
function prefsOfUser(userId: string): Prefs {
  const r = get<{ prefs: unknown }>("SELECT prefs FROM settings WHERE user_id=?", [userId]);
  let prefs: Prefs = { ...DEFAULT_PREFS };
  if (r?.prefs) {
    try { prefs = { ...prefs, ...(JSON.parse(String(r.prefs)) as Partial<Prefs>) }; } catch { /* значения по умолчанию */ }
  }
  return prefs;
}
/** Показывает ли пользователь отчёты о прочтении (по умолчанию — да). */
export function readReceiptsEnabled(userId: string): boolean {
  return prefsOfUser(userId).readReceipts !== false;
}
export function getSettings(userId: string): SettingsRow {
  /* Локальный кэш — это настройки ТЕКУЩЕГО пользователя на этом устройстве.
     Для чужого профиля его нельзя подмешивать (иначе «скрывать время входа»
     и прочие флаги одного человека отображались бы у всех остальных). */
  const cached = currentUser && userId === currentUser ? cachedSettings() : null;
  const r = get<{ theme: unknown; sound: unknown; notifications: unknown; glass: unknown; calls_seen: unknown; prefs: unknown }>(
    "SELECT theme,sound,notifications,glass,calls_seen,prefs FROM settings WHERE user_id=?", [userId]
  );
  let prefs: Prefs = { ...(cached?.prefs ?? DEFAULT_PREFS) };
  if (r?.prefs) {
    try { prefs = { ...prefs, ...(JSON.parse(String(r.prefs)) as Partial<Prefs>) }; } catch { /* значения по умолчанию */ }
  }
  const rawTheme = (r?.theme as string | undefined) ?? cached?.theme ?? "midnight";
  const theme: ThemeId = ["light", "emerald", "sunset", "amethyst", "auto"].includes(rawTheme) ? (rawTheme as ThemeId) : "midnight";
  // glass: 0-100 (0 = no glass, 100 = max glass). Default 100 for backward compat.
  const rawGlass = r ? Number(r.glass) : (cached?.glass ?? 100);
  const glass = isNaN(rawGlass) ? 100 : Math.max(0, Math.min(100, rawGlass));
  return {
    theme,
    sound: r ? Number(r.sound) === 1 : true,
    notifications: r ? Number(r.notifications) === 1 : true,
    glass,
    calls_seen: r ? Number(r.calls_seen) || 0 : 0,
    prefs: { ...prefs, themeMode: theme },
  };
}
export function saveSettings(userId: string, s: SettingsRow): void {
  const prefs: Prefs = { ...DEFAULT_PREFS, ...s.prefs, themeMode: s.theme };
  const prefsJson = JSON.stringify(prefs);
  const glassValue = Math.max(0, Math.min(100, Math.round(s.glass)));
  try { localStorage.setItem(SETTINGS_CACHE, JSON.stringify({ theme: s.theme, glass: glassValue, prefs })); } catch { /* игнорируем */ }
  mutate((d) =>
    d.run(
      `INSERT INTO settings(user_id,theme,sound,notifications,glass,calls_seen,prefs) VALUES(?,?,?,?,?,?,?)
       ON CONFLICT(user_id) DO UPDATE SET theme=excluded.theme, sound=excluded.sound, notifications=excluded.notifications,
       glass=excluded.glass, calls_seen=excluded.calls_seen, prefs=excluded.prefs`,
      [userId, s.theme, s.sound ? 1 : 0, s.notifications ? 1 : 0, glassValue, s.calls_seen, prefsJson]
    )
  );
  net.push({ kind: "settings.upsert", row: { user_id: userId, theme: s.theme, sound: s.sound ? 1 : 0, notifications: s.notifications ? 1 : 0, glass: glassValue, calls_seen: s.calls_seen, prefs: prefsJson } });
}

/* ---------- чаты ---------- */
export function listChats(meId: string): ChatListItem[] {
  const chats = all<{ id: string; type: "direct" | "group" | "channel"; title: unknown; avatar: unknown; created_at: number }>(
    "SELECT c.id, c.type, c.title, c.avatar, c.created_at FROM chats c JOIN chat_members m ON m.chat_id=c.id WHERE m.user_id=? ORDER BY c.created_at DESC",
    [meId]
  );
  const pinned = new Set(all<{ chat_id: string }>("SELECT chat_id FROM pinned_chats WHERE user_id=?", [meId]).map((p) => p.chat_id));
  const archived = new Set(all<{ chat_id: string }>("SELECT chat_id FROM archived_chats WHERE user_id=?", [meId]).map((p) => p.chat_id));
  const muted = new Set(all<{ chat_id: string }>("SELECT chat_id FROM muted_chats WHERE user_id=?", [meId]).map((p) => p.chat_id));
  const receiptOff = readReceiptsOffLocal();
  const items: ChatListItem[] = [];
  for (const c of chats) {
    // только лёгкие метаданные последнего сообщения — без file_data (оптимизация)
    const last = get<Record<string, unknown>>(
      "SELECT id,chat_id,sender_id,kind,text,file_name,reply_to,edited,forwarded_from,extra,created_at FROM messages WHERE chat_id=? ORDER BY created_at DESC, rowid DESC LIMIT 1",
      [c.id]
    );
    const unreadRow = get<{ n: number }>(
      `SELECT COUNT(*) n FROM messages mm WHERE mm.chat_id=? AND mm.sender_id<>?
       AND NOT EXISTS(SELECT 1 FROM message_reads r WHERE r.message_id=mm.id AND r.user_id=?)`,
      [c.id, meId, meId]
    );
    let other: UserRow | null = null;
    let memberCount = 0;
    if (c.type === "direct") {
      const o = get<RawUser>("SELECT u.* FROM users u JOIN chat_members m ON m.user_id=u.id WHERE m.chat_id=? AND u.id<>?", [c.id, meId]);
      other = o ? toUser(o) : null;
      memberCount = Number(get<{ n: number }>("SELECT COUNT(*) n FROM chat_members WHERE chat_id=?", [c.id])?.n ?? 0);
    }
    const draftRow = get<{ text: string }>("SELECT text FROM drafts WHERE user_id=? AND chat_id=?", [meId, c.id]);
    /* Статус последнего сообщения, если оно моё: «доставлено» (хотя бы один
       участник получил) и «прочитано» (в группе — всеми, с учётом чужих
       отчётов о прочтении). */
    let lastRead = false;
    let lastDelivered = false;
    if (last && String(last.sender_id ?? "") === meId) {
      const mid = String(last.id);
      lastDelivered = !!get("SELECT 1 FROM message_deliveries WHERE message_id=? AND user_id<>? LIMIT 1", [mid, meId]);
      const readRows = all<{ user_id: string }>(
        "SELECT user_id FROM message_reads WHERE message_id=? AND user_id<>?", [mid, meId]);
      const readers = readRows.map((r) => r.user_id).filter((uid) => !receiptOff.has(uid));
      if (c.type === "group") {
        const others = all<{ user_id: string }>(
          "SELECT user_id FROM chat_members WHERE chat_id=? AND user_id<>?", [c.id, meId]
        ).map((r) => r.user_id).filter((uid) => !receiptOff.has(uid));
        lastRead = groupAllRead(readers, others);
      } else {
        lastRead = readers.length > 0;
      }
    }
    /* «Избранное» — это личный чат с самим собой (один участник). Если в прямом
       чате два участника, но данные собеседника ещё не подгрузились (например,
       чат только что пришёл по WebSocket), показываем нейтральное «Чат», а не
       «Избранное» — иначе входящий диалог выглядит как личные заметки. */
    const saved = c.type === "direct" && memberCount <= 1;
    const unresolvedDirect = c.type === "direct" && !saved && !other;
    items.push({
      id: c.id, type: c.type,
      title: saved ? "Избранное" : unresolvedDirect ? "Чат" : (typeof c.title === "string" ? c.title : ""),
      avatar: typeof c.avatar === "string" ? c.avatar : null,
      created_at: c.created_at,
      last: last ? normMsg(last) : null,
      unread: unreadRow?.n ?? 0,
      other,
      lastRead, lastDelivered,
      pinned: pinned.has(c.id),
      draft: draftRow?.text ?? "",
      archived: archived.has(c.id),
      muted: muted.has(c.id),
    });
  }
  items.sort((a, b) => {
    const pa = a.pinned ? 1 : 0; const pb = b.pinned ? 1 : 0;
    if (pa !== pb) return pb - pa;
    return (b.last?.created_at ?? b.created_at) - (a.last?.created_at ?? a.created_at);
  });
  return items;
}

export function getChatMeta(chatId: string, meId: string): ChatMeta | null {
  const c = get<{ id: string; type: "direct" | "group" | "channel"; title: unknown; avatar: unknown; description: unknown; privacy: unknown; invite_link: unknown }>(
    "SELECT id,type,title,avatar,description,privacy,invite_link FROM chats WHERE id=?", [chatId]);
  if (!c) return null;
  const members = all<RawUser & { role: string }>(
    "SELECT u.*, m.role AS role FROM users u JOIN chat_members m ON m.user_id=u.id WHERE m.chat_id=?", [chatId]
  ).map((r) => ({ ...toUser(r), role: String(r.role ?? "member") }));
  const other = c.type === "direct" ? members.find((m) => m.id !== meId) ?? null : null;
  const my = members.find((m) => m.id === meId);
  return {
    id: c.id, type: c.type,
    title: c.type === "direct" && !other ? "Избранное" : (typeof c.title === "string" ? c.title : ""),
    avatar: typeof c.avatar === "string" ? c.avatar : null,
    description: typeof c.description === "string" ? c.description : "",
    privacy: c.privacy === "private" ? "private" : "public",
    inviteLink: typeof c.invite_link === "string" ? c.invite_link : null,
    myRole: my ? (my.role === "owner" ? "owner" : my.role === "admin" ? "admin" : "member") : null,
    other, members,
  };
}
export function isSavedChat(meta: ChatMeta | null): boolean {
  return !!meta && meta.type === "direct" && meta.members.length === 1;
}
export function ensureSavedChat(meId: string): string {
  const existing = get<{ id: string }>(
    `SELECT c.id FROM chats c JOIN chat_members m ON m.chat_id=c.id WHERE c.type='direct' AND m.user_id=?
     AND (SELECT COUNT(*) FROM chat_members m2 WHERE m2.chat_id=c.id)=1 LIMIT 1`,
    [meId]
  );
  if (existing) return existing.id;
  const id = uid();
  const nowTs = Date.now();
  mutate((d) => {
    d.run("INSERT INTO chats(id,type,title,avatar,created_by,created_at) VALUES(?,'direct',NULL,NULL,?,?)", [id, meId, nowTs]);
    d.run("INSERT INTO chat_members(chat_id,user_id,role,joined_at) VALUES(?,?,?,?)", [id, meId, "owner", nowTs]);
  });
  net.push({ kind: "chat.upsert", row: { id, type: "direct", title: null, avatar: null, created_by: meId, created_at: nowTs }, members: [{ chat_id: id, user_id: meId, role: "owner", joined_at: nowTs }] });
  return id;
}
export function openDirectChat(meId: string, otherId: string): string {
  const existing = get<{ id: string }>(
    `SELECT c.id FROM chats c
     JOIN chat_members m1 ON m1.chat_id=c.id AND m1.user_id=?
     JOIN chat_members m2 ON m2.chat_id=c.id AND m2.user_id=?
     WHERE c.type='direct' LIMIT 1`,
    [meId, otherId]
  );
  if (existing) return existing.id;
  const id = uid();
  const nowTs = Date.now();
  mutate((d) => {
    d.run("INSERT INTO chats(id,type,title,avatar,created_by,created_at) VALUES(?,'direct',NULL,NULL,?,?)", [id, meId, nowTs]);
    d.run("INSERT INTO chat_members(chat_id,user_id,role,joined_at) VALUES(?,?,?,?)", [id, meId, "member", nowTs]);
    d.run("INSERT INTO chat_members(chat_id,user_id,role,joined_at) VALUES(?,?,?,?)", [id, otherId, "member", nowTs]);
  });
  net.push({
    kind: "chat.upsert",
    row: { id, type: "direct", title: null, avatar: null, created_by: meId, created_at: nowTs },
    members: [
      { chat_id: id, user_id: meId, role: "member", joined_at: nowTs },
      { chat_id: id, user_id: otherId, role: "member", joined_at: nowTs },
    ],
  });
  return id;
}
/** Группы всегда приватные: не видны в каталоге, вход — только по ссылке-приглашению
 *  (создаётся автоматически, владелец может перевыпустить её в любой момент). */
export function createGroup(meId: string, title: string, memberIds: string[]): string {
  const t = title.trim();
  if (t.length < 2) throw new Error("Название группы: минимум 2 символа");
  if (memberIds.length === 0) throw new Error("Добавьте хотя бы одного участника");
  const id = uid();
  const nowTs = Date.now();
  const slug = genChannelSlug();
  mutate((d) => {
    d.run("INSERT INTO chats(id,type,title,avatar,description,privacy,invite_link,created_by,created_at) VALUES(?,'group',?,NULL,'','private',?,?,?)", [id, t, slug, meId, nowTs]);
    d.run("INSERT INTO chat_members(chat_id,user_id,role,joined_at) VALUES(?,?,?,?)", [id, meId, "owner", nowTs]);
    for (const mid of memberIds) d.run("INSERT OR IGNORE INTO chat_members(chat_id,user_id,role,joined_at) VALUES(?,?,?,?)", [id, mid, "member", nowTs]);
  });
  net.push({
    kind: "chat.upsert",
    row: { id, type: "group", title: t, avatar: null, description: "", privacy: "private", invite_link: slug, created_by: meId, created_at: nowTs },
    members: [{ chat_id: id, user_id: meId, role: "owner", joined_at: nowTs }, ...memberIds.map((mid) => ({ chat_id: id, user_id: mid, role: "member", joined_at: nowTs }))],
  });
  return id;
}
/** Короткая случайная ссылка-приглашение (латиница + цифры). */
export function genChannelSlug(): string {
  const abc = "abcdefghjkmnpqrstuvwxyz23456789";
  let s = "";
  const rnd = new Uint32Array(10);
  crypto.getRandomValues(rnd);
  for (let i = 0; i < 10; i++) s += abc[rnd[i] % abc.length];
  return s;
}

export function createChannel(meId: string, title: string): string {
  const t = title.trim();
  if (t.length < 2) throw new Error("Название канала: минимум 2 символа");
  const id = uid();
  const nowTs = Date.now();
  const slug = genChannelSlug();
  mutate((d) => {
    d.run("INSERT INTO chats(id,type,title,avatar,description,privacy,invite_link,created_by,created_at) VALUES(?,'channel',?,NULL,'','public',?,?,?)", [id, t, slug, meId, nowTs]);
    d.run("INSERT INTO chat_members(chat_id,user_id,role,joined_at) VALUES(?,?,?,?)", [id, meId, "owner", nowTs]);
  });
  net.push({
    kind: "chat.upsert",
    row: { id, type: "channel", title: t, avatar: null, description: "", privacy: "public", invite_link: slug, created_by: meId, created_at: nowTs },
    members: [{ chat_id: id, user_id: meId, role: "owner", joined_at: nowTs }],
  });
  return id;
}
/** Свободна ли ссылка (общее пространство ссылок каналов и групп; без учёта регистра). */
export function isChatLinkFreeLocal(link: string, excludeChatId?: string): boolean {
  const row = get<{ id: string }>("SELECT id FROM chats WHERE LOWER(invite_link)=LOWER(?) AND type IN ('channel','group')", [link]);
  return !row || row.id === excludeChatId;
}
export const isChannelLinkFreeLocal = isChatLinkFreeLocal;

export interface InviteTarget { id: string; title: string; privacy: string; type: "channel" | "group" }
/** Найти канал или группу по ссылке (локально, без учёта регистра). */
export function findChatByLinkLocal(link: string): InviteTarget | null {
  const row = get<{ id: string; title: string; privacy: string; type: string }>(
    "SELECT id,title,privacy,type FROM chats WHERE LOWER(invite_link)=LOWER(?) AND type IN ('channel','group')", [link]);
  return row ? { id: row.id, title: row.title, privacy: row.privacy, type: row.type === "group" ? "group" : "channel" } : null;
}
export const findChannelByLinkLocal = findChatByLinkLocal;

/** Поиск по коду из ссылки (/+… или /c/…): код может приходить с префиксом «+»
 *  (из адреса /+slug), тогда как в базе ссылка хранится без него. Пробуем оба варианта. */
export function findChatByCodeLocal(code: string): InviteTarget | null {
  const raw = String(code || "").trim();
  const bare = raw.startsWith("+") ? raw.slice(1) : raw;
  if (!bare) return null;
  return findChatByLinkLocal(bare) ?? findChatByLinkLocal("+" + bare);
}
export const findChannelByCodeLocal = findChatByCodeLocal;

/** Локальное вступление в канал/группу по ссылке (автономный режим). */
export function joinChatByLinkLocal(link: string, meId: string): string | null {
  const ch = findChatByCodeLocal(link);
  if (!ch) return null;
  joinChannel(ch.id, meId);
  return ch.id;
}
export const joinChannelByLinkLocal = joinChatByLinkLocal;

/** Публичные каналы из снапшота (каталог; автономный режим). */
export function publicChannelsLocal(meId: string): Array<{ id: string; title: string; description: string; avatar: string | null; members: number; joined: boolean }> {
  const rows = all<{ id: string; title: unknown; description: unknown; avatar: unknown }>(
    "SELECT id,title,description,avatar FROM chats WHERE type='channel' AND privacy='public' ORDER BY created_at DESC", []);
  return rows.map((r) => {
    const cnt = get<{ n: number }>("SELECT COUNT(*) n FROM chat_members WHERE chat_id=?", [String(r.id)]);
    const me = get<{ user_id: string }>("SELECT user_id FROM chat_members WHERE chat_id=? AND user_id=?", [String(r.id), meId]);
    return {
      id: String(r.id), title: String(r.title ?? ""), description: String(r.description ?? ""),
      avatar: typeof r.avatar === "string" ? r.avatar : null,
      members: cnt?.n ?? 0, joined: !!me,
    };
  });
}

export function joinChannel(channelId: string, userId: string): void {
  const nowTs = Date.now();
  mutate((d) => d.run("INSERT OR IGNORE INTO chat_members(chat_id,user_id,role,joined_at) VALUES(?,?,?,?)", [channelId, userId, "member", nowTs]));
  net.push({ kind: "member.add", row: { chat_id: channelId, user_id: userId, role: "member", joined_at: nowTs } });
}
export function leaveChat(chatId: string, userId: string): void {
  mutate((d) => d.run("DELETE FROM chat_members WHERE chat_id=? AND user_id=?", [chatId, userId]));
  net.push({ kind: "member.remove", chat_id: chatId, user_id: userId });
}
export function listChannels(meId: string): Array<{ id: string; title: string; subscribed: boolean }> {
  const mine = new Set(all<{ chat_id: string }>("SELECT chat_id FROM chat_members WHERE user_id=?", [meId]).map((r) => r.chat_id));
  return all<{ id: string; title: string }>("SELECT id,title FROM chats WHERE type='channel' ORDER BY created_at DESC").map((c) => ({
    id: c.id, title: c.title, subscribed: mine.has(c.id),
  }));
}
export function myRole(chatId: string, meId: string): "owner" | "admin" | "member" | null {
  const r = get<{ role: string }>("SELECT role FROM chat_members WHERE chat_id=? AND user_id=?", [chatId, meId]);
  if (!r) return null;
  return r.role === "owner" ? "owner" : r.role === "admin" ? "admin" : "member";
}
export function renameChat(chatId: string, title: string): void {
  mutate((d) => d.run("UPDATE chats SET title=? WHERE id=?", [title.trim(), chatId]));
  net.push({ kind: "chat.rename", id: chatId, title: title.trim() });
}
/** Обновить метаданные чата/группы/канала: название, фото, описание. */
export function updateChatMeta(chatId: string, patch: {
  title?: string; avatar?: string | null; description?: string;
  privacy?: "public" | "private"; inviteLink?: string | null;
}): void {
  mutate((d) => {
    if (patch.title !== undefined) d.run("UPDATE chats SET title=? WHERE id=?", [patch.title.trim(), chatId]);
    if (patch.avatar !== undefined) d.run("UPDATE chats SET avatar=? WHERE id=?", [patch.avatar, chatId]);
    if (patch.description !== undefined) d.run("UPDATE chats SET description=? WHERE id=?", [patch.description, chatId]);
    if (patch.privacy !== undefined) d.run("UPDATE chats SET privacy=? WHERE id=?", [patch.privacy, chatId]);
    if (patch.inviteLink !== undefined) d.run("UPDATE chats SET invite_link=? WHERE id=?", [patch.inviteLink, chatId]);
  });
  net.push({
    kind: "chat.meta", chat_id: chatId, title: patch.title ?? null, avatar: patch.avatar ?? null,
    description: patch.description ?? null, privacy: patch.privacy ?? null,
    /* ключ присутствует только при явной смене ссылки: undefined исчезает из JSON */
    ...(patch.inviteLink !== undefined ? { inviteLink: patch.inviteLink } : {}),
  });
}
/** Смена роли участника (owner/admin/member). */
export function setMemberRole(chatId: string, userId: string, role: "admin" | "member"): void {
  mutate((d) => d.run("UPDATE chat_members SET role=? WHERE chat_id=? AND user_id=?", [role, chatId, userId]));
  net.push({ kind: "member.role", chat_id: chatId, user_id: userId, role });
}
export function addMembers(chatId: string, memberIds: string[]): void {
  const nowTs = Date.now();
  mutate((d) => {
    for (const mid of memberIds) d.run("INSERT OR IGNORE INTO chat_members(chat_id,user_id,role,joined_at) VALUES(?,?,?,?)", [chatId, mid, "member", nowTs]);
  });
  memberIds.forEach((mid) => net.push({ kind: "member.add", row: { chat_id: chatId, user_id: mid, role: "member", joined_at: nowTs } }));
}
export function removeMember(chatId: string, userId: string): void {
  mutate((d) => d.run("DELETE FROM chat_members WHERE chat_id=? AND user_id=?", [chatId, userId]));
  net.push({ kind: "member.remove", chat_id: chatId, user_id: userId });
}
export function deleteChat(chatId: string): void {
  mutate((d) => {
    d.run("DELETE FROM messages WHERE chat_id=?", [chatId]);
    d.run("DELETE FROM chat_members WHERE chat_id=?", [chatId]);
    d.run("DELETE FROM pinned_chats WHERE chat_id=?", [chatId]);
    d.run("DELETE FROM archived_chats WHERE chat_id=?", [chatId]);
    d.run("DELETE FROM muted_chats WHERE chat_id=?", [chatId]);
    d.run("DELETE FROM pinned_messages WHERE chat_id=?", [chatId]);
    d.run("DELETE FROM drafts WHERE chat_id=?", [chatId]);
    d.run("DELETE FROM chats WHERE id=?", [chatId]);
  });
  net.push({ kind: "chat.delete", chat_id: chatId });
}
export function togglePin(userId: string, chatId: string): void {
  const on = !!get("SELECT 1 FROM pinned_chats WHERE user_id=? AND chat_id=?", [userId, chatId]);
  if (on) {
    mutate((d) => d.run("DELETE FROM pinned_chats WHERE user_id=? AND chat_id=?", [userId, chatId]));
    net.push({ kind: "pin.del", user_id: userId, chat_id: chatId });
  } else {
    const nowTs = Date.now();
    mutate((d) => d.run("INSERT OR REPLACE INTO pinned_chats(user_id,chat_id,pinned_at) VALUES(?,?,?)", [userId, chatId, nowTs]));
    net.push({ kind: "pin.set", row: { user_id: userId, chat_id: chatId, pinned_at: nowTs } });
  }
}
export function setArchived(userId: string, chatId: string, archived: boolean): void {
  if (archived) {
    const nowTs = Date.now();
    mutate((d) => d.run("INSERT OR REPLACE INTO archived_chats(user_id,chat_id,archived_at) VALUES(?,?,?)", [userId, chatId, nowTs]));
    net.push({ kind: "archive.set", user_id: userId, chat_id: chatId, archived_at: nowTs });
  } else {
    mutate((d) => d.run("DELETE FROM archived_chats WHERE user_id=? AND chat_id=?", [userId, chatId]));
    net.push({ kind: "archive.del", user_id: userId, chat_id: chatId });
  }
}
export function isMuted(chatId: string, userId: string): boolean {
  return !!get("SELECT 1 FROM muted_chats WHERE user_id=? AND chat_id=?", [userId, chatId]);
}
export function setMuted(userId: string, chatId: string, muted: boolean): void {
  if (muted) {
    mutate((d) => d.run("INSERT OR IGNORE INTO muted_chats(user_id,chat_id) VALUES(?,?)", [userId, chatId]));
    net.push({ kind: "mute.set", user_id: userId, chat_id: chatId });
  } else {
    mutate((d) => d.run("DELETE FROM muted_chats WHERE user_id=? AND chat_id=?", [userId, chatId]));
    net.push({ kind: "mute.del", user_id: userId, chat_id: chatId });
  }
}

/* ---------- сообщения ---------- */
export function listMessages(chatId: string): MessageRow[] {
  return all<Record<string, unknown>>("SELECT * FROM messages WHERE chat_id=? ORDER BY created_at ASC, rowid ASC", [chatId]).map(normMsg);
}
export interface ExtraData { scheduledAt?: number; delivered?: number; dur?: number; poster?: string | null; size?: number; poll?: { question: string; options: Array<{ id: string; text: string }> } }
export function parseExtra(m: MessageRow): ExtraData {
  if (!m.extra) return {};
  try { return JSON.parse(m.extra) as ExtraData; } catch { return {}; }
}
export function isScheduledPending(m: MessageRow): boolean {
  const ex = parseExtra(m);
  return !!ex.scheduledAt && !ex.delivered;
}
/* ---------- статусы доставки исходящих сообщений ----------
 * «sending» — ждём подтверждения сервера, «failed» — сервер не принял (значок «!»).
 * Отслеживаются только на устройстве отправителя. */
export type SendState = "sending" | "failed";
const sendStates = new Map<string, SendState>();
export function getSendState(id: string): SendState | null {
  return serverMode ? (sendStates.get(id) ?? null) : null;
}
function trackPush(id: string, p: Promise<boolean>): void {
  if (!serverMode) return;
  sendStates.set(id, "sending");
  emit();
  void p.then((ok) => {
    if (ok) sendStates.delete(id);
    else sendStates.set(id, "failed");
    emit();
  });
}
/** Повторная отправка сообщения, которое не ушло (клик по значку «!»). */
export function retrySend(id: string): void {
  const m = get<MessageRow>("SELECT * FROM messages WHERE id=?", [id]);
  if (!m) return;
  trackPush(id, net.push({ kind: "msg.upsert", row: m }));
}

export function sendMessage(args: {
chatId: string; senderId: string; senderName: string;
kind: "text" | "image" | "file" | "voice" | "video" | "poll" | "audio";
text?: string; fileName?: string; fileMime?: string; fileData?: string;
replyTo?: string | null; forwardedFrom?: string | null; extra?: string | null;
}): MessageRow {
  const row: MessageRow = {
    id: uid(), chat_id: args.chatId, sender_id: args.senderId, kind: args.kind,
    text: args.text ?? "", file_name: args.fileName ?? null, file_mime: args.fileMime ?? null,
    file_data: args.fileData ?? null, file_ref: null, created_at: Date.now(),
    reply_to: args.replyTo ?? null, edited: 0, forwarded_from: args.forwardedFrom ?? null, extra: args.extra ?? null,
  };
  const preview =
    args.kind === "image" ? "Фотография" + (row.text ? ` · ${row.text}` : "") :
    args.kind === "voice" ? "Голосовое сообщение" :
    args.kind === "video" ? "Видеосообщение" :
    args.kind === "poll" ? "Опрос" :
    args.kind === "audio" ? `Аудио · ${row.file_name || "Трек"}` :
    args.kind === "file" ? `Файл · ${row.file_name}` : row.text;
  mutate((d) =>
    d.run(
      "INSERT INTO messages(id,chat_id,sender_id,kind,text,file_name,file_mime,file_data,file_ref,created_at,reply_to,edited,forwarded_from,extra) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
      [row.id, row.chat_id, row.sender_id, row.kind, row.text, row.file_name, row.file_mime, row.file_data, row.file_ref, row.created_at, row.reply_to, row.edited, row.forwarded_from, row.extra]
    ),
    { chatId: row.chat_id, senderId: row.sender_id, senderName: args.senderName, preview, kind: row.kind }
  );
  trackPush(
    row.id,
    net.push({ kind: "msg.upsert", row }, { chatId: row.chat_id, senderId: row.sender_id, senderName: args.senderName, preview, kind: row.kind })
  );
  return row;
}
export function scheduleMessage(args: { chatId: string; senderId: string; senderName: string; text: string; deliverAt: number }): MessageRow {
  return sendMessage({ chatId: args.chatId, senderId: args.senderId, senderName: args.senderName, kind: "text", text: args.text, extra: JSON.stringify({ scheduledAt: args.deliverAt }) });
}
export function updateMessage(id: string, patch: { text?: string; fileName?: string | null; fileMime?: string | null; fileData?: string | null }): void {
  mutate((d) =>
    d.run(
      "UPDATE messages SET text=COALESCE(?,text), file_name=COALESCE(?,file_name), file_mime=COALESCE(?,file_mime), file_data=COALESCE(?,file_data), edited=1 WHERE id=?",
      [patch.text ?? null, patch.fileName ?? null, patch.fileMime ?? null, patch.fileData ?? null, id]
    )
  );
  net.push({ kind: "msg.update", id, text: patch.text, fileName: patch.fileName, fileMime: patch.fileMime, fileData: patch.fileData });
}
export function deleteMessage(id: string): void {
  mutate((d) => {
    d.run("DELETE FROM messages WHERE id=?", [id]);
    d.run("DELETE FROM reactions WHERE message_id=?", [id]);
    d.run("DELETE FROM message_reads WHERE message_id=?", [id]);
    d.run("DELETE FROM message_deliveries WHERE message_id=?", [id]);
    d.run("DELETE FROM poll_votes WHERE message_id=?", [id]);
  });
  net.push({ kind: "msg.delete", id });
}
export function reactionsForChat(chatId: string): ReactionRow[] {
  return all<ReactionRow>("SELECT r.* FROM reactions r JOIN messages m ON m.id=r.message_id WHERE m.chat_id=?", [chatId]);
}
export function toggleReaction(messageId: string, userId: string, emoji: string): void {
  const existing = get<{ emoji: string }>("SELECT emoji FROM reactions WHERE message_id=? AND user_id=?", [messageId, userId]);
  if (existing && existing.emoji === emoji) {
    mutate((d) => d.run("DELETE FROM reactions WHERE message_id=? AND user_id=?", [messageId, userId]));
    net.push({ kind: "react.del", message_id: messageId, user_id: userId });
  } else {
    const nowTs = Date.now();
    mutate((d) => d.run("INSERT OR REPLACE INTO reactions(message_id,user_id,emoji,created_at) VALUES(?,?,?,?)", [messageId, userId, emoji, nowTs]));
    net.push({ kind: "react.set", row: { message_id: messageId, user_id: userId, emoji, created_at: nowTs } });
  }
}
/** Пользователи с выключенными отчётами о прочтении — одним сканом настроек
 *  (чтобы не ходить в БД на каждого участника группы). */
function readReceiptsOffLocal(): Set<string> {
  const out = new Set<string>();
  for (const r of all<{ user_id: string; prefs: string }>("SELECT user_id, prefs FROM settings")) {
    try {
      if ((JSON.parse(r.prefs || "{}") as { readReceipts?: boolean }).readReceipts === false) out.add(r.user_id);
    } catch { /* игнорируем */ }
  }
  return out;
}
export function readsByOthers(chatId: string, meId: string): Set<string> {
  const chat = get<{ type: string }>("SELECT type FROM chats WHERE id=?", [chatId]);
  if (chat?.type === "group") {
    /* Группа: «прочитано» = прочли ВСЕ участники с включёнными отчётами.
       Частичное прочтение падает в «доставлено» (бледные галочки). */
    const off = readReceiptsOffLocal();
    const others = all<{ user_id: string }>(
      "SELECT user_id FROM chat_members WHERE chat_id=? AND user_id<>?", [chatId, meId]
    ).map((r) => r.user_id).filter((uid) => !off.has(uid));
    if (!others.length) return new Set();
    const rows = all<{ message_id: string; user_id: string }>(
      `SELECT DISTINCT r.message_id, r.user_id FROM message_reads r JOIN messages m ON m.id=r.message_id
       WHERE m.chat_id=? AND m.sender_id=? AND r.user_id<>?`,
      [chatId, meId, meId]
    );
    const byMsg = new Map<string, Set<string>>();
    for (const r of onlyVisibleReads(rows, readReceiptsEnabled)) {
      let s = byMsg.get(r.message_id);
      if (!s) { s = new Set(); byMsg.set(r.message_id, s); }
      s.add(r.user_id);
    }
    const out = new Set<string>();
    for (const [mid, readers] of byMsg) {
      if (groupAllRead(readers, others)) out.add(mid);
    }
    return out;
  }
  const rows = all<{ message_id: string; user_id: string }>(
    `SELECT DISTINCT r.message_id, r.user_id FROM message_reads r JOIN messages m ON m.id=r.message_id
     WHERE m.chat_id=? AND m.sender_id=? AND r.user_id<>?`,
    [chatId, meId, meId]
  );
  return new Set(onlyVisibleReads(rows, readReceiptsEnabled).map((r) => r.message_id));
}
/** Доставленные, но ещё не прочитанные мои сообщения (две бледные галочки). */
export function deliveriesByOthers(chatId: string, meId: string): Set<string> {
  const rows = all<{ message_id: string }>(
    `SELECT DISTINCT d.message_id FROM message_deliveries d JOIN messages m ON m.id=d.message_id
     WHERE m.chat_id=? AND m.sender_id=? AND d.user_id<>?`,
    [chatId, meId, meId]
  );
  return new Set(rows.map((r) => r.message_id));
}
/* Подтверждения, уже отправленные в этом сеансе: не дублируем их на каждый
   тик интерфейса. Сервер идемпотентен, но лишний трафик ни к чему. */
const deliveredAcked = new Set<string>();
/** Подтверждает доставку конкретных входящих сообщений. */
export function markMessagesDelivered(messageIds: string[], userId: string): void {
  if (!db || !messageIds.length) return;
  const ids = [...new Set(messageIds.filter(Boolean))];
  if (!ids.length) return;
  if (serverMode) {
    const fresh = ids.filter((id) => !deliveredAcked.has(id));
    /* Сервер принимает пачками до 500 id — режем на небольшие части. */
    for (let i = 0; i < fresh.length; i += 400) {
      const chunk = fresh.slice(i, i + 400);
      if (!net.rtDelivered(chunk)) break; // сокет закрыт — повторим позже
      chunk.forEach((id) => deliveredAcked.add(id));
    }
    return;
  }
  const nowTs = Date.now();
  mutate((d) => {
    for (const id of ids) {
      d.run("INSERT OR IGNORE INTO message_deliveries(message_id,user_id,delivered_at) VALUES(?,?,?)", [id, userId, nowTs]);
    }
  });
}
/** Получатель подтверждает доставку входящих сообщений открытого чата. */
export function markChatDelivered(chatId: string, userId: string): void {
  const rows = all<{ id: string }>(
    `SELECT m.id FROM messages m WHERE m.chat_id=? AND m.sender_id<>?
     AND NOT EXISTS(SELECT 1 FROM message_deliveries d WHERE d.message_id=m.id AND d.user_id=?)`,
    [chatId, userId, userId]
  );
  markMessagesDelivered(rows.map((r) => r.id), userId);
}
/** Подтверждает всё, что уже лежит локально: вызывается после входа и
 *  импорта снапшота, чтобы отправители увидели «доставлено» даже без
 *  открытия конкретного чата. */
export function ackIncomingDeliveries(userId: string): void {
  const rows = all<{ id: string }>(
    `SELECT m.id FROM messages m JOIN chat_members cm ON cm.chat_id=m.chat_id
     WHERE cm.user_id=? AND m.sender_id<>?
     AND NOT EXISTS(SELECT 1 FROM message_deliveries d WHERE d.message_id=m.id AND d.user_id=?)
     ORDER BY m.created_at DESC LIMIT 500`,
    [userId, userId, userId]
  );
  markMessagesDelivered(rows.map((r) => r.id), userId);
}
export function hasUnread(chatId: string, userId: string): boolean {
  return !!get(
    `SELECT 1 FROM messages m WHERE m.chat_id=? AND m.sender_id<>?
     AND NOT EXISTS(SELECT 1 FROM message_reads r WHERE r.message_id=m.id AND r.user_id=?) LIMIT 1`,
    [chatId, userId, userId]
  );
}
/** Первое входящее сообщение, не прочитанное мной — для разделителя
 *  «НОВЫЕ СООБЩЕНИЯ» (раньше разделитель всегда вставал перед самым первым
 *  входящим сообщением чата). */
export function firstUnreadId(chatId: string, userId: string): string | null {
  const r = get<{ id: string }>(
    `SELECT m.id FROM messages m WHERE m.chat_id=? AND m.sender_id<>?
     AND NOT EXISTS(SELECT 1 FROM message_reads r WHERE r.message_id=m.id AND r.user_id=?)
     ORDER BY m.created_at ASC, m.rowid ASC LIMIT 1`,
    [chatId, userId, userId]
  );
  return r?.id ?? null;
}
export function markChatRead(chatId: string, userId: string): void {
  // сначала собираем непрочитанные (до вставки отметок), чтобы отправить их на сервер
  const rows = all<{ id: string }>(
    `SELECT id FROM messages WHERE chat_id=? AND sender_id<>?
     AND NOT EXISTS(SELECT 1 FROM message_reads r WHERE r.message_id=messages.id AND r.user_id=?)`,
    [chatId, userId, userId]
  );
  if (!rows.length) return;
  const nowTs = Date.now();
  mutate((d) =>
    d.run(
      `INSERT OR IGNORE INTO message_reads(message_id,user_id,read_at)
       SELECT id, ?, ? FROM messages WHERE chat_id=? AND sender_id<>?
       AND NOT EXISTS(SELECT 1 FROM message_reads r WHERE r.message_id=messages.id AND r.user_id=?)`,
      [userId, nowTs, chatId, userId, userId]
    )
  );
  net.push({ kind: "read.add", rows: rows.map((r) => ({ message_id: r.id, user_id: userId, read_at: nowTs })) });
}
export interface ReadDetail { user_id: string; name: string; avatar: string | null; read_at: number }
export function readDetails(messageId: string, meId: string): ReadDetail[] {
  const rows = all<ReadDetail & { avatar: unknown }>(
    "SELECT r.user_id, r.read_at, u.name, u.avatar FROM message_reads r JOIN users u ON u.id=r.user_id WHERE r.message_id=? AND r.user_id<>? ORDER BY r.read_at ASC",
    [messageId, meId]
  );
  return onlyVisibleReads(rows, readReceiptsEnabled).map((r) => ({ ...r, avatar: typeof r.avatar === "string" ? r.avatar : null }));
}

/* ---------- опросы ---------- */
export function pollVotesForChat(chatId: string): VoteRow[] {
  return all<VoteRow>("SELECT v.* FROM poll_votes v JOIN messages m ON m.id=v.message_id WHERE m.chat_id=?", [chatId]);
}
export function vote(messageId: string, userId: string, optionId: string): void {
  const existing = get<{ option_id: string }>("SELECT option_id FROM poll_votes WHERE message_id=? AND user_id=?", [messageId, userId]);
  if (existing && existing.option_id === optionId) {
    mutate((d) => d.run("DELETE FROM poll_votes WHERE message_id=? AND user_id=?", [messageId, userId]));
    net.push({ kind: "vote.del", message_id: messageId, user_id: userId });
  } else {
    const nowTs = Date.now();
    mutate((d) => d.run("INSERT OR REPLACE INTO poll_votes(message_id,user_id,option_id,created_at) VALUES(?,?,?,?)", [messageId, userId, optionId, nowTs]));
    net.push({ kind: "vote.set", message_id: messageId, user_id: userId, option_id: optionId, created_at: nowTs });
  }
}

/* ---------- закреплённые сообщения ---------- */
export function pinnedMessagesForChat(chatId: string): PinnedMessageRow[] {
  return all<PinnedMessageRow>("SELECT * FROM pinned_messages WHERE chat_id=? ORDER BY pinned_at ASC", [chatId]);
}
export function pinMessage(chatId: string, messageId: string, userId: string): void {
  const id = uid();
  const nowTs = Date.now();
  mutate((d) => d.run("INSERT OR IGNORE INTO pinned_messages(id,chat_id,message_id,pinned_by,pinned_at) VALUES(?,?,?,?,?)", [id, chatId, messageId, userId, nowTs]));
  net.push({ kind: "pinmsg.add", row: { id, chat_id: chatId, message_id: messageId, pinned_by: userId, pinned_at: nowTs } });
}
export function unpinMessage(chatId: string, messageId: string): void {
  mutate((d) => d.run("DELETE FROM pinned_messages WHERE chat_id=? AND message_id=?", [chatId, messageId]));
  net.push({ kind: "pinmsg.del", chat_id: chatId, message_id: messageId });
}

/* ---------- черновики ---------- */
export function getDraftSafe(userId: string, chatId: string): string {
  return get<{ text: string }>("SELECT text FROM drafts WHERE user_id=? AND chat_id=?", [userId, chatId])?.text ?? "";
}
export function setDraft(userId: string, chatId: string, text: string): void {
  const t = text.trim();
  if (!t) {
    mutate((d) => d.run("DELETE FROM drafts WHERE user_id=? AND chat_id=?", [userId, chatId]));
    net.push({ kind: "draft.del", user_id: userId, chat_id: chatId });
  } else {
    const nowTs = Date.now();
    mutate((d) => d.run("INSERT OR REPLACE INTO drafts(user_id,chat_id,text,updated_at) VALUES(?,?,?,?)", [userId, chatId, t, nowTs]));
    net.push({ kind: "draft.set", row: { user_id: userId, chat_id: chatId, text: t, updated_at: nowTs } });
  }
}

/* ---------- поиск ---------- */
export function searchInChat(chatId: string, q: string): MessageRow[] {
  const s = `%${q.trim().toLowerCase()}%`;
  return all<Record<string, unknown>>("SELECT * FROM messages WHERE chat_id=? AND kind IN ('text','image') AND LOWER(text) LIKE ? ORDER BY created_at DESC LIMIT 30", [chatId, s]).map(normMsg);
}
export interface MessageSearchHit { id: string; chat_id: string; text: string; kind: string; created_at: number; chat_title: string; chat_type: string }
export function searchMessages(meId: string, q: string): MessageSearchHit[] {
  const s = `%${q.trim().toLowerCase()}%`;
  return all<MessageSearchHit>(
    `SELECT m.id, m.chat_id, m.text, m.kind, m.created_at, c.title AS chat_title, c.type AS chat_type
     FROM messages m JOIN chat_members cm ON cm.chat_id=m.chat_id JOIN chats c ON c.id=m.chat_id
     WHERE cm.user_id=? AND m.kind IN ('text','image') AND LOWER(m.text) LIKE ? ORDER BY m.created_at DESC LIMIT 25`,
    [meId, s]
  );
}

/* ---------- друзья ---------- */
export function listFriends(meId: string): Array<UserRow & { added_at: number }> {
  return all<RawUser & { added_at: number }>(
    "SELECT u.*, f.created_at AS added_at FROM friends f JOIN users u ON u.id=f.friend_id WHERE f.user_id=? ORDER BY u.name",
    [meId]
  ).map(toUser as unknown as (r: RawUser & { added_at: number }) => UserRow & { added_at: number });
}
export function isFriend(meId: string, otherId: string): boolean {
  return !!get("SELECT 1 FROM friends WHERE user_id=? AND friend_id=?", [meId, otherId]);
}
export function addFriend(meId: string, otherId: string): void {
  const nowTs = Date.now();
  mutate((d) => d.run("INSERT OR IGNORE INTO friends(user_id,friend_id,created_at) VALUES(?,?,?)", [meId, otherId, nowTs]));
  net.push({ kind: "friend.add", row: { user_id: meId, friend_id: otherId, created_at: nowTs } });
}
export function removeFriend(meId: string, otherId: string): void {
  mutate((d) => d.run("DELETE FROM friends WHERE user_id=? AND friend_id=?", [meId, otherId]));
  net.push({ kind: "friend.del", user_id: meId, friend_id: otherId });
}

/* ---------- истории ---------- */
function normStory(s: Record<string, unknown>): StoryRow {
  return {
    id: String(s.id), user_id: String(s.user_id), data: String(s.data ?? ""),
    caption: s.caption == null ? null : String(s.caption),
    created_at: Number(s.created_at) || 0,
    duration_h: Number(s.duration_h) || 24,
    privacy: (["all", "friends", "private"].includes(String(s.privacy)) ? String(s.privacy) : "all") as StoryRow["privacy"],
    saved: Number(s.saved) === 1,
  };
}
export function publishStory(userId: string, dataUrl: string, caption: string, durationH: number, privacy: StoryRow["privacy"], saved: boolean): StoryRow {
  const row: StoryRow = { id: uid(), user_id: userId, data: dataUrl, caption: caption || null, created_at: Date.now(), duration_h: durationH, privacy, saved };
  mutate((d) =>
    d.run("INSERT INTO stories(id,user_id,data,caption,created_at,duration_h,privacy,saved) VALUES(?,?,?,?,?,?,?,?)",
      [row.id, row.user_id, row.data, row.caption, row.created_at, row.duration_h, row.privacy, row.saved ? 1 : 0])
  );
  net.push({ kind: "story.add", row: { ...row, saved: row.saved ? 1 : 0 } });
  return row;
}
export function deleteStory(id: string): void {
  mutate((d) => {
    d.run("DELETE FROM stories WHERE id=?", [id]);
    d.run("DELETE FROM story_views WHERE story_id=?", [id]);
  });
  net.push({ kind: "story.del", id });
}
export function toggleStorySaved(id: string): void {
  const cur = get<{ saved: number }>("SELECT saved FROM stories WHERE id=?", [id]);
  if (!cur) return;
  const next = Number(cur.saved) === 1 ? 0 : 1;
  mutate((d) => d.run("UPDATE stories SET saved=? WHERE id=?", [next, id]));
  net.push({ kind: "story.update", id, saved: next });
}
export function storyIsVisible(s: StoryRow, viewerId: string): boolean {
  if (s.user_id === viewerId) return true;
  if (s.privacy === "private") return false;
  if (s.privacy === "friends" && !isFriend(s.user_id, viewerId)) return false;
  const active = s.created_at + s.duration_h * 3600000 > Date.now();
  if (active) return true;
  return s.saved; // сохранённые видны и после истечения срока
}
/** Активные истории для ленты (свои + чужие видимые). */
export function visibleStories(meId: string): StoryRow[] {
  const nowTs = Date.now();
  const rows = all<Record<string, unknown>>("SELECT * FROM stories ORDER BY created_at DESC").map(normStory);
  return rows.filter((s) => s.created_at + s.duration_h * 3600000 > nowTs && storyIsVisible(s, meId));
}
/** Истории для профиля: автору — все активные + все сохранённые; другим — только видимые. */
export function userProfileStories(userId: string, viewerId: string): StoryRow[] {
  const rows = all<Record<string, unknown>>("SELECT * FROM stories WHERE user_id=? ORDER BY created_at DESC", [userId]).map(normStory);
  if (userId === viewerId) {
    const nowTs = Date.now();
    return rows.filter((s) => s.saved || s.created_at + s.duration_h * 3600000 > nowTs);
  }
  return rows.filter((s) => storyIsVisible(s, viewerId));
}
export function markStoryViewed(storyId: string, viewerId: string): void {
  const nowTs = Date.now();
  mutate((d) => d.run("INSERT OR IGNORE INTO story_views(story_id,user_id,viewed_at) VALUES(?,?,?)", [storyId, viewerId, nowTs]));
  net.push({ kind: "storyview.add", row: { story_id: storyId, user_id: viewerId, viewed_at: nowTs } });
}
export interface StoryViewDetail { user_id: string; name: string; avatar: string | null; viewed_at: number }
export function storyViews(storyId: string): StoryViewDetail[] {
  return all<StoryViewDetail & { avatar: unknown }>(
    "SELECT v.user_id, v.viewed_at, u.name, u.avatar FROM story_views v JOIN users u ON u.id=v.user_id WHERE v.story_id=? ORDER BY v.viewed_at DESC",
    [storyId]
  ).map((r) => ({ ...r, avatar: typeof r.avatar === "string" ? r.avatar : null }));
}

/* ---------- медиа ---------- */
export function chatMedia(chatId: string): MessageRow[] {
  return listMessages(chatId).filter((m) => m.kind === "image" || m.kind === "video" || m.kind === "file" || m.kind === "audio");
}
export function myMedia(meId: string): MessageRow[] {
  return listMessages(meId).filter((m) => m.sender_id === meId && (m.kind === "image" || m.kind === "video" || m.kind === "file" || m.kind === "audio"));
}
export function myFiles(meId: string): MessageRow[] {
  return all<Record<string, unknown>>("SELECT * FROM messages WHERE sender_id=? AND kind='file' ORDER BY created_at DESC LIMIT 120", [meId]).map(normMsg);
}

/* ---------- разное ---------- */
export function userLastSeen(userId: string): number {
  return get<{ last_seen: number }>("SELECT last_seen FROM users WHERE id=?", [userId])?.last_seen ?? 0;
}
export function stats(): { users: number; chats: number; messages: number } {
  return {
    users: get<{ n: number }>("SELECT COUNT(*) n FROM users")?.n ?? 0,
    chats: get<{ n: number }>("SELECT COUNT(*) n FROM chats")?.n ?? 0,
    messages: get<{ n: number }>("SELECT COUNT(*) n FROM messages")?.n ?? 0,
  };
}

/* ---------- отложенные сообщения ---------- */
export function deliverScheduledDue(): void {
  if (!db) return;
  /* Лёгкий запрос БЕЗ file_data — иначе каждые 30 секунд копировались бы
     мегабайты вложений из всех сообщений (это и вызывало подвисания интерфейса). */
  const rows = all<Record<string, unknown>>(
    "SELECT id,chat_id,sender_id,kind,text,extra,created_at FROM messages WHERE extra IS NOT NULL AND extra LIKE '%scheduledAt%' AND extra NOT LIKE '%delivered%'"
  );
  if (rows.length === 0) return;
  const t = Date.now();
  for (const r of rows) {
    const m = normMsg(r);
    const ex = parseExtra(m);
    if (!ex.scheduledAt || ex.delivered || ex.scheduledAt > t) continue;
    const next: MessageRow = { ...m, extra: JSON.stringify({ ...ex, delivered: t }) };
    const sender = getUser(m.sender_id);
    mutate((d) => d.run("UPDATE messages SET extra=? WHERE id=?", [next.extra, m.id]),
      { chatId: m.chat_id, senderId: m.sender_id, senderName: sender?.name ?? "", preview: m.text || "Сообщение", kind: m.kind });
    net.push({ kind: "msg.upsert", row: next }, { chatId: m.chat_id, senderId: m.sender_id, senderName: sender?.name ?? "", preview: m.text || "Сообщение", kind: m.kind });
  }
}
let schedulerStarted = false;
export function startScheduledPoller(): void {
  if (schedulerStarted) return;
  schedulerStarted = true;
  window.setInterval(() => { try { deliverScheduledDue(); } catch { /* игнорируем */ } }, 30000);
}

/* ======================= СИНХРОНИЗАЦИЯ ======================= */
type SyncOpLike = { kind: string } & Record<string, unknown>;
const str = (v: unknown): string | null => (v == null ? null : String(v));
const num = (v: unknown): number => Number(v) || 0;
/** Читает поле из плоского объекта ИЛИ из вложенного row (сервер шлёт по-разному). */
const g = (o: SyncOpLike, k: string): unknown => (o.row && typeof o.row === "object" ? (o.row as Record<string, unknown>)[k] ?? o[k] : o[k]);

function applyOpLocal(o: SyncOpLike, d: Database): void {
  switch (o.kind) {
    case "msg.upsert": {
      const r = (o.row ?? o) as Record<string, unknown>;
      d.run(
        `INSERT INTO messages(id,chat_id,sender_id,kind,text,file_name,file_mime,file_data,file_ref,created_at,reply_to,edited,forwarded_from,extra)
         VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)
         ON CONFLICT(id) DO UPDATE SET text=excluded.text, file_name=excluded.file_name, file_mime=excluded.file_mime,
         file_data=COALESCE(excluded.file_data,messages.file_data), file_ref=COALESCE(excluded.file_ref,messages.file_ref),
         reply_to=excluded.reply_to, edited=excluded.edited, forwarded_from=excluded.forwarded_from, extra=excluded.extra`,
        [str(r.id), str(r.chat_id), str(r.sender_id), str(r.kind) ?? "text", str(r.text), str(r.file_name), str(r.file_mime), str(r.file_data), str(r.file_ref), num(r.created_at), str(r.reply_to), num(r.edited), str(r.forwarded_from), str(r.extra)]
      );
      break;
    }
    case "msg.delete": {
      const id = str(g(o, "id"));
      d.run("DELETE FROM messages WHERE id=?", [id]);
      d.run("DELETE FROM reactions WHERE message_id=?", [id]);
      d.run("DELETE FROM message_reads WHERE message_id=?", [id]);
      d.run("DELETE FROM message_deliveries WHERE message_id=?", [id]);
      break;
    }
    case "msg.update": {
      const id = str(g(o, "id")) ?? "";
      const result = d.run(
        `UPDATE messages SET text=COALESCE(?,text), file_name=COALESCE(?,file_name), file_mime=COALESCE(?,file_mime), file_data=COALESCE(?,fileData), file_ref=COALESCE(?,file_ref), edited=1 WHERE id=?`,
        [str(o.text), str(o.fileName), str(o.fileMime), str(o.fileData), str(o.fileRef), str(o.id)]
      ) as unknown as { changes: number };
      // If no rows were updated, the message doesn't exist locally yet — request a refetch
      if (result.changes === 0) {
        console.warn("[db] msg.update affected 0 rows, scheduling refetch for", id);
        setTimeout(() => { void net.fetchMessage(id); }, 0);
      }
      break;
    }
    case "react.set":
      d.run("INSERT OR REPLACE INTO reactions(message_id,user_id,emoji,created_at) VALUES(?,?,?,?)", [str(g(o, "message_id")), str(g(o, "user_id")), str(g(o, "emoji")), num(g(o, "created_at"))]);
      break;
    case "react.del":
      d.run("DELETE FROM reactions WHERE message_id=? AND user_id=?", [str(g(o, "message_id")), str(g(o, "user_id"))]);
      break;
    case "read.add": {
      const rows = (o.rows as Array<Record<string, unknown>>) ?? [];
      rows.forEach((r) => d.run("INSERT OR IGNORE INTO message_reads(message_id,user_id,read_at) VALUES(?,?,?)", [str(r.message_id), str(r.user_id), num(r.read_at)]));
      break;
    }
    case "delivery.add": {
      const rows = (o.rows as Array<Record<string, unknown>>) ?? [];
      rows.forEach((r) => d.run("INSERT OR IGNORE INTO message_deliveries(message_id,user_id,delivered_at) VALUES(?,?,?)", [str(r.message_id), str(r.user_id), num(r.delivered_at)]));
      break;
    }
    case "chat.upsert": {
      const r = (o.row ?? o) as Record<string, unknown>;
      d.run("INSERT OR IGNORE INTO chats(id,type,title,avatar,description,privacy,invite_link,created_by,created_at) VALUES(?,?,?,?,?,?,?,?,?)",
        [str(r.id), str(r.type), str(r.title), str(r.avatar), str(r.description) ?? "", str(r.privacy) ?? "public", str(r.invite_link), str(r.created_by), num(r.created_at)]);
      const members = (o.members as Array<Record<string, unknown>>) ?? [];
      members.forEach((m) => d.run("INSERT OR IGNORE INTO chat_members(chat_id,user_id,role,joined_at) VALUES(?,?,?,?)", [str(m.chat_id), str(m.user_id), str(m.role) ?? "member", num(m.joined_at)]));
      break;
    }
    case "chat.rename":
      d.run("UPDATE chats SET title=? WHERE id=?", [str(o.title), str(o.id)]);
      break;
    case "chat.meta": {
      const cid = str(g(o, "chat_id"));
      const ti = g(o, "title"); if (ti != null) d.run("UPDATE chats SET title=? WHERE id=?", [str(ti), cid]);
      const av = g(o, "avatar"); if (av !== null && av !== undefined) d.run("UPDATE chats SET avatar=? WHERE id=?", [str(av), cid]);
      const de = g(o, "description"); if (de != null) d.run("UPDATE chats SET description=? WHERE id=?", [str(de), cid]);
      const pr = g(o, "privacy"); if (pr != null) d.run("UPDATE chats SET privacy=? WHERE id=?", [str(pr), cid]);
      if ("inviteLink" in o) d.run("UPDATE chats SET invite_link=? WHERE id=?", [str(g(o, "inviteLink")), cid]);
      break;
    }
    case "member.role":
      d.run("UPDATE chat_members SET role=? WHERE chat_id=? AND user_id=?", [str(g(o, "role")), str(g(o, "chat_id")), str(g(o, "user_id"))]);
      break;
    case "chat.delete": {
      const cid = str(g(o, "chat_id"));
      d.run("DELETE FROM message_deliveries WHERE message_id IN (SELECT id FROM messages WHERE chat_id=?)", [cid]);
      d.run("DELETE FROM messages WHERE chat_id=?", [cid]);
      d.run("DELETE FROM chat_members WHERE chat_id=?", [cid]);
      d.run("DELETE FROM pinned_chats WHERE chat_id=?", [cid]);
      d.run("DELETE FROM archived_chats WHERE chat_id=?", [cid]);
      d.run("DELETE FROM muted_chats WHERE chat_id=?", [cid]);
      d.run("DELETE FROM pinned_messages WHERE chat_id=?", [cid]);
      d.run("DELETE FROM drafts WHERE chat_id=?", [cid]);
      d.run("DELETE FROM chats WHERE id=?", [cid]);
      break;
    }
    case "member.add":
      d.run("INSERT OR IGNORE INTO chat_members(chat_id,user_id,role,joined_at) VALUES(?,?,?,?)", [str(g(o, "chat_id")), str(g(o, "user_id")), str(g(o, "role")) ?? "member", num(g(o, "joined_at"))]);
      break;
    case "member.remove":
      d.run("DELETE FROM chat_members WHERE chat_id=? AND user_id=?", [str(g(o, "chat_id")), str(g(o, "user_id"))]);
      break;
    case "pin.set":
      d.run("INSERT OR REPLACE INTO pinned_chats(user_id,chat_id,pinned_at) VALUES(?,?,?)", [str(g(o, "user_id")), str(g(o, "chat_id")), num(g(o, "pinned_at"))]);
      break;
    case "pin.del":
      d.run("DELETE FROM pinned_chats WHERE user_id=? AND chat_id=?", [str(g(o, "user_id")), str(g(o, "chat_id"))]);
      break;
    case "draft.set":
      d.run("INSERT OR REPLACE INTO drafts(user_id,chat_id,text,updated_at) VALUES(?,?,?,?)", [str(g(o, "user_id")), str(g(o, "chat_id")), str(g(o, "text")), num(g(o, "updated_at"))]);
      break;
    case "draft.del":
      d.run("DELETE FROM drafts WHERE user_id=? AND chat_id=?", [str(g(o, "user_id")), str(g(o, "chat_id"))]);
      break;
    case "vote.set":
      d.run("INSERT OR REPLACE INTO poll_votes(message_id,user_id,option_id,created_at) VALUES(?,?,?,?)", [str(g(o, "message_id")), str(g(o, "user_id")), str(g(o, "option_id")), num(g(o, "created_at"))]);
      break;
    case "vote.del":
      d.run("DELETE FROM poll_votes WHERE message_id=? AND user_id=?", [str(g(o, "message_id")), str(g(o, "user_id"))]);
      break;
    case "pinmsg.add": {
      const r = (o.row ?? o) as Record<string, unknown>;
      d.run("INSERT OR IGNORE INTO pinned_messages(id,chat_id,message_id,pinned_by,pinned_at) VALUES(?,?,?,?,?)", [str(r.id), str(r.chat_id), str(r.message_id), str(r.pinned_by), num(r.pinned_at)]);
      break;
    }
    case "pinmsg.del":
      d.run("DELETE FROM pinned_messages WHERE chat_id=? AND message_id=?", [str(g(o, "chat_id")), str(g(o, "message_id"))]);
      break;
    case "archive.set":
      d.run("INSERT OR REPLACE INTO archived_chats(user_id,chat_id,archived_at) VALUES(?,?,?)", [str(g(o, "user_id")), str(g(o, "chat_id")), num(g(o, "archived_at"))]);
      break;
    case "archive.del":
      d.run("DELETE FROM archived_chats WHERE user_id=? AND chat_id=?", [str(g(o, "user_id")), str(g(o, "chat_id"))]);
      break;
    case "mute.set":
      d.run("INSERT OR IGNORE INTO muted_chats(user_id,chat_id) VALUES(?,?)", [str(g(o, "user_id")), str(g(o, "chat_id"))]);
      break;
    case "mute.del":
      d.run("DELETE FROM muted_chats WHERE user_id=? AND chat_id=?", [str(g(o, "user_id")), str(g(o, "chat_id"))]);
      break;
    case "friend.add": {
      const r = (o.row ?? o) as Record<string, unknown>;
      d.run("INSERT OR IGNORE INTO friends(user_id,friend_id,created_at) VALUES(?,?,?)", [str(r.user_id), str(r.friend_id), num(r.created_at)]);
      break;
    }
    case "friend.del":
      d.run("DELETE FROM friends WHERE user_id=? AND friend_id=?", [str(g(o, "user_id")), str(g(o, "friend_id"))]);
      break;
    case "story.add": {
      const r = (o.row ?? o) as Record<string, unknown>;
      d.run("INSERT OR IGNORE INTO stories(id,user_id,data,caption,created_at,duration_h,privacy,saved) VALUES(?,?,?,?,?,?,?,?)",
        [str(r.id), str(r.user_id), str(r.data), str(r.caption), num(r.created_at), num(r.duration_h) || 24, str(r.privacy) ?? "all", num(r.saved)]);
      break;
    }
    case "story.update":
      d.run("UPDATE stories SET saved=? WHERE id=?", [num(o.saved), str(o.id)]);
      break;
    case "story.del": {
      const id = str(g(o, "id"));
      d.run("DELETE FROM stories WHERE id=?", [id]);
      d.run("DELETE FROM story_views WHERE story_id=?", [id]);
      break;
    }
    case "storyview.add": {
      const r = (o.row ?? o) as Record<string, unknown>;
      d.run("INSERT OR IGNORE INTO story_views(story_id,user_id,viewed_at) VALUES(?,?,?)", [str(r.story_id), str(r.user_id), num(r.viewed_at)]);
      break;
    }
    case "user.upsert": {
      const r = (o.row ?? o) as Record<string, unknown>;
      d.run(
        `INSERT INTO users(id,name,username,pass_hash,salt,avatar,status,created_at,last_seen,terms_accepted,privacy_accepted,legal_version,legal_accepted_at,is_admin) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)
         ON CONFLICT(id) DO UPDATE SET name=excluded.name, username=excluded.username, avatar=excluded.avatar, status=excluded.status, last_seen=excluded.last_seen`,
        [str(r.id), str(r.name), str(r.username), str(r.pass_hash) ?? "", str(r.salt) ?? "", str(r.avatar), str(r.status) ?? "", num(r.created_at), num(r.last_seen), num(r.terms_accepted), num(r.privacy_accepted), str(r.legal_version), num(r.legal_accepted_at), num(r.is_admin)]
      );
      break;
    }
    case "user.patch": {
      const r = (o.row ?? o) as Record<string, unknown>;
      d.run("UPDATE users SET name=COALESCE(?,name), username=COALESCE(?,username), status=COALESCE(?,status), avatar=COALESCE(?,avatar), last_seen=COALESCE(?,last_seen) WHERE id=?",
        [str(r.name), str(r.username), str(r.status), str(r.avatar), str(r.last_seen), str(r.id)]);
      break;
    }
    case "settings.upsert": {
      const r = (o.row ?? o) as Record<string, unknown>;
      const uid = str(r.user_id);
      if (!uid) break;
      /* Сервер присылает чужие настройки урезанными (только приватные
         переключатели), поэтому prefs объединяем с уже известными, а
         отсутствующие поля не затираем значениями по умолчанию. */
      let prefsJson: string | null = null;
      if (r.prefs != null) {
        let prev: Record<string, unknown> = {};
        const stmt = d.prepare("SELECT prefs FROM settings WHERE user_id=?");
        stmt.bind([uid]);
        let raw: unknown = null;
        if (stmt.step()) raw = stmt.getAsObject().prefs;
        stmt.free();
        if (raw) { try { prev = JSON.parse(String(raw)) as Record<string, unknown>; } catch { prev = {}; } }
        try { prefsJson = JSON.stringify({ ...prev, ...(JSON.parse(String(r.prefs)) as Record<string, unknown>) }); }
        catch { prefsJson = String(r.prefs); }
      }
      d.run("INSERT OR IGNORE INTO settings(user_id) VALUES(?)", [uid]);
      d.run(
        `UPDATE settings SET theme=COALESCE(?,theme), sound=COALESCE(?,sound),
         notifications=COALESCE(?,notifications), glass=COALESCE(?,glass),
         calls_seen=COALESCE(?,calls_seen), prefs=COALESCE(?,prefs) WHERE user_id=?`,
        [str(r.theme), r.sound == null ? null : num(r.sound), r.notifications == null ? null : num(r.notifications),
          r.glass == null ? null : num(r.glass), r.calls_seen == null ? null : num(r.calls_seen), prefsJson, uid]
      );
      break;
    }
    default:
      break;
  }
}

let chatResyncTimer: ReturnType<typeof setTimeout> | null = null;
function scheduleChatResync(): void {
  if (!serverMode) return;
  if (chatResyncTimer) return;
  chatResyncTimer = setTimeout(() => {
    chatResyncTimer = null;
    void resyncNow();
  }, 1200);
}

function applyRemoteOp(op: SyncOpLike): void {
  if (!db) return;
  try {
    applyOpLocal(op, db);
    /* Новый чат/участник может ссылаться на пользователя, которого ещё нет в
       локальном кэше (в списке чатов он отобразится как «Чат»). Один отложенный
       ресинк подтягивает снапшот и заполняет имена/аватары. */
    if (op.kind === "chat.upsert" || op.kind === "member.add") scheduleChatResync();
    /* Живое сообщение подтверждаем сразу при получении, не дожидаясь, пока
       получатель откроет чат: иначе отправитель долго видит одну галочку. */
    if (op.kind === "msg.upsert" && currentUser) {
      const r = (op.row ?? op) as Record<string, unknown>;
      const id = r.id == null ? "" : String(r.id);
      if (id && String(r.sender_id ?? "") !== currentUser) markMessagesDelivered([id], currentUser);
    }
    if (!serverMode) {
      if (typeof BroadcastChannel !== "undefined" && channel) {
        persist();
        try { channel.postMessage({ t: "db", src: net.getClientId() }); } catch { /* игнорируем */ }
      } else {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (window as any).__maxandraPersist?.();
      }
    }
    emit();
  } catch (e) {
    console.warn("[db] applyOp failed:", op.kind, e);
  }
}

function importSnapshot(s: net.Snapshot): void {
  if (!db) return;
  try {
    /* Сохраняем локальные сообщения, которые ещё не подтвердил сервер
       («Отправляется…»/«Не отправлено»): снапшот их не содержит, а без этого
       они бы бесследно исчезали после переподключения/ресинхронизации. */
    const pending: MessageRow[] = [];
    if (sendStates.size) {
      for (const id of sendStates.keys()) {
        const m = get<MessageRow>("SELECT * FROM messages WHERE id=?", [id]);
        if (m) pending.push(m);
      }
    }
    for (const t of ["users", "chats", "chat_members", "messages", "message_reads", "message_deliveries", "reactions", "settings",
      "pinned_chats", "drafts", "poll_votes", "pinned_messages", "archived_chats", "muted_chats", "friends", "stories", "story_views"]) {
      db.run(`DELETE FROM ${t}`);
    }
    const ins = {
      user: db.prepare("INSERT OR REPLACE INTO users(id,name,username,pass_hash,salt,avatar,status,created_at,last_seen,terms_accepted,privacy_accepted,legal_version,legal_accepted_at,is_admin) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)"),
      chat: db.prepare("INSERT OR REPLACE INTO chats(id,type,title,avatar,description,privacy,invite_link,created_by,created_at) VALUES(?,?,?,?,?,?,?,?,?)"),
      member: db.prepare("INSERT OR REPLACE INTO chat_members(chat_id,user_id,role,joined_at) VALUES(?,?,?,?)"),
      msg: db.prepare("INSERT OR REPLACE INTO messages(id,chat_id,sender_id,kind,text,file_name,file_mime,file_data,file_ref,created_at,reply_to,edited,forwarded_from,extra) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)"),
      read: db.prepare("INSERT OR REPLACE INTO message_reads(message_id,user_id,read_at) VALUES(?,?,?)"),
      delivery: db.prepare("INSERT OR REPLACE INTO message_deliveries(message_id,user_id,delivered_at) VALUES(?,?,?)"),
      react: db.prepare("INSERT OR REPLACE INTO reactions(message_id,user_id,emoji,created_at) VALUES(?,?,?,?)"),
      set: db.prepare("INSERT OR REPLACE INTO settings(user_id,theme,sound,notifications,glass,calls_seen,prefs) VALUES(?,?,?,?,?,?,?)"),
      pin: db.prepare("INSERT OR REPLACE INTO pinned_chats(user_id,chat_id,pinned_at) VALUES(?,?,?)"),
      draft: db.prepare("INSERT OR REPLACE INTO drafts(user_id,chat_id,text,updated_at) VALUES(?,?,?,?)"),
      vote: db.prepare("INSERT OR REPLACE INTO poll_votes(message_id,user_id,option_id,created_at) VALUES(?,?,?,?)"),
      pinmsg: db.prepare("INSERT OR REPLACE INTO pinned_messages(id,chat_id,message_id,pinned_by,pinned_at) VALUES(?,?,?,?,?)"),
      arch: db.prepare("INSERT OR REPLACE INTO archived_chats(user_id,chat_id,archived_at) VALUES(?,?,?)"),
      mute: db.prepare("INSERT OR REPLACE INTO muted_chats(user_id,chat_id) VALUES(?,?)"),
      friend: db.prepare("INSERT OR REPLACE INTO friends(user_id,friend_id,created_at) VALUES(?,?,?)"),
      story: db.prepare("INSERT OR REPLACE INTO stories(id,user_id,data,caption,created_at,duration_h,privacy,saved) VALUES(?,?,?,?,?,?,?,?)"),
      sview: db.prepare("INSERT OR REPLACE INTO story_views(story_id,user_id,viewed_at) VALUES(?,?,?)"),
    };
    /* is_admin обязан пережить импорт снапшота: иначе после перезагрузки
       администратор теряет доступ к админ-центру (кнопка исчезает, /admin
       отвечает «Доступ запрещён»). */
    for (const u of s.users) ins.user.run([str(u.id), str(u.name), str(u.username), str(u.pass_hash) ?? "", str(u.salt) ?? "", str(u.avatar), str(u.status) ?? "", num(u.created_at), num(u.last_seen), num(u.terms_accepted), num(u.privacy_accepted), str(u.legal_version) ?? "", num(u.legal_accepted_at), num(u.is_admin)]);
    for (const c of s.chats) ins.chat.run([str(c.id), str(c.type), str(c.title), str(c.avatar), str(c.description) ?? "", str(c.privacy) ?? "public", str(c.invite_link), str(c.created_by), num(c.created_at)]);
    for (const m of s.members) ins.member.run([str(m.chat_id), str(m.user_id), str(m.role) ?? "member", num(m.joined_at)]);
    for (const m of s.messages) ins.msg.run([str(m.id), str(m.chat_id), str(m.sender_id), str(m.kind), str(m.text), str(m.file_name), str(m.file_mime), str(m.file_data), str(m.file_ref), num(m.created_at), str(m.reply_to), num(m.edited), str(m.forwarded_from), str(m.extra)]);
    for (const r of s.reads) ins.read.run([str(r.message_id), str(r.user_id), num(r.read_at)]);
    for (const r of s.deliveries ?? []) ins.delivery.run([str(r.message_id), str(r.user_id), num(r.delivered_at)]);
    for (const r of s.reactions) ins.react.run([str(r.message_id), str(r.user_id), str(r.emoji), num(r.created_at)]);
    for (const st of s.settings) ins.set.run([str(st.user_id), str(st.theme) ?? "midnight", num(st.sound), num(st.notifications), num(st.glass), num(st.calls_seen), str(st.prefs) ?? "{}"]);
    for (const p of s.pinned) ins.pin.run([str(p.user_id), str(p.chat_id), num(p.pinned_at)]);
    for (const dr of s.drafts) ins.draft.run([str(dr.user_id), str(dr.chat_id), str(dr.text), num(dr.updated_at)]);
    for (const v of s.votes ?? []) ins.vote.run([str(v.message_id), str(v.user_id), str(v.option_id), num(v.created_at)]);
    for (const p of s.pinnedMessages ?? []) ins.pinmsg.run([str(p.id), str(p.chat_id), str(p.message_id), str(p.pinned_by), num(p.pinned_at)]);
    for (const a of s.archived ?? []) ins.arch.run([str(a.user_id), str(a.chat_id), num(a.archived_at)]);
    for (const mu of s.muted ?? []) ins.mute.run([str(mu.user_id), str(mu.chat_id)]);
    for (const f of s.friends ?? []) ins.friend.run([str(f.user_id), str(f.friend_id), num(f.created_at)]);
    for (const st of s.stories ?? []) ins.story.run([str(st.id), str(st.user_id), str(st.data), str(st.caption), num(st.created_at), num(st.duration_h) || 24, str(st.privacy) ?? "all", num(st.saved)]);
    for (const sv of s.storyViews ?? []) ins.sview.run([str(sv.story_id), str(sv.user_id), num(sv.viewed_at)]);
    for (const m of pending) {
      ins.msg.run([str(m.id), str(m.chat_id), str(m.sender_id), str(m.kind), str(m.text), str(m.file_name), str(m.file_mime), str(m.file_data), str(m.file_ref), num(m.created_at), str(m.reply_to), num(m.edited), str(m.forwarded_from), str(m.extra)]);
    }
    /* После снапшота подтверждаем доставку всего входящего: получатель мог не
       открывать чаты, но устройства сообщения уже получили. */
    if (currentUser) ackIncomingDeliveries(currentUser);
    emit();
  } catch (e) {
    console.warn("[db] snapshot import failed:", e);
  }
}