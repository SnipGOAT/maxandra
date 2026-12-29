/**
 * Слой данных MAXandra.
 * Настоящая SQLite (sql.js — официальный SQLite в WASM).
 * Режимы: облачный (сервер — авторитетная копия, снапшот + WebSocket) и
 * автономный (IndexedDB + BroadcastChannel между окнами).
 */
import type { Database, SqlJsStatic, SqlValue } from "sql.js";
import wasmUrl from "sql.js/dist/sql-wasm.wasm?url";
import { b64decode, b64encode, uid, sanitizeDisplayName, normalizePhoneNumber, playUiSound } from "./utils";
import { onlyVisibleReads, groupAllRead } from "./realtime";
import { hashPassword, randomSaltHex } from "./crypto";
import { createLocalDbPersistence } from "./localDbPersistence";
import * as net from "./net";
import { DEFAULT_HOTKEYS } from "./hotkeys";
import type { HotkeyAction } from "./hotkeys";
import { isBirthdayToday, calculateAge } from "./birthDate";
import { DEFAULT_ENERGY_SAVING, normalizeEnergySaving } from "./energySaving";
import type { EnergySavingPrefs } from "./energySaving";

import { translate as __t } from "./i18n";

const DB_KEY = "maxandra.db.v1";
const SETTINGS_CACHE = "maxandra.settings.cache";

/* ======================= ТИПЫ ======================= */
export interface UserRow {
  id: string; name: string; username: string; avatar: string | null;
  /** Ссылка на загруженный видеоаватар (файл) или null. */
  video_avatar?: string | null;
  /** Дата рождения YYYY-MM-DD (показывается в профиле) и параметр её отображения владельцем профиля. */
  birth_date?: string | null;
  birth_date_display?: string | null;
  profile_stories_audience?: string | null;
  profile_saved_stories?: number | null;
  profile_avatars_visibility?: string | null;
  pinned_channel_id?: string | null;
  pinned_channel_visibility?: string | null;
  status: string; created_at: number; last_seen: number;
  phone: string | null; phone_verified: number;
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
  /** Автоскачивание медиа: "wifi" — только по Wi-Fi, "mobile" — всегда, "never" — никогда. */
  autoDownloadMedia: "wifi" | "mobile" | "never";
  /** Дефолтный таймер автоудаления для НОВЫХ чатов (секунды, 0 = выключено). Каждый чат можно переопределить в его настройках. */
  autoDeleteTimer: number;
  /** Автообновление нативного приложения (Tauri/Capacitor): проверка при входе и предложение установки. На вебе не применяется. */
  autoUpdate: boolean;
  /** Горячие клавиши на ПК: включены ли и персональные комбинации. */
  hotkeysEnabled: boolean;
  hotkeys: Record<HotkeyAction, string>;
  /** Продвинутое энергосбережение: какие анимации и эффекты запускать. */
  energySaving: EnergySavingPrefs;
  /** Язык интерфейса. */
  language: "ru" | "en";
  /** Куда сохранять скачанные файлы в нативном приложении. */
  downloadLocation: "ask" | "downloads" | "documents";
  /** Типы уведомлений: false выключает конкретный тип, остальные продолжают приходить. */
  notifyMessages: boolean;
  notifyReactions: boolean;
  notifyCalls: boolean;
  notifyLive: boolean;
  notifyFriends: boolean;
}
export const DEFAULT_PREFS: Prefs = {
  themeMode: "midnight", wallpaper: "none", enterSend: true,
  bgMotion: "lively", vibration: true, hideLastSeen: false, readReceipts: true, notifPreview: true,
  fontScale: 1, reducedMotion: false, autoDownloadMedia: "wifi", autoDeleteTimer: 0, autoUpdate: true,
  hotkeysEnabled: true, hotkeys: { ...DEFAULT_HOTKEYS },
  energySaving: { ...DEFAULT_ENERGY_SAVING },
  language: "ru", downloadLocation: "ask",
  notifyMessages: true, notifyReactions: true, notifyCalls: true, notifyLive: true, notifyFriends: true,
};
const NOTIF_TYPE_PREF: Record<string, keyof Prefs> = {
  message: "notifyMessages", mention: "notifyMessages",
  reaction: "notifyReactions", friend: "notifyFriends", contact: "notifyFriends",
  call: "notifyCalls", live: "notifyLive",
};
/** Включён ли этот тип уведомлений в настройках (неизвестные типы не блокируются). */
export function notifTypeEnabled(prefs: Partial<Prefs> | null | undefined, type: string): boolean {
  const key = NOTIF_TYPE_PREF[type];
  return !key || !prefs || prefs[key] !== false;
}
/** Мягкое слияние prefs из БД/кэша: вложенные объекты не теряют дефолтные ключи. */
export function mergePrefs(base: Prefs, patch?: Partial<Prefs> | null): Prefs {
  const p = patch ?? {};
  return {
    ...base,
    ...p,
    /* Уважаем сохранённые bgMotion/reducedMotion: патч перекрывает базу, база — запасной вариант.
       (Раньше эти два поля жёстко сбрасывались в дефолты — тумблер «Уменьшить движение» не сохранялся.) */
    hotkeys: { ...base.hotkeys, ...(p.hotkeys ?? {}) },
    energySaving: normalizeEnergySaving(p.energySaving ?? base.energySaving),
  };
}
export interface SettingsRow {
  theme: ThemeId; sound: boolean; notifications: boolean; glass: number; calls_seen: number; prefs: Prefs;
}
export interface MessageRow {
  id: string; chat_id: string; sender_id: string;
  kind: "text" | "image" | "album" | "file" | "voice" | "video" | "poll" | "audio" | "sticker" | "gif" | "location";
  text: string; file_name: string | null; file_mime: string | null; file_data: string | null;
  /** Ссылка на вложение, хранящееся файлом на сервере (/data/uploads). Приоритетнее file_data. */
  file_ref: string | null;
  created_at: number; reply_to: string | null; edited: number; forwarded_from: string | null; extra: string | null;
  /** send_at — время отправки (для запланированных/отложенных), ttl — таймер самоуничтожения (сек, для секретных чатов) */
  send_at: number; ttl: number;
  /** Комментарий к посту (id поста-родителя в том же чате); null/undefined — обычное сообщение/пост. */
  thread_post_id?: string | null;
}
export interface ReactionRow { message_id: string; user_id: string; emoji: string; created_at: number }
export interface VoteRow { message_id: string; user_id: string; option_id: string; created_at: number }
export interface PinnedMessageRow { id: string; chat_id: string; message_id: string; pinned_by: string; pinned_at: number }
export interface ChatListItem {
  id: string; type: "direct" | "group" | "channel"; title: string; avatar: string | null; videoAvatar: string | null; created_at: number;
  last: MessageRow | null; unread: number; other: UserRow | null;
  /** Последнее сообщение — моё: прочитано/доставлено хотя бы одним собеседником. */
  lastRead: boolean; lastDelivered: boolean;
  pinned: boolean; draft: string; archived: boolean; muted: boolean;
}
export interface ChatMeta {
  id: string; type: "direct" | "group" | "channel"; title: string; avatar: string | null;
  /** Видеоаватар группы/канала (file_ref) и общие обои чата (file_ref или preset:*). */
  videoAvatar: string | null; wallpaper: string | null;
  description: string; privacy: "public" | "private"; inviteLink: string | null;
  myRole: "owner" | "admin" | "moderator" | "member" | null;
  other: UserRow | null; members: Array<UserRow & { role: string; tag?: string }>;
  /** Таймер автоудаления сообщений в чате (сек, 0 = выключено). Только для владельца/админа. */
  autoDeleteTimer: number;
}
export interface StoryRow {
  id: string; user_id: string; data: string; caption: string | null;
  created_at: number; duration_h: number; privacy: "all" | "friends" | "private" | "chat"; saved: boolean;
  /** История от лица канала/группы (chat_id) — видна участникам чата. */
  chat_id?: string | null;
}
export interface StoryViewRow { story_id: string; user_id: string; viewed_at: number }
export interface StoryLikeRow { story_id: string; user_id: string; liked_at: number }
export interface FriendRow { user_id: string; friend_id: string; created_at: number }
export interface NotificationRow {
  id: string; user_id: string; type: string; title: string; body: string | null;
  payload: string | null; read: number; created_at: number;
}
export interface MsgInfo { chatId: string; senderId: string; senderName: string; preview: string; kind?: string }

/* ---------- НОВЫЕ ТИПЫ (стикеры, запланированные сообщения, секретные чаты, папки, ссылки, блокировки, сессии) ---------- */
export interface ChatFolderRow {
  id: string; user_id: string; title: string; emoji: string; created_at: number;
}
export interface ChatFolderChat { folder_id: string; chat_id: string; added_at: number }

export interface LinkPreviewRow {
  url: string; title: string | null; description: string | null; image_url: string | null;
  site_name: string | null; fetched_at: number;
}

export interface BlockedUserRow {
  user_id: string;
  blocked_user_id: string;
  blocked_at: number;
  name?: string | null;
  username?: string | null;
  avatar?: string | null;
}

/* ======================= ЯДРО ======================= */
let SQL: SqlJsStatic | null = null;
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
export function setCurrentUser(id: string | null) {
  if (id !== currentUser) { try { localStorage.removeItem(SETTINGS_CACHE); } catch { /* noop */ } }
  currentUser = id;
  /* Снапшот может прийти до восстановления текущего пользователя (тогда
     контактные имена легли под ключ anon) — переносим их в аккаунт. */
  try {
    if (id && typeof localStorage !== "undefined") {
      const anonKey = CONTACT_NAMES_PREFIX + "anon";
      const raw = localStorage.getItem(anonKey);
      if (raw) {
        const anon = loadMapByKey(anonKey);
        const mineKey = CONTACT_NAMES_PREFIX + id;
        const merged = { ...anon, ...loadMapByKey(mineKey) };
        saveMapByKey(mineKey, merged);
        localStorage.removeItem(anonKey);
      }
    }
  } catch { /* noop */ }
}
export function getCurrentUser(): string | null { return currentUser; }

/* Локальная база — в IndexedDB (без лимита localStorage ~5 МБ). Ошибки записи
   не глотаем: показываем пользователю событие, чтобы он знал о потере данных. */
const LOCAL_DB_NAME = "maxandra-local";
const LOCAL_DB_STORE = "kv";
const CORRUPT_BACKUP_PREFIX = DB_KEY + ".corrupt.";
let localDbPromise: Promise<IDBDatabase> | null = null;
function openLocalKvDb(): Promise<IDBDatabase> {
  if (localDbPromise) return localDbPromise;
  localDbPromise = new Promise((resolve, reject) => {
    const r = indexedDB.open(LOCAL_DB_NAME, 1);
    r.onupgradeneeded = () => { r.result.createObjectStore(LOCAL_DB_STORE); };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
  return localDbPromise;
}
async function idbLocalGet(key: string): Promise<Uint8Array | null> {
  const d = await openLocalKvDb();
  return await new Promise((resolve, reject) => {
    const rq = d.transaction(LOCAL_DB_STORE, "readonly").objectStore(LOCAL_DB_STORE).get(key);
    rq.onsuccess = () => {
      const v = rq.result;
      if (v instanceof Uint8Array) resolve(v);
      else if (v instanceof ArrayBuffer) resolve(new Uint8Array(v));
      else if (v instanceof Blob) void v.arrayBuffer().then((b) => resolve(new Uint8Array(b)), reject);
      else resolve(null);
    };
    rq.onerror = () => reject(rq.error);
  });
}
async function idbLocalPut(key: string, bytes: Uint8Array): Promise<void> {
  const d = await openLocalKvDb();
  await new Promise<void>((resolve, reject) => {
    const tx = d.transaction(LOCAL_DB_STORE, "readwrite");
    tx.objectStore(LOCAL_DB_STORE).put(bytes, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error("transaction aborted"));
  });
}
async function localKvGet(key: string): Promise<Uint8Array | null> {
  if (typeof indexedDB !== "undefined") return idbLocalGet(key);
  const raw = localStorage.getItem(key);
  return raw ? b64decode(raw) : null;
}
async function localKvPut(key: string, bytes: Uint8Array): Promise<void> {
  if (typeof indexedDB !== "undefined") return idbLocalPut(key, bytes);
  localStorage.setItem(key, b64encode(bytes));
}
let lastStorageErrorAt = 0;
function reportStorageError(title: string, detail?: unknown): void {
  const text = typeof detail === "string" ? detail : detail instanceof Error ? detail.message : undefined;
  console.error("[storage]", title, detail ?? "");
  if (typeof window === "undefined") return;
  const now = Date.now();
  if (now - lastStorageErrorAt < 4000) return;
  lastStorageErrorAt = now;
  try { window.dispatchEvent(new CustomEvent("maxandra:storage-error", { detail: { title, text } })); } catch { /* noop */ }
}
const localPersistence = createLocalDbPersistence(
  (bytes) => localKvPut(DB_KEY, bytes),
  (err) => reportStorageError(__t("Локальные данные не сохранены"), err)
);
/* Экспорт всей базы — дорогая операция (сериализация всего sql.js); очередь
   коалесит частые мутации в последнее состояние. В серверном режиме не нужен. */
let persistTimer: number | null = null;
function persistNow(): Promise<void> {
  if (!db || serverMode) return Promise.resolve();
  let bytes: Uint8Array;
  try { bytes = db.export(); } catch (e) { reportStorageError(__t("Не удалось экспортировать локальную базу"), e); return Promise.resolve(); }
  return localPersistence.schedule(bytes);
}
function flushPersist() {
  if (persistTimer) { window.clearTimeout(persistTimer); persistTimer = null; }
  if (db && !serverMode) void persistNow();
}
function persist() {
  if (!db || serverMode) return;
  if (persistTimer) return;
  persistTimer = window.setTimeout(() => { persistTimer = null; void persistNow(); }, 1200);
}
if (typeof document !== "undefined") {
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") flushPersist(); });
  window.addEventListener("pagehide", flushPersist);
}

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY, name TEXT NOT NULL, username TEXT NOT NULL UNIQUE,
    pass_hash TEXT NOT NULL, salt TEXT NOT NULL, avatar TEXT, video_avatar TEXT, birth_date TEXT, birth_date_display TEXT DEFAULT 'full', profile_stories_audience TEXT DEFAULT 'all', profile_saved_stories INTEGER DEFAULT 1, status TEXT DEFAULT '', created_at INTEGER NOT NULL, last_seen INTEGER DEFAULT 0,
    phone TEXT, phone_verified INTEGER DEFAULT 0, email TEXT,
    terms_accepted INTEGER DEFAULT 0, privacy_accepted INTEGER DEFAULT 0, legal_version TEXT DEFAULT '', legal_accepted_at INTEGER DEFAULT 0,
    is_admin INTEGER DEFAULT 0);
  CREATE TABLE IF NOT EXISTS ws_tokens(token TEXT PRIMARY KEY, user_id TEXT NOT NULL, expires_at INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS chats(id TEXT PRIMARY KEY, type TEXT NOT NULL CHECK(type IN ('direct','group','channel')),
    title TEXT, avatar TEXT, video_avatar TEXT, description TEXT DEFAULT '', privacy TEXT DEFAULT 'public', invite_link TEXT,
    created_by TEXT, created_at INTEGER NOT NULL, auto_delete_timer INTEGER DEFAULT 0, wallpaper TEXT);
  CREATE TABLE IF NOT EXISTS chat_members(chat_id TEXT NOT NULL, user_id TEXT NOT NULL, role TEXT DEFAULT 'member',
    tag TEXT DEFAULT '', joined_at INTEGER NOT NULL, PRIMARY KEY(chat_id, user_id));
  CREATE TABLE IF NOT EXISTS messages(id TEXT PRIMARY KEY, chat_id TEXT NOT NULL, sender_id TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'text', text TEXT, file_name TEXT, file_mime TEXT, file_data TEXT, file_ref TEXT, created_at INTEGER NOT NULL,
    reply_to TEXT, edited INTEGER DEFAULT 0, forwarded_from TEXT, extra TEXT, thread_post_id TEXT);
  CREATE TABLE IF NOT EXISTS comment_counts(post_id TEXT PRIMARY KEY, count INTEGER NOT NULL DEFAULT 0);
  CREATE TABLE IF NOT EXISTS chat_mutes(chat_id TEXT NOT NULL, user_id TEXT NOT NULL, muted_until INTEGER DEFAULT 0, PRIMARY KEY(chat_id, user_id));
  CREATE TABLE IF NOT EXISTS chat_bans(chat_id TEXT NOT NULL, user_id TEXT NOT NULL, banned_by TEXT, banned_at INTEGER NOT NULL, reason TEXT DEFAULT '', PRIMARY KEY(chat_id, user_id));
  CREATE TABLE IF NOT EXISTS message_reads(message_id TEXT NOT NULL, user_id TEXT NOT NULL, read_at INTEGER NOT NULL, PRIMARY KEY(message_id, user_id));
  CREATE TABLE IF NOT EXISTS message_hides(message_id TEXT NOT NULL, user_id TEXT NOT NULL, hidden_at INTEGER NOT NULL, PRIMARY KEY(message_id, user_id));
  CREATE TABLE IF NOT EXISTS message_deliveries(message_id TEXT NOT NULL, user_id TEXT NOT NULL, delivered_at INTEGER NOT NULL, PRIMARY KEY(message_id, user_id));
  CREATE TABLE IF NOT EXISTS reactions(message_id TEXT NOT NULL, user_id TEXT NOT NULL, emoji TEXT NOT NULL, created_at INTEGER NOT NULL, PRIMARY KEY(message_id, user_id));
  CREATE TABLE IF NOT EXISTS settings(user_id TEXT PRIMARY KEY, theme TEXT DEFAULT 'midnight', sound INTEGER DEFAULT 1,
    notifications INTEGER DEFAULT 1, glass INTEGER DEFAULT 1, calls_seen INTEGER DEFAULT 0, prefs TEXT DEFAULT '{}');
  CREATE TABLE IF NOT EXISTS pinned_chats(user_id TEXT NOT NULL, chat_id TEXT NOT NULL, pinned_at INTEGER NOT NULL, PRIMARY KEY(user_id, chat_id));
  CREATE TABLE IF NOT EXISTS drafts(user_id TEXT NOT NULL, chat_id TEXT NOT NULL, text TEXT, updated_at INTEGER NOT NULL, PRIMARY KEY(user_id, chat_id));
  CREATE TABLE IF NOT EXISTS poll_votes(message_id TEXT NOT NULL, user_id TEXT NOT NULL, option_id TEXT NOT NULL, created_at INTEGER NOT NULL, PRIMARY KEY(message_id, user_id, option_id));
  CREATE TABLE IF NOT EXISTS pinned_messages(id TEXT PRIMARY KEY, chat_id TEXT NOT NULL, message_id TEXT NOT NULL, pinned_by TEXT, pinned_at INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS archived_chats(user_id TEXT NOT NULL, chat_id TEXT NOT NULL, archived_at INTEGER NOT NULL, PRIMARY KEY(user_id, chat_id));
  CREATE TABLE IF NOT EXISTS muted_chats(user_id TEXT NOT NULL, chat_id TEXT NOT NULL, PRIMARY KEY(user_id, chat_id));
  CREATE TABLE IF NOT EXISTS friends(user_id TEXT NOT NULL, friend_id TEXT NOT NULL, created_at INTEGER NOT NULL, PRIMARY KEY(user_id, friend_id));
  CREATE TABLE IF NOT EXISTS stories(id TEXT PRIMARY KEY, user_id TEXT NOT NULL, data TEXT NOT NULL, caption TEXT,
    created_at INTEGER NOT NULL, duration_h INTEGER DEFAULT 24, privacy TEXT DEFAULT 'all', saved INTEGER DEFAULT 0, chat_id TEXT);
  CREATE TABLE IF NOT EXISTS story_views(story_id TEXT NOT NULL, user_id TEXT NOT NULL, viewed_at INTEGER NOT NULL, PRIMARY KEY(story_id, user_id));
  CREATE TABLE IF NOT EXISTS story_likes(story_id TEXT NOT NULL, user_id TEXT NOT NULL, liked_at INTEGER NOT NULL, PRIMARY KEY(story_id, user_id));
  CREATE TABLE IF NOT EXISTS notifications(id TEXT PRIMARY KEY, user_id TEXT NOT NULL, type TEXT NOT NULL,
    title TEXT NOT NULL, body TEXT, payload TEXT, read INTEGER DEFAULT 0, created_at INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS files(id TEXT PRIMARY KEY, name TEXT, mime TEXT, size INTEGER DEFAULT 0,
    created_at INTEGER NOT NULL, owner_id TEXT);
  CREATE INDEX IF NOT EXISTS idx_messages_chat ON messages(chat_id, created_at);
  CREATE INDEX IF NOT EXISTS idx_members_user ON chat_members(user_id);
  CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, created_at);
  CREATE INDEX IF NOT EXISTS idx_notifications_unread ON notifications(user_id, read, created_at);
  CREATE INDEX IF NOT EXISTS idx_files_owner ON files(owner_id);
  CREATE INDEX IF NOT EXISTS idx_message_reads_message ON message_reads(message_id);
  CREATE INDEX IF NOT EXISTS idx_message_deliveries_message ON message_deliveries(message_id);
  CREATE INDEX IF NOT EXISTS idx_drafts_user_chat ON drafts(user_id, chat_id);
  CREATE INDEX IF NOT EXISTS idx_chat_members_chat ON chat_members(chat_id);
  CREATE INDEX IF NOT EXISTS idx_messages_sender ON messages(sender_id);

  /* ---------- ПАПКИ ЧАТОВ ---------- */
  CREATE TABLE IF NOT EXISTS chat_folders(id TEXT PRIMARY KEY, user_id TEXT NOT NULL, title TEXT NOT NULL,
    emoji TEXT DEFAULT '📁', created_at INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS chat_folder_chats(folder_id TEXT NOT NULL, chat_id TEXT NOT NULL,
    added_at INTEGER NOT NULL, PRIMARY KEY(folder_id, chat_id));
  CREATE INDEX IF NOT EXISTS idx_chat_folders_user ON chat_folders(user_id);
  CREATE INDEX IF NOT EXISTS idx_chat_folder_chats_folder ON chat_folder_chats(folder_id);

  /* ---------- ПРЕВЬЮ ССЫЛОК ---------- */
  CREATE TABLE IF NOT EXISTS link_previews(url TEXT PRIMARY KEY, title TEXT, description TEXT, image_url TEXT,
    site_name TEXT, fetched_at INTEGER NOT NULL);

  /* ---------- ЗАБЛОКИРОВАННЫЕ ПОЛЬЗОВАТЕЛИ ---------- */
  CREATE TABLE IF NOT EXISTS blocked_users(user_id TEXT NOT NULL, blocked_user_id TEXT NOT NULL,
    blocked_at INTEGER NOT NULL, PRIMARY KEY(user_id, blocked_user_id));
  CREATE INDEX IF NOT EXISTS idx_blocked_users_user ON blocked_users(user_id);

  `;

/* FTS5 может отсутствовать в сборке sql.js (no such module: fts5): часть схемы
   выполняется отдельным запуском в try/catch, чтобы её недоступность не ломала
   создание остальных таблиц и ALTER-миграции ниже. */
const FTS_SCHEMA = `
  CREATE VIRTUAL TABLE IF NOT EXISTS messages_fts USING fts5(text, content='messages', content_rowid='rowid');
  CREATE TRIGGER IF NOT EXISTS messages_ai AFTER INSERT ON messages BEGIN
    INSERT INTO messages_fts(rowid, text) VALUES (new.rowid, new.text);
  END;
  CREATE TRIGGER IF NOT EXISTS messages_ad AFTER DELETE ON messages BEGIN
    INSERT INTO messages_fts(messages_fts, rowid, text) VALUES('delete', old.rowid, old.text);
  END;
  CREATE TRIGGER IF NOT EXISTS messages_au AFTER UPDATE ON messages BEGIN
    INSERT INTO messages_fts(messages_fts, rowid, text) VALUES('delete', old.rowid, old.text);
    INSERT INTO messages_fts(rowid, text) VALUES (new.rowid, new.text);
  END;
`;

function schema(d: Database) {
  d.run(SCHEMA);
  try { d.run(FTS_SCHEMA); } catch { /* FTS5 недоступен в этой сборке sql.js — поиск работает через LIKE-fallback */ }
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
    "ALTER TABLE chats ADD COLUMN auto_delete_timer INTEGER DEFAULT 0",
    "ALTER TABLE chat_members ADD COLUMN tag TEXT DEFAULT ''",
    "ALTER TABLE users ADD COLUMN video_avatar TEXT",
    "ALTER TABLE users ADD COLUMN phone TEXT",
    "ALTER TABLE users ADD COLUMN phone_verified INTEGER DEFAULT 0",
    "ALTER TABLE users ADD COLUMN email TEXT",
    "ALTER TABLE users ADD COLUMN birth_date TEXT",
    "ALTER TABLE users ADD COLUMN birth_date_display TEXT DEFAULT 'full'",
    "ALTER TABLE users ADD COLUMN profile_stories_audience TEXT DEFAULT 'all'",
    "ALTER TABLE users ADD COLUMN profile_saved_stories INTEGER DEFAULT 1",
    "ALTER TABLE users ADD COLUMN profile_avatars_visibility TEXT DEFAULT 'all'",
    "ALTER TABLE users ADD COLUMN pinned_channel_id TEXT",
    "ALTER TABLE users ADD COLUMN pinned_channel_visibility TEXT DEFAULT 'all'",
    "ALTER TABLE chats ADD COLUMN video_avatar TEXT",
    "ALTER TABLE chats ADD COLUMN wallpaper TEXT",
    "ALTER TABLE messages ADD COLUMN send_at INTEGER",
    "ALTER TABLE messages ADD COLUMN ttl INTEGER DEFAULT 0",
    "ALTER TABLE messages ADD COLUMN thread_post_id TEXT",
    "ALTER TABLE stories ADD COLUMN chat_id TEXT",
  ]) {
    try { d.run(sql); } catch { /* колонка уже есть */ }
  }
  /* Миграция poll_votes на составной ключ (множественный выбор в опросах). */
  try {
    const infoRes = d.exec("PRAGMA table_info(poll_votes)") as Array<{ columns: string[]; values: unknown[][] }>;
    const info = infoRes[0];
    if (info) {
      const nameIdx = info.columns.indexOf("name");
      const pkIdx = info.columns.indexOf("pk");
      const pks = info.values.filter((r) => Number(r[pkIdx]) > 0).map((r) => String(r[nameIdx])).sort();
      if (pks.length && !(pks.length === 3 && pks.join(",") === "message_id,option_id,user_id")) {
        d.run("ALTER TABLE poll_votes RENAME TO poll_votes_old");
        d.run("CREATE TABLE poll_votes(message_id TEXT NOT NULL, user_id TEXT NOT NULL, option_id TEXT NOT NULL, created_at INTEGER NOT NULL, PRIMARY KEY(message_id, user_id, option_id))");
        d.run("INSERT OR IGNORE INTO poll_votes(message_id,user_id,option_id,created_at) SELECT message_id,user_id,option_id,created_at FROM poll_votes_old");
        d.run("DROP TABLE poll_votes_old");
      }
    }
  } catch { /* миграция не критична */ }
  /* Заполняем FTS5 индекс существующими сообщениями (если FTS5 поддерживается). */
  try {
    d.run("INSERT INTO messages_fts(rowid, text) SELECT rowid, text FROM messages WHERE text IS NOT NULL");
  } catch { /* FTS5 не поддерживается или таблица пуста */ }
}

async function loadLocalDbBytes(): Promise<Uint8Array | null> {
  if (typeof indexedDB !== "undefined") {
    const saved = await idbLocalGet(DB_KEY);
    if (saved) return saved;
    /* Разовая миграция старой базы из localStorage; удаляем её только после
       успешной записи в IndexedDB. */
    let legacy: string | null = null;
    try { legacy = localStorage.getItem(DB_KEY); } catch { /* нет доступа */ }
    if (!legacy) return null;
    const bytes = b64decode(legacy);
    try {
      await idbLocalPut(DB_KEY, bytes);
      try { localStorage.removeItem(DB_KEY); } catch { /* noop */ }
    } catch (e) {
      reportStorageError(__t("Не удалось перенести локальную базу в IndexedDB"), e);
    }
    return bytes;
  }
  const raw = localStorage.getItem(DB_KEY);
  return raw ? b64decode(raw) : null;
}
async function openLocal(): Promise<Database> {
  if (!SQL) throw new Error(__t("SQLite ещё не инициализирован"));
  let saved: Uint8Array | null = null;
  try {
    saved = await loadLocalDbBytes();
  } catch (e) {
    reportStorageError(__t("Не удалось прочитать локальную базу"), e);
    throw e;
  }
  if (saved) {
    try { return new SQL.Database(saved); }
    catch (e) {
      /* Повреждённые байты не затираем: сохраняем резервную копию под отдельным
         ключом и явно сообщаем, что создана новая база. */
      const backupKey = `${CORRUPT_BACKUP_PREFIX}${Date.now()}`;
      let backedUp = false;
      try { await localKvPut(backupKey, saved); backedUp = true; } catch { /* best effort */ }
      reportStorageError(
        __t("Локальная база повреждена"),
        backedUp
          ? __t("Повреждённая копия сохранена ({0}), создана новая база.", { 0: backupKey })
          : __t("Не удалось сохранить копию повреждённой базы; создана новая база.")
      );
      const fresh = new SQL.Database();
      schema(fresh);
      return fresh;
    }
  }
  const fresh = new SQL.Database();
  schema(fresh);
  return fresh;
}

export interface SoundEvent { kind: "message" | "delete"; chatId: string; senderId?: string; messageId?: string }
export interface RtHandlers {
  onInfo?: (info: MsgInfo) => void;
  onPresence?: (online: string[], lastSeen: Record<string, number>) => void;
  onRt?: (msg: Record<string, unknown>) => void;
  onPushFail?: (msg: string) => void;
  /** События для звуков в открытом чате (приход/удаление сообщения). */
  onSoundEvent?: (ev: SoundEvent) => void;
}
let soundEventHandler: ((ev: SoundEvent) => void) | null = null;
function fireSoundEvent(ev: SoundEvent): void {
  try { soundEventHandler?.(ev); } catch { /* noop */ }
}
export async function initDatabase(rt?: RtHandlers): Promise<void> {
  if (db) return;
  net.setPushFailHandler((m) => rt?.onPushFail?.(m));
  soundEventHandler = rt?.onSoundEvent ?? null;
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
  net.setOutboxSentHandler((op) => {
    if (!db) return;
    const row = op.row && typeof op.row === "object" ? op.row as Record<string, unknown> : null;
    const id = String((row?.id) ?? (op as unknown as { id?: unknown }).id ?? "");
    if (!id) return;
    if (sendStates.delete(id)) emit();
  });
  const server = await net.init({
    onSnapshot: (s) => importSnapshot(s),
    onOp: (op) => { applyRemoteOp(op); },
    onInfo: (info) => rt?.onInfo?.(info),
    onPresence: (online, ls) => rt?.onPresence?.(online, ls),
    onRt: (msg) => rt?.onRt?.(msg),
    onRefetch: (msgId) => { void refetchMessage(msgId); },
    onModeChange: (isSrv) => { serverMode = isSrv; },
  });
  const { default: initSqlJs } = await import("sql.js");
  SQL = await initSqlJs({ locateFile: () => wasmUrl });
  if (server) {
    serverMode = true;
    db = new SQL.Database();
    schema(db);
    /* Снапшот мог прилететь раньше db (net.init не ждёт sql.js): импортируем
       отложенный; если снапшота ещё нет — ждём первый, его onSnapshot теперь
       гарантированно найдёт готовую базу. */
    if (pendingSnapshot) {
      const s = pendingSnapshot;
      pendingSnapshot = null;
      await importSnapshot(s);
    } else if (net.getToken()) {
      await net.waitForSnapshot(8000);
    }
  } else {
    db = await openLocal();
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
      const LOCAL_STORAGE_SIGNAL = "maxandra.db.signal";
      
      // Listen for storage events from OTHER tabs
      window.addEventListener("storage", (e) => {
        if (e.key === DB_KEY || e.key === LOCAL_STORAGE_SIGNAL) reloadRemote();
      });
      
      // Listen for custom events from SAME tab (when we trigger persist)
      window.addEventListener(LOCAL_STORAGE_EVENT, () => reloadRemote());
      
      // Override persist to also dispatch custom event (пишем ДО события, чтобы
      // same-tab слушатель reloadRemote прочитал уже актуальный localStorage)
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (window as any).__maxandraPersist = () => {
        void persistNow().then(() => {
          try { localStorage.setItem(LOCAL_STORAGE_SIGNAL, String(Date.now())); } catch { /* noop */ }
          window.dispatchEvent(new Event(LOCAL_STORAGE_EVENT));
        });
      };
    }
  }
  startScheduledPoller();
  emit();
  void cleanupOrphanBlobs();
}

export function reloadRemote(): void {
  if (!SQL || serverMode) return;
  void openLocal().then((fresh) => {
    db?.close();
    db = fresh;
    emit();
  }).catch((e) => reportStorageError(__t("Не удалось перечитать локальную базу"), e));
}

export function mutate<T>(fn: (d: Database) => T, info?: MsgInfo): T {
  if (!db) throw new Error(__t("База данных недоступна"));
  /* Локальный режим: НЕ перечитываем localStorage перед мутацией (отложенный
     persist ещё не записал наши изменения — reload затирал их). После мутации
     пишем сразу и только потом уведомляем другие вкладки. */
  const res = fn(db);
  if (!serverMode) {
    if (typeof BroadcastChannel !== "undefined" && channel) {
      void persistNow().then(() => {
        try { channel?.postMessage({ t: "db", src: net.getClientId() }); } catch { /* игнорируем */ }
      });
    } else {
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
  const bd = ["full", "dayMonth", "age", "hidden"].includes(String(r.birth_date_display || "")) ? String(r.birth_date_display) : "full";
  const psa = ["all", "friends", "none"].includes(String(r.profile_stories_audience || "")) ? String(r.profile_stories_audience) : "all";
  const pav = ["all", "main"].includes(String(r.profile_avatars_visibility || "")) ? String(r.profile_avatars_visibility) : "all";
  const pcv = ["all", "friends", "none"].includes(String(r.pinned_channel_visibility || "")) ? String(r.pinned_channel_visibility) : "all";
  return { ...r, avatar: typeof r.avatar === "string" ? r.avatar : null, video_avatar: typeof r.video_avatar === "string" ? r.video_avatar : null, birth_date: typeof r.birth_date === "string" && r.birth_date ? r.birth_date : null, birth_date_display: bd, profile_stories_audience: psa, profile_saved_stories: Number(r.profile_saved_stories ?? 1) ? 1 : 0, profile_avatars_visibility: pav, pinned_channel_id: typeof r.pinned_channel_id === "string" && r.pinned_channel_id ? r.pinned_channel_id : null, pinned_channel_visibility: pcv, status: typeof r.status === "string" ? r.status : "", last_seen: Number(r.last_seen) || 0, phone: typeof r.phone === "string" ? r.phone : null, phone_verified: Number(r.phone_verified) || 0 };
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
    send_at: Number(m.send_at) || 0,
    ttl: Number(m.ttl) || 0,
    thread_post_id: m.thread_post_id == null || m.thread_post_id === "" ? null : String(m.thread_post_id),
  };
}

/** Инлайн-вложения допускаем только как data:-URL (base64). Строка вида
 *  javascript:/vbscript: попала бы в href карточки файла и выполнилась бы в
 *  нативном WebView (React 18 не блокирует javascript: в href). */
export function sanitizeInlineDataUrl(v: string | null | undefined): string | null {
  if (!v) return null;
  const m = /^data:([a-z0-9.+-]+\/[a-z0-9.+-]+)(?:;[a-z0-9=.+-]+)*;base64,([a-z0-9+/=\s]*)$/i.exec(v);
  if (!m) return null;
  const mime = m[1].toLowerCase();
  if (/^image\/(jpeg|jpg|png|gif|webp|avif|bmp)$/.test(mime)) return v;
  if (/^(audio|video)\/[a-z0-9.+-]+$/.test(mime)) return v;
  if (mime === "text/plain" || mime === "application/pdf" || mime === "application/octet-stream") return v;
  return null;
}

let fileUrlEmitTimer: number | null = null;
const fileUrlPending = new Map<string, number>();
/* Мемоизированные пузыри (Bubble memo) не перерисовываются от общего tick —
   уведомляем их точечно по file_ref, когда токен догружен и URL готов. */
const fileUrlReadyListeners = new Map<string, Set<() => void>>();
export function subscribeFileUrlReady(ref: string, fn: () => void): () => void {
  let set = fileUrlReadyListeners.get(ref);
  if (!set) { set = new Set(); fileUrlReadyListeners.set(ref, set); }
  set.add(fn);
  return () => {
    const cur = fileUrlReadyListeners.get(ref);
    if (!cur) return;
    cur.delete(fn);
    if (!cur.size) fileUrlReadyListeners.delete(ref);
  };
}
function notifyFileUrlReady(ref: string): void {
  const set = fileUrlReadyListeners.get(ref);
  if (!set) return;
  for (const fn of set) { try { fn(); } catch { /* noop */ } }
}

/** URL вложения для <img>/<video>/<audio>/<a download>:
 *  file_ref (файл на сервере) имеет приоритет, иначе инлайн-data (локальный режим).
 *  Если file-токен ещё не в кэше — запускаем его получение в фоне и после
 *  загрузки дергаем emit() (компоненты перерисуются с готовым URL). */
export function attachmentUrl(m: { file_ref?: string | null; file_data?: string | null }): string | null {
  if (m.file_ref) {
    const ref = m.file_ref;
    const u = net.fileUrlSync(ref);
    if (u) return u;
    if (net.isServer()) {
      const now = Date.now();
      const last = fileUrlPending.get(ref) || 0;
      if (now - last > 4000) {
        fileUrlPending.set(ref, now);
        void net.fileUrl(ref).then((url) => {
          fileUrlPending.delete(ref);
          if (!url) {
            notifyFileUrlReady(ref);
            return;
          }
          notifyFileUrlReady(ref);
          if (fileUrlEmitTimer === null) {
            fileUrlEmitTimer = window.setTimeout(() => {
              fileUrlEmitTimer = null;
              emit();
            }, 40);
          }
        }).catch(() => {
          fileUrlPending.delete(ref);
          notifyFileUrlReady(ref);
        });
      }
    }
    return null;
  }
  return sanitizeInlineDataUrl(m.file_data);
}

/** Асинхронная версия: получает короткоживущий file access token (15 мин) вместо JWT. */
export async function getAttachmentUrl(m: { file_ref?: string | null; file_data?: string | null }): Promise<string | null> {
  if (m.file_ref) {
    const u = await net.fileUrl(m.file_ref);
    if (u) return u;
  }
  return sanitizeInlineDataUrl(m.file_data);
}

/* ---------- пользователи ---------- */
export async function registerUser(name: string, username: string, password: string, email?: string, termsAccepted?: boolean, privacyAccepted?: boolean, phone?: string): Promise<UserRow> {
  const n = sanitizeDisplayName(name);
  const u = username.trim().toLowerCase();
  const mail = String(email || "").trim().toLowerCase();
  if (n.length < 2) throw new Error(__t("Введите имя (минимум 2 символа)"));
  if (!/^[a-z0-9_.-]{4,24}$/.test(u)) throw new Error(__t("Логин: 4–24 символа, латиница, цифры, «_», «.» и «-»"));
  if (password.length < 8) throw new Error(__t("Пароль: минимум 8 символов"));
  if (mail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(mail)) throw new Error(__t("Некорректный email"));
  /* Телефон при регистрации обязателен (без SMS-подтверждения — только для
     поиска контактов; подтверждение аккаунта идёт через email). */
  const phoneDigits = String(phone || "").replace(/\D/g, "");
  if (phoneDigits.length < 10 || phoneDigits.length > 15) throw new Error(__t("Укажите номер телефона (10–15 цифр)"));
  // При регистрации через сервер согласия передаются отдельно, здесь — только локальный режим
  if (serverMode) {
    const r = await net.authRegister(n, u, password, mail || undefined, termsAccepted, privacyAccepted, phone);
    if ((r as { email_verification_required?: boolean }).email_verification_required || !r.token) {
      throw new Error(__t("Аккаунт создан. Подтвердите email по ссылке из письма, затем войдите."));
    }
    net.setToken(r.token);
    const user = r.user as unknown as RawUser;
    return toUser(user);
  }
  if (get("SELECT id FROM users WHERE username=?", [u])) throw new Error(__t("Этот логин уже занят"));
  const salt = randomSaltHex();
  const passHash = await hashPassword(password, salt);
  const id = uid();
  const nowTs = Date.now();
  const legalVersion = "1.0.0"; // версия документов
  const localPhone = phoneDigits ? normalizePhoneNumber(String(phone || "")) : null;
  const row = { id, name: n, username: u, pass_hash: passHash, salt, avatar: null, status: "", created_at: nowTs, last_seen: nowTs, terms_accepted: termsAccepted ? 1 : 0, privacy_accepted: privacyAccepted ? 1 : 0, legal_version: legalVersion, legal_accepted_at: nowTs, is_admin: 0, phone: localPhone, phone_verified: 0 };
  mutate((d) => {
    d.run("INSERT INTO users(id,name,username,pass_hash,salt,avatar,status,created_at,last_seen,terms_accepted,privacy_accepted,legal_version,legal_accepted_at,is_admin,phone,phone_verified) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)", [id, n, u, passHash, salt, null, "", nowTs, nowTs, termsAccepted ? 1 : 0, privacyAccepted ? 1 : 0, legalVersion, nowTs, 0, localPhone, 0]);
    d.run("INSERT OR IGNORE INTO settings(user_id) VALUES(?)", [id]);
  });
  net.push({ kind: "user.upsert", row });
  return { id, name: n, username: u, avatar: null, status: "", created_at: nowTs, last_seen: nowTs, terms_accepted: termsAccepted ? 1 : 0, privacy_accepted: privacyAccepted ? 1 : 0, legal_version: legalVersion, legal_accepted_at: nowTs, is_admin: 0, phone: localPhone, phone_verified: 0 };
}

export async function loginUser(username: string, password: string): Promise<{ user: UserRow; totp_required: boolean; totpToken?: string }> {
  const u = username.trim().toLowerCase();
  if (serverMode) {
    const r = await net.authLogin(u, password);
    if (r.totp_required) {
      return { user: toUser(r.user as unknown as RawUser), totp_required: true, totpToken: r.totp_token };
    }
    net.setToken(r.token);
    return { user: toUser(r.user as unknown as RawUser), totp_required: false };
  }
  const row = get<RawUser & { pass_hash: string; salt: string }>("SELECT * FROM users WHERE username=?", [u]);
  if (!row) throw new Error(__t("Пользователь с таким логином не найден"));
  const hash = await hashPassword(password, row.salt);
  if (hash !== row.pass_hash) throw new Error(__t("Неверный пароль"));
  mutate((d) => d.run("UPDATE users SET last_seen=? WHERE id=?", [Date.now(), row.id]));
  return { user: toUser(row), totp_required: false };
}

export function logoutLocal(): void {
  currentUser = null;
  try { localStorage.removeItem(SETTINGS_CACHE); } catch { /* noop */ }
  if (serverMode && db) {
    for (const t of ["users", "chats", "chat_members", "messages", "message_reads", "message_deliveries", "reactions", "settings",
      "pinned_chats", "drafts", "poll_votes", "pinned_messages", "archived_chats", "muted_chats", "friends", "stories", "story_views", "story_likes", "blocked_users"]) {
      try { db.run(`DELETE FROM ${t}`); } catch { /* table may not exist */ }
    }
    sendStates.clear();
    uploadProgress.clear();
    try { emit(); } catch { /* noop */ }
  }
}

/** Запрос ссылки на сброс пароля по email (сервер шлёт письмо со сбросным токеном). */
export async function resetPasswordRequest(username: string): Promise<void> {
  if (!serverMode) throw new Error(__t("Восстановление пароля доступно только при подключении к серверу"));
  await net.authForgotPassword(username);
}

/** Подтверждение сброса пароля по сбросному токену из письма. */
export async function resetPasswordConfirm(token: string, newPassword: string): Promise<void> {
  if (!serverMode) throw new Error(__t("Восстановление пароля доступно только при подключении к серверу"));
  if (newPassword.length < 8) throw new Error(__t("Пароль: минимум 8 символов"));
  if (newPassword.length > 256) throw new Error(__t("Пароль слишком длинный"));
  await net.authResetPasswordToken(token, newPassword);
}

/* Старый сброс по логину+паролю удалён на сервере — используйте email-поток выше. */

export function getUser(id: string): UserRow | null {
  const r = get<RawUser>("SELECT * FROM users WHERE id=?", [id]);
  return r ? toUser(r) : null;
}
/** Поиск пользователя по точному логину (без учёта регистра). */
export function getUserByUsername(username: string): UserRow | null {
  const un = String(username || "").trim().replace(/^@/, "").toLowerCase();
  if (!un) return null;
  const r = get<RawUser>("SELECT * FROM users WHERE LOWER(username)=?", [un]);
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
        `INSERT INTO users(id,name,username,pass_hash,salt,avatar,video_avatar,birth_date,birth_date_display,profile_stories_audience,profile_saved_stories,status,created_at,last_seen,terms_accepted,privacy_accepted,legal_version,legal_accepted_at,is_admin,phone,phone_verified,email)
         VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
         ON CONFLICT(id) DO UPDATE SET name=excluded.name, username=excluded.username,
           avatar=excluded.avatar, video_avatar=excluded.video_avatar, birth_date=excluded.birth_date,
           birth_date_display=excluded.birth_date_display, profile_stories_audience=excluded.profile_stories_audience, profile_saved_stories=excluded.profile_saved_stories, status=excluded.status, last_seen=excluded.last_seen,
           phone=COALESCE(excluded.phone, users.phone), phone_verified=excluded.phone_verified`,
        [id, str(r.name) ?? "", str(r.username) ?? "", str(r.pass_hash) ?? "", str(r.salt) ?? "", str(r.avatar), str(r.video_avatar), str(r.birth_date),
          str(r.birth_date_display) || "full", str(r.profile_stories_audience) || "all", num(r.profile_saved_stories ?? 1) ? 1 : 0, str(r.status) ?? "",
          num(r.created_at), num(r.last_seen), num(r.terms_accepted), num(r.privacy_accepted),
          str(r.legal_version) ?? "", num(r.legal_accepted_at), num(r.is_admin),
          r.phone != null && String(r.phone).trim() ? normalizePhoneNumber(String(r.phone)) : null, num(r.phone_verified), str(r.email)]
      );
      if ("profile_avatars_visibility" in r) d.run("UPDATE users SET profile_avatars_visibility=? WHERE id=?", [str(r.profile_avatars_visibility) || "all", id]);
      if ("pinned_channel_id" in r) d.run("UPDATE users SET pinned_channel_id=? WHERE id=?", [str(r.pinned_channel_id), id]);
      if ("pinned_channel_visibility" in r) d.run("UPDATE users SET pinned_channel_visibility=? WHERE id=?", [str(r.pinned_channel_visibility) || "all", id]);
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
  const needle = q.trim().toLowerCase();
  /* Фильтр в JS: SQLite LOWER()/LIKE не сворачивают кириллицу (только ASCII).
     Пустой запрос = все пользователи (пикер участников группы полагается на это). */
  const rows = all<RawUser>("SELECT * FROM users WHERE id<>? ORDER BY name", [excludeId]).map(toUser);
  if (!needle) return rows.slice(0, 30);
  return rows
    .filter((u) => u.name.toLowerCase().includes(needle) || u.username.toLowerCase().includes(needle))
    .slice(0, 30);
}
export function updateUserProfile(id: string, patch: { name?: string; username?: string; status?: string; avatar?: string | null; videoAvatar?: string | null; birthDate?: string | null; birthDateDisplay?: string; profileStoriesAudience?: string; profileSavedStories?: boolean | number; profileAvatarsVisibility?: string; pinnedChannelId?: string | null; pinnedChannelVisibility?: string }): Promise<boolean> {
  mutate((d) => {
    if (patch.name !== undefined) d.run("UPDATE users SET name=? WHERE id=?", [sanitizeDisplayName(patch.name), id]);
    if (patch.username !== undefined) d.run("UPDATE users SET username=? WHERE id=?", [patch.username.trim().toLowerCase(), id]);
    if (patch.status !== undefined) d.run("UPDATE users SET status=? WHERE id=?", [patch.status, id]);
    if (patch.avatar !== undefined) d.run("UPDATE users SET avatar=? WHERE id=?", [patch.avatar, id]);
    if (patch.videoAvatar !== undefined) d.run("UPDATE users SET video_avatar=? WHERE id=?", [patch.videoAvatar, id]);
    if (patch.birthDate !== undefined) d.run("UPDATE users SET birth_date=? WHERE id=?", [patch.birthDate, id]);
    if (patch.birthDateDisplay !== undefined) d.run("UPDATE users SET birth_date_display=? WHERE id=?", [patch.birthDateDisplay, id]);
    if (patch.profileStoriesAudience !== undefined) d.run("UPDATE users SET profile_stories_audience=? WHERE id=?", [patch.profileStoriesAudience || "all", id]);
    if (patch.profileSavedStories !== undefined) d.run("UPDATE users SET profile_saved_stories=? WHERE id=?", [patch.profileSavedStories ? 1 : 0, id]);
    if (patch.profileAvatarsVisibility !== undefined) d.run("UPDATE users SET profile_avatars_visibility=? WHERE id=?", [patch.profileAvatarsVisibility === "main" ? "main" : "all", id]);
    if (patch.pinnedChannelId !== undefined) d.run("UPDATE users SET pinned_channel_id=? WHERE id=?", [patch.pinnedChannelId, id]);
    if (patch.pinnedChannelVisibility !== undefined) d.run("UPDATE users SET pinned_channel_visibility=? WHERE id=?", [patch.pinnedChannelVisibility, id]);
  });
  return net.push({
    kind: "user.patch",
    row: { id, name: patch.name, username: patch.username, status: patch.status, avatar: patch.avatar, ...(patch.videoAvatar !== undefined ? { video_avatar: patch.videoAvatar } : {}), ...(patch.birthDate !== undefined ? { birth_date: patch.birthDate } : {}), ...(patch.birthDateDisplay !== undefined ? { birth_date_display: patch.birthDateDisplay } : {}), ...(patch.profileStoriesAudience !== undefined ? { profile_stories_audience: patch.profileStoriesAudience || "all" } : {}), ...(patch.profileSavedStories !== undefined ? { profile_saved_stories: patch.profileSavedStories ? 1 : 0 } : {}), ...(patch.profileAvatarsVisibility !== undefined ? { profile_avatars_visibility: patch.profileAvatarsVisibility } : {}), ...(patch.pinnedChannelId !== undefined ? { pinned_channel_id: patch.pinnedChannelId } : {}), ...(patch.pinnedChannelVisibility !== undefined ? { pinned_channel_visibility: patch.pinnedChannelVisibility } : {}), last_seen: null },
  });
}
export function touchLastSeen(id: string): void {
  if (!db) return;
  try { db.run("UPDATE users SET last_seen=? WHERE id=?", [Date.now(), id]); } catch { /* игнорируем */ }
}
/** Локально сохраняет привязанный номер (snapshot тоже содержит его для self). */
export function updateLocalPhone(id: string, phone: string | null): void {
  if (!db) return;
  const p = phone && String(phone).trim() ? normalizePhoneNumber(String(phone)) : null;
  mutate((d) => d.run("UPDATE users SET phone=?, phone_verified=0 WHERE id=?", [p, id]));
}

/* ---------- контактные имена (псевдонимы, синхронизируются через сервер) ----------
 * Хранятся по аккаунту (ключ с uid) — чтобы контакты одного пользователя не
 * протекали другому на общем устройстве. Изменения уходят на сервер (contact.set)
 * и приходят в снапшоте вместе с именами из телефонной книги (phone_contacts). */
const CONTACT_NAMES_PREFIX = "maxandra.contactNames.";
const PHONE_CONTACTS_PREFIX = "maxandra.phoneContacts.";
const LEGACY_CONTACT_NAMES_KEY = "maxandra.contactNames";
function scopedKey(prefix: string): string { return prefix + (currentUser || "anon"); }
function loadMapByKey(key: string): Record<string, string> {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object") return {};
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) if (typeof v === "string" && v.trim()) out[k] = v;
    return out;
  } catch { return {}; }
}
function saveMapByKey(key: string, map: Record<string, string>): void {
  try { localStorage.setItem(key, JSON.stringify(map)); } catch { /* игнорируем */ }
}
function loadContactNames(): Record<string, string> {
  const map = loadMapByKey(scopedKey(CONTACT_NAMES_PREFIX));
  /* Одноразовая миграция старого глобального формата в текущий аккаунт. */
  try {
    const legacyRaw = localStorage.getItem(LEGACY_CONTACT_NAMES_KEY);
    if (legacyRaw) {
      const legacy = JSON.parse(legacyRaw) as unknown;
      if (legacy && typeof legacy === "object") {
        for (const [k, v] of Object.entries(legacy as Record<string, unknown>)) {
          if (typeof v === "string" && v.trim() && !map[k]) map[k] = v.trim();
        }
        if (currentUser) saveMapByKey(scopedKey(CONTACT_NAMES_PREFIX), map);
      }
      localStorage.removeItem(LEGACY_CONTACT_NAMES_KEY);
    }
  } catch { /* noop */ }
  return map;
}
function storeContactNameLocal(userId: string, name: string | null): void {
  const map = loadContactNames();
  const v = name?.trim() ?? "";
  if (v) map[userId] = v; else delete map[userId];
  saveMapByKey(scopedKey(CONTACT_NAMES_PREFIX), map);
}
/** Полная замена локальной карты контактных имён авторитетным списком сервера. */
function replaceContactNamesLocal(rows: unknown): void {
  const map: Record<string, string> = {};
  if (Array.isArray(rows)) {
    for (const row of rows) {
      if (!row || typeof row !== "object") continue;
      const r = row as Record<string, unknown>;
      const id = String(r.user_id ?? "").trim();
      const nm = String(r.name ?? "").trim();
      if (id && nm) map[id] = nm;
    }
  }
  saveMapByKey(scopedKey(CONTACT_NAMES_PREFIX), map);
}
/** Возвращает контактное имя пользователя (с учётом телефонной книги), если задано. */
export function getContactName(userId: string): string | null {
  const v = loadContactNames()[userId];
  return v && v.trim() ? v.trim() : null;
}
/** Устанавливает контактное имя для пользователя. Пустая строка — сброс. Синхронизируется на сервер. */
export function setContactName(userId: string, name: string | null): void {
  const v = name?.trim() ?? "";
  storeContactNameLocal(userId, v || null);
  if (serverMode) void net.push({ kind: "contact.set", row: { user_id: userId, name: v } });
  emit();
}
/** Имя из телефонной книги (по номеру) для текущего аккаунта. */
export function getPhoneContactName(phone: string): string | null {
  const norm = normalizePhoneNumber(phone);
  const digits = String(phone || "").replace(/\D/g, "");
  if (!norm || digits.length < 7) return null;
  const map = loadMapByKey(scopedKey(PHONE_CONTACTS_PREFIX));
  if (map[norm]) return map[norm];
  /* Совместимость со старыми локальными ключами (цифры без «+»): сравниваем канонически. */
  for (const [k, v] of Object.entries(map)) {
    if (normalizePhoneNumber(k) === norm) return v;
  }
  return null;
}
/** Сохраняет имя контакта из телефонной книги и отправляет его на сервер (привязка к аккаунту по номеру). */
export function setPhoneContactName(phone: string, name: string | null): void {
  const digits = String(phone || "").replace(/\D/g, "");
  const norm = normalizePhoneNumber(phone);
  if (digits.length < 7 || !norm) return;
  const v = name?.trim() ?? "";
  const map = loadMapByKey(scopedKey(PHONE_CONTACTS_PREFIX));
  if (v) map[norm] = v; else delete map[norm];
  saveMapByKey(scopedKey(PHONE_CONTACTS_PREFIX), map);
  if (serverMode) {
    void net.push({ kind: "phonecontact.set", row: { phone: norm, name: v } });
    /* Полная синхронизация всех сохранённых контактов телефонной книги. */
    void net.push({
      kind: "phonecontacts.sync",
      contacts: Object.entries(map).map(([ph, nm]) => ({ phone: ph, name: nm })),
    });
  }
  emit();
}
/** Сохраняет всю телефонную книгу одним пакетом (без N отдельных WS-операций)
 *  и синхронизирует её на сервер для автопоиска контактов в MAXandra. */
export async function syncPhoneContacts(contacts: Array<{ phone: string; name: string }>): Promise<number> {
  const map: Record<string, string> = {};
  for (const c of contacts || []) {
    const digits = String(c?.phone || "").replace(/\D/g, "");
    const name = String(c?.name || "").trim().slice(0, 100);
    if (digits.length < 7 || !name) continue;
    /* Канонический международный формат: 8XXXXXXXXXX/+7/10 цифр → +7XXXXXXXXXX,
       +1…/+47… сохраняют код страны. Дубли 8/+7 схлопываются. */
    const key = normalizePhoneNumber(String(c?.phone || ""));
    if (!key) continue;
    if (!map[key]) map[key] = name;
    if (Object.keys(map).length >= 2000) break;
  }
  saveMapByKey(scopedKey(PHONE_CONTACTS_PREFIX), map);
  emit();
  if (serverMode) {
    await net.push({
      kind: "phonecontacts.sync",
      contacts: Object.entries(map).map(([phone, name]) => ({ phone, name })),
    });
  }
  return Object.keys(map).length;
}
/** Имя из контактов по номеру (локально), для отображения в поиске. */
export function rememberedPhoneContactName(phone: string): string | null {
  return getPhoneContactName(phone);
}
/** Сохраняет контактные имена, пришедшие с сервера (результаты поиска), без обратной отправки. */
export function applyServerContactNames(rows: Array<Record<string, unknown>>): void {
  const map = loadContactNames();
  let changed = false;
  for (const r of rows) {
    const id = String(r.id || "");
    const nm = String(r.contact_name || "").trim();
    if (id && nm && map[id] !== nm) { map[id] = nm; changed = true; }
  }
  if (changed) { saveMapByKey(scopedKey(CONTACT_NAMES_PREFIX), map); emit(); }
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
    const j = JSON.parse(raw) as { theme?: ThemeId; sound?: boolean; notifications?: boolean; glass?: number; calls_seen?: number; prefs?: Partial<Prefs> };
    return {
      theme: j.theme ?? "midnight",
      sound: j.sound !== false,
      notifications: j.notifications !== false,
      glass: Number.isFinite(Number(j.glass)) ? Number(j.glass) : 1,
      calls_seen: Number(j.calls_seen) || 0,
      prefs: mergePrefs(DEFAULT_PREFS, j.prefs),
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
    try { prefs = mergePrefs(prefs, JSON.parse(String(r.prefs)) as Partial<Prefs>); } catch { /* значения по умолчанию */ }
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
    try { prefs = mergePrefs(prefs, JSON.parse(String(r.prefs)) as Partial<Prefs>); } catch { /* значения по умолчанию */ }
  }
  const rawTheme = (r?.theme as string | undefined) ?? cached?.theme ?? "midnight";
  const theme: ThemeId = ["light", "emerald", "sunset", "amethyst", "auto"].includes(rawTheme) ? (rawTheme as ThemeId) : "midnight";
  // glass: 0-100 (0 = no glass, 100 = max glass). Default 100 for backward compat.
  const rawGlass = r ? Number(r.glass) : (cached?.glass ?? 100);
  const glass = isNaN(rawGlass) ? 100 : Math.max(0, Math.min(100, rawGlass));
  const result: SettingsRow = {
    theme,
    sound: r && r.sound != null ? Number(r.sound) !== 0 : true,
    notifications: r && r.notifications != null ? Number(r.notifications) !== 0 : true,
    glass,
    calls_seen: r ? Number(r.calls_seen) || 0 : 0,
    prefs: { ...prefs, themeMode: theme },
  };
  /* Держим кэш настроек текущего пользователя в актуальном состоянии и после
     снапшота/синка с другого устройства (его читают вибрация/хоткеи/пуши). */
  if (currentUser && userId === currentUser) writeSettingsCache(result);
  return result;
}
function writeSettingsCache(s: SettingsRow): void {
  try {
    const prefs = mergePrefs(DEFAULT_PREFS, { ...s.prefs, themeMode: s.theme });
    const json = JSON.stringify({ theme: s.theme, glass: Math.max(0, Math.min(100, Math.round(s.glass))), sound: !!s.sound, notifications: !!s.notifications, prefs });
    if (localStorage.getItem(SETTINGS_CACHE) !== json) localStorage.setItem(SETTINGS_CACHE, json);
  } catch { /* игнорируем */ }
}
export function saveSettings(userId: string, s: SettingsRow): void {
  const prefs: Prefs = mergePrefs(DEFAULT_PREFS, { ...s.prefs, themeMode: s.theme });
  const prefsJson = JSON.stringify(prefs);
  const glassValue = Math.max(0, Math.min(100, Math.round(s.glass)));
  writeSettingsCache({ ...s, prefs });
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
/* Кэш списка чатов по версии БД: listChats дёргают 5+ мест на каждый tick
   (бейджи в App, ChatsList, ForwardModal…) — внутри ~12 запросов. */
let listChatsCache: { me: string; v: number; rows: ChatListItem[] } | null = null;
export function listChats(meId: string): ChatListItem[] {
  if (listChatsCache && listChatsCache.me === meId && listChatsCache.v === version) {
    return [...listChatsCache.rows];
  }
  const rows = listChatsUncached(meId);
  listChatsCache = { me: meId, v: version, rows };
  return [...rows];
}

function listChatsUncached(meId: string): ChatListItem[] {
  /* 1. Все чаты пользователя — один запрос вместо N+1 */
  const chats = all<{
    id: string; type: "direct" | "group" | "channel"; title: unknown;
    avatar: unknown; video_avatar: unknown; created_at: number;
  }>(
    `SELECT c.id, c.type, c.title, c.avatar, c.video_avatar, c.created_at
     FROM chats c
     JOIN chat_members m ON m.chat_id = c.id
     WHERE m.user_id = ?
     ORDER BY c.created_at DESC`,
    [meId]
  );

  if (chats.length === 0) return [];

  const chatIds = chats.map((c) => c.id);
  const placeholders = chatIds.map(() => "?").join(",");

  /* 2. Последнее сообщение каждого чата — оконная функция (раньше коррелированный
        подзапрос MAX на каждую строку сообщений всех чатов). */
  const lastMessages = all<Record<string, unknown>>(
    `SELECT * FROM (
       SELECT m.*, ROW_NUMBER() OVER (PARTITION BY m.chat_id ORDER BY m.created_at DESC, m.rowid DESC) AS rn
       FROM messages m WHERE m.chat_id IN (${placeholders})
     ) WHERE rn = 1`,
    chatIds
  );
  const lastMsgMap = new Map<string, Record<string, unknown>>();
  for (const m of lastMessages) {
    lastMsgMap.set(String(m.chat_id), m);
  }

  /* 3. Количество непрочитанных сообщений по каждому чату — один запрос с GROUP BY */
  const unreadRows = all<{ chat_id: string; n: number }>(
    `SELECT mm.chat_id AS chat_id, COUNT(*) AS n
     FROM messages mm
     WHERE mm.chat_id IN (${placeholders})
       AND mm.sender_id <> ?
       AND NOT EXISTS (
         SELECT 1 FROM message_reads r
         WHERE r.message_id = mm.id AND r.user_id = ?
       )
     GROUP BY mm.chat_id`,
    [...chatIds, meId, meId]
  );
  const unreadMap = new Map<string, number>();
  for (const r of unreadRows) unreadMap.set(r.chat_id, r.n);

  /* 4. Собеседники всех direct-чатов — один запрос */
  const directChats = chats.filter((c) => c.type === "direct");
  const othersMap = new Map<string, UserRow | null>();
  if (directChats.length > 0) {
    const directPlaceholders = directChats.map(() => "?").join(",");
    const directMembers = all<RawUser & { chat_id: string }>(
      `SELECT u.*, m.chat_id AS chat_id
       FROM users u
       JOIN chat_members m ON m.user_id = u.id
       WHERE m.chat_id IN (${directPlaceholders}) AND u.id <> ?`,
      [...directChats.map((c) => c.id), meId]
    );
    const byChat = new Map<string, RawUser[]>();
    for (const m of directMembers) {
      const arr = byChat.get(m.chat_id) ?? [];
      arr.push(m);
      byChat.set(m.chat_id, arr);
    }
    for (const c of directChats) {
      const arr = byChat.get(c.id);
      othersMap.set(c.id, arr && arr.length > 0 ? toUser(arr[0]) : null);
    }
  }

  /* 5. Количество участников direct-чатов — один запрос с GROUP BY */
  const memberCounts = new Map<string, number>();
  if (directChats.length > 0) {
    const directPlaceholders2 = directChats.map(() => "?").join(",");
    const counts = all<{ chat_id: string; n: number }>(
      `SELECT chat_id, COUNT(*) AS n FROM chat_members
       WHERE chat_id IN (${directPlaceholders2})
       GROUP BY chat_id`,
      directChats.map((c) => c.id)
    );
    for (const c of counts) memberCounts.set(c.chat_id, c.n);
  }

  /* 6. Все черновики пользователя — один запрос */
  const draftRows = all<{ chat_id: string; text: string }>(
    `SELECT chat_id, text FROM drafts WHERE user_id = ? AND chat_id IN (${placeholders})`,
    [meId, ...chatIds]
  );
  const draftMap = new Map<string, string>();
  for (const d of draftRows) draftMap.set(d.chat_id, d.text);

  /* 7. Пinned / archived / muted — по одному запросу вместо N */
  const pinned = new Set(
    all<{ chat_id: string }>("SELECT chat_id FROM pinned_chats WHERE user_id=?", [meId]).map((p) => p.chat_id)
  );
  const archived = new Set(
    all<{ chat_id: string }>("SELECT chat_id FROM archived_chats WHERE user_id=?", [meId]).map((p) => p.chat_id)
  );
  const muted = new Set(
    all<{ chat_id: string }>("SELECT chat_id FROM muted_chats WHERE user_id=?", [meId]).map((p) => p.chat_id)
  );

  /* 8. Статусы доставки и прочтения для моих последних сообщений — один запрос на каждый */
  const receiptOff = readReceiptsOffLocal();
  /* Мои последние сообщения = последнее сообщение чата, если его отправил я
     (берём из уже полученного lastMsgMap — без второго коррелированного подзапроса). */
  const myLastMessages: Array<{ message_id: string; chat_id: string }> = [];
  for (const [cid, m] of lastMsgMap) {
    if (String(m.sender_id ?? "") === meId) myLastMessages.push({ message_id: String(m.id), chat_id: cid });
  }
  const lastDeliveredSet = new Set<string>();
  const lastReadSet = new Set<string>();
  if (myLastMessages.length > 0) {
    const msgIds = myLastMessages.map((m) => m.message_id);
    const msgPlaceholders = msgIds.map(() => "?").join(",");

    const delivered = all<{ message_id: string }>(
      `SELECT DISTINCT message_id FROM message_deliveries
       WHERE message_id IN (${msgPlaceholders}) AND user_id <> ?`,
      [...msgIds, meId]
    );
    for (const d of delivered) lastDeliveredSet.add(d.message_id);

    const readRows = all<{ message_id: string; user_id: string }>(
      `SELECT message_id, user_id FROM message_reads
       WHERE message_id IN (${msgPlaceholders}) AND user_id <> ?`,
      [...msgIds, meId]
    );
    for (const r of readRows) {
      if (!receiptOff.has(r.user_id)) lastReadSet.add(r.message_id);
    }
  }

  /* Сборка результата */
  const items: ChatListItem[] = [];
  for (const c of chats) {
    const lastRaw = lastMsgMap.get(c.id);
    const last = lastRaw ? normMsg(lastRaw) : null;
    const unread = unreadMap.get(c.id) ?? 0;
    const other = c.type === "direct" ? (othersMap.get(c.id) ?? null) : null;
    const memberCount = c.type === "direct" ? (memberCounts.get(c.id) ?? 0) : 0;
    const draft = draftMap.get(c.id) ?? "";

    const saved = c.type === "direct" && memberCount <= 1;

    let lastRead = false;
    let lastDelivered = false;
    if (last && String(last.sender_id) === meId) {
      lastDelivered = lastDeliveredSet.has(String(last.id));
      lastRead = lastReadSet.has(String(last.id));
      if (c.type === "group") {
        const others = all<{ user_id: string }>(
          "SELECT user_id FROM chat_members WHERE chat_id=? AND user_id<>?",
          [c.id, meId]
        ).map((r) => r.user_id).filter((uid) => !receiptOff.has(uid));
        /* Для группы: «прочитано» = все участники с включёнными отчётами прочитали */
        const allRead = others.length > 0 && others.every((uid) => {
          const row = get<{ n: number }>(
            `SELECT COUNT(*) n FROM message_reads WHERE message_id=? AND user_id=?`,
            [String(last.id), uid]
          );
          return row?.n ?? 0 > 0;
        });
        lastRead = allRead;
      } else {
        lastRead = lastReadSet.has(String(last.id));
      }
      /* «Избранное»: собеседников нет — свои сообщения считаются прочитанными. */
      if (saved) { lastRead = true; lastDelivered = true; }
    }

    const unresolvedDirect = c.type === "direct" && !saved && !other;

    items.push({
      id: c.id, type: c.type,
      title: saved ? __t("Избранное") : unresolvedDirect ? __t("Чат") : (typeof c.title === "string" ? c.title : ""),
      avatar: typeof c.avatar === "string" ? c.avatar : null,
      videoAvatar: typeof c.video_avatar === "string" ? c.video_avatar : null,
      created_at: c.created_at,
      last,
      unread,
      other,
      lastRead,
      lastDelivered,
      pinned: pinned.has(c.id),
      draft,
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
  const c = get<{ id: string; type: "direct" | "group" | "channel"; title: unknown; avatar: unknown; video_avatar: unknown; description: unknown; privacy: unknown; invite_link: unknown; auto_delete_timer: unknown; wallpaper: unknown }>(
    "SELECT id,type,title,avatar,video_avatar,description,privacy,invite_link,auto_delete_timer,wallpaper FROM chats WHERE id=?", [chatId]);
  if (!c) return null;
  const members = all<RawUser & { role: string; tag: string | null }>(
    "SELECT u.*, m.role AS role, m.tag AS tag FROM users u JOIN chat_members m ON m.user_id=u.id WHERE m.chat_id=?", [chatId]
  ).map((r) => ({ ...toUser(r), role: String(r.role ?? "member"), tag: String(r.tag ?? "") }));
  const other = c.type === "direct" ? members.find((m) => m.id !== meId) ?? null : null;
  const my = members.find((m) => m.id === meId);
  return {
    id: c.id, type: c.type,
    title: c.type === "direct" && !other ? __t("Избранное") : (typeof c.title === "string" ? c.title : ""),
    avatar: typeof c.avatar === "string" ? c.avatar : null,
    videoAvatar: typeof c.video_avatar === "string" ? c.video_avatar : null,
    wallpaper: typeof c.wallpaper === "string" ? c.wallpaper : null,
    description: typeof c.description === "string" ? c.description : "",
    privacy: c.privacy === "private" ? "private" : "public",
    inviteLink: typeof c.invite_link === "string" ? c.invite_link : null,
    autoDeleteTimer: Number(c.auto_delete_timer) || 0,
    myRole: my ? (my.role === "owner" ? "owner" : my.role === "admin" ? "admin" : my.role === "moderator" ? "moderator" : "member") : null,
    other, members,
  };
}
/** Общие обои чата (для фонового слоя приложения): file_ref или preset:*. */
export function getChatWallpaper(chatId: string): string | null {
  try {
    const r = get<{ wallpaper: unknown }>("SELECT wallpaper FROM chats WHERE id=?", [chatId]);
    return typeof r?.wallpaper === "string" && r.wallpaper ? r.wallpaper : null;
  } catch { return null; }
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
  const id = uniqueChatId();
  const nowTs = Date.now();
  mutate((d) => {
    d.run("INSERT INTO chats(id,type,title,avatar,created_by,created_at) VALUES(?,'direct',NULL,NULL,?,?)", [id, meId, nowTs]);
    d.run("INSERT INTO chat_members(chat_id,user_id,role,joined_at) VALUES(?,?,?,?)", [id, meId, "owner", nowTs]);
  });
  net.push({ kind: "chat.upsert", row: { id, type: "direct", title: null, avatar: null, created_by: meId, created_at: nowTs }, members: [{ chat_id: id, user_id: meId, role: "owner", joined_at: nowTs }] });
  return id;
}
/** Дефолтный таймер автоудаления из настроек создателя — применяется к новым чатам. */
function applyDefaultAutoDelete(meId: string, chatId: string): void {
  try {
    const t = getSettings(meId).prefs.autoDeleteTimer;
    if (t && t > 0) updateChatMeta(chatId, { autoDeleteTimer: t });
  } catch { /* настройки недоступны — пропускаем */ }
}

const PENDING_DIRECT_PREFIX = "pending-direct:";
/** Временный id ещё не созданного личного чата: чат появится на сервере только после первого сообщения/черновика. */
export function isPendingDirectId(chatId: string): boolean { return String(chatId || "").startsWith(PENDING_DIRECT_PREFIX); }
export function pendingDirectId(otherId: string): string { return PENDING_DIRECT_PREFIX + otherId; }
export function pendingDirectOtherId(chatId: string): string | null {
  const id = String(chatId || "");
  return id.startsWith(PENDING_DIRECT_PREFIX) ? id.slice(PENDING_DIRECT_PREFIX.length) : null;
}
export function getPendingDirectMeta(chatId: string, meId: string): ChatMeta | null {
  const otherId = pendingDirectOtherId(chatId);
  if (!otherId || !meId) return null;
  const other = getUser(otherId);
  const me = getUser(meId);
  if (!other || !me) return null;
  return {
    id: chatId, type: "direct", title: "", avatar: null, videoAvatar: null, wallpaper: null,
    description: "", privacy: "private", inviteLink: null, myRole: "member",
    other, members: [{ ...me, role: "owner" }, { ...other, role: "member" }], autoDeleteTimer: 0,
  };
}
/** Уникальный id чата: проверяем локальную БД, чтобы две группы/канала не получили одинаковый id. */
function uniqueChatId(): string {
  for (let i = 0; i < 8; i++) {
    const id = uid();
    if (!get("SELECT 1 FROM chats WHERE id=?", [id])) return id;
  }
  return uid() + "-" + Date.now().toString(36);
}
/** Найти существующий личный чат двух пользователей (без создания). */
export function findDirectChatId(meId: string, otherId: string): string | null {
  const existing = get<{ id: string }>(
    `SELECT c.id FROM chats c
     JOIN chat_members m1 ON m1.chat_id=c.id AND m1.user_id=?
     JOIN chat_members m2 ON m2.chat_id=c.id AND m2.user_id=?
     WHERE c.type='direct' LIMIT 1`,
    [meId, otherId]
  );
  return existing?.id ?? null;
}
/** Открыть личный чат: если переписки ещё нет — вернуть временный id, не создавая чат на сервере. */
export function openDirectChat(meId: string, otherId: string): string {
  return findDirectChatId(meId, otherId) ?? pendingDirectId(otherId);
}
const directChatReady = new Map<string, Promise<boolean>>();
/** Материализовать личный чат (первое сообщение или черновик): создаёт строку локально и на сервере. */
export function materializeDirectChat(meId: string, otherId: string): string {
  const existing = findDirectChatId(meId, otherId);
  if (existing) return existing;
  const id = uniqueChatId();
  const nowTs = Date.now();
  mutate((d) => {
    d.run("INSERT INTO chats(id,type,title,avatar,created_by,created_at) VALUES(?,'direct',NULL,NULL,?,?)", [id, meId, nowTs]);
    d.run("INSERT INTO chat_members(chat_id,user_id,role,joined_at) VALUES(?,?,?,?)", [id, meId, "member", nowTs]);
    d.run("INSERT INTO chat_members(chat_id,user_id,role,joined_at) VALUES(?,?,?,?)", [id, otherId, "member", nowTs]);
  });
  const ready = net.push({
    kind: "chat.upsert",
    row: { id, type: "direct", title: null, avatar: null, created_by: meId, created_at: nowTs },
    members: [
      { chat_id: id, user_id: meId, role: "member", joined_at: nowTs },
      { chat_id: id, user_id: otherId, role: "member", joined_at: nowTs },
    ],
  }).then((okPush) => {
    /* Сервер отклонил создание (например, blocked) — убираем фантомный чат из
       локальной БД свежим снапшотом, иначе он навсегда ломает переписку. */
    if (!okPush) void resyncNow();
    return okPush;
  });
  directChatReady.set(id, ready);
  applyDefaultAutoDelete(meId, id);
  return id;
}
/** Группы всегда приватные: не видны в каталоге, вход — только по ссылке-приглашению
 *  (создаётся автоматически, владелец может перевыпустить её в любой момент). */
export function createGroup(meId: string, title: string, memberIds: string[], privacy: "public" | "private" = "private"): string {
  const t = title.trim();
  if (t.length < 2) throw new Error(__t("Название группы: минимум 2 символа"));
  if (memberIds.length === 0) throw new Error(__t("Добавьте хотя бы одного участника"));
  const id = uniqueChatId();
  const nowTs = Date.now();
  const slug = genSlugFromTitle(t);
  const priv = privacy === "public" ? "public" : "private";
  mutate((d) => {
    d.run("INSERT INTO chats(id,type,title,avatar,description,privacy,invite_link,created_by,created_at) VALUES(?,'group',?,NULL,'',?,?,?,?)", [id, t, priv, slug, meId, nowTs]);
    d.run("INSERT INTO chat_members(chat_id,user_id,role,joined_at) VALUES(?,?,?,?)", [id, meId, "owner", nowTs]);
    for (const mid of memberIds) d.run("INSERT OR IGNORE INTO chat_members(chat_id,user_id,role,joined_at) VALUES(?,?,?,?)", [id, mid, "member", nowTs]);
  });
  net.push({
    kind: "chat.upsert",
    row: { id, type: "group", title: t, avatar: null, description: "", privacy: priv, invite_link: slug, created_by: meId, created_at: nowTs },
    members: [{ chat_id: id, user_id: meId, role: "owner", joined_at: nowTs }, ...memberIds.map((mid) => ({ chat_id: id, user_id: mid, role: "member", joined_at: nowTs }))],
  });
  applyDefaultAutoDelete(meId, id);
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
const SLUG_TRANSLIT: Record<string, string> = {
  а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ё: "e", ж: "zh", з: "z", и: "i", й: "y",
  к: "k", л: "l", м: "m", н: "n", о: "o", п: "p", р: "r", с: "s", т: "t", у: "u", ф: "f",
  х: "h", ц: "ts", ч: "ch", ш: "sh", щ: "sch", ъ: "", ы: "y", ь: "", э: "e", ю: "yu", я: "ya",
};
/** Читаемый слаг из названия канала/группы: транслит + короткий случайный хвост
 *  (4–24 символа [a-z0-9_]); владелец может изменить его в настройках. */
export function genSlugFromTitle(title: string): string {
  let base = "";
  for (const ch of String(title || "").toLowerCase()) {
    if (/[a-z0-9]/.test(ch)) base += ch;
    else if (ch === " " || ch === "-" || ch === "_") base += "_";
    else if (SLUG_TRANSLIT[ch] !== undefined) base += SLUG_TRANSLIT[ch];
  }
  base = base.replace(/_+/g, "_").replace(/^_+|_+$/g, "").slice(0, 17).replace(/_+$/g, "");
  if (base.length < 2) base = "chat";
  const abc = "abcdefghjkmnpqrstuvwxyz23456789";
  const rnd = new Uint32Array(4);
  crypto.getRandomValues(rnd);
  let suffix = "";
  for (let i = 0; i < 4; i++) suffix += abc[rnd[i] % abc.length];
  let slug = (base + "_" + suffix).slice(0, 24);
  for (let i = 0; i < 5 && !isChatLinkFreeLocal(slug); i++) slug = (base.slice(0, 15) + "_" + genChannelSlug().slice(0, 5)).slice(0, 24);
  return slug;
}

export function createChannel(meId: string, title: string): string {
  const t = title.trim();
  if (t.length < 2) throw new Error(__t("Название канала: минимум 2 символа"));
  const id = uniqueChatId();
  const nowTs = Date.now();
  const slug = genSlugFromTitle(t);
  mutate((d) => {
    d.run("INSERT INTO chats(id,type,title,avatar,description,privacy,invite_link,created_by,created_at) VALUES(?,'channel',?,NULL,'','public',?,?,?)", [id, t, slug, meId, nowTs]);
    d.run("INSERT INTO chat_members(chat_id,user_id,role,joined_at) VALUES(?,?,?,?)", [id, meId, "owner", nowTs]);
  });
  net.push({
    kind: "chat.upsert",
    row: { id, type: "channel", title: t, avatar: null, description: "", privacy: "public", invite_link: slug, created_by: meId, created_at: nowTs },
    members: [{ chat_id: id, user_id: meId, role: "owner", joined_at: nowTs }],
  });
  applyDefaultAutoDelete(meId, id);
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
function wipeChatLocal(d: Database, chatId: string): void {
  for (const table of ["reactions", "message_reads", "message_deliveries", "poll_votes", "message_hides"]) {
    d.run(`DELETE FROM ${table} WHERE message_id IN (SELECT id FROM messages WHERE chat_id=?)`, [chatId]);
  }
  d.run("DELETE FROM comment_counts WHERE post_id IN (SELECT id FROM messages WHERE chat_id=?)", [chatId]);
  d.run("DELETE FROM messages WHERE chat_id=?", [chatId]);
  d.run("DELETE FROM chat_members WHERE chat_id=?", [chatId]);
  d.run("DELETE FROM pinned_chats WHERE chat_id=?", [chatId]);
  d.run("DELETE FROM archived_chats WHERE chat_id=?", [chatId]);
  d.run("DELETE FROM muted_chats WHERE chat_id=?", [chatId]);
  d.run("DELETE FROM pinned_messages WHERE chat_id=?", [chatId]);
  d.run("DELETE FROM drafts WHERE chat_id=?", [chatId]);
  d.run("DELETE FROM chat_folder_chats WHERE chat_id=?", [chatId]);
  d.run("DELETE FROM chats WHERE id=?", [chatId]);
}
/** Выйти из группы/канала. Владелец передаёт роль админу; без админов или если ушёл последний — чат удаляется. */
export function leaveChat(chatId: string, userId: string): void {
  const meta = get<{ type: string }>("SELECT type FROM chats WHERE id=?", [chatId]);
  const role = get<{ role: string }>("SELECT role FROM chat_members WHERE chat_id=? AND user_id=?", [chatId, userId])?.role;
  mutate((d) => {
    if (meta && (meta.type === "group" || meta.type === "channel")) {
      if (role === "owner") {
        const admin = all<{ user_id: string }>(
          "SELECT user_id FROM chat_members WHERE chat_id=? AND user_id<>? AND role='admin' ORDER BY joined_at ASC LIMIT 1",
          [chatId, userId]
        )[0];
        if (admin) {
          d.run("UPDATE chat_members SET role='owner' WHERE chat_id=? AND user_id=?", [chatId, admin.user_id]);
        } else {
          wipeChatLocal(d, chatId);
          return;
        }
      }
      d.run("DELETE FROM chat_members WHERE chat_id=? AND user_id=?", [chatId, userId]);
      const left = all<{ n: number }>("SELECT COUNT(*) AS n FROM chat_members WHERE chat_id=?", [chatId])[0]?.n ?? 0;
      if (left <= 0) wipeChatLocal(d, chatId);
      return;
    }
    d.run("DELETE FROM chat_members WHERE chat_id=? AND user_id=?", [chatId, userId]);
  });
  net.push({ kind: "member.remove", chat_id: chatId, user_id: userId });
}
export function listChannels(meId: string): Array<{ id: string; title: string; subscribed: boolean }> {
  const mine = new Set(all<{ chat_id: string }>("SELECT chat_id FROM chat_members WHERE user_id=?", [meId]).map((r) => r.chat_id));
  /* В каталог — только публичные каналы (приватные из локальной БД не светим) */
  return all<{ id: string; title: string }>("SELECT id,title FROM chats WHERE type='channel' AND (privacy='public' OR privacy IS NULL) ORDER BY created_at DESC").map((c) => ({
    id: c.id, title: c.title, subscribed: mine.has(c.id),
  }));
}
export function myRole(chatId: string, meId: string): "owner" | "admin" | "moderator" | "member" | null {
  const r = get<{ role: string }>("SELECT role FROM chat_members WHERE chat_id=? AND user_id=?", [chatId, meId]);
  if (!r) return null;
  return r.role === "owner" ? "owner" : r.role === "admin" ? "admin" : r.role === "moderator" ? "moderator" : "member";
}
export function renameChat(chatId: string, title: string): void {
  mutate((d) => d.run("UPDATE chats SET title=? WHERE id=?", [title.trim(), chatId]));
  net.push({ kind: "chat.rename", id: chatId, title: title.trim() });
}
/** Обновить метаданные чата/группы/канала: название, фото, описание. */
export function updateChatMeta(chatId: string, patch: {
  title?: string; avatar?: string | null; videoAvatar?: string | null; wallpaper?: string | null; description?: string;
  privacy?: "public" | "private"; inviteLink?: string | null;
  autoDeleteTimer?: number;
}): void {
  mutate((d) => {
    if (patch.title !== undefined) d.run("UPDATE chats SET title=? WHERE id=?", [patch.title.trim(), chatId]);
    if (patch.avatar !== undefined) d.run("UPDATE chats SET avatar=? WHERE id=?", [patch.avatar, chatId]);
    if (patch.videoAvatar !== undefined) d.run("UPDATE chats SET video_avatar=? WHERE id=?", [patch.videoAvatar, chatId]);
    if (patch.wallpaper !== undefined) d.run("UPDATE chats SET wallpaper=? WHERE id=?", [patch.wallpaper, chatId]);
    if (patch.description !== undefined) d.run("UPDATE chats SET description=? WHERE id=?", [patch.description, chatId]);
    if (patch.privacy !== undefined) d.run("UPDATE chats SET privacy=? WHERE id=?", [patch.privacy, chatId]);
    if (patch.inviteLink !== undefined) d.run("UPDATE chats SET invite_link=? WHERE id=?", [patch.inviteLink, chatId]);
    if (patch.autoDeleteTimer !== undefined) d.run("UPDATE chats SET auto_delete_timer=? WHERE id=?", [patch.autoDeleteTimer, chatId]);
  });
  net.push({
    kind: "chat.meta", chat_id: chatId,
    ...(patch.title !== undefined ? { title: patch.title } : {}),
    ...(patch.avatar !== undefined ? { avatar: patch.avatar } : {}),
    ...(patch.videoAvatar !== undefined ? { videoAvatar: patch.videoAvatar } : {}),
    ...(patch.wallpaper !== undefined ? { wallpaper: patch.wallpaper } : {}),
    ...(patch.description !== undefined ? { description: patch.description } : {}),
    ...(patch.privacy !== undefined ? { privacy: patch.privacy } : {}),
    ...(patch.inviteLink !== undefined ? { inviteLink: patch.inviteLink } : {}),
    ...(patch.autoDeleteTimer !== undefined ? { autoDeleteTimer: patch.autoDeleteTimer } : {}),
  });
}
/** Смена роли участника (owner/admin/moderator/member). */
export function setMemberRole(chatId: string, userId: string, role: "admin" | "moderator" | "member"): void {
  mutate((d) => d.run("UPDATE chat_members SET role=? WHERE chat_id=? AND user_id=?", [role, chatId, userId]));
  net.push({ kind: "member.role", chat_id: chatId, user_id: userId, role });
}
/** Пользовательский тег/подпись участника (например, «Админ», «Модератор», «Пресс-служба»). */
export function setMemberTag(chatId: string, userId: string, tag: string): void {
  const clean = tag.replace(/[\r\n\t]+/g, " ").trim().slice(0, 24);
  mutate((d) => d.run("UPDATE chat_members SET tag=? WHERE chat_id=? AND user_id=?", [clean, chatId, userId]));
  net.push({ kind: "member.tag", chat_id: chatId, user_id: userId, tag: clean });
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
/* ---------- мьют и бан участников канала/группы (управление админами) ---------- */
export function muteChatMember(chatId: string, userId: string, mutedUntil = 0): void {
  const until = Number(mutedUntil) || 0;
  const nowTs = Date.now();
  mutate((d) => d.run("INSERT OR REPLACE INTO chat_mutes(chat_id,user_id,muted_until) VALUES(?,?,?)", [chatId, userId, until]));
  net.push({ kind: "chat.mute", row: { chat_id: chatId, user_id: userId, muted_until: until, muted_at: nowTs } });
}
export function unmuteChatMember(chatId: string, userId: string): void {
  mutate((d) => d.run("DELETE FROM chat_mutes WHERE chat_id=? AND user_id=?", [chatId, userId]));
  net.push({ kind: "chat.unmute", chat_id: chatId, user_id: userId });
}
export function banChatMember(chatId: string, userId: string, reason = ""): void {
  const nowTs = Date.now();
  mutate((d) => {
    d.run("INSERT OR REPLACE INTO chat_bans(chat_id,user_id,banned_by,banned_at,reason) VALUES(?,?,?,?,?)", [chatId, userId, currentUser || "", nowTs, reason]);
    d.run("DELETE FROM chat_members WHERE chat_id=? AND user_id=?", [chatId, userId]);
    d.run("DELETE FROM chat_mutes WHERE chat_id=? AND user_id=?", [chatId, userId]);
  });
  net.push({ kind: "chat.ban", row: { chat_id: chatId, user_id: userId, banned_at: nowTs, reason } });
}
export function unbanChatMember(chatId: string, userId: string): void {
  mutate((d) => d.run("DELETE FROM chat_bans WHERE chat_id=? AND user_id=?", [chatId, userId]));
  net.push({ kind: "chat.unban", chat_id: chatId, user_id: userId });
}
export interface ChatBanRow { chat_id: string; user_id: string; banned_by: string | null; banned_at: number; reason: string }
export function listChatBans(chatId: string): ChatBanRow[] {
  return all<ChatBanRow>("SELECT chat_id,user_id,banned_by,banned_at,reason FROM chat_bans WHERE chat_id=? ORDER BY banned_at DESC", [chatId]);
}
/** Замьючен ли пользователь в чате (muted_until=0 — навсегда; истёкшие считаются снятыми). */
export function isChatMuted(chatId: string, userId: string): boolean {
  const r = get<{ muted_until: number }>("SELECT muted_until FROM chat_mutes WHERE chat_id=? AND user_id=?", [chatId, userId]);
  if (!r) return false;
  return Number(r.muted_until || 0) === 0 || Number(r.muted_until) > Date.now();
}
export function getChatMuteUntil(chatId: string, userId: string): number | null {
  const r = get<{ muted_until: number }>("SELECT muted_until FROM chat_mutes WHERE chat_id=? AND user_id=?", [chatId, userId]);
  if (!r) return null;
  return Number(r.muted_until || 0);
}
export function isChatBanned(chatId: string, userId: string): boolean {
  return !!get("SELECT 1 FROM chat_bans WHERE chat_id=? AND user_id=?", [chatId, userId]);
}
export function listChatMutes(chatId: string): Array<{ user_id: string; muted_until: number }> {
  return all<{ user_id: string; muted_until: number }>("SELECT user_id, muted_until FROM chat_mutes WHERE chat_id=?", [chatId]);
}
/** «Избранное» — системный чат пользователя: его нельзя удалить ни полностью, ни «у себя». */
function isSavedChatLocal(chatId: string): boolean {
  return !!get(
    "SELECT 1 FROM chats c WHERE c.id=? AND c.type='direct' AND (SELECT COUNT(*) FROM chat_members m WHERE m.chat_id=c.id)<=1",
    [chatId]
  );
}
export function deleteChat(chatId: string): void {
  if (isSavedChatLocal(chatId)) return;
  mutate((d) => wipeChatLocal(d, chatId));
  net.push({ kind: "chat.delete", chat_id: chatId, scope: "all" });
}
/** Удалить личный чат только у себя: у собеседника переписка остаётся. */
export function deleteChatForMe(chatId: string, userId: string): void {
  if (isSavedChatLocal(chatId)) return;
  mutate((d) => wipeChatLocal(d, chatId));
  net.push({ kind: "chat.delete", chat_id: chatId, scope: "me", user_id: userId });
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

/* ---------- таймер автоудаления сообщений в чате ---------- */
export function setAutoDeleteTimer(chatId: string, seconds: number): void {
  const secs = Math.max(0, Math.floor(seconds));
  mutate((d) => d.run("UPDATE chats SET auto_delete_timer=? WHERE id=?", [secs, chatId]));
  net.push({ kind: "chat.auto_delete", chat_id: chatId, auto_delete_timer: secs });
}

/* ---------- сообщения ---------- */
export function listMessages(chatId: string, limit = 100, offset = 0): MessageRow[] {
  return all<Record<string, unknown>>(
    "SELECT * FROM messages WHERE chat_id=? AND (thread_post_id IS NULL OR thread_post_id='') ORDER BY created_at ASC, rowid ASC LIMIT ? OFFSET ?",
    [chatId, limit, offset]
  ).map(normMsg);
}
/** Последние N сообщений чата в хронологическом порядке (окно ленты). */
export function listMessagesRecent(chatId: string, limit = 50): MessageRow[] {
  return all<Record<string, unknown>>(
    "SELECT * FROM messages WHERE chat_id=? AND (thread_post_id IS NULL OR thread_post_id='') ORDER BY created_at DESC, rowid DESC LIMIT ?",
    [chatId, limit]
  ).map(normMsg).reverse();
}
/** Комментарии к посту (ветка), по возрастанию времени. */
export function listThreadComments(chatId: string, postId: string): MessageRow[] {
  return all<Record<string, unknown>>(
    "SELECT * FROM messages WHERE chat_id=? AND thread_post_id=? ORDER BY created_at ASC, rowid ASC",
    [chatId, postId]
  ).map(normMsg);
}
export function getCommentCount(postId: string): number {
  const r = get<{ count: number }>("SELECT count FROM comment_counts WHERE post_id=?", [postId]);
  return Number(r?.count || 0);
}
export function setCommentCount(postId: string, count: number): void {
  try {
    mutate((d) => d.run("INSERT INTO comment_counts(post_id,count) VALUES(?,?) ON CONFLICT(post_id) DO UPDATE SET count=excluded.count", [postId, Math.max(0, Math.floor(count))]));
  } catch { /* noop */ }
}
/** Импорт комментариев с сервера в локальную БД (сообщения + реакции/голоса/прочтения). */
export function importComments(payload: {
  postId?: string;
  comments?: Array<Record<string, unknown>>;
  reactions?: Array<Record<string, unknown>>;
  votes?: Array<Record<string, unknown>>;
  reads?: Array<Record<string, unknown>>;
  hasMore?: boolean;
}): number {
  if (!db || !Array.isArray(payload.comments)) return 0;
  try {
    mutate((d) => {
      d.run("BEGIN");
      try {
        for (const m of payload.comments!) {
          const tp = m.thread_post_id == null ? null : String(m.thread_post_id);
          d.run(
            "INSERT OR IGNORE INTO messages(id,chat_id,sender_id,kind,text,file_name,file_mime,file_data,file_ref,created_at,reply_to,edited,forwarded_from,extra,send_at,ttl,thread_post_id) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
            [m.id == null ? null : String(m.id), m.chat_id == null ? null : String(m.chat_id), m.sender_id == null ? null : String(m.sender_id), m.kind == null ? "text" : String(m.kind),
              m.text == null ? "" : String(m.text), m.file_name == null ? null : String(m.file_name), m.file_mime == null ? null : String(m.file_mime), m.file_data == null ? null : String(m.file_data),
              m.file_ref == null ? null : String(m.file_ref), Number(m.created_at) || 0, m.reply_to == null ? null : String(m.reply_to), Number(m.edited) || 0,
              m.forwarded_from == null ? null : String(m.forwarded_from), m.extra == null ? null : String(m.extra), Number(m.send_at) || 0, Number(m.ttl) || 0, tp]
          );
        }
        for (const rx of payload.reactions || []) {
          if (rx && rx.message_id && rx.user_id && rx.emoji) d.run("INSERT OR IGNORE INTO reactions(message_id,user_id,emoji,created_at) VALUES(?,?,?,?)", [String(rx.message_id), String(rx.user_id), String(rx.emoji), Number(rx.created_at) || 0]);
        }
        for (const v of payload.votes || []) {
          if (v && v.message_id && v.user_id && v.option_id) d.run("INSERT OR IGNORE INTO poll_votes(message_id,user_id,option_id,created_at) VALUES(?,?,?,?)", [String(v.message_id), String(v.user_id), String(v.option_id), Number(v.created_at) || 0]);
        }
        for (const rd of payload.reads || []) {
          if (rd && rd.message_id && rd.user_id) d.run("INSERT OR IGNORE INTO message_reads(message_id,user_id,read_at) VALUES(?,?,?)", [String(rd.message_id), String(rd.user_id), Number(rd.read_at) || 0]);
        }
        if (payload.postId && !payload.hasMore) {
          const post = String(payload.postId);
          const n = payload.comments!.length;
          d.run("INSERT INTO comment_counts(post_id,count) VALUES(?,?) ON CONFLICT(post_id) DO UPDATE SET count=excluded.count", [post, n]);
        }
        d.run("COMMIT");
      } catch (e) { try { d.run("ROLLBACK"); } catch { /* noop */ } throw e; }
    });
  } catch (e) { console.warn("[db] importComments failed:", e); return 0; }
  return payload.comments.length;
}

/** Добавляет старую историю из /api/chats/:id/messages в локальную БД (для чатов >500). */
export function importHistoryMessages(payload: {
  messages?: Array<Record<string, unknown>>;
  reactions?: Array<Record<string, unknown>>;
  votes?: Array<Record<string, unknown>>;
  reads?: Array<Record<string, unknown>>;
}): number {
  if (!db || !Array.isArray(payload.messages) || !payload.messages.length) return 0;
  const fresh = payload.messages.filter((m) => m && m.id && !get("SELECT 1 FROM messages WHERE id=?", [String(m.id)]));
  if (!fresh.length) return 0;
  try {
    mutate((d) => {
      d.run("BEGIN");
      try {
        for (const m of fresh) {
          d.run("INSERT OR IGNORE INTO messages(id,chat_id,sender_id,kind,text,file_name,file_mime,file_data,file_ref,created_at,reply_to,edited,forwarded_from,extra,send_at,ttl,thread_post_id) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)", [
            m.id == null ? null : String(m.id), m.chat_id == null ? null : String(m.chat_id), m.sender_id == null ? null : String(m.sender_id), m.kind == null ? "text" : String(m.kind),
            m.text == null ? "" : String(m.text), m.file_name == null ? null : String(m.file_name), m.file_mime == null ? null : String(m.file_mime), m.file_data == null ? null : String(m.file_data),
            m.file_ref == null ? null : String(m.file_ref), Number(m.created_at) || 0, m.reply_to == null ? null : String(m.reply_to), Number(m.edited) || 0,
            m.forwarded_from == null ? null : String(m.forwarded_from), m.extra == null ? null : String(m.extra), Number(m.send_at) || 0, Number(m.ttl) || 0,
            m.thread_post_id == null || m.thread_post_id === "" ? null : String(m.thread_post_id),
          ]);
        }
        for (const rx of payload.reactions || []) {
          if (rx && rx.message_id && rx.user_id && rx.emoji) d.run("INSERT OR IGNORE INTO reactions(message_id,user_id,emoji,created_at) VALUES(?,?,?,?)", [String(rx.message_id), String(rx.user_id), String(rx.emoji), Number(rx.created_at) || 0]);
        }
        for (const v of payload.votes || []) {
          if (v && v.message_id && v.user_id && v.option_id) d.run("INSERT OR IGNORE INTO poll_votes(message_id,user_id,option_id,created_at) VALUES(?,?,?,?)", [String(v.message_id), String(v.user_id), String(v.option_id), Number(v.created_at) || 0]);
        }
        for (const rd of payload.reads || []) {
          if (rd && rd.message_id && rd.user_id) d.run("INSERT OR IGNORE INTO message_reads(message_id,user_id,read_at) VALUES(?,?,?)", [String(rd.message_id), String(rd.user_id), Number(rd.read_at) || 0]);
        }
        d.run("COMMIT");
      } catch (e) { try { d.run("ROLLBACK"); } catch { /* noop */ } throw e; }
    });
  } catch (e) { console.warn("[db] importHistoryMessages failed:", e); return 0; }
  return fresh.length;
}

/** Сообщение из локальной БД по id (в пределах указанного чата). */
export function getMessageById(chatId: string, id: string): MessageRow | null {
  const r = get<Record<string, unknown>>("SELECT * FROM messages WHERE id=? AND chat_id=?", [id, chatId]);
  return r ? normMsg(r) : null;
}

export function listMessagesOlder(chatId: string, beforeTs: number, limit = 50): MessageRow[] {
  return all<Record<string, unknown>>(
    "SELECT * FROM messages WHERE chat_id=? AND (thread_post_id IS NULL OR thread_post_id='') AND created_at < ? ORDER BY created_at DESC, rowid DESC LIMIT ?",
    [chatId, beforeTs, limit]
  ).map(normMsg);
}

export function listMessagesNewer(chatId: string, afterTs: number, limit = 50): MessageRow[] {
  return all<Record<string, unknown>>(
    "SELECT * FROM messages WHERE chat_id=? AND (thread_post_id IS NULL OR thread_post_id='') AND created_at > ? ORDER BY created_at ASC, rowid ASC LIMIT ?",
    [chatId, afterTs, limit]
  ).map(normMsg);
}

export function countMessages(chatId: string): number {
  const row = get<{ n: number }>("SELECT COUNT(*) n FROM messages WHERE chat_id=? AND (thread_post_id IS NULL OR thread_post_id='')", [chatId]);
  return row?.n ?? 0;
}
export interface ExtraData { scheduledAt?: number; delivered?: number; dur?: number; poster?: string | null; size?: number; thumb?: string | null; thumbFileId?: string | null; poll?: { question: string; options: Array<{ id: string; text: string }>; multiple?: boolean; anonymous?: boolean; allowAddOptions?: boolean }; media?: Array<{ file_ref: string; thumbFileId?: string; mime?: string; name?: string; size?: number; width?: number; height?: number }>; gif?: { url: string; preview?: string; width?: number; height?: number; title?: string }; location?: { lat: number; lng: number; accuracy?: number } }
export function parseExtraText(raw: string | null | undefined): ExtraData {
  if (!raw) return {};
  try { return JSON.parse(raw) as ExtraData; } catch { return {}; }
}
export function parseExtra(m: MessageRow): ExtraData {
  return parseExtraText(m.extra);
}
export function isScheduledPending(m: MessageRow): boolean {
  const ex = parseExtra(m);
  return !!ex.scheduledAt && !ex.delivered;
}
/* Реально отложенные сообщения чата (механизм extra.scheduledAt — рабочая схема;
   табличная scheduled_messages никем не заполняется). Для экрана «Отложенные». */
export function listPendingScheduled(chatId: string): MessageRow[] {
  const rows = all<Record<string, unknown>>(
    "SELECT * FROM messages WHERE chat_id=? AND extra IS NOT NULL AND extra LIKE '%scheduledAt%' AND extra NOT LIKE '%delivered%' ORDER BY created_at ASC",
    [chatId]
  ).map(normMsg);
  return rows.filter(isScheduledPending);
}
/* ---------- статусы доставки исходящих сообщений ----------
 * «sending» — ждём подтверждения сервера, «failed» — сервер не принял (значок «!»).
 * Отслеживаются только на устройстве отправителя. */
export type SendState = "sending" | "failed";
const sendStates = new Map<string, SendState>();
/* Прогресс загрузки вложений (0..1) по id сообщения — для подписи в пузыре */
const uploadProgress = new Map<string, number>();
export function getUploadProgress(id: string): number | null {
  return uploadProgress.get(id) ?? null;
}
function makeProgressCb(id: string): (frac: number) => void {
  return (frac) => {
    const prev = uploadProgress.get(id) ?? 0;
    if (Math.abs(frac - prev) < 0.05 && frac < 1) return;
    uploadProgress.set(id, frac);
    emit();
  };
}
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
/* ---------- Blob-хранилище больших файлов (IndexedDB) ----------
 * Файлы >25 МБ не пишутся в sql.js (OOM), а до подтверждения сервером
 * лежат в IndexedDB по id сообщения — иначе после перезагрузки страницы
 * retrySend отправлял пустое сообщение без вложения (S3-баг). */
const BLOB_DB = "maxandra-blobs";
let blobDbPromise: Promise<IDBDatabase> | null = null;
function openBlobDb(): Promise<IDBDatabase> {
  if (blobDbPromise) return blobDbPromise;
  blobDbPromise = new Promise((resolve, reject) => {
    const r = indexedDB.open(BLOB_DB, 1);
    r.onupgradeneeded = () => { r.result.createObjectStore("files"); };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
  return blobDbPromise;
}
async function idbPutBlob(id: string, blob: Blob): Promise<void> {
  try {
    const d = await openBlobDb();
    await new Promise<void>((res, rej) => {
      const tx = d.transaction("files", "readwrite");
      tx.objectStore("files").put(blob, id);
      tx.oncomplete = () => res();
      tx.onerror = () => rej(tx.error);
    });
  } catch { /* без IDB retry деградирует к обычному пути */ }
}
async function idbGetBlob(id: string): Promise<Blob | null> {
  try {
    const d = await openBlobDb();
    return await new Promise((res) => {
      const rq = d.transaction("files").objectStore("files").get(id);
      rq.onsuccess = () => res((rq.result as Blob) ?? null);
      rq.onerror = () => res(null);
    });
  } catch { return null; }
}
async function idbDelBlob(id: string): Promise<void> {
  try {
    const d = await openBlobDb();
    const tx = d.transaction("files", "readwrite");
    tx.objectStore("files").delete(id);
  } catch { /* noop */ }
}
/* Чистит blob-файлы IndexedDB, для которых сообщения уже нет (например,
   неотправленное вложение >25МБ после перезагрузки страницы). */
async function cleanupOrphanBlobs(): Promise<void> {
  if (!db) return;
  try {
    const d = await openBlobDb();
    const keys = await new Promise<string[]>((resolve) => {
      try {
        const rq = d.transaction("files", "readonly").objectStore("files").getAllKeys();
        rq.onsuccess = () => resolve((rq.result || []).map((k) => String(k)));
        rq.onerror = () => resolve([]);
      } catch { resolve([]); }
    });
    for (const key of keys) {
      if (!get("SELECT 1 FROM messages WHERE id=?", [key])) await idbDelBlob(key);
    }
  } catch { /* IDB недоступен */ }
}

/** Повторная отправка сообщения, которое не ушло (клик по значку «!»). */
export function retrySend(id: string): void {
  const m = get<MessageRow>("SELECT * FROM messages WHERE id=?", [id]);
  if (!m) return;
  void idbGetBlob(id).then((blob) => {
    if (blob) {
      trackPush(id, net.push({ kind: "msg.upsert", row: m }, undefined, { blob, size: blob.size })
        .then(async (ok) => { if (ok) await idbDelBlob(id); return ok; }));
    } else {
      trackPush(id, net.push({ kind: "msg.upsert", row: m }));
    }
  });
}

export function sendMessage(args: {
  chatId: string; senderId: string; senderName: string;
  kind: "text" | "image" | "album" | "file" | "voice" | "video" | "poll" | "audio" | "sticker" | "gif" | "location";
  text?: string; fileName?: string; fileMime?: string; fileData?: string;
  /** Большой файл: уходит потоково по частям (Blob), в локальную БД не кладётся (иначе OOM/переполнение). */
  fileBlob?: Blob;
  /** Существующий серверный файл (пересылка вложения без повторной загрузки). */
  fileRef?: string | null;
  replyTo?: string | null; forwardedFrom?: string | null; extra?: string | null;
  /** Комментарий к посту (ветка): id поста-родителя. */
  threadPostId?: string | null;
}): MessageRow {
  const row: MessageRow = {
    id: uid(), chat_id: args.chatId, sender_id: args.senderId, kind: args.kind,
    text: args.text ?? "", file_name: args.fileName ?? null, file_mime: args.fileMime ?? null,
    file_data: args.fileBlob ? null : (args.fileData ?? null), file_ref: args.fileRef ?? null, created_at: Date.now(),
    reply_to: args.replyTo ?? null, edited: 0, forwarded_from: args.forwardedFrom ?? null, extra: args.extra ?? null,
    send_at: Date.now(), ttl: 0, thread_post_id: args.threadPostId ?? null,
  };
  const preview =
    args.kind === "sticker" ? __t("Стикер") :
    args.kind === "image" ? __t("Фотография") + (row.text ? ` · ${row.text}` : "") :
    args.kind === "album" ? (() => { try { const ex = JSON.parse(args.extra || "{}") as { media?: unknown[] }; return __t("Альбом · {0} фото", { 0: Array.isArray(ex.media) ? ex.media.length : 0 }); } catch { return __t("Альбом"); } })() :
    args.kind === "gif" ? "GIF" + (row.text ? ` · ${row.text}` : "") :
    args.kind === "location" ? __t("Геолокация") :
    args.kind === "voice" ? __t("Голосовое сообщение") :
    args.kind === "video" ? __t("Видеосообщение") :
    args.kind === "poll" ? __t("Опрос") :
    args.kind === "audio" ? __t("Аудио · {0}", { 0: row.file_name || __t("Трек") }) :
    args.kind === "file" ? __t("Файл · {0}", { 0: row.file_name }) : row.text;
  mutate((d) => {
    d.run(
      "INSERT INTO messages(id,chat_id,sender_id,kind,text,file_name,file_mime,file_data,file_ref,created_at,reply_to,edited,forwarded_from,extra,send_at,ttl,thread_post_id) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
      [row.id, row.chat_id, row.sender_id, row.kind, row.text, row.file_name, row.file_mime, row.file_data, row.file_ref, row.created_at, row.reply_to, row.edited, row.forwarded_from, row.extra, row.send_at, row.ttl, row.thread_post_id ?? null]
    );
    if (row.thread_post_id) d.run("INSERT INTO comment_counts(post_id,count) VALUES(?,1) ON CONFLICT(post_id) DO UPDATE SET count=count+1", [row.thread_post_id]);
  }, { chatId: row.chat_id, senderId: row.sender_id, senderName: args.senderName, preview, kind: row.kind });
  /* Отложенное на будущее: НЕ публикуем на сервер до срока (получатель не должен
     видеть текст раньше времени, а created_at при доставке выставит поллер). */
  let scheduledAt = 0;
  try { scheduledAt = Number((JSON.parse(args.extra || "{}") as { scheduledAt?: number }).scheduledAt) || 0; } catch { /* noop */ }
  void scheduledAt; /* отложенное тоже уходит на сервер: он скрывает его от получателей
     до срока (scheduled_ts) и доставляет серверным планировщиком, даже если
     приложение отправителя закрыто. */
  if (args.fileBlob) void idbPutBlob(row.id, args.fileBlob);
  const pushMsg = () => net.push({ kind: "msg.upsert", row }, { chatId: row.chat_id, senderId: row.sender_id, senderName: args.senderName, preview, kind: row.kind },
    args.fileBlob ? { blob: args.fileBlob, size: args.fileBlob.size } : null,
    args.fileBlob || (args.fileData && args.fileData.length > 1024 * 1024) ? makeProgressCb(row.id) : undefined)
    .then(async (ok) => { uploadProgress.delete(row.id); if (ok && args.fileBlob) await idbDelBlob(row.id); return ok; });
  if (args.senderId === currentUser) { try { playUiSound("send"); } catch { /* без звука */ } }
  const chatReady = directChatReady.get(row.chat_id);
  trackPush(row.id, chatReady ? chatReady.then(pushMsg, pushMsg) : pushMsg());
  return row;
}
export function scheduleMessage(args: { chatId: string; senderId: string; senderName: string; text: string; deliverAt: number }): MessageRow {
  return sendMessage({ chatId: args.chatId, senderId: args.senderId, senderName: args.senderName, kind: "text", text: args.text, extra: JSON.stringify({ scheduledAt: args.deliverAt }) });
}
export function updateMessage(id: string, patch: { text?: string; fileName?: string | null; fileMime?: string | null; fileData?: string | null; fileBlob?: Blob; extra?: string | null }): void {
  const replaceFile = !!(patch.fileBlob || (patch.fileData !== undefined && patch.fileData !== null));
  if (patch.fileBlob) void idbPutBlob(id, patch.fileBlob);
  mutate((d) => {
    d.run(
      "UPDATE messages SET text=COALESCE(?,text), file_name=COALESCE(?,file_name), file_mime=COALESCE(?,file_mime), file_data=CASE WHEN ? THEN NULL ELSE COALESCE(?,file_data) END, file_ref=CASE WHEN ? THEN NULL ELSE file_ref END, extra=COALESCE(?,extra), edited=1 WHERE id=?",
      [patch.text ?? null, patch.fileName ?? null, patch.fileMime ?? null, patch.fileBlob ? 1 : 0, patch.fileBlob ? null : (patch.fileData ?? null), replaceFile ? 1 : 0, patch.extra ?? null, id]
    );
  });
  net.push({ kind: "msg.update", id, text: patch.text, fileName: patch.fileName, fileMime: patch.fileMime, fileData: patch.fileBlob ? undefined : patch.fileData, extra: patch.extra },
    undefined, patch.fileBlob ? { blob: patch.fileBlob, size: patch.fileBlob.size } : null);
}
export function deleteMessage(id: string): void {
  let chatId = "";
  let tp: string | null = null;
  try {
    const row = get<{ chat_id: string; thread_post_id: string | null }>("SELECT chat_id, thread_post_id FROM messages WHERE id=?", [id]);
    chatId = row?.chat_id ?? "";
    tp = row?.thread_post_id ?? null;
  } catch { /* noop */ }
  mutate((d) => {
    const ids: string[] = [id];
    if (!tp) {
      for (const c of all<{ id: string }>("SELECT id FROM messages WHERE thread_post_id=?", [id])) ids.push(String(c.id));
      d.run("DELETE FROM comment_counts WHERE post_id=?", [id]);
    } else {
      d.run("UPDATE comment_counts SET count=MAX(0,count-1) WHERE post_id=?", [tp]);
    }
    for (const mid of ids) {
      d.run("DELETE FROM messages WHERE id=?", [mid]);
      d.run("DELETE FROM reactions WHERE message_id=?", [mid]);
      d.run("DELETE FROM message_reads WHERE message_id=?", [mid]);
      d.run("DELETE FROM message_deliveries WHERE message_id=?", [mid]);
      d.run("DELETE FROM poll_votes WHERE message_id=?", [mid]);
      d.run("DELETE FROM message_hides WHERE message_id=?", [mid]);
      d.run("DELETE FROM pinned_messages WHERE message_id=?", [mid]);
    }
  });
  if (chatId) fireSoundEvent({ kind: "delete", chatId, messageId: id });
  void idbDelBlob(id);
  net.push({ kind: "msg.delete", id });
}
/* Удалить сообщение только для себя (скрыто на сервере для моего аккаунта и удалено локально). */
export function hideMessageForMe(id: string, userId: string): void {
  const nowTs = Date.now();
  let chatId = "";
  let tp: string | null = null;
  try {
    const row = get<{ chat_id: string; thread_post_id: string | null }>("SELECT chat_id, thread_post_id FROM messages WHERE id=?", [id]);
    chatId = row?.chat_id ?? "";
    tp = row?.thread_post_id ?? null;
  } catch { /* noop */ }
  mutate((d) => {
    if (tp) d.run("UPDATE comment_counts SET count=MAX(0,count-1) WHERE post_id=?", [tp]);
    d.run("INSERT OR REPLACE INTO message_hides(message_id,user_id,hidden_at) VALUES(?,?,?)", [id, userId, nowTs]);
    d.run("DELETE FROM messages WHERE id=?", [id]);
    d.run("DELETE FROM reactions WHERE message_id=?", [id]);
    d.run("DELETE FROM message_reads WHERE message_id=?", [id]);
    d.run("DELETE FROM message_deliveries WHERE message_id=?", [id]);
    d.run("DELETE FROM poll_votes WHERE message_id=?", [id]);
    d.run("DELETE FROM pinned_messages WHERE message_id=?", [id]);
  });
  if (chatId) fireSoundEvent({ kind: "delete", chatId, messageId: id });
  void idbDelBlob(id);
  net.push({ kind: "msg.hide", id });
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
  if (chat?.type === "direct") {
    const otherCount = get<{ n: number }>(
      "SELECT COUNT(*) n FROM chat_members WHERE chat_id=? AND user_id<>?", [chatId, meId]
    )?.n ?? 0;
    /* «Избранное»: собеседников нет, поэтому свои сообщения считаются прочитанными
       (раньше там навсегда оставалась одна галочка «Отправлено»). */
    if (otherCount === 0) {
      return new Set(
        all<{ id: string }>("SELECT id FROM messages WHERE chat_id=? AND sender_id=?", [chatId, meId]).map((r) => r.id)
      );
    }
  }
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
  /* Локально прочитано всегда (бейдж гаснет); на сервер отправляем всегда —
     сервер сам решает, показывать ли отчёт другим (readReceiptsOff → только
     моим устройствам), иначе собственные прочтения не синхронизировались. */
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
  const msg = get<{ extra: string | null }>("SELECT extra FROM messages WHERE id=?", [messageId]);
  let multiple = false;
  try { multiple = !!parseExtraText(msg?.extra).poll?.multiple; } catch { /* noop */ }
  const mine = all<{ option_id: string }>("SELECT option_id FROM poll_votes WHERE message_id=? AND user_id=?", [messageId, userId]);
  const has = mine.some((v) => v.option_id === optionId);
  const nowTs = Date.now();
  if (has) {
    mutate((d) => d.run("DELETE FROM poll_votes WHERE message_id=? AND user_id=? AND option_id=?", [messageId, userId, optionId]));
    net.push({ kind: "vote.del", message_id: messageId, user_id: userId, option_id: optionId });
  } else {
    mutate((d) => {
      if (!multiple) d.run("DELETE FROM poll_votes WHERE message_id=? AND user_id=?", [messageId, userId]);
      d.run("INSERT OR REPLACE INTO poll_votes(message_id,user_id,option_id,created_at) VALUES(?,?,?,?)", [messageId, userId, optionId, nowTs]);
    });
    net.push({ kind: "vote.set", message_id: messageId, user_id: userId, option_id: optionId, created_at: nowTs });
  }
}
/** Добавить свой вариант в уже отправленный опрос (если автор не запретил). */
export function addPollOption(messageId: string, _userId: string, rawText: string): boolean {
  const text = String(rawText || "").trim().replace(/\s+/g, " ").slice(0, 300);
  if (!text) return false;
  const msg = get<{ kind: string; extra: string | null }>("SELECT kind, extra FROM messages WHERE id=?", [messageId]);
  if (!msg || msg.kind !== "poll") return false;
  const ex = parseExtraText(msg.extra);
  const poll = ex.poll;
  if (!poll || !Array.isArray(poll.options) || poll.allowAddOptions === false || poll.options.length >= 20) return false;
  if (poll.options.some((o) => o.text.trim().toLowerCase() === text.toLowerCase())) return false;
  const optionId = "o" + uid().replace(/-/g, "").slice(0, 10);
  const nextExtra = JSON.stringify({ ...ex, poll: { ...poll, options: [...poll.options, { id: optionId, text }] } });
  mutate((d) => d.run("UPDATE messages SET extra=? WHERE id=?", [nextExtra, messageId]));
  net.push({ kind: "poll.addOption", message_id: messageId, option_id: optionId, text });
  return true;
}

/* ---------- закреплённые сообщения ---------- */
/** Закрепы чата; скрытые только для меня сообщения (msg.hide) в мой список не попадают. */
export function pinnedMessagesForChat(chatId: string, meId?: string): PinnedMessageRow[] {
  if (meId) {
    return all<PinnedMessageRow>(
      `SELECT pm.* FROM pinned_messages pm WHERE pm.chat_id=?
         AND NOT EXISTS (SELECT 1 FROM message_hides mh WHERE mh.message_id=pm.message_id AND mh.user_id=?)
       ORDER BY pm.pinned_at ASC`,
      [chatId, meId]
    );
  }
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
/* Debounce серверных draft.set: на каждый keystroke HTTP — спам; локально пишем сразу */
const draftPushTimers = new Map<string, number>();
export function setDraft(userId: string, chatId: string, text: string): void {
  const key = `${userId}:${chatId}`;
  if (!text.trim()) {
    const tm = draftPushTimers.get(key);
    if (tm) { window.clearTimeout(tm); draftPushTimers.delete(key); }
    mutate((d) => d.run("DELETE FROM drafts WHERE user_id=? AND chat_id=?", [userId, chatId]));
    net.push({ kind: "draft.del", user_id: userId, chat_id: chatId });
  } else {
    const nowTs = Date.now();
    /* Сохраняем текст как есть (без trim — пробелы по краям не теряем при восстановлении) */
    mutate((d) => d.run("INSERT OR REPLACE INTO drafts(user_id,chat_id,text,updated_at) VALUES(?,?,?,?)", [userId, chatId, text, nowTs]));
    const prev = draftPushTimers.get(key);
    if (prev) window.clearTimeout(prev);
    draftPushTimers.set(key, window.setTimeout(() => {
      draftPushTimers.delete(key);
      net.push({ kind: "draft.set", row: { user_id: userId, chat_id: chatId, text, updated_at: nowTs } });
    }, 600));
  }
}

/* ---------- поиск ---------- */
export function searchInChat(chatId: string, q: string): MessageRow[] {
  const query = q.trim();
  if (!query) return [];
  /* Фильтр в JS: корректно работает с кириллицей, спецсимволами FTS и именами
     файлов; LIKE/LOWER в SQLite кириллицу не сворачивают. Отложенные сообщения,
     которые ещё не доставлены, в результатах не показываем. */
  const needle = query.toLowerCase();
  const rows = all<Record<string, unknown>>(
    "SELECT * FROM messages WHERE chat_id=? ORDER BY created_at DESC, rowid DESC LIMIT 2000",
    [chatId]
  ).map(normMsg);
  return rows
    .filter((m) => !isScheduledPending(m) && (
      (m.text || "").toLowerCase().includes(needle) ||
      (m.file_name || "").toLowerCase().includes(needle)
    ))
    .slice(0, 50);
}
export interface MessageSearchHit { id: string; chat_id: string; text: string; kind: string; created_at: number; chat_title: string; chat_type: string }
export function searchMessages(meId: string, q: string): MessageSearchHit[] {
  const needle = q.trim().toLowerCase();
  if (!needle) return [];
  /* SQLite LOWER()/LIKE не сворачивают регистр кириллицы (только ASCII),
     поэтому для корректного поиска по русскому тексту фильтруем в JS.
     Скрытые мной сообщения уже удалены локально, отложенные — отсеиваем. */
  const rows = all<MessageSearchHit & { extra?: string | null }>(
    `SELECT m.id, m.chat_id, m.text, m.kind, m.created_at, m.extra,
            CASE WHEN c.type='direct' THEN COALESCE((SELECT u2.name FROM chat_members cm2 JOIN users u2 ON u2.id=cm2.user_id WHERE cm2.chat_id=c.id AND cm2.user_id<>? LIMIT 1), 'Избранное')
                 ELSE c.title END AS chat_title,
            c.type AS chat_type
     FROM messages m JOIN chat_members cm ON cm.chat_id=m.chat_id JOIN chats c ON c.id=m.chat_id
     WHERE cm.user_id=? AND m.kind IN ('text','image')
     ORDER BY m.created_at DESC LIMIT 1000`,
    [meId, meId]
  );
  return rows
    .filter((r) => {
      if (!(r.text || "").toLowerCase().includes(needle)) return false;
      try {
        const ex = JSON.parse(r.extra || "{}") as { scheduledAt?: number; delivered?: number };
        return !(ex.scheduledAt && !ex.delivered);
      } catch { return true; }
    })
    .slice(0, 50);
}

/* ---------- друзья ---------- */
export function listFriends(meId: string): Array<UserRow & { added_at: number }> {
  return all<RawUser & { added_at: number }>(
    "SELECT u.*, f.created_at AS added_at FROM friends f JOIN users u ON u.id=f.friend_id WHERE f.user_id=? ORDER BY u.name",
    [meId]
  ).map(toUser as unknown as (r: RawUser & { added_at: number }) => UserRow & { added_at: number });
}
/** Кто добавил меня, а я их ещё нет (входящие заявки в друзья) */
export function listIncomingFriends(meId: string): Array<UserRow & { added_at: number }> {
  return all<RawUser & { added_at: number }>(
    "SELECT u.*, f.created_at AS added_at FROM friends f JOIN users u ON u.id=f.user_id WHERE f.friend_id=? AND NOT EXISTS (SELECT 1 FROM friends f2 WHERE f2.user_id=? AND f2.friend_id=f.user_id) ORDER BY u.name",
    [meId, meId]
  ).map(toUser as unknown as (r: RawUser & { added_at: number }) => UserRow & { added_at: number });
}
export function isFriend(meId: string, otherId: string): boolean {
  return !!get("SELECT 1 FROM friends WHERE user_id=? AND friend_id=?", [meId, otherId]);
}
export function birthdayFriendsToday(meId: string): Array<UserRow & { age: number | null }> {
  return listFriends(meId)
    .filter((u) => u.birth_date_display !== "age" && u.birth_date_display !== "hidden" && isBirthdayToday(u.birth_date))
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((u) => ({ ...u, age: calculateAge(u.birth_date) }));
}
export function chatAudioMessages(chatId: string): MessageRow[] {
  return all<Record<string, unknown>>(
    "SELECT * FROM messages WHERE chat_id=? AND (kind='audio' OR (kind='file' AND file_mime LIKE 'audio/%')) ORDER BY created_at DESC LIMIT 100",
    [chatId]
  ).map(normMsg).filter((m) => !isScheduledPending(m) && !!(m.file_ref || m.file_data));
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
    privacy: (["all", "friends", "private", "chat"].includes(String(s.privacy)) ? String(s.privacy) : "all") as StoryRow["privacy"],
    saved: Number(s.saved) === 1,
    chat_id: s.chat_id == null || s.chat_id === "" ? null : String(s.chat_id),
  };
}
/** История пользователя или от лица канала/группы (chatId — id чата, публикует владелец/админ). */
export function publishStory(userId: string, dataUrl: string, caption: string, durationH: number, privacy: StoryRow["privacy"], saved: boolean, chatId?: string | null): StoryRow {
  const row: StoryRow = {
    id: uid(), user_id: userId, data: dataUrl, caption: caption || null, created_at: Date.now(),
    duration_h: durationH, privacy: chatId ? "chat" : privacy, saved, chat_id: chatId || null,
  };
  mutate((d) =>
    d.run("INSERT INTO stories(id,user_id,data,caption,created_at,duration_h,privacy,saved,chat_id) VALUES(?,?,?,?,?,?,?,?,?)",
      [row.id, row.user_id, row.data, row.caption, row.created_at, row.duration_h, row.privacy, row.saved ? 1 : 0, row.chat_id ?? null])
  );
  net.push({ kind: "story.add", row: { ...row, saved: row.saved ? 1 : 0 } });
  return row;
}
/** Участник ли чат (по локальному кэшу). */
export function isChatMember(chatId: string, userId: string): boolean {
  return !!get("SELECT 1 FROM chat_members WHERE chat_id=? AND user_id=?", [chatId, userId]);
}
/** Активные истории канала/группы (для вкладки/кольца/историй чата). */
export function chatStories(chatId: string): StoryRow[] {
  const nowTs = Date.now();
  return all<Record<string, unknown>>("SELECT * FROM stories WHERE chat_id=? ORDER BY created_at ASC", [chatId])
    .map(normStory)
    .filter((s) => s.created_at + s.duration_h * 3600000 > nowTs);
}
/** Контакты, чьи истории показываются в ленте (как в Telegram): сам пользователь,
 *  друзья (в обе стороны) и собеседники личных чатов. */
export function storyFeedContacts(meId: string): Set<string> {
  const ids = new Set<string>([meId]);
  try {
    for (const r of all<{ user_id: string }>(
      `SELECT DISTINCT cm2.user_id FROM chat_members cm1
       JOIN chats c ON c.id=cm1.chat_id AND c.type='direct'
       JOIN chat_members cm2 ON cm2.chat_id=c.id AND cm2.user_id<>cm1.user_id
       WHERE cm1.user_id=?`, [meId])) ids.add(r.user_id);
    for (const r of all<{ other: string }>(
      `SELECT CASE WHEN user_id=? THEN friend_id ELSE user_id END AS other FROM friends WHERE user_id=? OR friend_id=?`,
      [meId, meId, meId])) ids.add(r.other);
  } catch { /* локальная БД может быть ещё не готова */ }
  return ids;
}
/** Истории для ленты: активные видимые истории только от контактов/друзей/себя. */
export function visibleFeedStories(meId: string): StoryRow[] {
  const contacts = storyFeedContacts(meId);
  return visibleStories(meId).filter((s) => (s.chat_id ? isChatMember(s.chat_id, meId) : contacts.has(String(s.user_id))));
}
/** Удаляет историю и её следы (просмотры/лайки). */
export function deleteStory(id: string): void {
  mutate((d) => {
    d.run("DELETE FROM stories WHERE id=?", [id]);
    d.run("DELETE FROM story_views WHERE story_id=?", [id]);
    d.run("DELETE FROM story_likes WHERE story_id=?", [id]);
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
  if (s.chat_id) return isChatMember(s.chat_id, viewerId);
  if (s.privacy === "private") return false;
  if (s.privacy === "friends" && !(isFriend(s.user_id, viewerId) && isFriend(viewerId, s.user_id))) return false;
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
  const rows = all<Record<string, unknown>>("SELECT * FROM stories WHERE user_id=? AND (chat_id IS NULL OR chat_id='') ORDER BY created_at DESC", [userId]).map(normStory);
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
export function storyLikes(storyId: string): StoryLikeRow[] {
  return all<StoryLikeRow>("SELECT story_id, user_id, liked_at FROM story_likes WHERE story_id=? ORDER BY liked_at DESC", [storyId]);
}
export function isStoryLiked(storyId: string, userId: string): boolean {
  return !!get<{ user_id: string }>("SELECT user_id FROM story_likes WHERE story_id=? AND user_id=?", [storyId, userId]);
}
export function toggleStoryLike(storyId: string, userId: string): boolean {
  const liked = !isStoryLiked(storyId, userId);
  const likedAt = Date.now();
  mutate((d) => {
    if (liked) d.run("INSERT OR REPLACE INTO story_likes(story_id,user_id,liked_at) VALUES(?,?,?)", [storyId, userId, likedAt]);
    else d.run("DELETE FROM story_likes WHERE story_id=? AND user_id=?", [storyId, userId]);
  });
  net.push({ kind: "storylike.set", row: { story_id: storyId, user_id: userId, liked: liked ? 1 : 0, liked_at: likedAt } });
  return liked;
}
export interface StoryViewDetail { user_id: string; name: string; avatar: string | null; viewed_at: number }
export function storyViews(storyId: string): StoryViewDetail[] {
  /* LEFT JOIN: зритель публичной истории может не быть в локальном кэше users
     (не контакт и не участник чатов) — его просмотр всё равно должен считаться. */
  return all<Omit<StoryViewDetail, "name"> & { name: unknown; avatar: unknown }>(
    "SELECT v.user_id, v.viewed_at, u.name, u.avatar FROM story_views v LEFT JOIN users u ON u.id=v.user_id WHERE v.story_id=? ORDER BY v.viewed_at DESC",
    [storyId]
  ).map((r) => ({
    ...r,
    name: typeof r.name === "string" && r.name ? r.name : __t("Пользователь"),
    avatar: typeof r.avatar === "string" ? r.avatar : null,
  }));
}

/* ---------- медиа ---------- */
export function chatMedia(chatId: string): MessageRow[] {
  /* Свежие медиа (DESC+LIMIT), а не первые 100 сообщений чата. */
  return all<Record<string, unknown>>(
    "SELECT * FROM messages WHERE chat_id=? AND kind IN ('image','video','file','audio') ORDER BY created_at DESC, rowid DESC LIMIT 100",
    [chatId]
  ).map(normMsg).reverse();
}
export function myMedia(meId: string): MessageRow[] {
  return all<Record<string, unknown>>(
    "SELECT * FROM messages WHERE sender_id=? AND kind IN ('image','video','file','audio') ORDER BY created_at DESC, rowid DESC LIMIT 100",
    [meId]
  ).map(normMsg).reverse();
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
  const now = Date.now();

  /* 2) Схема extra.scheduledAt: доставляет ТОЛЬКО отправитель (местное сообщение
     публикуется на сервер в момент срока с created_at = время доставки).
     Получатели получают его обычным путём и свою локальную legacy-копию
     (созданную до этого фикса) не должны переотправлять от своего имени. */
  const rows = all<Record<string, unknown>>(
    "SELECT * FROM messages WHERE extra IS NOT NULL AND extra LIKE '%scheduledAt%' AND extra NOT LIKE '%delivered%'"
  );
  const t = Date.now();
  const myId = getCurrentUser();
  for (const r of rows) {
    const m = normMsg(r);
    const ex = parseExtra(m);
    if (!ex.scheduledAt || ex.delivered || ex.scheduledAt > t) continue;
    if (myId && m.sender_id !== myId) continue;
    /* В серверном режиме доставку делает серверный планировщик (он разошлёт
       msg.upsert участникам и уведомит их) — локальный поллер не дублирует. */
    if (serverMode) continue;
    const next: MessageRow = { ...m, created_at: ex.scheduledAt, extra: JSON.stringify({ ...ex, delivered: t }) };
    const sender = getUser(m.sender_id);
    mutate((d) => d.run("UPDATE messages SET extra=?, created_at=? WHERE id=?", [next.extra, next.created_at, m.id]),
      { chatId: m.chat_id, senderId: m.sender_id, senderName: sender?.name ?? "", preview: m.text || __t("Сообщение"), kind: m.kind });
    net.push({ kind: "msg.upsert", row: next }, { chatId: m.chat_id, senderId: m.sender_id, senderName: sender?.name ?? "", preview: m.text || __t("Сообщение"), kind: m.kind });
  }
  emit();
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
      const tp = r.thread_post_id == null || r.thread_post_id === "" ? null : String(r.thread_post_id);
      let existed = false;
      try {
        const st = d.prepare("SELECT 1 FROM messages WHERE id=?");
        st.bind([str(r.id)]);
        existed = st.step();
        st.free();
      } catch { /* noop */ }
      d.run(
        `INSERT INTO messages(id,chat_id,sender_id,kind,text,file_name,file_mime,file_data,file_ref,created_at,reply_to,edited,forwarded_from,extra,thread_post_id)
         VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
         ON CONFLICT(id) DO UPDATE SET text=excluded.text, file_name=excluded.file_name, file_mime=excluded.file_mime,
         file_data=COALESCE(excluded.file_data,messages.file_data), file_ref=COALESCE(excluded.file_ref,messages.file_ref),
         created_at=excluded.created_at, reply_to=excluded.reply_to, edited=excluded.edited, forwarded_from=excluded.forwarded_from, extra=excluded.extra`,
        [str(r.id), str(r.chat_id), str(r.sender_id), str(r.kind) ?? "text", str(r.text), str(r.file_name), str(r.file_mime), str(r.file_data), str(r.file_ref), num(r.created_at), str(r.reply_to), num(r.edited), str(r.forwarded_from), str(r.extra), tp]
      );
      if (tp && !existed) d.run("INSERT INTO comment_counts(post_id,count) VALUES(?,1) ON CONFLICT(post_id) DO UPDATE SET count=count+1", [tp]);
      break;
    }
    case "msg.hide": {
      const id = str(g(o, "id")) ?? "";
      const r = (o.row ?? o) as Record<string, unknown>;
      let tp: string | null = null;
      try { const st = d.prepare("SELECT thread_post_id FROM messages WHERE id=?"); st.bind([id]); if (st.step()) tp = (st.getAsObject().thread_post_id as string) || null; st.free(); } catch { /* noop */ }
      if (tp) d.run("UPDATE comment_counts SET count=MAX(0,count-1) WHERE post_id=?", [tp]);
      if (id && r.user_id) d.run("INSERT OR REPLACE INTO message_hides(message_id,user_id,hidden_at) VALUES(?,?,?)", [id, str(r.user_id), num(r.hidden_at) || Date.now()]);
      d.run("DELETE FROM messages WHERE id=?", [id]);
      d.run("DELETE FROM reactions WHERE message_id=?", [id]);
      d.run("DELETE FROM message_reads WHERE message_id=?", [id]);
      d.run("DELETE FROM message_deliveries WHERE message_id=?", [id]);
      d.run("DELETE FROM poll_votes WHERE message_id=?", [id]);
      d.run("DELETE FROM pinned_messages WHERE message_id=?", [id]);
      break;
    }
    case "msg.delete": {
      const id = str(g(o, "id")) ?? "";
      let tp: string | null = null;
      try { const st = d.prepare("SELECT thread_post_id FROM messages WHERE id=?"); st.bind([id]); if (st.step()) tp = (st.getAsObject().thread_post_id as string) || null; st.free(); } catch { /* noop */ }
      const ids: string[] = [id];
      if (!tp) {
        /* Удаление поста: убираем и комментарии под ним. */
        for (const c of all<{ id: string }>("SELECT id FROM messages WHERE thread_post_id=?", [id])) ids.push(String(c.id));
        d.run("DELETE FROM comment_counts WHERE post_id=?", [id]);
      } else {
        d.run("UPDATE comment_counts SET count=MAX(0,count-1) WHERE post_id=?", [tp]);
      }
      for (const mid of ids) {
        d.run("DELETE FROM messages WHERE id=?", [mid]);
        d.run("DELETE FROM reactions WHERE message_id=?", [mid]);
        d.run("DELETE FROM message_reads WHERE message_id=?", [mid]);
        d.run("DELETE FROM message_deliveries WHERE message_id=?", [mid]);
        d.run("DELETE FROM poll_votes WHERE message_id=?", [mid]);
        d.run("DELETE FROM message_hides WHERE message_id=?", [mid]);
        d.run("DELETE FROM pinned_messages WHERE message_id=?", [mid]);
      }
      break;
    }
    case "msg.update": {
      const id = str(g(o, "id")) ?? "";
      /* sql.js run() не сообщает число изменённых строк — проверяем наличие
         сообщения отдельным SELECT. Если его нет локально (правка старого
         сообщения на втором устройстве) — запрашиваем и применяем refetch. */
      const st = d.prepare("SELECT 1 FROM messages WHERE id=?");
      st.bind([id]);
      const exists = st.step();
      st.free();
      d.run(
        `UPDATE messages SET text=COALESCE(?,text), file_name=COALESCE(?,file_name), file_mime=COALESCE(?,file_mime),
         file_data=COALESCE(?,file_data), file_ref=COALESCE(?,file_ref), extra=COALESCE(?,extra), edited=1 WHERE id=?`,
        [str(o.text), str(o.fileName), str(o.fileMime), str(o.fileData), str(o.fileRef), str(o.extra), id]
      );
      if (!exists) {
        console.warn("[db] msg.update for unknown local message, refetching", id);
        setTimeout(() => { void refetchMessage(id); }, 0);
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
      members.forEach((m) => d.run("INSERT OR IGNORE INTO chat_members(chat_id,user_id,role,tag,joined_at) VALUES(?,?,?,?,?)", [str(m.chat_id), str(m.user_id), str(m.role) ?? "member", str(m.tag) || "", num(m.joined_at)]));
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
      const adEntity = g(o, "autoDeleteTimer") ?? g(o, "auto_delete_timer");
      if (adEntity != null) d.run("UPDATE chats SET auto_delete_timer=? WHERE id=?", [num(adEntity), cid]);
      const rowObj = o.row && typeof o.row === "object" ? o.row as Record<string, unknown> : null;
      if ((rowObj && "videoAvatar" in rowObj) || "videoAvatar" in o || "video_avatar" in o) {
        const va = (rowObj && ("videoAvatar" in rowObj ? rowObj.videoAvatar : rowObj.video_avatar)) ?? (o as Record<string, unknown>).videoAvatar ?? (o as Record<string, unknown>).video_avatar;
        d.run("UPDATE chats SET video_avatar=? WHERE id=?", [str(va), cid]);
      }
      if ((rowObj && "wallpaper" in rowObj) || "wallpaper" in o) {
        const wp = (rowObj && "wallpaper" in rowObj ? rowObj.wallpaper : undefined) ?? (o as Record<string, unknown>).wallpaper;
        d.run("UPDATE chats SET wallpaper=? WHERE id=?", [str(wp), cid]);
      }
      break;
    }
    case "member.role":
      d.run("UPDATE chat_members SET role=? WHERE chat_id=? AND user_id=?", [str(g(o, "role")), str(g(o, "chat_id")), str(g(o, "user_id"))]);
      break;
    case "member.tag":
      d.run("UPDATE chat_members SET tag=? WHERE chat_id=? AND user_id=?", [str(g(o, "tag")), str(g(o, "chat_id")), str(g(o, "user_id"))]);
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
      d.run("INSERT OR IGNORE INTO chat_members(chat_id,user_id,role,tag,joined_at) VALUES(?,?,?,?,?)", [str(g(o, "chat_id")), str(g(o, "user_id")), str(g(o, "role")) ?? "member", str(g(o, "tag")) || "", num(g(o, "joined_at"))]);
      d.run("DELETE FROM chat_bans WHERE chat_id=? AND user_id=?", [str(g(o, "chat_id")), str(g(o, "user_id"))]);
      break;
    case "member.remove":
      d.run("DELETE FROM chat_members WHERE chat_id=? AND user_id=?", [str(g(o, "chat_id")), str(g(o, "user_id"))]);
      break;
    case "chat.mute":
      d.run("INSERT OR REPLACE INTO chat_mutes(chat_id,user_id,muted_until) VALUES(?,?,?)", [str(g(o, "chat_id")), str(g(o, "user_id")), num(g(o, "muted_until"))]);
      break;
    case "chat.unmute":
      d.run("DELETE FROM chat_mutes WHERE chat_id=? AND user_id=?", [str(g(o, "chat_id")), str(g(o, "user_id"))]);
      break;
    case "chat.ban":
      d.run("INSERT OR REPLACE INTO chat_bans(chat_id,user_id,banned_by,banned_at,reason) VALUES(?,?,?,?,?)", [str(g(o, "chat_id")), str(g(o, "user_id")), str(g(o, "banned_by")), num(g(o, "banned_at")) || Date.now(), str(g(o, "reason")) ?? ""]);
      d.run("DELETE FROM chat_members WHERE chat_id=? AND user_id=?", [str(g(o, "chat_id")), str(g(o, "user_id"))]);
      d.run("DELETE FROM chat_mutes WHERE chat_id=? AND user_id=?", [str(g(o, "chat_id")), str(g(o, "user_id"))]);
      break;
    case "chat.unban":
      d.run("DELETE FROM chat_bans WHERE chat_id=? AND user_id=?", [str(g(o, "chat_id")), str(g(o, "user_id"))]);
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
    case "vote.set": {
      const mid = str(g(o, "message_id")), uidVal = str(g(o, "user_id")), oid = str(g(o, "option_id"));
      let multiple = false;
      try { const m = get<{ extra: string | null }>("SELECT extra FROM messages WHERE id=?", [mid]); multiple = !!parseExtraText(m?.extra).poll?.multiple; } catch { /* noop */ }
      if (!multiple) d.run("DELETE FROM poll_votes WHERE message_id=? AND user_id=?", [mid, uidVal]);
      d.run("INSERT OR REPLACE INTO poll_votes(message_id,user_id,option_id,created_at) VALUES(?,?,?,?)", [mid, uidVal, oid, num(g(o, "created_at"))]);
      break;
    }
    case "vote.del": {
      const mid = str(g(o, "message_id")), uidVal = str(g(o, "user_id"));
      const oid = g(o, "option_id");
      if (oid != null && String(oid)) d.run("DELETE FROM poll_votes WHERE message_id=? AND user_id=? AND option_id=?", [mid, uidVal, String(oid)]);
      else d.run("DELETE FROM poll_votes WHERE message_id=? AND user_id=?", [mid, uidVal]);
      break;
    }
    case "poll.addOption": {
      const mid = str(g(o, "message_id")), oid = str(g(o, "option_id")), text = String(g(o, "text") ?? "").trim();
      if (!mid || !oid || !text) break;
      const m = get<{ kind: string; extra: string | null }>("SELECT kind, extra FROM messages WHERE id=?", [mid]);
      if (!m || m.kind !== "poll") break;
      const ex = parseExtraText(m.extra);
      const poll = ex.poll;
      if (!poll || !Array.isArray(poll.options) || poll.options.some((x) => x.id === oid) || poll.options.length >= 20) break;
      const nextExtra = JSON.stringify({ ...ex, poll: { ...poll, options: [...poll.options, { id: oid, text }] } });
      d.run("UPDATE messages SET extra=? WHERE id=?", [nextExtra, mid]);
      break;
    }
    case "pinmsg.add": {
      const r = (o.row ?? o) as Record<string, unknown>;
      /* Если сообщение скрыто у меня (удалено только для меня) — не возвращаем его в закрепы. */
      d.run(
        `INSERT OR IGNORE INTO pinned_messages(id,chat_id,message_id,pinned_by,pinned_at)
         SELECT ?,?,?,?,? WHERE NOT EXISTS (SELECT 1 FROM message_hides WHERE message_id=? AND user_id=?)`,
        [str(r.id), str(r.chat_id), str(r.message_id), str(r.pinned_by), num(r.pinned_at), str(r.message_id), currentUser || ""]
      );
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
    case "chat.auto_delete":
      d.run("UPDATE chats SET auto_delete_timer=? WHERE id=?", [num(g(o, "auto_delete_timer")), str(g(o, "chat_id"))]);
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
      d.run("INSERT OR IGNORE INTO stories(id,user_id,data,caption,created_at,duration_h,privacy,saved,chat_id) VALUES(?,?,?,?,?,?,?,?,?)",
        [str(r.id), str(r.user_id), str(r.data), str(r.caption), num(r.created_at), num(r.duration_h) || 24, str(r.privacy) ?? "all", num(r.saved), str(r.chat_id)]);
      break;
    }
    case "story.update":
      d.run("UPDATE stories SET saved=? WHERE id=?", [num(o.saved), str(o.id)]);
      break;
    case "story.del": {
      const id = str(g(o, "id"));
      d.run("DELETE FROM stories WHERE id=?", [id]);
      d.run("DELETE FROM story_views WHERE story_id=?", [id]);
      d.run("DELETE FROM story_likes WHERE story_id=?", [id]);
      break;
    }
    case "storyview.add": {
      const r = (o.row ?? o) as Record<string, unknown>;
      d.run("INSERT OR IGNORE INTO story_views(story_id,user_id,viewed_at) VALUES(?,?,?)", [str(r.story_id), str(r.user_id), num(r.viewed_at)]);
      break;
    }
    case "storylike.set": {
      const r = (o.row ?? o) as Record<string, unknown>;
      if (!r.story_id || !r.user_id) break;
      if (Number(r.liked)) d.run("INSERT OR REPLACE INTO story_likes(story_id,user_id,liked_at) VALUES(?,?,?)", [str(r.story_id), str(r.user_id), num(r.liked_at) || Date.now()]);
      else d.run("DELETE FROM story_likes WHERE story_id=? AND user_id=?", [str(r.story_id), str(r.user_id)]);
      break;
    }
    case "user.upsert": {
      const r = (o.row ?? o) as Record<string, unknown>;
      d.run(
        `INSERT INTO users(id,name,username,pass_hash,salt,avatar,video_avatar,birth_date,birth_date_display,profile_stories_audience,profile_saved_stories,status,created_at,last_seen,terms_accepted,privacy_accepted,legal_version,legal_accepted_at,is_admin) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
         ON CONFLICT(id) DO UPDATE SET name=excluded.name, username=excluded.username, avatar=excluded.avatar, video_avatar=excluded.video_avatar, birth_date=excluded.birth_date, birth_date_display=excluded.birth_date_display, profile_stories_audience=excluded.profile_stories_audience, profile_saved_stories=excluded.profile_saved_stories, status=excluded.status, last_seen=excluded.last_seen`,
        [str(r.id), str(r.name), str(r.username), str(r.pass_hash) ?? "", str(r.salt) ?? "", str(r.avatar), str(r.video_avatar), str(r.birth_date), str(r.birth_date_display) || "full", str(r.profile_stories_audience) || "all", num(r.profile_saved_stories ?? 1) ? 1 : 0, str(r.status) ?? "", num(r.created_at), num(r.last_seen), num(r.terms_accepted), num(r.privacy_accepted), str(r.legal_version), num(r.legal_accepted_at), num(r.is_admin)]
      );
      break;
    }
    case "user.patch": {
      const r = (o.row ?? o) as Record<string, unknown>;
      d.run("UPDATE users SET name=COALESCE(?,name), username=COALESCE(?,username), status=COALESCE(?,status), avatar=COALESCE(?,avatar), last_seen=COALESCE(?,last_seen) WHERE id=?",
        [str(r.name), str(r.username), str(r.status), str(r.avatar), str(r.last_seen), str(r.id)]);
      if ("video_avatar" in r) d.run("UPDATE users SET video_avatar=? WHERE id=?", [str(r.video_avatar), str(r.id)]);
      if ("videoAvatar" in r) d.run("UPDATE users SET video_avatar=? WHERE id=?", [str(r.videoAvatar), str(r.id)]);
      if ("birth_date" in r) d.run("UPDATE users SET birth_date=? WHERE id=?", [str(r.birth_date), str(r.id)]);
      if ("birthDate" in r) d.run("UPDATE users SET birth_date=? WHERE id=?", [str(r.birthDate), str(r.id)]);
      if ("birth_date_display" in r) d.run("UPDATE users SET birth_date_display=? WHERE id=?", [str(r.birth_date_display) || "full", str(r.id)]);
      if ("birthDateDisplay" in r) d.run("UPDATE users SET birth_date_display=? WHERE id=?", [str(r.birthDateDisplay) || "full", str(r.id)]);
      if ("profile_stories_audience" in r && r.profile_stories_audience !== undefined) d.run("UPDATE users SET profile_stories_audience=? WHERE id=?", [str(r.profile_stories_audience) || "all", str(r.id)]);
      if ("profileStoriesAudience" in r && r.profileStoriesAudience !== undefined) d.run("UPDATE users SET profile_stories_audience=? WHERE id=?", [str(r.profileStoriesAudience) || "all", str(r.id)]);
      if ("profile_saved_stories" in r && r.profile_saved_stories !== undefined) d.run("UPDATE users SET profile_saved_stories=? WHERE id=?", [num(r.profile_saved_stories) ? 1 : 0, str(r.id)]);
      if ("profileSavedStories" in r && r.profileSavedStories !== undefined) d.run("UPDATE users SET profile_saved_stories=? WHERE id=?", [r.profileSavedStories ? 1 : 0, str(r.id)]);
      if ("profile_avatars_visibility" in r) d.run("UPDATE users SET profile_avatars_visibility=? WHERE id=?", [str(r.profile_avatars_visibility) === "main" ? "main" : "all", str(r.id)]);
      if ("profileAvatarsVisibility" in r) d.run("UPDATE users SET profile_avatars_visibility=? WHERE id=?", [str(r.profileAvatarsVisibility) === "main" ? "main" : "all", str(r.id)]);
      if ("pinned_channel_id" in r) d.run("UPDATE users SET pinned_channel_id=? WHERE id=?", [str(r.pinned_channel_id), str(r.id)]);
      if ("pinnedChannelId" in r) d.run("UPDATE users SET pinned_channel_id=? WHERE id=?", [str(r.pinnedChannelId), str(r.id)]);
      if ("pinned_channel_visibility" in r) d.run("UPDATE users SET pinned_channel_visibility=? WHERE id=?", [str(r.pinned_channel_visibility) || "all", str(r.id)]);
      if ("pinnedChannelVisibility" in r) d.run("UPDATE users SET pinned_channel_visibility=? WHERE id=?", [str(r.pinnedChannelVisibility) || "all", str(r.id)]);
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

/* Во время импорта снапшота (BEGIN … COMMIT с уступками потока) удалённые WS-операции
   не применяются сразу, иначе они либо перезапишутся snapshot-данными (INSERT OR REPLACE
   поверх свежего состояния), либо откатятся при ROLLBACK. Ставим их в очередь и
   воспроизводим сразу после завершения импорта. */
let importing = false;
const deferredOps: SyncOpLike[] = [];
function applyRemoteOp(op: SyncOpLike): void {
  if (!db) return;
  if (importing) {
    deferredOps.push(op);
    return;
  }
  try {
    /* Синхронизация контактного имени с другого устройства (без повторной отправки на сервер). */
    if (op.kind === "contact.set") {
      const r = (op.row ?? op) as Record<string, unknown>;
      const target = r.user_id == null ? "" : String(r.user_id);
      if (target) { storeContactNameLocal(target, String(r.name ?? "").trim() || null); emit(); }
      return;
    }
    if (op.kind === "contact.sync") {
      replaceContactNamesLocal(op.rows);
      emit();
      return;
    }
    /* Звуки прихода/удаления для открытого чата (событие обрабатывает стор). */
    let soundEvent: SoundEvent | null = null;
    if (op.kind === "msg.upsert") {
      const r = (op.row ?? op) as Record<string, unknown>;
      const id = r.id == null ? "" : String(r.id);
      const chatId = r.chat_id == null ? "" : String(r.chat_id);
      const existed = id ? !!get("SELECT 1 FROM messages WHERE id=?", [id]) : false;
      let pendingScheduled = false;
      try {
        const ex = JSON.parse(String(r.extra || "{}")) as { scheduledAt?: number; delivered?: number };
        pendingScheduled = !!(ex.scheduledAt && !ex.delivered);
      } catch { /* noop */ }
      if (id && chatId && !existed && !pendingScheduled) {
        soundEvent = { kind: "message", chatId, senderId: String(r.sender_id ?? ""), messageId: id };
      }
    } else if (op.kind === "msg.delete") {
      const id = op.id == null ? String(g(op, "id") ?? "") : String(op.id);
      const prev = id ? get<{ chat_id: string }>("SELECT chat_id FROM messages WHERE id=?", [id]) : null;
      const chatId = prev?.chat_id ?? String(g(op, "chat_id") ?? "");
      if (chatId) soundEvent = { kind: "delete", chatId, messageId: id };
    }
    applyOpLocal(op, db);
    if (soundEvent) fireSoundEvent(soundEvent);
    /* Новый чат/участник может ссылаться на пользователя, которого ещё нет в
       локальном кэше (в списке чатов он отобразится как «Чат»). Один отложенный
       ресинк подтягивает снапшот и заполняет имена/аватары. */
    /* friend.add: у получателя ещё нет профиля заявителя в users (он не в чатах),
       без ресинка входящая заявка не отрисуется до перезагрузки. */
    if (op.kind === "chat.upsert" || op.kind === "member.add" || op.kind === "friend.add") scheduleChatResync();
    /* Сообщение в чат, удалённый «у меня»: сервер снова его показывает — тянем снапшот. */
    if (op.kind === "msg.upsert") {
      const r = (op.row ?? op) as Record<string, unknown>;
      const cid = r.chat_id == null ? "" : String(r.chat_id);
      if (cid && !get("SELECT 1 FROM chats WHERE id=?", [cid])) scheduleChatResync();
    }
    /* Публичная история от незнакомого автора: строки users для него ещё нет —
       без ресинка в ленте историй вместо имени показывается «…». */
    if (op.kind === "story.add") {
      const authorId = String(((op.row ?? op) as Record<string, unknown>).user_id ?? "");
      if (authorId && !get("SELECT 1 FROM users WHERE id=?", [authorId])) scheduleChatResync();
    }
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

/* Снапшот, прилетевший до готовности sql.js (net.init стартует загрузку раньше,
   чем initDatabase создаёт db): импорт откладывается и выполняется сразу после
   создания базы — иначе после перезагрузки страницы с существующим токеном
   чаты/сообщения не появлялись до следующего логина/переподключения. */
let pendingSnapshot: net.Snapshot | null = null;

/* Импорты сериализуются цепочкой: чанки с уступками потоку не должны
   перемешиваться между двумя снапшотами подряд. */
let importChain: Promise<void> = Promise.resolve();

function importSnapshot(s: net.Snapshot): Promise<void> {
  if (!db) {
    /* Гонка холодного старта: инкрементальный (почти пустой) снапшот прилетает
       следом за полным и НЕ должен затирать его в очереди — иначе после
       импорта БД остаётся пустой (виден только «Избранное») до перезагрузки.
       Полный снапшот всегда приоритетнее инкрементального. */
    const inc = (s as { incremental?: boolean }).incremental === true;
    const prevInc = pendingSnapshot ? (pendingSnapshot as { incremental?: boolean }).incremental === true : false;
    if (!pendingSnapshot || prevInc || !inc) pendingSnapshot = s;
    return importChain;
  }
  importChain = importChain.then(() => importSnapshotInner(s)).catch(() => { /* уже залогировано внутри */ });
  return importChain;
}

/* Уступка главному потоку между чанками импорта: раньше весь снапшот
   импортировался одним синхронным куском (на телефоне с троттлингом —
   long task ~700 мс, интерфейс «замерзал» при входе/реконнекте). */
const yieldToMain = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

async function importSnapshotInner(s: net.Snapshot): Promise<void> {
  if (!db) return;
  importing = true;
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
    /* Локальные отложенные (ещё не опубликованы на сервер) тоже переживают
       полный импорт — иначе расписание терялось при любом реконнекте. */
    if (currentUser) {
      try {
        const sched = all<Record<string, unknown>>("SELECT * FROM messages WHERE extra LIKE '%scheduledAt%'").map(normMsg)
          .filter((m) => m.sender_id === currentUser && isScheduledPending(m));
        for (const m of sched) if (!pending.some((p) => p.id === m.id)) pending.push(m);
      } catch { /* noop */ }
    }
    const incremental = (s as { incremental?: boolean }).incremental === true;
    /* Весь импорт — одной транзакцией: раньше тысячи INSERT шли autocommit-ом,
       на слабых устройствах это секунды фриза при каждом реконнекте.
       Инкрементальный снапшот — merge без wipe (только upsert изменений). */
    db.run("BEGIN");
    if (!incremental) {
      for (const t of ["users", "chats", "chat_members", "messages", "message_reads", "message_deliveries", "reactions", "settings",
        "pinned_chats", "drafts", "poll_votes", "pinned_messages", "archived_chats", "muted_chats", "friends", "stories", "story_views", "story_likes", "blocked_users",
        "comment_counts", "chat_mutes", "chat_bans"]) {
        db.run(`DELETE FROM ${t}`);
      }
    }
    const ins = {
      user: db.prepare("INSERT OR REPLACE INTO users(id,name,username,pass_hash,salt,avatar,video_avatar,birth_date,birth_date_display,profile_stories_audience,profile_saved_stories,profile_avatars_visibility,pinned_channel_id,pinned_channel_visibility,status,created_at,last_seen,terms_accepted,privacy_accepted,legal_version,legal_accepted_at,is_admin,phone,phone_verified) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)"),
      chat: db.prepare("INSERT OR REPLACE INTO chats(id,type,title,avatar,video_avatar,wallpaper,description,privacy,invite_link,created_by,created_at,auto_delete_timer) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)"),
      member: db.prepare("INSERT OR REPLACE INTO chat_members(chat_id,user_id,role,tag,joined_at) VALUES(?,?,?,?,?)"),
      msg: db.prepare("INSERT OR REPLACE INTO messages(id,chat_id,sender_id,kind,text,file_name,file_mime,file_data,file_ref,created_at,reply_to,edited,forwarded_from,extra,send_at,ttl,thread_post_id) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)"),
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
      story: db.prepare("INSERT OR REPLACE INTO stories(id,user_id,data,caption,created_at,duration_h,privacy,saved,chat_id) VALUES(?,?,?,?,?,?,?,?,?)"),
      sview: db.prepare("INSERT OR REPLACE INTO story_views(story_id,user_id,viewed_at) VALUES(?,?,?)"),
      slike: db.prepare("INSERT OR REPLACE INTO story_likes(story_id,user_id,liked_at) VALUES(?,?,?)"),
      blocked: db.prepare("INSERT OR IGNORE INTO blocked_users(user_id,blocked_user_id,blocked_at) VALUES(?,?,?)"),
      cc: db.prepare("INSERT OR REPLACE INTO comment_counts(post_id,count) VALUES(?,?)"),
      cmute: db.prepare("INSERT OR REPLACE INTO chat_mutes(chat_id,user_id,muted_until) VALUES(?,?,?)"),
      cban: db.prepare("INSERT OR REPLACE INTO chat_bans(chat_id,user_id,banned_by,banned_at,reason) VALUES(?,?,?,?,?)"),
    };
    /* is_admin обязан пережить импорт снапшота: иначе после перезагрузки
       администратор теряет доступ к админ-центру (кнопка исчезает, /admin
       отвечает «Доступ запрещён»). */
    /* Крупные секции — чанками с уступкой потоку (см. yieldToMain выше):
       wipe уже сделан, транзакция открыта, emit() — только после COMMIT,
       поэтому UI не видит полуимпортированное состояние. */
    for (let i = 0; i < s.users.length; i += 200) {
      for (let j = i; j < Math.min(i + 200, s.users.length); j++) {
        const u = s.users[j];
        ins.user.run([str(u.id), str(u.name), str(u.username), str(u.pass_hash) ?? "", str(u.salt) ?? "", str(u.avatar), str(u.video_avatar), str(u.birth_date), str(u.birth_date_display) || "full", str(u.profile_stories_audience) || "all", num(u.profile_saved_stories ?? 1) ? 1 : 0, ["all", "main"].includes(String(u.profile_avatars_visibility || "")) ? String(u.profile_avatars_visibility) : "all", str(u.pinned_channel_id), ["all", "friends", "none"].includes(String(u.pinned_channel_visibility || "")) ? String(u.pinned_channel_visibility) : "all", str(u.status) ?? "", num(u.created_at), num(u.last_seen), num(u.terms_accepted), num(u.privacy_accepted), str(u.legal_version) ?? "", num(u.legal_accepted_at), num(u.is_admin), u.phone != null && String(u.phone).trim() ? normalizePhoneNumber(String(u.phone)) : null, num(u.phone_verified)]);
      }
      if (i + 200 < s.users.length) await yieldToMain();
    }
    for (const c of s.chats) ins.chat.run([str(c.id), str(c.type), str(c.title), str(c.avatar), str(c.video_avatar), str(c.wallpaper), str(c.description) ?? "", str(c.privacy) ?? "public", str(c.invite_link), str(c.created_by), num(c.created_at), num(c.auto_delete_timer)]);
    for (const m of s.members) ins.member.run([str(m.chat_id), str(m.user_id), str(m.role) ?? "member", str((m as Record<string, unknown>).tag) || "", num(m.joined_at)]);
    for (let i = 0; i < s.messages.length; i += 150) {
      for (let j = i; j < Math.min(i + 150, s.messages.length); j++) {
        const m = s.messages[j];
        ins.msg.run([str(m.id), str(m.chat_id), str(m.sender_id), str(m.kind), str(m.text), str(m.file_name), str(m.file_mime), str(m.file_data), str(m.file_ref), num(m.created_at), str(m.reply_to), num(m.edited), str(m.forwarded_from), str(m.extra), num(m.send_at), num(m.ttl), str(m.thread_post_id) || null]);
      }
      if (i + 150 < s.messages.length) await yieldToMain();
    }
    for (const r of s.reads) ins.read.run([str(r.message_id), str(r.user_id), num(r.read_at)]);
    for (const r of s.deliveries ?? []) ins.delivery.run([str(r.message_id), str(r.user_id), num(r.delivered_at)]);
    for (const r of s.reactions) ins.react.run([str(r.message_id), str(r.user_id), str(r.emoji), num(r.created_at)]);
    for (const st of s.settings) ins.set.run([str(st.user_id), str(st.theme) ?? "midnight", st.sound == null ? 1 : num(st.sound), st.notifications == null ? 1 : num(st.notifications), num(st.glass), num(st.calls_seen), str(st.prefs) ?? "{}"]);
    for (const p of s.pinned) ins.pin.run([str(p.user_id), str(p.chat_id), num(p.pinned_at)]);
    for (const dr of s.drafts) ins.draft.run([str(dr.user_id), str(dr.chat_id), str(dr.text), num(dr.updated_at)]);
    for (const v of s.votes ?? []) ins.vote.run([str(v.message_id), str(v.user_id), str(v.option_id), num(v.created_at)]);
    for (const p of s.pinnedMessages ?? []) ins.pinmsg.run([str(p.id), str(p.chat_id), str(p.message_id), str(p.pinned_by), num(p.pinned_at)]);
    for (const a of s.archived ?? []) ins.arch.run([str(a.user_id), str(a.chat_id), num(a.archived_at)]);
    for (const mu of s.muted ?? []) ins.mute.run([str(mu.user_id), str(mu.chat_id)]);
    for (const f of s.friends ?? []) ins.friend.run([str(f.user_id), str(f.friend_id), num(f.created_at)]);
    for (const st of s.stories ?? []) ins.story.run([str(st.id), str(st.user_id), str(st.data), str(st.caption), num(st.created_at), num(st.duration_h) || 24, str(st.privacy) ?? "all", num(st.saved), str(st.chat_id) || null]);
    for (const sv of s.storyViews ?? []) ins.sview.run([str(sv.story_id), str(sv.user_id), num(sv.viewed_at)]);
    for (const sl of s.storyLikes ?? []) ins.slike.run([str(sl.story_id), str(sl.user_id), num(sl.liked_at)]);
    for (const b of (s as { blocked?: Array<Record<string, unknown>> }).blocked ?? []) ins.blocked.run([str(b.user_id), str(b.blocked_user_id), num(b.blocked_at)]);
    for (const cc of (s as { commentCounts?: Array<Record<string, unknown>> }).commentCounts ?? []) {
      if (cc && cc.post_id) ins.cc.run([str(cc.post_id), num(cc.count)]);
    }
    for (const mu of (s as { mutes?: Array<Record<string, unknown>> }).mutes ?? []) {
      if (mu && mu.chat_id && mu.user_id) ins.cmute.run([str(mu.chat_id), str(mu.user_id), num(mu.muted_until)]);
    }
    for (const bn of (s as { banned?: Array<Record<string, unknown>> }).banned ?? []) {
      if (bn && bn.chat_id && bn.user_id) ins.cban.run([str(bn.chat_id), str(bn.user_id), str(bn.banned_by), num(bn.banned_at), str(bn.reason) ?? ""]);
    }
    for (const m of pending) {
      ins.msg.run([str(m.id), str(m.chat_id), str(m.sender_id), str(m.kind), str(m.text), str(m.file_name), str(m.file_mime), str(m.file_data), str(m.file_ref), num(m.created_at), str(m.reply_to), num(m.edited), str(m.forwarded_from), str(m.extra), num(m.send_at), num(m.ttl), m.thread_post_id ?? null]);
    }
    /* После снапшота подтверждаем доставку всего входящего: получатель мог не
       открывать чаты, но устройства сообщения уже получили. */
    db.run("COMMIT");
    if (currentUser) ackIncomingDeliveries(currentUser);
    /* Контактные имена (владельца + разрешённые по номеру из телефонной книги). */
    try {
      const cn = (s as { contactNames?: Array<{ user_id?: string; name?: string }> }).contactNames;
      if (Array.isArray(cn)) replaceContactNamesLocal(cn);
    } catch { /* noop */ }
    emit();
    /* Воспроизводим WS-операции, пришедшие во время импорта (были в очереди,
       чтобы не перезаписаться снапшотом). */
    const queue = deferredOps.splice(0, deferredOps.length);
    for (const op of queue) {
      try { applyRemoteOp(op); } catch { /* оп уже применён или не валиден — пропускаем */ }
    }
    if (!incremental) void cleanupOrphanBlobs();
  } catch (e) {
    try { db.run("ROLLBACK"); } catch { /* транзакции может не быть */ }
    console.warn("[db] snapshot import failed:", e);
  } finally {
    importing = false;
  }
}

/* ================= ПАПКИ ЧАТОВ ================= */
export function listChatFolders(userId: string): ChatFolderRow[] {
  if (!db) return [];
  return all<ChatFolderRow>("SELECT * FROM chat_folders WHERE user_id=? ORDER BY created_at ASC", [userId]);
}
export function getChatFolder(id: string): ChatFolderRow | null {
  if (!db) return null;
  return get<ChatFolderRow>("SELECT * FROM chat_folders WHERE id=?", [id]);
}
export function createChatFolder(id: string, userId: string, title: string, emoji: string): void {
  if (!db) return;
  mutate((d) => { d.run("INSERT INTO chat_folders(id,user_id,title,emoji,created_at) VALUES(?,?,?,?,?)", [id, userId, title, emoji, Date.now()]); });
}
export function updateChatFolder(id: string, patch: { title?: string; emoji?: string }): void {
  if (!db) return;
  mutate((d) => {
    const sets: string[] = []; const params: SqlValue[] = [];
    if (patch.title !== undefined) { sets.push("title=?"); params.push(patch.title); }
    if (patch.emoji !== undefined) { sets.push("emoji=?"); params.push(patch.emoji); }
    d.run(`UPDATE chat_folders SET ${sets.join(",")} WHERE id=?`, [...params, id]);
  });
}
export function deleteChatFolder(id: string): void {
  if (!db) return;
  mutate((d) => { d.run("DELETE FROM chat_folders WHERE id=?", [id]); d.run("DELETE FROM chat_folder_chats WHERE folder_id=?", [id]); });
}
export function addChatToFolder(folderId: string, chatId: string): void {
  if (!db) return;
  mutate((d) => { d.run("INSERT OR IGNORE INTO chat_folder_chats(folder_id,chat_id,added_at) VALUES(?,?,?)", [folderId, chatId, Date.now()]); });
}
export function removeChatFromFolder(folderId: string, chatId: string): void {
  if (!db) return;
  mutate((d) => { d.run("DELETE FROM chat_folder_chats WHERE folder_id=? AND chat_id=?", [folderId, chatId]); });
}
export function listChatsInFolder(folderId: string): string[] {
  if (!db) return [];
  const rows = all<{ chat_id: string }>("SELECT chat_id FROM chat_folder_chats WHERE folder_id=?", [folderId]);
  return rows.map((r) => r.chat_id);
}

/* ================= ПРЕВЬЮ ССЫЛОК ================= */
export function getLinkPreview(url: string): LinkPreviewRow | null {
  if (!db) return null;
  return get<LinkPreviewRow>("SELECT * FROM link_previews WHERE url=?", [url]);
}
export function setLinkPreview(url: string, patch: { title?: string | null; description?: string | null; image_url?: string | null; site_name?: string | null }): void {
  if (!db) return;
  mutate((d) => {
    d.run("INSERT OR REPLACE INTO link_previews(url,title,description,image_url,site_name,fetched_at) VALUES(?,?,?,?,?,?)",
      [url, patch.title ?? null, patch.description ?? null, patch.image_url ?? null, patch.site_name ?? null, Date.now()]);
  });
}

/* ================= ЗАБЛОКИРОВАННЫЕ ПОЛЬЗОВАТЕЛИ ================= */
export function listBlockedUsers(userId: string): BlockedUserRow[] {
  if (!db) return [];
  return all<BlockedUserRow>("SELECT * FROM blocked_users WHERE user_id=? ORDER BY blocked_at DESC", [userId]);
}
export function isBlocked(userId: string, blockedUserId: string): boolean {
  if (!db) return false;
  const r = get<{ n: number }>("SELECT COUNT(*) AS n FROM blocked_users WHERE user_id=? AND blocked_user_id=?", [userId, blockedUserId]);
  return (r?.n ?? 0) > 0;
}
export function blockUser(userId: string, blockedUserId: string): void {
  if (!db) return;
  mutate((d) => { d.run("INSERT OR IGNORE INTO blocked_users(user_id,blocked_user_id,blocked_at) VALUES(?,?,?)", [userId, blockedUserId, Date.now()]); });
}
export function unblockUser(userId: string, blockedUserId: string): void {
  if (!db) return;
  mutate((d) => { d.run("DELETE FROM blocked_users WHERE user_id=? AND blocked_user_id=?", [userId, blockedUserId]); });
}
