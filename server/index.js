/**
 * MAXandra Server — постоянный бэкенд мессенджера (24/7).
 *  - Настоящая SQLite на диске (better-sqlite3): файл DATA_DIR/maxandra.db
 *    создаётся автоматически при первом запуске и переживает перезапуски.
 *  - REST: регистрация/вход (scrypt), снапшот базы, поиск, статистика, синхронизация.
 *  - WebSocket: presence, «печатает…», мгновенная рассылка операций, дозапрос больших сообщений.
 *  - Push-уведомления: Web Push (VAPID) для браузера, FCM/APN через Capacitor для мобильных.
 * Большие вложения (фото/видео/файлы) клиент шлёт отдельным HTTP-запросом,
 * а по WebSocket уходит только лёгкий кадр — так доставка надёжна.
 */
import express from "express";
import cors from "cors";
import http from "http";
import crypto from "crypto";
import path from "path";
import fs from "fs";
import { fileURLToPath } from "url";
import Database from "better-sqlite3";
import { WebSocketServer } from "ws";
import webPush from "web-push";
import { initializeApp, cert, getApps, getApp } from 'firebase-admin/app';
import { getMessaging } from 'firebase-admin/messaging';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);

// Инициализация Firebase Admin SDK
// Ключи берутся из переменных окружения (настраиваются в панели Amvera)
// или из локального файла service-account-key.json для разработки
let firebaseCredential;
if (process.env.FIREBASE_PROJECT_ID && process.env.FIREBASE_PRIVATE_KEY) {
  // Используем переменные окружения (для продакшена в Amvera)
  const privateKey = process.env.FIREBASE_PRIVATE_KEY.replace(/\\n/g, '\n');
  firebaseCredential = cert({
    projectId: process.env.FIREBASE_PROJECT_ID,
    clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
    privateKey: privateKey
  });
  console.log('🔥 Firebase Admin SDK инициализирован через переменные окружения');
} else {
  // Пытаемся загрузить из локального файла (для разработки)
  try {
    firebaseCredential = cert(require('./service-account-key.json'));
    console.log('🔥 Firebase Admin SDK инициализирован через service-account-key.json');
  } catch (e) {
    console.error('⚠️ Не удалось инициализировать Firebase Admin SDK:', e.message);
    console.error('   Для работы push-уведомлений настройте переменные окружения в Amvera:');
    console.error('   FIREBASE_PROJECT_ID, FIREBASE_CLIENT_EMAIL, FIREBASE_PRIVATE_KEY');
    firebaseCredential = null;
  }
}

let admin = null;
if (firebaseCredential) {
  if (!getApps().length) {
    initializeApp({ credential: firebaseCredential });
  }
  admin = { messaging: () => getMessaging() };
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = process.env.PORT || 8080;

/** /data — постоянное хранилище Amvera (монтируется при деплое). */
function pickDataDir() {
  const candidates = [process.env.DATA_DIR, "/data", path.join(__dirname, "data")].filter(Boolean);
  for (const c of candidates) {
    try {
      fs.mkdirSync(c, { recursive: true });
      const probe = path.join(c, ".write-probe");
      fs.writeFileSync(probe, "ok");
      fs.unlinkSync(probe);
      return { dir: c, persistent: c === "/data" || c === process.env.DATA_DIR };
    } catch { /* пробуем следующий */ }
  }
  return { dir: path.join(__dirname, "data"), persistent: false };
}
const picked = pickDataDir();
const DATA_DIR = picked.dir;
const DATA_PERSISTENT = picked.persistent;
const DIST_DIR = process.env.DIST_DIR || path.join(__dirname, "..", "dist");
const DB_FILE = path.join(DATA_DIR, "maxandra.db");
/** Вложения (фото, видео, голосовые, файлы любого типа и размера) хранятся
 *  отдельными файлами на постоянном томе — это снимает любые ограничения на размер. */
const UPLOADS_DIR = path.join(DATA_DIR, "uploads");
fs.mkdirSync(UPLOADS_DIR, { recursive: true });
/** Протокол загрузки вложений. «chunked-v1» — файл принимается кусками по ~440 КБ
 *  (эндпоинты /api/upload/init|chunk|finish), что обходит лимит прокси на размер
 *  одного запроса и позволяет принимать файлы ЛЮБОГО размера. */
const UPLOAD_PROTOCOL = "chunked-v1";

/* ================= VAPID КЛЮЧИ ДЛЯ PUSH ================= */
// VAPID ключи генерируются один раз и хранятся в DATA_DIR для постоянства
const VAPID_KEYS_FILE = path.join(DATA_DIR, "vapid-keys.json");
let vapidPublicKey = process.env.VAPID_PUBLIC_KEY || "";
let vapidPrivateKey = process.env.VAPID_PRIVATE_KEY || "";

if (!vapidPublicKey || !vapidPrivateKey) {
  // Пытаемся загрузить из файла
  if (fs.existsSync(VAPID_KEYS_FILE)) {
    try {
      const keys = JSON.parse(fs.readFileSync(VAPID_KEYS_FILE, "utf-8"));
      vapidPublicKey = keys.publicKey;
      vapidPrivateKey = keys.privateKey;
      console.log(`🔑 VAPID ключи загружены из ${VAPID_KEYS_FILE}`);
    } catch (e) {
      console.error("⚠️ Ошибка чтения VAPID ключей:", e.message);
    }
  }
  
  // Если ключей нет, генерируем новые
  if (!vapidPublicKey || !vapidPrivateKey) {
    const keys = webPush.generateVAPIDKeys();
    vapidPublicKey = keys.publicKey;
    vapidPrivateKey = keys.privateKey;
    fs.writeFileSync(VAPID_KEYS_FILE, JSON.stringify(keys, null, 2));
    console.log(`🔑 VAPID ключи сгенерированы и сохранены в ${VAPID_KEYS_FILE}`);
  }
}

// Настраиваем web-push
webPush.setVapidDetails(
  "mailto:admin@maxandra.local",
  vapidPublicKey,
  vapidPrivateKey
);

console.log(`📦 База данных: ${DB_FILE}${DATA_PERSISTENT ? " (постоянное хранилище)" : " (⚠ НЕ постоянный том!)"}`);
console.log(`📁 Вложения:    ${UPLOADS_DIR} (протокол: ${UPLOAD_PROTOCOL})`);
console.log(`🔔 VAPID Public Key: ${vapidPublicKey.slice(0, 20)}...`);
console.log(`🔥 Firebase Admin SDK: ${admin ? '✅ Инициализирован' : '❌ Не инициализирован (push для мобильных не будет работать)'}`);

/* ================= БАЗА ================= */
let db;
let dbRecoveryInProgress = false;

try {
  console.log(`📦 Инициализация базы данных: ${DB_FILE}`);
  
  /* Проверяем, существует ли файл БД */
  if (!fs.existsSync(DB_FILE)) {
    console.log(`📦 Файл БД не найден, создаём новую...`);
    db = new Database(DB_FILE);
  } else {
    /* Пробуем открыть существующую БД */
    try {
      db = new Database(DB_FILE);
      
      /* Принудительно проверяем целостность */
      try {
        const integrity = db.prepare("PRAGMA integrity_check").get();
        if (integrity.integrity_check !== "ok") {
          console.error(`⚠️ База данных повреждена (integrity_check: ${integrity.integrity_check})`);
          throw new Error("integrity check failed");
        }
        console.log(`✅ База данных проверена, целостна`);
      } catch (e) {
        if (e.message.includes("malformed") || e.message.includes("corrupt") || e.message.includes("integrity")) {
          console.error(`⚠️ База данных повреждена, запускаем восстановление...`);
          db.close();
          db = null;
          forceRecoverDatabase();
        } else {
          throw e;
        }
      }
    } catch (e) {
      if (e.message.includes("malformed") || e.message.includes("corrupt")) {
        console.error(`⚠️ Не удалось открыть БД (ошибка: ${e.message})`);
        console.error(`⚠️ Запускаем восстановление...`);
        forceRecoverDatabase();
      } else {
        console.error(`❌ Неожиданная ошибка при открытии БД:`, e.message);
        throw e;
      }
    }
    
    /* Создаём новую БД если нужно */
    if (!db) {
      console.log(`📦 Создаём новую пустую базу данных...`);
      try {
        db = new Database(DB_FILE);
        console.log(`✅ Создана новая база данных`);
      } catch (e) {
        console.error(`❌ Не удалось создать базу данных:`, e.message);
        process.exit(1);
      }
    }
  }
} catch (e) {
  console.error(`❌ Фатальная ошибка при инициализации БД:`, e.message);
  process.exit(1);
}

/* Настройки WAL-режима для максимальной безопасности */
db.pragma("journal_mode = WAL");
db.pragma("synchronous = NORMAL");
db.pragma("foreign_keys = ON");
db.pragma("busy_timeout = 5000"); // ждёт до 5 секунд если БД занята
db.pragma("cache_size = -64000"); // 64MB кэш
db.pragma("temp_store = MEMORY"); // временные таблицы в памяти
db.exec(`
  CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY, name TEXT NOT NULL, username TEXT NOT NULL UNIQUE,
    pass_hash TEXT NOT NULL, salt TEXT NOT NULL, avatar TEXT, status TEXT DEFAULT '', created_at INTEGER NOT NULL, last_seen INTEGER DEFAULT 0);
  CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY, user_id TEXT NOT NULL, created_at INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS chats(id TEXT PRIMARY KEY, type TEXT NOT NULL CHECK(type IN ('direct','group','channel')),
    title TEXT, avatar TEXT, description TEXT DEFAULT '', privacy TEXT DEFAULT 'public', invite_link TEXT,
    created_by TEXT, created_at INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS chat_members(chat_id TEXT NOT NULL, user_id TEXT NOT NULL, role TEXT DEFAULT 'member',
    joined_at INTEGER NOT NULL, PRIMARY KEY(chat_id, user_id));
  CREATE TABLE IF NOT EXISTS messages(id TEXT PRIMARY KEY, chat_id TEXT NOT NULL, sender_id TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'text', text TEXT, file_name TEXT, file_mime TEXT, file_data TEXT, created_at INTEGER NOT NULL,
    reply_to TEXT, edited INTEGER DEFAULT 0, forwarded_from TEXT, extra TEXT);
  CREATE TABLE IF NOT EXISTS message_reads(message_id TEXT NOT NULL, user_id TEXT NOT NULL, read_at INTEGER NOT NULL, PRIMARY KEY(message_id, user_id));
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
  CREATE TABLE IF NOT EXISTS files(id TEXT PRIMARY KEY, name TEXT, mime TEXT, size INTEGER DEFAULT 0,
    created_at INTEGER NOT NULL, owner_id TEXT);
  CREATE INDEX IF NOT EXISTS idx_messages_chat ON messages(chat_id, created_at);
  CREATE INDEX IF NOT EXISTS idx_members_user ON chat_members(user_id);
`);
for (const sql of [
  "ALTER TABLE messages ADD COLUMN reply_to TEXT",
  "ALTER TABLE messages ADD COLUMN edited INTEGER DEFAULT 0",
  "ALTER TABLE messages ADD COLUMN forwarded_from TEXT",
  "ALTER TABLE messages ADD COLUMN extra TEXT",
  "ALTER TABLE settings ADD COLUMN prefs TEXT DEFAULT '{}'",
  "ALTER TABLE users ADD COLUMN last_seen INTEGER DEFAULT 0",
  "ALTER TABLE stories ADD COLUMN saved INTEGER DEFAULT 0",
  "ALTER TABLE chats ADD COLUMN avatar TEXT",
  "ALTER TABLE chats ADD COLUMN description TEXT DEFAULT ''",
  "ALTER TABLE chats ADD COLUMN privacy TEXT DEFAULT 'public'",
  "ALTER TABLE chats ADD COLUMN invite_link TEXT",
  "ALTER TABLE sessions ADD COLUMN id TEXT",
  "ALTER TABLE sessions ADD COLUMN ua TEXT DEFAULT ''",
  "ALTER TABLE sessions ADD COLUMN device_id TEXT",
  "ALTER TABLE messages ADD COLUMN file_ref TEXT",
  "ALTER TABLE users ADD COLUMN push_enabled INTEGER DEFAULT 1",
]) {
  try { db.exec(sql); } catch { /* колонка уже есть */ }
}

/* Человекочитаемое имя устройства по User-Agent */
function deviceName(ua) {
  const s = String(ua || "");
  let os = "Устройство";
  if (/Windows/i.test(s)) os = "Windows";
  else if (/iPhone|iPad|iPod/i.test(s)) os = "iOS";
  else if (/Android/i.test(s)) os = "Android";
  else if (/Mac OS X/i.test(s)) os = "macOS";
  else if (/Linux/i.test(s)) os = "Linux";

  /* Capacitor WebView на Android/Chrome (нативное приложение) */
  const isCapacitorWebView = /wv\)|wv\)|wv/i.test(s) && /Android/i.test(s);
  if (isCapacitorWebView) return os + " · приложение";

  let br = "";
  if (/Edg\//i.test(s)) br = "Edge";
  else if (/OPR\//i.test(s)) br = "Opera";
  else if (/YaBrowser/i.test(s)) br = "Яндекс Браузер";
  else if (/Chrome\//i.test(s)) br = "Chrome";
  else if (/Safari\//i.test(s)) br = "Safari";
  else if (/Firefox\//i.test(s)) br = "Firefox";
  return br ? `${os} · ${br}` : os;
}

/* ================= УТИЛИТЫ ================= */
const now = () => Date.now();
const pub = (u) => ({
  id: u.id, name: u.name, username: u.username, avatar: u.avatar ?? null,
  status: u.status ?? "", created_at: u.created_at, last_seen: u.last_seen ?? 0,
});
function hashPassword(password, saltHex) {
  return "scrypt$" + crypto.scryptSync(password, Buffer.from(saltHex, "hex"), 64).toString("hex");
}
function auth(req) {
  const token = (req.headers.authorization || "").replace(/^Bearer\s+/i, "") || req.query.token;
  if (!token) return null;
  try {
    const s = db.prepare("SELECT user_id FROM sessions WHERE token=?").get(token);
    return s ? s.user_id : null;
  } catch (e) {
    if (e.code === 'SQLITE_CORRUPT') {
      console.error(`⚠️ База данных повреждена при проверке токена`);
      return null;
    }
    throw e;
  }
}

/* ================= ПРИМЕНЕНИЕ ОПЕРАЦИЙ ================= */
const g = (op, k) => (op.row && typeof op.row === "object" ? op.row[k] ?? op[k] : op[k]);

function applyOp(op) {
  try {
    switch (op.kind) {
    case "user.upsert": {
      const r = op.row ?? op;
      db.prepare(`INSERT INTO users(id,name,username,pass_hash,salt,avatar,status,created_at,last_seen) VALUES(?,?,?,?,?,?,?,?,?)
        ON CONFLICT(id) DO UPDATE SET name=excluded.name, username=excluded.username, avatar=excluded.avatar, status=excluded.status, last_seen=excluded.last_seen`)
        .run(r.id, r.name, r.username, r.pass_hash ?? "", r.salt ?? "", r.avatar ?? null, r.status ?? "", r.created_at ?? now(), r.last_seen ?? 0);
      break;
    }
    case "user.patch": {
      const r = op.row ?? op;
      db.prepare(`UPDATE users SET name=COALESCE(?,name), username=COALESCE(?,username), status=COALESCE(?,status),
        avatar=COALESCE(?,avatar), last_seen=COALESCE(?,last_seen) WHERE id=?`)
        .run(r.name ?? null, r.username ?? null, r.status ?? null, r.avatar ?? null, r.last_seen ?? null, r.id);
      break;
    }
    case "msg.upsert": {
      const r = op.row ?? op;
      db.prepare(`INSERT INTO messages(id,chat_id,sender_id,kind,text,file_name,file_mime,file_data,file_ref,created_at,reply_to,edited,forwarded_from,extra)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)
        ON CONFLICT(id) DO UPDATE SET text=excluded.text, file_name=excluded.file_name, file_mime=excluded.file_mime,
        file_data=COALESCE(excluded.file_data,messages.file_data), file_ref=COALESCE(excluded.file_ref,messages.file_ref),
        reply_to=excluded.reply_to, edited=excluded.edited, forwarded_from=excluded.forwarded_from, extra=excluded.extra`)
        .run(r.id, r.chat_id, r.sender_id, r.kind ?? "text", r.text ?? "", r.file_name ?? null, r.file_mime ?? null,
          r.file_data ?? null, r.file_ref ?? null, r.created_at ?? now(), r.reply_to ?? null, r.edited ?? 0, r.forwarded_from ?? null, r.extra ?? null);
      break;
    }
    case "msg.delete": {
      const id = g(op, "id");
      db.prepare("DELETE FROM messages WHERE id=?").run(id);
      db.prepare("DELETE FROM reactions WHERE message_id=?").run(id);
      db.prepare("DELETE FROM message_reads WHERE message_id=?").run(id);
      break;
    }
    case "msg.update":
      db.prepare(`UPDATE messages SET text=COALESCE(?,text), file_name=COALESCE(?,file_name), file_mime=COALESCE(?,file_mime),
        file_data=COALESCE(?,file_data), file_ref=COALESCE(?,file_ref), extra=COALESCE(?,extra), edited=1 WHERE id=?`)
        .run(op.text ?? null, op.fileName ?? null, op.fileMime ?? null, op.fileData ?? null, op.fileRef ?? null, op.extra ?? null, op.id);
      break;
    case "react.set":
      db.prepare(`INSERT INTO reactions(message_id,user_id,emoji,created_at) VALUES(?,?,?,?)
        ON CONFLICT(message_id,user_id) DO UPDATE SET emoji=excluded.emoji`)
        .run(g(op, "message_id"), g(op, "user_id"), g(op, "emoji"), g(op, "created_at") ?? now());
      break;
    case "react.del":
      db.prepare("DELETE FROM reactions WHERE message_id=? AND user_id=?").run(g(op, "message_id"), g(op, "user_id"));
      break;
    case "read.add":
      for (const r of op.rows ?? []) {
        db.prepare("INSERT OR IGNORE INTO message_reads(message_id,user_id,read_at) VALUES(?,?,?)").run(r.message_id, r.user_id, r.read_at ?? now());
      }
      break;
    case "chat.upsert": {
      const r = op.row ?? op;
      const members = op.members ?? [];
      /* «Избранное» (личный чат с одним участником) — строго один на пользователя:
         если он уже есть, дубль не создаём (защита от гонки «вход раньше снапшота»). */
      const isSavedChat = r.type === "direct" && members.length === 1;
      if (isSavedChat) {
        const owner = members[0].user_id;
        const dup = db.prepare(
          `SELECT c.id FROM chats c JOIN chat_members m ON m.chat_id=c.id WHERE c.type='direct' AND m.user_id=?
           AND (SELECT COUNT(*) FROM chat_members m2 WHERE m2.chat_id=c.id)=1 LIMIT 1`
        ).get(owner);
        if (dup) break; // уже существует — пропускаем
      }
      db.prepare("INSERT OR IGNORE INTO chats(id,type,title,avatar,description,privacy,invite_link,created_by,created_at) VALUES(?,?,?,?,?,?,?,?,?)")
        .run(r.id, r.type, r.title ?? null, r.avatar ?? null, r.description ?? "", r.privacy ?? "public", r.invite_link ?? null, r.created_by ?? null, r.created_at ?? now());
      for (const m of members) {
        db.prepare("INSERT OR IGNORE INTO chat_members(chat_id,user_id,role,joined_at) VALUES(?,?,?,?)")
          .run(m.chat_id, m.user_id, m.role ?? "member", m.joined_at ?? now());
      }
      break;
    }
    case "chat.rename":
      db.prepare("UPDATE chats SET title=? WHERE id=?").run(op.title, op.id);
      break;
    case "chat.meta": {
      const cid = g(op, "chat_id");
      const ti = g(op, "title"); if (ti != null) db.prepare("UPDATE chats SET title=? WHERE id=?").run(ti, cid);
      const av = g(op, "avatar"); if (av !== null && av !== undefined) db.prepare("UPDATE chats SET avatar=? WHERE id=?").run(av, cid);
      const de = g(op, "description"); if (de != null) db.prepare("UPDATE chats SET description=? WHERE id=?").run(de, cid);
      const pr = g(op, "privacy"); if (pr != null) db.prepare("UPDATE chats SET privacy=? WHERE id=?").run(pr, cid);
      if ("inviteLink" in op) db.prepare("UPDATE chats SET invite_link=? WHERE id=?").run(op.inviteLink, cid);
      break;
    }
    case "member.role":
      db.prepare("UPDATE chat_members SET role=? WHERE chat_id=? AND user_id=?")
        .run(g(op, "role"), g(op, "chat_id"), g(op, "user_id"));
      break;
    case "chat.delete": {
      const cid = g(op, "chat_id");
      for (const t of ["messages", "chat_members", "pinned_messages", "drafts"]) {
        db.prepare(`DELETE FROM ${t} WHERE chat_id=?`).run(cid);
      }
      for (const t of ["pinned_chats", "archived_chats", "muted_chats"]) {
        db.prepare(`DELETE FROM ${t} WHERE chat_id=?`).run(cid);
      }
      db.prepare("DELETE FROM chats WHERE id=?").run(cid);
      break;
    }
    case "member.add": {
      const r = op.row ?? op;
      db.prepare("INSERT OR IGNORE INTO chat_members(chat_id,user_id,role,joined_at) VALUES(?,?,?,?)")
        .run(g(op, "chat_id"), g(op, "user_id"), g(op, "role") ?? "member", g(op, "joined_at") ?? now());
      break;
    }
    case "member.remove":
      db.prepare("DELETE FROM chat_members WHERE chat_id=? AND user_id=?").run(g(op, "chat_id"), g(op, "user_id"));
      break;
    case "pin.set":
      db.prepare("INSERT OR REPLACE INTO pinned_chats(user_id,chat_id,pinned_at) VALUES(?,?,?)")
        .run(g(op, "user_id"), g(op, "chat_id"), g(op, "pinned_at") ?? now());
      break;
    case "pin.del":
      db.prepare("DELETE FROM pinned_chats WHERE user_id=? AND chat_id=?").run(g(op, "user_id"), g(op, "chat_id"));
      break;
    case "draft.set":
      db.prepare("INSERT OR REPLACE INTO drafts(user_id,chat_id,text,updated_at) VALUES(?,?,?,?)")
        .run(g(op, "user_id"), g(op, "chat_id"), g(op, "text"), g(op, "updated_at") ?? now());
      break;
    case "draft.del":
      db.prepare("DELETE FROM drafts WHERE user_id=? AND chat_id=?").run(g(op, "user_id"), g(op, "chat_id"));
      break;
    case "vote.set":
      db.prepare("INSERT OR REPLACE INTO poll_votes(message_id,user_id,option_id,created_at) VALUES(?,?,?,?)")
        .run(g(op, "message_id"), g(op, "user_id"), g(op, "option_id"), g(op, "created_at") ?? now());
      break;
    case "vote.del":
      db.prepare("DELETE FROM poll_votes WHERE message_id=? AND user_id=?").run(g(op, "message_id"), g(op, "user_id"));
      break;
    case "pinmsg.add": {
      const r = op.row ?? op;
      db.prepare("INSERT OR IGNORE INTO pinned_messages(id,chat_id,message_id,pinned_by,pinned_at) VALUES(?,?,?,?,?)")
        .run(r.id, r.chat_id, r.message_id, r.pinned_by ?? null, r.pinned_at ?? now());
      break;
    }
    case "pinmsg.del":
      db.prepare("DELETE FROM pinned_messages WHERE chat_id=? AND message_id=?").run(g(op, "chat_id"), g(op, "message_id"));
      break;
    case "archive.set":
      db.prepare("INSERT OR REPLACE INTO archived_chats(user_id,chat_id,archived_at) VALUES(?,?,?)")
        .run(g(op, "user_id"), g(op, "chat_id"), g(op, "archived_at") ?? now());
      break;
    case "archive.del":
      db.prepare("DELETE FROM archived_chats WHERE user_id=? AND chat_id=?").run(g(op, "user_id"), g(op, "chat_id"));
      break;
    case "mute.set":
      db.prepare("INSERT OR IGNORE INTO muted_chats(user_id,chat_id) VALUES(?,?)").run(g(op, "user_id"), g(op, "chat_id"));
      break;
    case "mute.del":
      db.prepare("DELETE FROM muted_chats WHERE user_id=? AND chat_id=?").run(g(op, "user_id"), g(op, "chat_id"));
      break;
    case "friend.add": {
      const r = op.row ?? op;
      db.prepare("INSERT OR IGNORE INTO friends(user_id,friend_id,created_at) VALUES(?,?,?)")
        .run(r.user_id, r.friend_id, r.created_at ?? now());
      break;
    }
    case "friend.del":
      db.prepare("DELETE FROM friends WHERE user_id=? AND friend_id=?").run(g(op, "user_id"), g(op, "friend_id"));
      break;
    case "story.add": {
      const r = op.row ?? op;
      db.prepare("INSERT OR IGNORE INTO stories(id,user_id,data,caption,created_at,duration_h,privacy,saved) VALUES(?,?,?,?,?,?,?,?)")
        .run(r.id, r.user_id, r.data, r.caption ?? null, r.created_at ?? now(), r.duration_h ?? 24, r.privacy ?? "all", r.saved ?? 0);
      break;
    }
    case "story.update":
      db.prepare("UPDATE stories SET saved=? WHERE id=?").run(op.saved ?? 0, op.id);
      break;
    case "story.del": {
      const id = g(op, "id");
      db.prepare("DELETE FROM stories WHERE id=?").run(id);
      db.prepare("DELETE FROM story_views WHERE story_id=?").run(id);
      break;
    }
    case "storyview.add": {
      const r = op.row ?? op;
      db.prepare("INSERT OR IGNORE INTO story_views(story_id,user_id,viewed_at) VALUES(?,?,?)")
        .run(r.story_id, r.user_id, r.viewed_at ?? now());
      break;
    }
    case "settings.upsert": {
      const r = op.row ?? op;
      db.prepare(`INSERT INTO settings(user_id,theme,sound,notifications,glass,calls_seen,prefs) VALUES(?,?,?,?,?,?,?)
        ON CONFLICT(user_id) DO UPDATE SET theme=excluded.theme, sound=excluded.sound, notifications=excluded.notifications,
        glass=excluded.glass, calls_seen=excluded.calls_seen, prefs=excluded.prefs`)
        .run(r.user_id, r.theme ?? "midnight", r.sound ?? 1, r.notifications ?? 1, r.glass ?? 1, r.calls_seen ?? 0, r.prefs ?? "{}");
      break;
    }
    default:
      break;
    }
  } catch (e) {
    if (e.code === 'SQLITE_CORRUPT') {
      console.error(`⚠️ База данных повреждена при применении операции ${op.kind}`);
    }
    throw e;
  }
}

/* ================= БЕЗОПАСНЫЕ ОПЕРАЦИИ С БД ================= */
/** Выполняет операцию с БД, при повреждении автоматически восстанавливает */
function dbSafe(fn, label = "operation") {
  try {
    return fn();
  } catch (e) {
    if (e.message.includes("malformed") || e.message.includes("corrupt") || e.code === 'SQLITE_CORRUPT') {
      console.error(`⚠️ База данных повреждена во время ${label}, запускаем восстановление...`);
      
      // Закрываем текущую БД
      try { if (db) db.close(); } catch {}
      db = null;
      
      // Восстанавливаем
      const success = forceRecoverDatabase();
      if (success) {
        console.log(`✅ База данных восстановлена, повторяем операцию...`);
        try {
          return fn(); // повторяем операцию
        } catch (e2) {
          console.error(`❌ Ошибка при повторной операции:`, e2.message);
          throw e2;
        }
      } else {
        console.error(`❌ Не удалось восстановить базу данных`);
        throw e;
      }
    }
    throw e;
  }
}

/* ================= РУЧНОЕ ВОССТАНОВЛЕНИЕ БД ================= */
/** Принудительное восстановление базы данных — вызывается через HTTP */
function forceRecoverDatabase() {
  if (dbRecoveryInProgress) {
    console.log(`⚠️ Восстановление уже выполняется, пропускаем`);
    return false;
  }
  
  dbRecoveryInProgress = true;
  console.log(`🔄 Принудительное восстановление БД...`);
  
  // Закрываем текущую БД если открыта
  try { if (db) { db.close(); } } catch {}
  db = null;
  
  // Переименовываем повреждённый файл
  try {
    const bakFile = path.join(DATA_DIR, "maxandra.corrupted." + Date.now() + ".db");
    if (fs.existsSync(DB_FILE)) {
      fs.renameSync(DB_FILE, bakFile);
      console.log(`📦 Повреждённая БД переименована в ${path.basename(bakFile)}`);
    } else {
      console.log(`⚠️ Файл БД не найден: ${DB_FILE}`);
    }
  } catch (e) {
    console.error(`❌ Не удалось переименовать повреждённую БД:`, e.message);
    dbRecoveryInProgress = false;
    return false;
  }
  
  // Создаём новую БД
  try {
    db = new Database(DB_FILE);
    
    /* Настройки WAL-режима для максимальной безопасности */
    db.pragma("journal_mode = WAL");
    db.pragma("synchronous = NORMAL");
    db.pragma("foreign_keys = ON");
    db.pragma("busy_timeout = 5000"); // ждёт до 5 секунд если БД занята
    db.pragma("cache_size = -64000"); // 64MB кэш
    db.pragma("temp_store = MEMORY"); // временные таблицы в памяти
    
    // Создаём все таблицы
    db.exec(`
      CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY, name TEXT NOT NULL, username TEXT NOT NULL UNIQUE,
        pass_hash TEXT NOT NULL, salt TEXT NOT NULL, avatar TEXT, status TEXT DEFAULT '', created_at INTEGER NOT NULL, last_seen INTEGER DEFAULT 0);
      CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY, user_id TEXT NOT NULL, created_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS chats(id TEXT PRIMARY KEY, type TEXT NOT NULL CHECK(type IN ('direct','group','channel')),
        title TEXT, avatar TEXT, description TEXT DEFAULT '', privacy TEXT DEFAULT 'public', invite_link TEXT,
        created_by TEXT, created_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS chat_members(chat_id TEXT NOT NULL, user_id TEXT NOT NULL, role TEXT DEFAULT 'member',
        joined_at INTEGER NOT NULL, PRIMARY KEY(chat_id, user_id));
      CREATE TABLE IF NOT EXISTS messages(id TEXT PRIMARY KEY, chat_id TEXT NOT NULL, sender_id TEXT NOT NULL,
        kind TEXT NOT NULL DEFAULT 'text', text TEXT, file_name TEXT, file_mime TEXT, file_data TEXT, created_at INTEGER NOT NULL,
        reply_to TEXT, edited INTEGER DEFAULT 0, forwarded_from TEXT, extra TEXT);
      CREATE TABLE IF NOT EXISTS message_reads(message_id TEXT NOT NULL, user_id TEXT NOT NULL, read_at INTEGER NOT NULL, PRIMARY KEY(message_id, user_id));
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
      CREATE TABLE IF NOT EXISTS files(id TEXT PRIMARY KEY, name TEXT, mime TEXT, size INTEGER DEFAULT 0,
        created_at INTEGER NOT NULL, owner_id TEXT);
      CREATE INDEX IF NOT EXISTS idx_messages_chat ON messages(chat_id, created_at);
      CREATE INDEX IF NOT EXISTS idx_members_user ON chat_members(user_id);
    `);
    
    // Создаём таблицы push-уведомлений
    try {
      db.exec(`
        CREATE TABLE IF NOT EXISTS push_subscriptions(
          id TEXT PRIMARY KEY,
          user_id TEXT NOT NULL,
          endpoint TEXT NOT NULL DEFAULT '',
          p256dh TEXT,
          auth TEXT,
          platform TEXT DEFAULT 'web',
          token TEXT,
          created_at INTEGER NOT NULL,
          last_used INTEGER DEFAULT 0
        );
      `);
      db.exec(`CREATE INDEX IF NOT EXISTS idx_push_user ON push_subscriptions(user_id)`);
    } catch {}
    
    console.log(`✅ Создана новая пустая база данных`);
    dbRecoveryInProgress = false;
    return true;
  } catch (e) {
    console.error(`❌ Не удалось создать новую БД:`, e.message);
    dbRecoveryInProgress = false;
    return false;
  }
}

/* ================= EXPRESS ================= */
const app = express();
app.use(cors());
app.use(express.json({ limit: "100mb" }));

/* Эндпоинт для ручного восстановления БД */
app.get("/api/recover-db", (req, res) => {
  console.log(`🔧 Запрошено ручное восстановление БД`);
  const success = forceRecoverDatabase();
  if (success) {
    res.json({ ok: true, message: "База данных восстановлена. Все данные будут утеряны." });
  } else {
    res.status(500).json({ ok: false, message: "Не удалось восстановить БД. Проверьте логи." });
  }
});

/* ================= PUSH УВЕДОМЛЕНИЯ ================= */
// Таблица для хранения подписок на push-уведомления
db.exec(`
  CREATE TABLE IF NOT EXISTS push_subscriptions(
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    endpoint TEXT NOT NULL DEFAULT '',
    p256dh TEXT,
    auth TEXT,
    platform TEXT DEFAULT 'web',
    token TEXT,
    created_at INTEGER NOT NULL,
    last_used INTEGER DEFAULT 0
  );
`);

// Очищаем дубликаты перед созданием индексов (если они есть)
try {
  db.exec(`
    DELETE FROM push_subscriptions 
    WHERE id NOT IN (
      SELECT id FROM (
        SELECT id, ROW_NUMBER() OVER (PARTITION BY user_id, endpoint ORDER BY last_used DESC) as rn
        FROM push_subscriptions
        WHERE endpoint != '' AND endpoint IS NOT NULL
      ) WHERE rn = 1
    )
  `);
} catch (e) {
  console.log('⚠️ Очистка дубликатов не потребовалась или невозможна:', e.message);
}

// Создаем уникальные индексы с обработкой ошибок
try {
  db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_push_user_endpoint ON push_subscriptions(user_id, endpoint)`);
} catch (e) {
  console.log('⚠️ Индекс idx_push_user_endpoint уже существует или не может быть создан:', e.message);
}

try {
  // Создаем индекс для токенов только если поле token не пустое
  db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_push_user_token ON push_subscriptions(user_id, token) WHERE token IS NOT NULL AND token != ''`);
} catch (e) {
  console.log('⚠️ Индекс idx_push_user_token уже существует или не может быть создан:', e.message);
}

db.exec(`CREATE INDEX IF NOT EXISTS idx_push_user ON push_subscriptions(user_id)`);

// Функция отправки push-уведомления пользователю
async function sendPushNotification(userId, payload) {
  const subs = db.prepare("SELECT * FROM push_subscriptions WHERE user_id = ?").all(userId);
  
  for (const sub of subs) {
    try {
      if (sub.platform === 'web' && sub.endpoint && sub.p256dh && sub.auth) {
        // Web Push
        await webPush.sendNotification(
          {
            endpoint: sub.endpoint,
            keys: {
              p256dh: sub.p256dh,
              auth: sub.auth
            }
          },
          JSON.stringify(payload)
        );
        console.log(`🔔 Web Push отправлен пользователю ${userId} на ${sub.endpoint.slice(0, 50)}...`);
      } else if ((sub.platform === 'android' || sub.platform === 'ios' || sub.platform === 'mobile') && sub.token) {
        // Mobile Push (FCM/APN) - через Firebase Admin SDK
        if (admin) {
          try {
            await admin.messaging().send({
              token: sub.token,
              notification: {
                title: payload.title || 'MAXandra',
                body: payload.body || 'Новое сообщение'
              },
              data: {
                chatId: String(payload.chatId || ''),
                messageId: String(payload.messageId || '')
              }
            });
            console.log(`📱 FCM Push отправлен пользователю ${userId} (${sub.platform})`);
          } catch (fcmError) {
            console.error(`❌ Ошибка FCM для ${userId}:`, fcmError.message);
          }
        } else {
          console.warn(`⚠️ Firebase Admin SDK не инициализирован, пропускаем FCM push для ${userId}`);
        }
      }
      // Обновляем last_used
      db.prepare("UPDATE push_subscriptions SET last_used = ? WHERE id = ?").run(now(), sub.id);
    } catch (error) {
      console.error(`❌ Ошибка отправки push пользователю ${userId}:`, error.message);
      // Если подписка недействительна (410, 404), удаляем её
      if (error.statusCode === 410 || error.statusCode === 404) {
        db.prepare("DELETE FROM push_subscriptions WHERE id = ?").run(sub.id);
      }
    }
  }
}

// Отправка уведомления о новом сообщении
async function notifyNewMessage(chatId, messageId, recipientIds, senderName, preview) {
  console.log(`🔔 [notifyNewMessage] Начинаем отправку уведомлений для чата ${chatId}, сообщение ${messageId}`);
  console.log(`🔔 [notifyNewMessage] Получатели: ${recipientIds.join(', ')}`);
  console.log(`🔔 [notifyNewMessage] Отправитель: ${senderName}, превью: ${preview}`);
  
  for (const recipientId of recipientIds) {
    // Проверяем, не заглушил ли пользователь уведомления для этого чата
    const muted = db.prepare("SELECT 1 FROM muted_chats WHERE user_id = ? AND chat_id = ?").get(recipientId, chatId);
    if (muted) {
      console.log(`🔕 [notifyNewMessage] Пользователь ${recipientId} заглушил чат ${chatId}, пропускаем`);
      continue;
    }
    
    // Получаем подписки пользователя
    const subs = db.prepare("SELECT * FROM push_subscriptions WHERE user_id = ?").all(recipientId);
    console.log(`🔔 [notifyNewMessage] У пользователя ${recipientId} найдено ${subs.length} push-подписок`);
    
    if (subs.length === 0) {
      console.log(`⚠️ [notifyNewMessage] У пользователя ${recipientId} нет активных push-подписок`);
      continue;
    }
    
    const payload = {
      title: senderName || 'MAXandra',
      body: preview || 'Новое сообщение',
      chatId,
      messageId,
      senderName,
      icon: '/favicon.svg',
      badge: '/favicon.svg',
      tag: `msg-${messageId}-${Date.now()}`,
      requireInteraction: false,
      silent: false,
      vibrate: [200, 100, 200],
      timestamp: Date.now()
    };
    
    console.log(`🔔 [notifyNewMessage] Payload для ${recipientId}:`, JSON.stringify(payload));
    
    // Отправляем push каждой подписке
    for (const sub of subs) {
      try {
        // Определяем тип подписки: web или mobile (android/ios)
        const isMobilePlatform = sub.platform === 'android' || sub.platform === 'ios' || sub.platform === 'mobile';
        const isWebPlatform = sub.platform === 'web' || (!sub.platform && sub.endpoint);
        
        if (isWebPlatform && sub.endpoint && sub.p256dh && sub.auth) {
          console.log(`🔔 [notifyNewMessage] Отправляем Web Push пользователю ${recipientId} на endpoint: ${sub.endpoint.slice(0, 60)}...`);
          
          await webPush.sendNotification(
            {
              endpoint: sub.endpoint,
              keys: {
                p256dh: sub.p256dh,
                auth: sub.auth
              }
            },
            JSON.stringify(payload)
          );
          
          console.log(`✅ [notifyNewMessage] Web Push успешно отправлен пользователю ${recipientId}`);
        } else if (isMobilePlatform && sub.token) {
          console.log(`📱 [notifyNewMessage] Отправляем FCM Push пользователю ${recipientId} (platform=${sub.platform}, token=${sub.token.slice(0, 30)}...)`);
          
          // Отправляем FCM уведомление
          if (admin) {
            console.log(`📱 [notifyNewMessage] Формируем FCM сообщение для токена: ${sub.token.slice(0, 30)}...`);
            
            const message = {
              token: sub.token,
              notification: {
                title: payload.title || 'MAXandra',
                body: payload.body || 'Новое сообщение'
              },
              data: {
                chatId: String(payload.chatId || ''),
                messageId: String(payload.messageId || ''),
                senderName: String(payload.senderName || '')
              },
              android: {
                priority: 'high',
                notification: {
                  sound: 'default',
                  icon: 'ic_notification',
                  color: '#45e0c0'
                }
              },
              apns: {
                payload: {
                  aps: {
                    sound: 'default'
                  }
                }
              }
            };
            
            console.log(`📱 [notifyNewMessage] Отправляем FCM сообщение:`, JSON.stringify(message, null, 2));
            
            const response = await admin.messaging().send(message);
            console.log(`✅ [notifyNewMessage] FCM Push успешно отправлен пользователю ${recipientId}, ответ: ${response}`);
          } else {
            console.warn(`⚠️ [notifyNewMessage] Firebase Admin SDK не инициализирован, пропускаем FCM push для ${recipientId}`);
          }
        } else {
          console.warn(`⚠️ [notifyNewMessage] Неизвестный тип подписки у пользователя ${recipientId}: platform=${sub.platform}, hasToken=${!!sub.token}, hasEndpoint=${!!sub.endpoint}`);
        }
        
        db.prepare("UPDATE push_subscriptions SET last_used = ? WHERE id = ?").run(now(), sub.id);
      } catch (error) {
        console.error(`❌ [notifyNewMessage] Ошибка отправки push пользователю ${recipientId}:`, error.message);
        console.error(`❌ [notifyNewMessage] Stack:`, error.stack);
        // Если подписка недействительна (410, 404, NotRegistered) — удаляем её
        const isNotRegistered = error.code === 'messaging/registration-token-not-registered' ||
          /NotRegistered/i.test(String(error.message || ''));
        if (error.statusCode === 410 || error.statusCode === 404 || isNotRegistered) {
          console.log(`🗑️ [notifyNewMessage] Подписка недействительна, удаляем её`);
          db.prepare("DELETE FROM push_subscriptions WHERE id = ?").run(sub.id);
        }
      }
    }
  }
  
  console.log(`🔔 [notifyNewMessage] Завершили отправку уведомлений`);
}

// API для регистрации push-подписки
app.post("/api/push/register", (req, res) => {
  const userId = auth(req);
  if (!userId) return res.status(401).json({ error: "unauthorized" });
  
  const { endpoint, keys, platform, token } = req.body || {};
  
  // Определяем платформу: если передан token, то это mobile (android/ios)
  let detectedPlatform = platform;
  if (!detectedPlatform) {
    if (token) {
      // Если есть токен, но нет платформы - определяем как android (по умолчанию для FCM)
      detectedPlatform = 'android';
    } else {
      detectedPlatform = 'web';
    }
  }
  
  console.log(`📝 [push/register] Получен запрос на регистрацию push-подписки:`);
  console.log(`   userId: ${userId}`);
  console.log(`   platform: ${detectedPlatform}`);
  console.log(`   endpoint: ${endpoint ? endpoint.slice(0, 50) + '...' : 'N/A'}`);
  console.log(`   token: ${token ? token.slice(0, 30) + '...' : 'N/A'}`);
  console.log(`   keys.p256dh: ${keys?.p256dh ? 'present' : 'missing'}`);
  console.log(`   keys.auth: ${keys?.auth ? 'present' : 'missing'}`);
  
  if (!endpoint && !token) {
    console.error(`❌ [push/register] Ошибка: нет endpoint или token`);
    return res.status(400).json({ error: "endpoint or token required" });
  }
  
  const id = crypto.randomUUID();
  const nowTs = now();
  
  try {
    // Для мобильных устройств (с token) используем REPLACE по user_id + token
    // Для веб (с endpoint) используем REPLACE по user_id + endpoint
    if (token && detectedPlatform !== 'web') {
      // Мобильное устройство: сначала удаляем старые мобильные подписки пользователя
      // (endpoint у них пустой — иначе UNIQUE индекс (user_id, endpoint) не даст вставить новую).
      // Также удаляем старые записи с этим токеном (если токен переиспользовался).
      db.prepare(`DELETE FROM push_subscriptions WHERE user_id = ? AND (platform IN ('android','ios','mobile') OR (token IS NOT NULL AND token != ''))`).run(userId);
      
      // Вставляем новую запись
      db.prepare(`
        INSERT INTO push_subscriptions(id, user_id, endpoint, p256dh, auth, platform, token, created_at, last_used)
        VALUES(?, ?, '', NULL, NULL, ?, ?, ?, ?)
      `).run(id, userId, detectedPlatform, token, nowTs, nowTs);
      
      console.log(`✅ [push/register] Push-подписка зарегистрирована для пользователя ${userId} (${detectedPlatform}), token=${token.slice(0, 20)}..., id=${id}`);
    } else {
      // Веб: сначала удаляем старые записи с этим endpoint
      db.prepare(`DELETE FROM push_subscriptions WHERE user_id = ? AND endpoint = ?`).run(userId, endpoint);
      
      // Вставляем новую запись
      db.prepare(`
        INSERT INTO push_subscriptions(id, user_id, endpoint, p256dh, auth, platform, token, created_at, last_used)
        VALUES(?, ?, ?, ?, ?, ?, NULL, ?, ?)
      `).run(id, userId, endpoint, keys?.p256dh || null, keys?.auth || null, detectedPlatform, nowTs, nowTs);
      
      console.log(`✅ [push/register] Push-подписка зарегистрирована для пользователя ${userId} (${detectedPlatform}), endpoint=${endpoint.slice(0, 30)}..., id=${id}`);
    }
    
    res.json({ ok: true, id });
  } catch (error) {
    console.error(`❌ [push/register] Ошибка регистрации push-подписки:`, error.message);
    res.status(500).json({ error: "registration failed" });
  }
});

// API для отписки от push-уведомлений
app.post("/api/push/unregister", (req, res) => {
  const userId = auth(req);
  if (!userId) return res.status(401).json({ error: "unauthorized" });
  
  const { subscriptionId } = req.body || {};
  
  try {
    if (subscriptionId) {
      db.prepare("DELETE FROM push_subscriptions WHERE id = ? AND user_id = ?").run(subscriptionId, userId);
    } else {
      // Удаляем все подписки пользователя
      db.prepare("DELETE FROM push_subscriptions WHERE user_id = ?").run(userId);
    }
    
    console.log(`🚫 Push-подписка(и) удалена для пользователя ${userId}`);
    res.json({ ok: true });
  } catch (error) {
    console.error("❌ Ошибка удаления push-подписки:", error.message);
    res.status(500).json({ error: "unregister failed" });
  }
});

// API для получения VAPID public key
app.get("/api/push/vapid-key", (req, res) => {
  console.log(`🔑 [push/vapid-key] Запрос VAPID public key`);
  res.json({ publicKey: vapidPublicKey });
});

// API для диагностики push-подписок
app.get("/api/push/debug", (req, res) => {
  const userId = auth(req);
  if (!userId) return res.status(401).json({ error: "unauthorized" });
  
  const subs = db.prepare(`
    SELECT id, platform, 
      CASE WHEN token IS NOT NULL AND token != '' THEN 'YES' ELSE 'NO' END as has_token,
      CASE WHEN endpoint IS NOT NULL AND endpoint != '' THEN 'YES' ELSE 'NO' END as has_endpoint,
      created_at, last_used
    FROM push_subscriptions 
    WHERE user_id = ?
    ORDER BY created_at DESC
  `).all(userId);
  
  console.log(`🔍 [push/debug] Запрос от пользователя ${userId}, найдено ${subs.length} подписок`);
  subs.forEach((s, i) => {
    console.log(`🔍 [push/debug]   [${i+1}] platform=${s.platform}, token=${s.has_token}, endpoint=${s.has_endpoint}, created=${s.created_at}`);
  });
  
  res.json({ userId, pushSubscriptions: subs, count: subs.length });
});

// Диагностический эндпоинт для проверки push-подписок пользователя
app.get("/api/push/debug", (req, res) => {
  const userId = auth(req);
  if (!userId) return res.status(401).json({ error: "unauthorized" });
  
  const subs = db.prepare("SELECT * FROM push_subscriptions WHERE user_id = ? ORDER BY created_at DESC").all(userId);
  
  const summary = {
    total: subs.length,
    byPlatform: {},
    withToken: 0,
    withEndpoint: 0,
    subscriptions: subs.map(s => ({
      id: s.id,
      platform: s.platform,
      hasToken: !!s.token && s.token !== '',
      hasEndpoint: !!s.endpoint && s.endpoint !== '',
      endpoint: s.endpoint ? s.endpoint.slice(0, 50) + '...' : 'N/A',
      token: s.token ? s.token.slice(0, 30) + '...' : 'N/A',
      p256dh: s.p256dh ? 'present' : 'missing',
      auth: s.auth ? 'present' : 'missing',
      created_at: s.created_at,
      last_used: s.last_used
    }))
  };
  
  // Считаем по платформам
  for (const s of subs) {
    const p = s.platform || 'unknown';
    summary.byPlatform[p] = (summary.byPlatform[p] || 0) + 1;
    if (s.token && s.token !== '') summary.withToken++;
    if (s.endpoint && s.endpoint !== '') summary.withEndpoint++;
  }
  
  console.log(`🔍 [push/debug] Подписки для пользователя ${userId}:`, JSON.stringify(summary));
  res.json(summary);
});

app.get("/api/health", (_req, res) => res.json({ ok: true, name: "maxandra", ts: now(), persistent: DATA_PERSISTENT }));
app.get("/api/debug", (_req, res) => res.json({
  name: "maxandra",
  mode: fs.existsSync(path.join(DIST_DIR, "index.html")) ? "web+api" : "api-only",
  dataDir: DATA_DIR, dataPersistent: DATA_PERSISTENT, dbExists: fs.existsSync(DB_FILE),
  uploads: UPLOAD_PROTOCOL, // «chunked-v1» = сервер принимает файлы любого размера
}));

/* --- авторизация --- */
app.post("/api/auth/register", (req, res) => {
  const { name = "", username = "", password = "" } = req.body || {};
  const n = String(name).trim();
  const u = String(username).trim().toLowerCase();
  if (n.length < 2) return res.status(400).json({ error: "Введите имя (минимум 2 символа)" });
  if (!/^[a-z0-9_.-]{4,24}$/.test(u)) return res.status(400).json({ error: "Логин: 4–24 символа, латиница, цифры, «_», «.» и «-»" });
  if (String(password).length < 6) return res.status(400).json({ error: "Пароль: минимум 6 символов" });
  if (db.prepare("SELECT id FROM users WHERE username=?").get(u)) return res.status(409).json({ error: "Этот логин уже занят" });
  const salt = crypto.randomBytes(16).toString("hex");
  const row = { id: crypto.randomUUID(), name: n, username: u, pass_hash: hashPassword(password, salt), salt, avatar: null, status: "", created_at: now(), last_seen: now() };
  db.prepare(`INSERT INTO users(id,name,username,pass_hash,salt,avatar,status,created_at,last_seen) VALUES(?,?,?,?,?,?,?,?,?)`)
    .run(row.id, row.name, row.username, row.pass_hash, row.salt, row.avatar, row.status, row.created_at, row.last_seen);
  db.prepare("INSERT OR IGNORE INTO settings(user_id) VALUES(?)").run(row.id);
  res.json({ user: pub(row), token: issueToken(row.id, req) });
});
app.post("/api/auth/login", (req, res) => {
  const { username = "", password = "" } = req.body || {};
  const u = String(username).trim().toLowerCase();
  const row = db.prepare("SELECT * FROM users WHERE username=?").get(u);
  if (!row) return res.status(404).json({ error: "Пользователь с таким логином не найден" });
  if (hashPassword(String(password), row.salt) !== row.pass_hash) return res.status(401).json({ error: "Неверный пароль" });
  db.prepare("UPDATE users SET last_seen=? WHERE id=?").run(now(), row.id);
  res.json({ user: pub(row), token: issueToken(row.id, req) });
});

/* Сброс пароля по логину (для самохостинга без email).
 * Пользователь вводит логин и новый пароль — сервер проверяет, что пользователь
 * существует, и устанавливает новый пароль. Все активные сессии этого пользователя
 * завершаются (кроме текущего запроса — но его нет, т.к. сброс идёт без токена). */
app.post("/api/auth/reset-password", (req, res) => {
  const { username = "", password = "" } = req.body || {};
  const u = String(username).trim().toLowerCase();
  if (String(password).length < 6) return res.status(400).json({ error: "Пароль: минимум 6 символов" });
  const row = db.prepare("SELECT * FROM users WHERE username=?").get(u);
  if (!row) return res.status(404).json({ error: "Пользователь с таким логином не найден" });
  const salt = crypto.randomBytes(16).toString("hex");
  db.prepare("UPDATE users SET pass_hash=?, salt=? WHERE id=?").run(hashPassword(password, salt), salt, row.id);
  /* Завершаем все сессии пользователя — нужно войти заново с новым паролем */
  db.prepare("DELETE FROM sessions WHERE user_id=?").run(row.id);
  res.json({ ok: true });
});

/* ================= PUSH-УВЕДОМЛЕНИЯ О ЗВОНКАХ ================= */
/** Отправить push-уведомление о входящем звонке. */
app.post("/api/call-notify", async (req, res) => {
  const { userId = "", fromName = "", callId = "" } = req.body || {};
  if (!userId) return res.status(400).json({ error: "missing userId" });
  
  try {
    // Отправляем push-уведомление
    await sendPushNotification(userId, {
      title: "📹 Входящий видеозвонок",
      body: `От ${fromName}. Нажмите, чтобы ответить.`,
      data: { callId, fromName, type: "call" },
      sound: "default",
      badge: "1",
    });
    res.json({ ok: true });
  } catch (e) {
    console.error(`❌ Ошибка отправки push о звонке:`, e.message);
    res.status(500).json({ error: "push failed" });
  }
});

/**
 * Выдаёт токен сессии. Устройство идентифицируется стабильным device_id
 * (хранится в localStorage клиента и не меняется при обновлении браузера).
 * Сессия на устройстве ОДНА: повторный вход переиспользует/заменяет её,
 * поэтому в «Управлении устройствами» нет дублей.
 */
function issueToken(userId, req) {
  const ua = String(req.headers["user-agent"] || "");
  const deviceId = String((req.body && req.body.deviceId) || "") || null;
  try {
    /* чистим старые сессии пользователя (старше 30 дней) */
    db.prepare("DELETE FROM sessions WHERE user_id=? AND created_at < ?").run(userId, now() - 30 * 86400000);
    let existing = null;
    if (deviceId) {
      existing = db.prepare("SELECT token FROM sessions WHERE user_id=? AND device_id=? LIMIT 1").get(userId, deviceId);
    } else {
      existing = db.prepare("SELECT token FROM sessions WHERE user_id=? AND device_id IS NULL AND ua=? LIMIT 1").get(userId, ua);
    }
    if (existing) {
      db.prepare("UPDATE sessions SET created_at=?, ua=?, device_id=? WHERE token=?").run(now(), ua, deviceId, existing.token);
      return existing.token;
    }
    const token = crypto.randomBytes(24).toString("hex");
    db.prepare("INSERT INTO sessions(token,user_id,created_at,id,ua,device_id) VALUES(?,?,?,?,?,?)")
      .run(token, userId, now(), crypto.randomUUID(), ua, deviceId);
    return token;
  } catch (e) {
    if (e.code === 'SQLITE_CORRUPT') {
      console.error(`⚠️ База данных повреждена при выдаче токена`);
      throw e;
    }
    throw e;
  }
}

/* --- управление сессиями --- */
function currentToken(req) {
  return String((req.headers.authorization || "").replace(/^Bearer\s+/i, "") || req.query.token || "");
}
app.post("/api/auth/logout", (req, res) => {
  const t = currentToken(req);
  if (t) db.prepare("DELETE FROM sessions WHERE token=?").run(t);
  res.json({ ok: true });
});
app.get("/api/sessions", (req, res) => {
  const me = auth(req);
  if (!me) return res.status(401).json({ error: "unauthorized" });
  const cur = currentToken(req);
  /* по одному устройству: группируем по стабильному device_id (или user-agent, если его нет),
     берём самый свежий вход — поэтому в списке нет дублей одного и того же устройства */
  const rows = db.prepare(
    `SELECT s.id, s.token, s.created_at, s.ua FROM sessions s
     WHERE s.user_id=? AND s.created_at = (
       SELECT MAX(s2.created_at) FROM sessions s2
       WHERE s2.user_id=s.user_id AND COALESCE(s2.device_id,'') = COALESCE(s.device_id,'')
         AND (s2.device_id IS NOT NULL OR s2.ua = s.ua)
     )
     ORDER BY s.created_at DESC`
  ).all(me);
  res.json({
    sessions: rows.map((r) => ({
      id: r.id ?? r.token.slice(0, 8),
      device: deviceName(r.ua),
      created_at: r.created_at,
      current: r.token === cur,
    })),
  });
});
app.delete("/api/session/:id", (req, res) => {
  const me = auth(req);
  if (!me) return res.status(401).json({ error: "unauthorized" });
  const cur = currentToken(req);
  const target = db.prepare("SELECT token FROM sessions WHERE id=? AND user_id=?").get(req.params.id, me);
  if (target && target.token === cur) return res.status(400).json({ error: "Нельзя завершить текущую сессию" });
  db.prepare("DELETE FROM sessions WHERE id=? AND user_id=?").run(req.params.id, me);
  res.json({ ok: true });
});
app.post("/api/sessions/revoke-others", (req, res) => {
  const me = auth(req);
  if (!me) return res.status(401).json({ error: "unauthorized" });
  const cur = currentToken(req);
  db.prepare("DELETE FROM sessions WHERE user_id=? AND token<>?").run(me, cur);
  res.json({ ok: true });
});

/* --- загрузка вложений без ограничения размера ---
 * Прокси Amvera не пропускает большие одиночные запросы («payload too large»),
 * поэтому клиент нарезает файл на куски по ~440 КБ. Каждый кусок — маленький
 * запрос, который гарантированно проходит прокси; сервер дописывает куски в
 * один файл в /data/uploads и по finish проверяет итоговый размер (целостность).
 * Для пользователя ограничений на размер и тип файла нет. */
const UPLOADS_TMP = path.join(UPLOADS_DIR, "tmp");
fs.mkdirSync(UPLOADS_TMP, { recursive: true });

app.post("/api/upload/init", (req, res) => {
  const me = auth(req);
  if (!me) return res.status(401).json({ error: "unauthorized" });
  const { name = "file", mime = "application/octet-stream", size = 0 } = req.body || {};
  const id = crypto.randomUUID();
  fs.writeFileSync(path.join(UPLOADS_TMP, id + ".meta"), JSON.stringify({
    name: String(name).slice(0, 255), mime: String(mime).slice(0, 127), size: Number(size) || 0, owner: me,
  }));
  res.json({ id });
});

app.post("/api/upload/chunk", express.raw({ type: "application/octet-stream", limit: "2mb" }), (req, res) => {
  const me = auth(req);
  if (!me) return res.status(401).json({ error: "unauthorized" });
  const id = String(req.headers["x-upload-id"] || "");
  if (!id || !/^[0-9a-f-]{36}$/.test(id)) return res.status(400).json({ error: "bad upload id" });
  const metaPath = path.join(UPLOADS_TMP, id + ".meta");
  if (!fs.existsSync(metaPath)) return res.status(404).json({ error: "upload not found" });
  let meta;
  try { meta = JSON.parse(fs.readFileSync(metaPath, "utf8")); } catch { return res.status(400).json({ error: "bad meta" }); }
  if (meta.owner !== me) return res.status(403).json({ error: "forbidden" });
  const part = path.join(UPLOADS_TMP, id + ".part");
  try {
    fs.appendFileSync(part, req.body); // дописываем кусок — файл не грузится в память целиком
    res.json({ ok: true, got: fs.statSync(part).size });
  } catch (e) {
    res.status(500).json({ error: String(e.message || e) });
  }
});

app.post("/api/upload/finish", (req, res) => {
  const me = auth(req);
  if (!me) return res.status(401).json({ error: "unauthorized" });
  const id = String((req.body || {}).id || "");
  if (!id || !/^[0-9a-f-]{36}$/.test(id)) return res.status(400).json({ error: "bad upload id" });
  const metaPath = path.join(UPLOADS_TMP, id + ".meta");
  const part = path.join(UPLOADS_TMP, id + ".part");
  if (!fs.existsSync(metaPath) || !fs.existsSync(part)) return res.status(404).json({ error: "upload not found" });
  try {
    const meta = JSON.parse(fs.readFileSync(metaPath, "utf8"));
    if (meta.owner !== me) return res.status(403).json({ error: "forbidden" });
    const got = fs.statSync(part).size;
    /* проверка целостности: полученный размер должен совпасть с заявленным */
    if (meta.size > 0 && got !== meta.size) {
      fs.rm(part, { force: true }, () => {});
      fs.rm(metaPath, { force: true }, () => {});
      return res.status(400).json({ error: `Файл получен не полностью (${got} из ${meta.size} байт)` });
    }
    const target = path.join(UPLOADS_DIR, id);
    fs.renameSync(part, target);
    fs.writeFileSync(target + ".meta", JSON.stringify({ name: meta.name, mime: meta.mime, owner: me }));
    fs.unlinkSync(metaPath);
    res.json({ id, name: meta.name, mime: meta.mime, size: got });
  } catch (e) {
    res.status(500).json({ error: String(e.message || e) });
  }
});

/* --- скачивание / просмотр вложения --- */
app.get("/api/file/:id", (req, res) => {
  if (!auth(req)) return res.status(401).json({ error: "unauthorized" });
  const id = String(req.params.id || "");
  if (!id || !/^[0-9a-f-]{36}$/.test(id)) return res.status(400).json({ error: "bad file id" });
  const file = path.join(UPLOADS_DIR, id);
  const metaPath = path.join(UPLOADS_DIR, id + ".meta");
  if (!fs.existsSync(file)) return res.status(404).json({ error: "not found" });
  let meta = { name: "file", mime: "application/octet-stream" };
  try { meta = { ...meta, ...JSON.parse(fs.readFileSync(metaPath, "utf8")) }; } catch { /* без метаданных */ }
  res.setHeader("Cache-Control", "private, max-age=31536000, immutable");
  if (!req.query.inline) {
    res.setHeader("Content-Disposition", `attachment; filename*=UTF-8''${encodeURIComponent(meta.name)}`);
  }
  /* sendFile сам обрабатывает Range-запросы — видео перемотывается и играет плавно */
  res.sendFile(file, { headers: { "Content-Type": meta.mime || "application/octet-stream" } });
});

/* --- каналы и группы: ссылки, каталог, вступление --- */
/* Ссылка может приходить с префиксом «+» (адрес /+slug) или без него,
   в базе хранится без префикса. Нормализуем и ищем без учёта регистра.
   Общее пространство ссылок: каналы и группы (группы всегда приватные). */
const normLink = (l) => { const s = String(l || "").trim(); return s.startsWith("+") ? s.slice(1) : s; };
const findChannelByLink = (link) => {
  const bare = normLink(link);
  if (!bare) return null;
  const q = "SELECT * FROM chats WHERE LOWER(invite_link)=LOWER(?) AND type IN ('channel','group')";
  return db.prepare(q).get(bare) || db.prepare(q).get("+" + bare) || null;
};

app.get("/api/channels/check-link", (req, res) => {
  if (!auth(req)) return res.status(401).json({ error: "unauthorized" });
  const link = String(req.query.link || "").trim();
  if (!link) return res.json({ free: false });
  res.json({ free: !findChannelByLink(link) });
});

/* Страница канала/группы по ссылке (публичный слаг или инвайт-токен) — данные для превью. */
app.get("/api/channels/by-link", (req, res) => {
  const me = auth(req);
  if (!me) return res.status(401).json({ error: "unauthorized" });
  const link = String(req.query.link || "").trim();
  if (!link) return res.status(400).json({ error: "empty link" });
  const found = findChannelByLink(link);
  if (!found) return res.status(404).json({ error: "Не найдено" });
  const ch = db.prepare(
    `SELECT c.id, c.title, c.description, c.avatar, c.privacy, c.invite_link, c.type,
            (SELECT COUNT(*) FROM chat_members m WHERE m.chat_id=c.id) AS members,
            (SELECT m2.role FROM chat_members m2 WHERE m2.chat_id=c.id AND m2.user_id=?) AS role
     FROM chats c WHERE c.id=?`
  ).get(me, found.id);
  if (!ch) return res.status(404).json({ error: "Не найдено" });
  /* последние посты для превью (текст/подписи) */
  const posts = db.prepare(
    "SELECT id, kind, text, created_at FROM messages WHERE chat_id=? AND (kind='text' OR kind='image') ORDER BY created_at DESC LIMIT 3"
  ).all(ch.id).reverse();
  res.json({
    channel: {
      id: ch.id, title: ch.title, description: ch.description ?? "", avatar: ch.avatar ?? null,
      privacy: ch.privacy ?? "public", type: ch.type ?? "channel", members: ch.members, joined: ch.role ? 1 : 0, posts,
    },
  });
});

app.get("/api/channels/public", (req, res) => {
  const me = auth(req);
  if (!me) return res.status(401).json({ error: "unauthorized" });
  const rows = db.prepare(
    `SELECT c.id, c.title, c.description, c.avatar,
            (SELECT COUNT(*) FROM chat_members m WHERE m.chat_id=c.id) AS members,
            (SELECT 1 FROM chat_members m2 WHERE m2.chat_id=c.id AND m2.user_id=?) AS joined
     FROM chats c WHERE c.type='channel' AND c.privacy='public' ORDER BY c.created_at DESC LIMIT 100`
  ).all(me);
  res.json({ channels: rows });
});

app.post("/api/channels/join", (req, res) => {
  const me = auth(req);
  if (!me) return res.status(401).json({ error: "unauthorized" });
  const link = String((req.body || {}).link || "").trim();
  /* нормализация: «+slug» и «slug» — одна и та же ссылка */
  const ch = findChannelByLink(link);
  if (!ch) return res.status(404).json({ error: "Канал с такой ссылкой не найден" });
  const already = db.prepare("SELECT user_id FROM chat_members WHERE chat_id=? AND user_id=?").get(ch.id, me);
  if (!already) {
    db.prepare("INSERT OR IGNORE INTO chat_members(chat_id,user_id,role,joined_at) VALUES(?,?,?,?)").run(ch.id, me, "member", now());
    broadcast({ t: "db", src: null, op: { kind: "member.add", row: { chat_id: ch.id, user_id: me, role: "member", joined_at: now() } }, info: null });
  }
  broadcast({ t: "resync", src: null });
  res.json({ chatId: ch.id, title: ch.title });
});

/* --- поиск и статистика --- */
app.get("/api/users/search", (req, res) => {
  const me = auth(req);
  if (!me) return res.status(401).json({ error: "unauthorized" });
  const q = `%${String(req.query.q || "").trim().toLowerCase()}%`;
  res.json(db.prepare(`SELECT * FROM users WHERE id<>? AND (LOWER(name) LIKE ? OR LOWER(username) LIKE ?) ORDER BY name LIMIT 30`).all(me, q, q).map(pub));
});
app.get("/api/stats", (req, res) => {
  if (!auth(req)) return res.status(401).json({ error: "unauthorized" });
  const n = (t) => db.prepare(`SELECT COUNT(*) n FROM ${t}`).get().n;
  res.json({ users: n("users"), chats: n("chats"), messages: n("messages") });
});

/* --- снапшот всей базы --- */
app.get("/api/snapshot", (req, res) => {
  const me = auth(req);
  if (!me) return res.status(401).json({ error: "unauthorized" });
  /* Разовая чистка: если у пользователя несколько «Избранных» (гонка при входе) —
     оставляем самый ранний, остальные удаляем вместе с данными. */
  try {
    const savedChats = db.prepare(
      `SELECT c.id, c.created_at, m.user_id FROM chats c JOIN chat_members m ON m.chat_id=c.id
       WHERE c.type='direct' AND (SELECT COUNT(*) FROM chat_members m2 WHERE m2.chat_id=c.id)=1
       ORDER BY m.user_id, c.created_at`
    ).all();
    const seen = new Set();
    for (const sc of savedChats) {
      const key = sc.user_id;
      if (seen.has(key)) {
        for (const t of ["messages", "chat_members", "pinned_messages", "drafts"]) db.prepare(`DELETE FROM ${t} WHERE chat_id=?`).run(sc.id);
        db.prepare("DELETE FROM chats WHERE id=?").run(sc.id);
      } else {
        seen.add(key);
      }
    }
  } catch { /* игнорируем */ }
  res.json({
    users: db.prepare("SELECT * FROM users").all().map(pub),
    chats: db.prepare("SELECT * FROM chats").all(),
    members: db.prepare("SELECT * FROM chat_members").all(),
    messages: db.prepare("SELECT * FROM messages").all(),
    reads: db.prepare("SELECT * FROM message_reads").all(),
    reactions: db.prepare("SELECT * FROM reactions").all(),
    settings: db.prepare("SELECT * FROM settings").all(),
    pinned: db.prepare("SELECT * FROM pinned_chats").all(),
    drafts: db.prepare("SELECT * FROM drafts").all(),
    votes: db.prepare("SELECT * FROM poll_votes").all(),
    pinnedMessages: db.prepare("SELECT * FROM pinned_messages").all(),
    archived: db.prepare("SELECT * FROM archived_chats").all(),
    muted: db.prepare("SELECT * FROM muted_chats").all(),
    friends: db.prepare("SELECT * FROM friends").all(),
    stories: db.prepare("SELECT * FROM stories").all(),
    storyViews: db.prepare("SELECT * FROM story_views").all(),
    ts: now(),
  });
});

/* --- одно сообщение (дозапрос больших вложений) --- */
app.get("/api/message/:id", (req, res) => {
  if (!auth(req)) return res.status(401).json({ error: "unauthorized" });
  const m = db.prepare("SELECT * FROM messages WHERE id=?").get(req.params.id);
  if (!m) return res.status(404).json({ error: "not found" });
  res.json({ message: m });
});

/* забытые недописанные загрузки (*.part / *.meta во временной папке) чистим через 30 минут */
setInterval(() => {
  try {
    const t = now() - 30 * 60 * 1000;
    for (const f of fs.readdirSync(UPLOADS_TMP)) {
      if (!f.endsWith(".part") && !f.endsWith(".meta")) continue;
      const p = path.join(UPLOADS_TMP, f);
      if (fs.statSync(p).mtimeMs < t) fs.unlinkSync(p);
    }
  } catch { /* игнорируем */ }
}, 5 * 60 * 1000);

/* --- синхронизация операций --- */
app.post("/api/sync", async (req, res) => {
  const me = auth(req);
  if (!me) return res.status(401).json({ error: "unauthorized" });
  const { op, info = null, src = null } = req.body || {};
  if (!op || !op.kind) return res.status(400).json({ error: "bad op" });
  try {
    applyOp(op);
    
    // Если это новое сообщение — отправляем push-уведомления получателям
    if (op.kind === "msg.upsert" && op.row) {
      const r = op.row;
      const chatId = r.chat_id;
      const messageId = r.id;
      const senderId = r.sender_id;
      
      // Получаем информацию о чате и отправителе
      const chat = db.prepare("SELECT * FROM chats WHERE id = ?").get(chatId);
      const sender = db.prepare("SELECT name FROM users WHERE id = ?").get(senderId);
      
      if (chat && sender) {
        // Определяем получателей (все участники чата кроме отправителя)
        const members = db.prepare("SELECT user_id FROM chat_members WHERE chat_id = ?").all(chatId);
        const recipientIds = members.filter(m => m.user_id !== senderId).map(m => m.user_id);
        
        // Формируем текст уведомления
        let preview = '';
        if (r.kind === 'text') {
          preview = (r.text || '').slice(0, 100);
        } else if (r.kind === 'image') {
          preview = '📷 Фото';
        } else if (r.kind === 'video') {
          preview = '🎥 Видео';
        } else if (r.kind === 'audio') {
          preview = '🎤 Голосовое';
        } else if (r.kind === 'file') {
          preview = `📎 Файл: ${r.file_name || 'вложение'}`;
        } else {
          preview = 'Новое сообщение';
        }
        
        // Отправляем пуши в фоне (не блокируя ответ)
        notifyNewMessage(chatId, messageId, recipientIds, sender.name, preview).catch(err => {
          console.error('[notify] error:', err);
        });
      }
    }
  } catch (e) {
    console.error("[sync] apply failed:", op.kind, e.message);
    return res.status(400).json({ error: String(e.message || e) });
  }
  broadcast({ t: "db", src, op, info: null }, req.wsExcept);
  if (info) broadcast({ t: "info", info, src }, req.wsExcept);
  res.json({ ok: true });
});

/* --- раздача фронтенда --- */
if (fs.existsSync(path.join(DIST_DIR, "index.html"))) {
  app.use(express.static(DIST_DIR));
  app.use((req, res, next) => {
    if (req.method === "GET" && !req.path.startsWith("/api")) {
      return res.sendFile(path.join(DIST_DIR, "index.html"));
    }
    next();
  });
} else {
  app.get("/", (_req, res) => res.send("MAXandra API работает. Фронтенд (dist/) не найден — проверьте сборку Docker."));
}

/* ================= WEBSOCKET ================= */
const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: "/ws", maxPayload: 256 * 1024 * 1024 });
const presence = new Map();

function broadcast(msg, except) {
  const s = JSON.stringify(msg);
  wss.clients.forEach((c) => { if (c !== except && c.readyState === 1) c.send(s); });
}
function sendPresenceAll() {
  const online = [...presence.keys()];
  const lastSeen = {};
  const t = now();
  for (const uid of online) lastSeen[uid] = t;
  broadcast({ t: "presence-all", online, lastSeen });
}

wss.on("connection", (ws, req) => {
  const url = new URL(req.url, "http://x");
  
  // Безопасная аутентификация с восстановлением при повреждении
  let userId = null;
  try {
    userId = dbSafe(() => {
      const token = (req.headers.authorization || "").replace(/^Bearer\s+/i, "") || url.searchParams.get("token");
      if (!token) return null;
      const s = db.prepare("SELECT user_id FROM sessions WHERE token=?").get(token);
      return s ? s.user_id : null;
    }, "auth");
  } catch (e) {
    console.error(`❌ Ошибка аутентификации:`, e.message);
    return ws.close(1013, "auth_error");
  }
  
  if (!userId) return ws.close(1008, "unauthorized");
  
  if (!presence.has(userId)) presence.set(userId, new Set());
  presence.get(userId).add(ws);
  
  // Безопасное обновление last_seen
  try {
    dbSafe(() => {
      db.prepare("UPDATE users SET last_seen=? WHERE id=?").run(now(), userId);
    }, "update_last_seen");
  } catch (e) {
    console.error(`⚠️ Не удалось обновить last_seen:`, e.message);
  }
  
  sendPresenceAll();

  ws.on("message", (raw) => {
    let d;
    try { d = JSON.parse(raw); } catch { return; }
    if (d.t === "presence") {
      try {
        dbSafe(() => {
          db.prepare("UPDATE users SET last_seen=? WHERE id=?").run(now(), userId);
        }, "presence_update");
      } catch (e) {
        console.error(`⚠️ Не удалось обновить presence:`, e.message);
        return;
      }
      sendPresenceAll();
      return;
    }
    if (d.t === "typing") {
      broadcast({ t: "typing", chatId: d.chatId, userId, name: d.name }, ws);
      return;
    }
    /* --- видеозвонки: WebRTC-сигнализация (offer/answer/ICE) ---
       Сервер просто ретранслирует сообщения между участниками звонка. */
    if (d.t === "call") {
      const target = String(d.to || "");
      const callId = String(d.callId || "");
      const callData = d.data || {};
      console.log(`📞 [call] Получен сигнал: from=${userId}, to=${target}, type=${callData.type || "unknown"}, callId=${callId}`);
      if (!target) {
        console.warn(`⚠️ [call] Нет получателя сигнала от ${userId}`);
        return;
      }
      /* шлём только конкретному получателю (не всем) */
      const payload = JSON.stringify({ t: "call", from: userId, data: callData, callId });
      let delivered = false;
      wss.clients.forEach((c) => {
        if (c === ws) return;
        const s = presence.get(target);
        if (s && s.has(c) && c.readyState === 1) {
          c.send(payload);
          delivered = true;
          console.log(`✅ [call] Сигнал доставлен пользователю ${target}`);
        }
      });
      if (!delivered) {
        console.warn(`⚠️ [call] Пользователь ${target} не в сети — сигнал не доставлен`);
      }
      return;
    }
    if (d.t === "db-refetch") {
      broadcast({ t: "db-refetch", msgId: d.msgId, src: d.src ?? null }, ws);
    }
  });

  const drop = () => {
    const s = presence.get(userId);
    if (s) {
      s.delete(ws);
      if (s.size === 0) {
        presence.delete(userId);
        db.prepare("UPDATE users SET last_seen=? WHERE id=?").run(now(), userId);
        sendPresenceAll();
      }
    }
  };
  ws.on("close", drop);
  ws.on("error", drop);
});

setInterval(() => { if (presence.size) sendPresenceAll(); }, 15000);
setInterval(() => {
  db.prepare("DELETE FROM sessions WHERE created_at < ?").run(now() - 90 * 86400000);
  db.prepare(`DELETE FROM story_views WHERE story_id IN (SELECT id FROM stories WHERE saved=0 AND created_at + duration_h*3600000 <= ?)`).run(now());
  db.prepare("DELETE FROM stories WHERE saved=0 AND created_at + duration_h*3600000 <= ?").run(now());
}, 60000);

server.listen(PORT, () => {
  console.log(`✅ MAXandra Server: http://0.0.0.0:${PORT}`);
});

/* ================= GRACEFUL SHUTDOWN ================= */
/** Корректное завершение работы сервера */
function gracefulShutdown(signal) {
  console.log(`\n🔄 ${signal} получен, начинаем graceful shutdown...`);
  
  // Останавливаем приём новых подключений
  server.close();
  
  // Закрываем WebSocket
  if (wss) {
    console.log(`📡 Закрытие WebSocket сервера...`);
    wss.close(() => {
      console.log(`✅ WebSocket сервер закрыт`);
    });
  }
  
  // Закрываем базу данных
  if (db) {
    console.log(`💾 Закрытие базы данных...`);
    try {
      db.close();
      console.log(`✅ База данных закрыта`);
    } catch (e) {
      console.error(`❌ Ошибка при закрытии БД:`, e.message);
    }
  }
  
  // Очищаем таймеры
  if (cleanupTimer) clearInterval(cleanupTimer);
  
  // Даем 5 секунд на завершение всех операций
  setTimeout(() => {
    console.log(`👋 Сервер полностью остановлен`);
    process.exit(0);
  }, 5000);
}

// Обработка сигналов завершения
process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));

// Обработка необрабатываемых исключений
process.on('uncaughtException', (err) => {
  console.error(`❌ Необрабатываемое исключение:`, err);
  gracefulShutdown('uncaughtException');
});

process.on('unhandledRejection', (reason, promise) => {
  console.error(`❌ Необрабатываемое отклонение промиса:`, reason);
});
