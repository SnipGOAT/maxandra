/**
 * MAXandra Server — постоянный бэкенд мессенджера (24/7).
 *  - Настоящая SQLite на диске (better-sqlite3): файл DATA_DIR/maxandra.db
 *    создаётся автоматически при первом запуске и переживает перезапуски.
 *  - REST: регистрация/вход (PBKDF2-SHA256), снапшот базы, поиск, статистика, синхронизация.
 *  - WebSocket: presence, «печатает…», мгновенная рассылка операций, дозапрос больших сообщений.
 *  - Push-уведомления: Web Push (VAPID) для браузера, FCM/APN через Capacitor для мобильных.
 * Большие вложения (фото/видео/файлы) клиент шлёт отдельным HTTP-запросом,
 * а по WebSocket уходит только лёгкий кадр — так доставка надёжна.
 */
import express from "express";
import cors from "cors";
import http from "http";
import https from "https";
import crypto from "crypto";
import path from "path";
import fs from "fs";
import { execFile } from "child_process";
import { fileURLToPath } from "url";
import Database from "better-sqlite3";
import { WebSocketServer } from "ws";
import webPush from "web-push";
import { initializeApp, cert, getApps, getApp } from 'firebase-admin/app';
import { getMessaging } from 'firebase-admin/messaging';
import { createRequire } from 'module';
import helmet from 'helmet';
import compression from 'compression';
import { rateLimit } from 'express-rate-limit';
import { createTransport } from 'nodemailer';
import dns from "dns";
import { isIP } from "net";
import { pipeline } from "stream/promises";
import { Transform, Writable } from "stream";

/* require-шим ДОЛЖЕН быть здесь, до всех блоков с require() (Redis, S3):
   раньше он был объявлен на строке ~245, и блоки выше падали с TDZ ReferenceError,
   замаскированным под «пакет не установлен» (S3 молча отключался). */
const require = createRequire(import.meta.url);

/* ================= REDIS КЭШ ================= */
/* В продакшене Redis кэширует сессии, профили, список чатов и presence,
   снимая нагрузку с SQLite. Если Redis недоступен — работа продолжается
   через SQLite (fallback). */
let redis = null;
let REDIS_ENABLED = false;
let redisSub = null; /* отдельный клиент для подписки на presence_updates */
try {
  const { createClient } = require("redis");
  const REDIS_URL = process.env.REDIS_URL || "redis://localhost:6379";
  redis = createClient({ url: REDIS_URL, socket: { connectTimeout: 2000 } });
  redis.on("error", (e) => { REDIS_ENABLED = false; console.warn("⚠️ Redis ошибка:", e.message); });
  redis.on("connect", () => { REDIS_ENABLED = true; console.log("✅ Redis подключён:", REDIS_URL); });
  redis.connect().catch(() => { /* асинхронное подключение, fallback на SQLite */ });

  /* Подписчик для Pub/Sub presence (мультиинстансный онлайн) */
  redisSub = createClient({ url: REDIS_URL, socket: { connectTimeout: 2000 } });
  redisSub.on("error", (e) => { console.warn("⚠️ Redis Sub ошибка:", e.message); });
  redisSub.connect().then(async () => {
    await redisSub.subscribe("presence_updates", (message) => {
      try {
        const { action, userId } = JSON.parse(message);
        if (action === "online" && redis) {
          redis.sadd("online_users", userId);
          redis.expire("online_users", PRESENCE_TTL);
        } else if (action === "offline" && redis) {
          redis.srem("online_users", userId);
        }
      } catch { /* игнорируем некорректные сообщения */ }
    });
    console.log("✅ Redis Pub/Sub подписка на presence_updates активна");
  }).catch(() => { /* подписка не критична */ });
} catch (e) {
  console.warn("⚠️ ioredis/redis не установлен. Установите: npm install redis. Работа через SQLite (fallback).");
}

/* Ключи Redis */
const REDIS_KEYS = {
  session: (token) => `sess:${token}`,
  userProfile: (id) => `profile:${id}`,
  userChats: (id) => `chats:${id}`,
  userPresence: (id) => `presence:${id}`,
  rateLimit: (id) => `ratelimit:${id}`,
};

/* ================= S3 / MINIO ХРАНИЛЕЦ МЕДИА ================= */
/* Поддержка любого S3-совместимого хранилища (MinIO, AWS S3, Cloudflare R2, Yandex Object Storage).
   Если S3_BUCKET не задан — файлы хранятся на локальном диске (fallback). */
let S3_ENABLED = false;
let s3Client = null;
let S3_BUCKET = "";
let S3_REGION = "";
let S3_ENDPOINT = "";
let S3_CDN_URL = "";
/* Команды S3 на уровне модуля: раньше были const внутри try-блока и недоступны
   из uploadToS3/downloadFromS3 (ReferenceError при включённом S3). */
let PutObjectCommand = null;
let GetObjectCommand = null;
let DeleteObjectCommand = null;

try {
  const s3Sdk = require("@aws-sdk/client-s3");
  const { S3Client } = s3Sdk;
  PutObjectCommand = s3Sdk.PutObjectCommand;
  GetObjectCommand = s3Sdk.GetObjectCommand;
  DeleteObjectCommand = s3Sdk.DeleteObjectCommand;
  const { getSignedUrl: getSignedUrlV4 } = require("@aws-sdk/s3-request-presigner");

  S3_BUCKET = process.env.S3_BUCKET || "";
  S3_REGION = process.env.S3_REGION || "us-east-1";
  S3_ENDPOINT = process.env.S3_ENDPOINT || ""; // для MinIO/Custom S3
  S3_CDN_URL = process.env.S3_CDN_URL || ""; // CDN для раздачи

  if (S3_BUCKET && process.env.S3_ACCESS_KEY && process.env.S3_SECRET_KEY) {
    s3Client = new S3Client({
      region: S3_REGION,
      endpoint: S3_ENDPOINT || undefined,
      credentials: {
        accessKeyId: process.env.S3_ACCESS_KEY,
        secretAccessKey: process.env.S3_SECRET_KEY,
      },
      forcePathStyle: !!S3_ENDPOINT, // для MinIO
    });
    S3_ENABLED = true;
    console.log("✅ S3 хранилище подключено:", S3_ENDPOINT || "AWS S3", "бакет:", S3_BUCKET);
  } else {
    console.warn("⚠️ S3 не настроен (S3_BUCKET, S3_ACCESS_KEY, S3_SECRET_KEY). Файлы хранятся локально.");
  }
} catch (e) {
  console.warn("⚠️ @aws-sdk/client-s3 не установлен. Установите: npm install @aws-sdk/client-s3 @aws-sdk/s3-request-presigner. Файлы хранятся локально.");
}

/* Загружает файл в S3 (или локально в fallback). Возвращает объект с ключом и опциональным presigned URL. */
async function uploadToS3(key, buffer, mimeType) {
  if (!S3_ENABLED || !s3Client) {
    /* Локальный fallback */
    const localPath = path.join(UPLOADS_DIR, key);
    fs.writeFileSync(localPath, buffer);
    return { key, local: true };
  }
  const cmd = new PutObjectCommand({
    Bucket: S3_BUCKET,
    Key: key,
    Body: buffer,
    ContentType: mimeType,
  });
  await s3Client.send(cmd);
  return { key, local: false };
}

/* Потоковая загрузка файла с диска в S3 (без загрузки файла в память целиком —
   критично для файлов в гигабайты). Бросает при ошибке S3: вызывающий код
   откатывается на локальное хранение. */
async function streamUploadToS3(key, filePath, mimeType, size) {
  const cmd = new PutObjectCommand({
    Bucket: S3_BUCKET,
    Key: key,
    Body: fs.createReadStream(filePath),
    ContentType: mimeType,
    ContentLength: size,
  });
  await s3Client.send(cmd);
  return { key, local: false };
}

/* Скачивает файл из S3 (или локально в fallback). Возвращает Buffer. */
async function downloadFromS3(key) {
  if (!S3_ENABLED || !s3Client) {
    const localPath = path.join(UPLOADS_DIR, key);
    return fs.readFileSync(localPath);
  }
  const cmd = new GetObjectCommand({
    Bucket: S3_BUCKET,
    Key: key,
  });
  const response = await s3Client.send(cmd);
  const chunks = [];
  for await (const chunk of response.Body) chunks.push(chunk);
  return Buffer.concat(chunks);
}

/* Удаляет файл из S3 (или локально в fallback). */
async function deleteFromS3(key) {
  if (!S3_ENABLED || !s3Client) {
    try { fs.unlinkSync(path.join(UPLOADS_DIR, key)); } catch { /* уже удалён */ }
    try { fs.unlinkSync(path.join(UPLOADS_DIR, key + ".meta")); } catch { /* уже удалён */ }
    return;
  }
  const cmd = new DeleteObjectCommand({
    Bucket: S3_BUCKET,
    Key: key,
  });
  await s3Client.send(cmd);
  try { fs.unlinkSync(path.join(UPLOADS_DIR, key + ".meta")); } catch { /* мета может отсутствовать */ }
}

/* Генерирует presigned URL для скачивания из S3 (TTL 15 мин). */
async function getS3PresignedUrl(key) {
  if (!S3_ENABLED || !s3Client) return null;
  const { GetObjectCommand } = require("@aws-sdk/client-s3");
  const { getSignedUrl } = require("@aws-sdk/s3-request-presigner");
  const cmd = new GetObjectCommand({
    Bucket: S3_BUCKET,
    Key: key,
  });
  return getSignedUrl(s3Client, cmd, { expiresIn: 900 });
}

/* Публичный URL для CDN (если настроен) или presigned URL. */
async function getFilePublicUrl(key) {
  if (S3_CDN_URL) return `${S3_CDN_URL}/${key}`;
  return getS3PresignedUrl(key);
}

/* Получить из кэша или из БД с сохранением в кэш. */
async function cacheGetOrSet(key, ttlSeconds, fetcher) {
  if (!REDIS_ENABLED || !redis) return await fetcher();
  try {
    const cached = await redis.get(key);
    if (cached) return JSON.parse(cached);
    const value = await fetcher();
    await redis.setex(key, ttlSeconds, JSON.stringify(value));
    return value;
  } catch {
    return await fetcher();
  }
}
async function cacheDel(key) {
  if (!REDIS_ENABLED || !redis) return;
  try { await redis.del(key); } catch { /* игнорируем */ }
}
async function cacheSet(key, value, ttlSeconds) {
  if (!REDIS_ENABLED || !redis) return;
  try { await redis.setex(key, ttlSeconds, JSON.stringify(value)); } catch { /* игнорируем */ }
}

/* Кэширование профиля пользователя (TTL 5 мин). */
async function getCachedUserProfile(userId) {
  return cacheGetOrSet(REDIS_KEYS.userProfile(userId), 300, () => {
    return db.prepare("SELECT * FROM users WHERE id=?").get(userId);
  });
}
/* Кэширование списка чатов пользователя (TTL 1 мин). */
async function getCachedUserChats(userId) {
  return cacheGetOrSet(REDIS_KEYS.userChats(userId), 60, () => {
    return db.prepare("SELECT c.* FROM chats c JOIN chat_members m ON m.chat_id=c.id WHERE m.user_id=? ORDER BY c.created_at DESC").all(userId);
  });
}
/* Инвалидация кэша чатов при изменении. */
function invalidateUserChats(userId) {
  cacheDel(REDIS_KEYS.userChats(userId));
}

const adminCore = require("./admin-core.cjs");
const realtimeAudience = require("./realtime-audience.cjs");
const searchIndex = require("./search-index.cjs");
const snapshotQuery = require("./snapshot-query.cjs");
const { ensureChatOwners } = require("./chat-roles.cjs");
let searchIndexAvailable = false;
/* Убираем закрепы сообщений, которых уже нет (старые удаления/восстановления). */
function cleanupOrphanPinnedMessages() {
  try {
    db.prepare("DELETE FROM pinned_messages WHERE NOT EXISTS (SELECT 1 FROM messages m WHERE m.id=pinned_messages.message_id)").run();
  } catch (e) { console.warn("⚠️ Очистка осиротевших закрепов пропущена:", e.message); }
}

// Инициализация Firebase Admin SDK
// Ключи берутся из переменных окружения (настраиваются в панели Amvera)
// или из локального файла service-account-key.json для разработки
let firebaseCredential = null;
try {
  if (process.env.FIREBASE_SERVICE_ACCOUNT_B64) {
    /* Приоритет №1: полный service-account JSON в base64 (удобно для Amvera/секретов). */
    const sa = JSON.parse(Buffer.from(process.env.FIREBASE_SERVICE_ACCOUNT_B64, "base64").toString("utf8"));
    firebaseCredential = cert(sa);
    console.log('🔥 Firebase Admin SDK инициализирован через FIREBASE_SERVICE_ACCOUNT_B64');
  } else if (process.env.FIREBASE_PROJECT_ID && process.env.FIREBASE_PRIVATE_KEY) {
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
    firebaseCredential = cert(require('./service-account-key.json'));
    console.log('🔥 Firebase Admin SDK инициализирован через service-account-key.json');
  }
} catch (e) {
  console.error('⚠️ Не удалось инициализировать Firebase Admin SDK:', e.message);
  console.error('   Для push-уведомлений задайте FIREBASE_SERVICE_ACCOUNT_B64 или FIREBASE_PROJECT_ID/FIREBASE_CLIENT_EMAIL/FIREBASE_PRIVATE_KEY.');
  firebaseCredential = null;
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
const BACKUP_DIR = path.join(DATA_DIR, "backups");
const SHARD_COUNT = Math.max(1, Number(process.env.SHARD_COUNT) || 1);
{
  const { validateRuntimeConfig } = require("./runtime-guards.cjs");
  const cfg = validateRuntimeConfig({ shardCount: SHARD_COUNT, redisUrl: process.env.REDIS_URL });
  for (const w of cfg.warnings) console.warn("⚠️", w);
  if (cfg.fatalErrors.length) {
    for (const e of cfg.fatalErrors) console.error("❌", e);
    process.exit(1);
  }
}
let shardDbs = new Map();
/** Вложения (фото, видео, голосовые, файлы любого типа и размера) хранятся
 *  отдельными файлами на постоянном томе — это снимает любые ограничения на размер. */
const UPLOADS_DIR = path.join(DATA_DIR, "uploads");
fs.mkdirSync(UPLOADS_DIR, { recursive: true });
const UPLOADS_QUARANTINE_DIR = path.join(DATA_DIR, "uploads-quarantine");
fs.mkdirSync(UPLOADS_QUARANTINE_DIR, { recursive: true });
/* Закрываем доступ к БД, бэкапам, ключам и вложениям для других пользователей ОС. */
try {
  for (const dir of [DATA_DIR, UPLOADS_DIR, UPLOADS_QUARANTINE_DIR, path.join(UPLOADS_DIR, "tmp"), BACKUP_DIR]) {
    try {
      if (!fs.existsSync(dir)) continue;
      fs.chmodSync(dir, 0o700);
      for (const f of fs.readdirSync(dir)) {
        try { const p = path.join(dir, f); if (fs.lstatSync(p).isFile()) fs.chmodSync(p, 0o600); } catch { /* noop */ }
      }
    } catch { /* noop */ }
  }
  for (const f of [path.join(DATA_DIR, "vapid-keys.json"), DB_FILE, DB_FILE + "-wal", DB_FILE + "-shm"]) {
    try { if (fs.existsSync(f)) fs.chmodSync(f, 0o600); } catch { /* noop */ }
  }
} catch { /* noop */ }

/* Антивирусное сканирование вложений.
   Включается переменной AV_SCAN_ENABLED=1.
   Используется clamscan (если установлен в системе). */
const AV_SCAN_ENABLED = process.env.AV_SCAN_ENABLED === "1";
const CLAMSCAN_PATH = process.env.CLAMSCAN_PATH || "clamscan";
const AV_MAX_FILE_MB = Number(process.env.AV_MAX_FILE_MB) || 100; // не сканируем файлы больше 100 МБ

function scanFileForViruses(filePath) {
  return new Promise((resolve) => {
    if (!AV_SCAN_ENABLED) {
      resolve({ clean: true });
      return;
    }
    const fileSizeMB = (fs.statSync(filePath).size || 0) / (1024 * 1024);
    if (fileSizeMB > AV_MAX_FILE_MB) {
      resolve({ clean: true }); // слишком большой файл для сканирования
      return;
    }
    execFile(CLAMSCAN_PATH, ["--no-summary", filePath], { timeout: 60000 }, (error, stdout, stderr) => {
      if (!error) {
        resolve({ clean: true });
      } else if (error.code === 1) {
        /* clamscan код возврата 1 = вирус найден */
        const threat = String(stdout || "").split("\n").find((l) => l.includes("FOUND")) || "угроза обнаружена";
        resolve({ clean: false, threat });
      } else {
        /* Таймаут, отсутствие бинаря и ошибки сканера — fail-closed: файл не принимаем. */
        const threat = error.killed || error.signal
          ? "проверка антивирусом превысила лимит времени"
          : (error.code === 127 || error.code === "ENOENT")
            ? "антивирусный сканер недоступен"
            : "ошибка антивирусной проверки";
        console.warn(`⚠️ ${threat}: ${String(stderr || error.message || "").slice(0, 200)}`);
        resolve({ clean: false, threat });
      }
    });
  });
}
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
    fs.writeFileSync(VAPID_KEYS_FILE, JSON.stringify(keys, null, 2), { mode: 0o600 });
    console.log(`🔑 VAPID ключи сгенерированы и сохранены в ${VAPID_KEYS_FILE}`);
  }
}

// Настраиваем web-push
webPush.setVapidDetails(
  "mailto:admin@maxandra.local",
  vapidPublicKey,
  vapidPrivateKey
);

/* ================= SMTP ================= */
const mailTransport = process.env.MAIL_HOST
  ? createTransport({
      host: process.env.MAIL_HOST,
      port: Number(process.env.MAIL_PORT) || 587,
      secure: Number(process.env.MAIL_PORT) === 465,
      auth: {
        user: process.env.MAIL_USER,
        pass: process.env.MAIL_PASS
      },
      connectionTimeout: 15000,
      socketTimeout: 20000,
      greetingTimeout: 15000
    })
  : null;

if (!mailTransport) {
  console.warn("⚠️ SMTP не настроен — письма о подтверждении и сбросе пароля не будут отправляться. Укажите MAIL_HOST/MAIL_PORT/MAIL_USER/MAIL_PASS в окружении.");
}

/* ================= БАЗА ================= */
let db;
let dbRecoveryInProgress = false;
const isDbCorruptError = (e) => /malformed|corrupt|not a database|integrity|file is encrypted|wrong format/i.test(String((e && e.message) || e || ""));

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
        if (isDbCorruptError(e)) {
          console.error(`⚠️ База данных повреждена, запускаем восстановление...`);
          try { db && db.close(); } catch { /* noop */ }
          db = null;
          forceRecoverDatabase();
        } else {
          throw e;
        }
      }
    } catch (e) {
      if (isDbCorruptError(e)) {
        console.error(`⚠️ Не удалось открыть БД (ошибка: ${e.message})`);
        console.error(`⚠️ Запускаем восстановление...`);
        try { db && db.close(); } catch { /* noop */ }
        db = null;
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
/* Права на файл БД: в ней хеши паролей и токены сессий — только владелец (600). */
for (const suffix of ["", "-wal", "-shm"]) {
  try { if (fs.existsSync(DB_FILE + suffix)) fs.chmodSync(DB_FILE + suffix, 0o600); } catch { /* не критично */ }
}
/* Unicode-регистронезависимый поиск (SQLite LOWER не сворачивает кириллицу). */
try { db.function("ulower", { deterministic: true }, (s) => String(s ?? "").toLowerCase()); } catch { /* noop */ }
/* Кеш prepared statements: подготовка стейтмента на каждый вызов (auth, notify,
   delivered) блокирует event loop. Стейтменты привязаны к соединению db —
   при переоткрытии БД (recovery) кеш сбрасывается по ссылке на соединение. */
const stmtCache = new Map();
let stmtCacheDb = null;
function prep(sql) {
  if (stmtCacheDb !== db) {
    stmtCache.clear();
    stmtCacheDb = db;
  }
  let stmt = stmtCache.get(sql);
  if (!stmt) {
    stmt = db.prepare(sql);
    stmtCache.set(sql, stmt);
  }
  return stmt;
}
db.exec(`
  CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY, name TEXT NOT NULL, username TEXT NOT NULL UNIQUE,
    pass_hash TEXT NOT NULL, salt TEXT NOT NULL, avatar TEXT, status TEXT DEFAULT '', created_at INTEGER NOT NULL, last_seen INTEGER DEFAULT 0,
    terms_accepted INTEGER DEFAULT 0, privacy_accepted INTEGER DEFAULT 0, legal_version TEXT DEFAULT '', legal_accepted_at INTEGER DEFAULT 0,
    is_admin INTEGER DEFAULT 0, is_bot INTEGER DEFAULT 0,
    phone TEXT, phone_verified INTEGER DEFAULT 0, video_avatar TEXT, birth_date TEXT, birth_date_display TEXT DEFAULT 'full',
    profile_stories_audience TEXT DEFAULT 'all', profile_saved_stories INTEGER DEFAULT 1);
  CREATE INDEX IF NOT EXISTS idx_users_phone ON users(phone);
  CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY, user_id TEXT NOT NULL, created_at INTEGER NOT NULL, ua TEXT, device_id TEXT, platform TEXT);
  CREATE TABLE IF NOT EXISTS ws_tokens(token TEXT PRIMARY KEY, user_id TEXT NOT NULL, expires_at INTEGER NOT NULL, sid TEXT);
  /* Одноразовые коды автовхода по ссылке из письма (deep link в приложение / fallback в браузер). */
  CREATE TABLE IF NOT EXISTS auto_login_tokens(code_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, expires_at INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS chats(id TEXT PRIMARY KEY, type TEXT NOT NULL CHECK(type IN ('direct','group','channel')),
    title TEXT, avatar TEXT, description TEXT DEFAULT '', privacy TEXT DEFAULT 'public', invite_link TEXT,
    created_by TEXT, created_at INTEGER NOT NULL, auto_delete_timer INTEGER DEFAULT 0, video_avatar TEXT, wallpaper TEXT);
  CREATE TABLE IF NOT EXISTS chat_members(chat_id TEXT NOT NULL, user_id TEXT NOT NULL, role TEXT DEFAULT 'member',
    tag TEXT DEFAULT '', joined_at INTEGER NOT NULL, PRIMARY KEY(chat_id, user_id));
  /* Мьют (muted_until=0 — навсегда) и бан подписчиков/участников канала/группы. */
  CREATE TABLE IF NOT EXISTS chat_mutes(chat_id TEXT NOT NULL, user_id TEXT NOT NULL, muted_until INTEGER DEFAULT 0,
    muted_by TEXT, muted_at INTEGER NOT NULL, PRIMARY KEY(chat_id, user_id));
  CREATE TABLE IF NOT EXISTS chat_bans(chat_id TEXT NOT NULL, user_id TEXT NOT NULL, banned_by TEXT,
    banned_at INTEGER NOT NULL, reason TEXT DEFAULT '', PRIMARY KEY(chat_id, user_id));
  CREATE TABLE IF NOT EXISTS chat_lives(id TEXT PRIMARY KEY, chat_id TEXT NOT NULL, host_id TEXT NOT NULL,
    title TEXT DEFAULT '', status TEXT DEFAULT 'live', started_at INTEGER NOT NULL, ended_at INTEGER DEFAULT 0, peak_viewers INTEGER DEFAULT 0);
  CREATE INDEX IF NOT EXISTS idx_chat_lives_chat ON chat_lives(chat_id, status, started_at);
  CREATE TABLE IF NOT EXISTS live_comments(id TEXT PRIMARY KEY, live_id TEXT NOT NULL, user_id TEXT NOT NULL,
    text TEXT NOT NULL, created_at INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS idx_live_comments_live ON live_comments(live_id, created_at);
  CREATE TABLE IF NOT EXISTS messages(id TEXT PRIMARY KEY, chat_id TEXT NOT NULL, sender_id TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'text', text TEXT, file_name TEXT, file_mime TEXT, file_data TEXT, file_ref TEXT, created_at INTEGER NOT NULL,
    reply_to TEXT, edited INTEGER DEFAULT 0, forwarded_from TEXT, extra TEXT, scheduled_ts INTEGER, thread_post_id TEXT);
  CREATE TABLE IF NOT EXISTS message_reads(message_id TEXT NOT NULL, user_id TEXT NOT NULL, read_at INTEGER NOT NULL, PRIMARY KEY(message_id, user_id));
  CREATE TABLE IF NOT EXISTS message_hides(message_id TEXT NOT NULL, user_id TEXT NOT NULL, hidden_at INTEGER NOT NULL, PRIMARY KEY(message_id, user_id));
  CREATE TABLE IF NOT EXISTS message_deliveries(message_id TEXT NOT NULL, user_id TEXT NOT NULL, delivered_at INTEGER NOT NULL, PRIMARY KEY(message_id, user_id));
  CREATE TABLE IF NOT EXISTS reactions(message_id TEXT NOT NULL, user_id TEXT NOT NULL, emoji TEXT NOT NULL, created_at INTEGER NOT NULL, PRIMARY KEY(message_id, user_id));
  CREATE TABLE IF NOT EXISTS settings(user_id TEXT PRIMARY KEY, theme TEXT DEFAULT 'midnight', sound INTEGER DEFAULT 1,
    notifications INTEGER DEFAULT 1, glass INTEGER DEFAULT 1, calls_seen INTEGER DEFAULT 0, prefs TEXT DEFAULT '{}');
  CREATE TABLE IF NOT EXISTS pinned_chats(user_id TEXT NOT NULL, chat_id TEXT NOT NULL, pinned_at INTEGER NOT NULL, PRIMARY KEY(user_id, chat_id));
  CREATE TABLE IF NOT EXISTS deleted_chats(user_id TEXT NOT NULL, chat_id TEXT NOT NULL, deleted_at INTEGER NOT NULL, PRIMARY KEY(user_id, chat_id));
  CREATE TABLE IF NOT EXISTS drafts(user_id TEXT NOT NULL, chat_id TEXT NOT NULL, text TEXT, updated_at INTEGER NOT NULL, PRIMARY KEY(user_id, chat_id));
  CREATE TABLE IF NOT EXISTS poll_votes(message_id TEXT NOT NULL, user_id TEXT NOT NULL, option_id TEXT NOT NULL, created_at INTEGER NOT NULL, PRIMARY KEY(message_id, user_id, option_id));
  CREATE TABLE IF NOT EXISTS pinned_messages(id TEXT PRIMARY KEY, chat_id TEXT NOT NULL, message_id TEXT NOT NULL, pinned_by TEXT, pinned_at INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS archived_chats(user_id TEXT NOT NULL, chat_id TEXT NOT NULL, archived_at INTEGER NOT NULL, PRIMARY KEY(user_id, chat_id));
  CREATE TABLE IF NOT EXISTS muted_chats(user_id TEXT NOT NULL, chat_id TEXT NOT NULL, PRIMARY KEY(user_id, chat_id));
  CREATE TABLE IF NOT EXISTS friends(user_id TEXT NOT NULL, friend_id TEXT NOT NULL, created_at INTEGER NOT NULL, PRIMARY KEY(user_id, friend_id));
  CREATE TABLE IF NOT EXISTS stories(id TEXT PRIMARY KEY, user_id TEXT NOT NULL, data TEXT NOT NULL, caption TEXT,
    created_at INTEGER NOT NULL, duration_h INTEGER DEFAULT 24, privacy TEXT DEFAULT 'all', saved INTEGER DEFAULT 0,
    chat_id TEXT);
  CREATE TABLE IF NOT EXISTS story_views(story_id TEXT NOT NULL, user_id TEXT NOT NULL, viewed_at INTEGER NOT NULL, PRIMARY KEY(story_id, user_id));
  CREATE TABLE IF NOT EXISTS story_likes(story_id TEXT NOT NULL, user_id TEXT NOT NULL, liked_at INTEGER NOT NULL, PRIMARY KEY(story_id, user_id));
  CREATE TABLE IF NOT EXISTS user_music(id TEXT PRIMARY KEY, user_id TEXT NOT NULL, file_ref TEXT NOT NULL,
    title TEXT NOT NULL, artist TEXT DEFAULT '', pinned INTEGER DEFAULT 0, created_at INTEGER NOT NULL, position INTEGER DEFAULT 0);
  CREATE INDEX IF NOT EXISTS idx_user_music_user ON user_music(user_id, created_at);
  CREATE TABLE IF NOT EXISTS files(id TEXT PRIMARY KEY, name TEXT, mime TEXT, size INTEGER DEFAULT 0,
    created_at INTEGER NOT NULL, owner_id TEXT);
  CREATE TABLE IF NOT EXISTS daily_stats(
    date TEXT PRIMARY KEY, -- YYYY-MM-DD
    dau INTEGER DEFAULT 0, -- Daily Active Users
    mau INTEGER DEFAULT 0, -- Monthly Active Users (last 30 days)
    new_users INTEGER DEFAULT 0,
    messages_sent INTEGER DEFAULT 0,
    active_chats INTEGER DEFAULT 0,
    sessions INTEGER DEFAULT 0,
    retention_d1 REAL DEFAULT 0, -- Day 1 retention
    retention_d7 REAL DEFAULT 0  -- Day 7 retention
  );
  CREATE TABLE IF NOT EXISTS user_activity_daily(
    user_id TEXT NOT NULL,
    date TEXT NOT NULL,
    messages_count INTEGER DEFAULT 0,
    last_activity INTEGER NOT NULL,
    PRIMARY KEY(user_id, date)
  );
  CREATE INDEX IF NOT EXISTS idx_user_activity_date ON user_activity_daily(date);
  CREATE INDEX IF NOT EXISTS idx_user_activity_user_date ON user_activity_daily(user_id, date);
  /* ---------- ПАПКИ ЧАТОВ ---------- */
  CREATE TABLE IF NOT EXISTS chat_folders(id TEXT PRIMARY KEY, user_id TEXT NOT NULL, title TEXT NOT NULL,
    emoji TEXT DEFAULT '📁', created_at INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS chat_folder_chats(folder_id TEXT NOT NULL, chat_id TEXT NOT NULL,
    added_at INTEGER NOT NULL, PRIMARY KEY(folder_id, chat_id));
  CREATE INDEX IF NOT EXISTS idx_chat_folders_user ON chat_folders(user_id);
  CREATE INDEX IF NOT EXISTS idx_chat_folder_chats_folder ON chat_folder_chats(folder_id);
  /* ---------- ПРЕВЬЮ ССЫЛОК ---------- */
  CREATE TABLE IF NOT EXISTS link_previews(url TEXT PRIMARY KEY, title TEXT, description TEXT, image_url TEXT,
    site_name TEXT, fetched_at INTEGER NOT NULL, video INTEGER DEFAULT 0);
  CREATE TABLE IF NOT EXISTS link_preview_images(hash TEXT PRIMARY KEY, content_type TEXT NOT NULL, data BLOB NOT NULL, fetched_at INTEGER NOT NULL);
  /* ---------- ЗАБЛОКИРОВАННЫЕ ПОЛЬЗОВАТЕЛИ ---------- */
  CREATE TABLE IF NOT EXISTS blocked_users(user_id TEXT NOT NULL, blocked_user_id TEXT NOT NULL,
    blocked_at INTEGER NOT NULL, PRIMARY KEY(user_id, blocked_user_id));
  CREATE INDEX IF NOT EXISTS idx_blocked_users_user ON blocked_users(user_id);
  /* ---------- КОНТАКТНЫЕ ИМЕНА (синхронизируются между устройствами владельца) ---------- */
  CREATE TABLE IF NOT EXISTS contact_names(owner_id TEXT NOT NULL, target_user_id TEXT NOT NULL, name TEXT NOT NULL,
    updated_at INTEGER NOT NULL, PRIMARY KEY(owner_id, target_user_id));
  CREATE TABLE IF NOT EXISTS phone_contacts(owner_id TEXT NOT NULL, phone TEXT NOT NULL, name TEXT NOT NULL,
    updated_at INTEGER NOT NULL, PRIMARY KEY(owner_id, phone));
  CREATE INDEX IF NOT EXISTS idx_phone_contacts_owner ON phone_contacts(owner_id);
  CREATE TABLE IF NOT EXISTS admin_audit(
    id TEXT PRIMARY KEY,
    admin_id TEXT NOT NULL,
    action TEXT NOT NULL, -- e.g., 'ban_user', 'unban_user', 'make_admin', 'remove_admin', 'broadcast', 'delete_chat', 'delete_message', 'modify_settings'
    target_type TEXT, -- 'user', 'chat', 'channel', 'group', 'message', 'settings', 'system'
    target_id TEXT, -- ID of the target entity
    details TEXT, -- JSON с деталями действия
    ip TEXT, -- IP адрес админа
    user_agent TEXT, -- User-Agent
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_admin_audit_admin ON admin_audit(admin_id, created_at);
  CREATE INDEX IF NOT EXISTS idx_admin_audit_target ON admin_audit(target_type, target_id);
  CREATE INDEX IF NOT EXISTS idx_admin_audit_action ON admin_audit(action);
  CREATE INDEX IF NOT EXISTS idx_messages_chat ON messages(chat_id, created_at);
  CREATE INDEX IF NOT EXISTS idx_members_user ON chat_members(user_id);
  CREATE INDEX IF NOT EXISTS idx_message_reads_message ON message_reads(message_id);
  CREATE INDEX IF NOT EXISTS idx_message_deliveries_message ON message_deliveries(message_id);
  CREATE INDEX IF NOT EXISTS idx_drafts_user_chat ON drafts(user_id, chat_id);
  CREATE INDEX IF NOT EXISTS idx_chat_members_chat ON chat_members(chat_id);
  CREATE INDEX IF NOT EXISTS idx_messages_sender ON messages(sender_id);
  CREATE INDEX IF NOT EXISTS idx_stories_user ON stories(user_id, created_at);
  CREATE INDEX IF NOT EXISTS idx_friends_friend ON friends(friend_id, user_id);
  CREATE INDEX IF NOT EXISTS idx_pinned_chat ON pinned_messages(chat_id, pinned_at);
  CREATE INDEX IF NOT EXISTS idx_pinned_msg ON pinned_messages(message_id);
  CREATE INDEX IF NOT EXISTS idx_messages_reply ON messages(reply_to, created_at);
  CREATE INDEX IF NOT EXISTS idx_chats_type_privacy ON chats(type, privacy, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_chats_invite_lower ON chats(LOWER(invite_link));
`);

/* Заполняем user_activity_daily существующими данными (однократно при первом запуске).
   Позволяет computeDailyStats работать корректно даже для уже существующих сообщений. */
try {
  db.exec(`
    INSERT OR IGNORE INTO user_activity_daily(user_id, date, messages_count, last_activity)
    SELECT sender_id, date(created_at/1000, 'unixepoch'), COUNT(*), MAX(created_at)
    FROM messages GROUP BY sender_id, date(created_at/1000, 'unixepoch');
  `);
} catch { /* игнорируем, если таблица уже заполнена или пуста */ }

for (const sql of [
  "ALTER TABLE messages ADD COLUMN reply_to TEXT",
  "ALTER TABLE messages ADD COLUMN edited INTEGER DEFAULT 0",
  "ALTER TABLE messages ADD COLUMN forwarded_from TEXT",
  "ALTER TABLE messages ADD COLUMN extra TEXT",
  "ALTER TABLE settings ADD COLUMN prefs TEXT DEFAULT '{}'",
  "ALTER TABLE users ADD COLUMN last_seen INTEGER DEFAULT 0",
    "ALTER TABLE users ADD COLUMN video_avatar TEXT",
    "ALTER TABLE users ADD COLUMN birth_date TEXT",
    "ALTER TABLE users ADD COLUMN birth_date_display TEXT DEFAULT 'full'",
    "ALTER TABLE users ADD COLUMN profile_stories_audience TEXT DEFAULT 'all'",
    "ALTER TABLE users ADD COLUMN profile_saved_stories INTEGER DEFAULT 1",
    "ALTER TABLE user_music ADD COLUMN position INTEGER DEFAULT 0",
    "ALTER TABLE chats ADD COLUMN video_avatar TEXT",
    "ALTER TABLE chats ADD COLUMN wallpaper TEXT",
  "ALTER TABLE stories ADD COLUMN saved INTEGER DEFAULT 0",
  "ALTER TABLE chats ADD COLUMN avatar TEXT",
  "ALTER TABLE chats ADD COLUMN description TEXT DEFAULT ''",
  "ALTER TABLE chats ADD COLUMN privacy TEXT DEFAULT 'public'",
  "ALTER TABLE chats ADD COLUMN invite_link TEXT",
  "ALTER TABLE chats ADD COLUMN auto_delete_timer INTEGER DEFAULT 0",
  "ALTER TABLE sessions ADD COLUMN id TEXT",
  "ALTER TABLE sessions ADD COLUMN ua TEXT DEFAULT ''",
  "ALTER TABLE sessions ADD COLUMN device_id TEXT",
  "ALTER TABLE sessions ADD COLUMN platform TEXT",
  "ALTER TABLE ws_tokens ADD COLUMN sid TEXT",
  "ALTER TABLE messages ADD COLUMN file_ref TEXT",
  "ALTER TABLE users ADD COLUMN push_enabled INTEGER DEFAULT 1",
  "ALTER TABLE users ADD COLUMN email TEXT",
  "ALTER TABLE users ADD COLUMN email_verified INTEGER DEFAULT 0",
  "ALTER TABLE users ADD COLUMN verification_token TEXT",
  "ALTER TABLE users ADD COLUMN verification_expires INTEGER",
  "ALTER TABLE users ADD COLUMN reset_token TEXT",
  "ALTER TABLE users ADD COLUMN reset_expires INTEGER",
  "ALTER TABLE users ADD COLUMN failed_logins INTEGER DEFAULT 0",
  "ALTER TABLE users ADD COLUMN locked_until INTEGER DEFAULT 0",
  "ALTER TABLE users ADD COLUMN totp_secret TEXT",
  "ALTER TABLE users ADD COLUMN totp_enabled INTEGER DEFAULT 0",
  "ALTER TABLE users ADD COLUMN totp_last_counter INTEGER DEFAULT 0",
  "ALTER TABLE users ADD COLUMN terms_accepted INTEGER DEFAULT 0",
  "ALTER TABLE users ADD COLUMN privacy_accepted INTEGER DEFAULT 0",
  "ALTER TABLE users ADD COLUMN legal_version TEXT DEFAULT ''",
  "ALTER TABLE users ADD COLUMN legal_accepted_at INTEGER DEFAULT 0",
  "ALTER TABLE users ADD COLUMN is_admin INTEGER DEFAULT 0",
  "ALTER TABLE users ADD COLUMN is_bot INTEGER DEFAULT 0",
  "ALTER TABLE users ADD COLUMN banned_until INTEGER DEFAULT 0",
  "ALTER TABLE users ADD COLUMN updated_at INTEGER DEFAULT 0",
  "ALTER TABLE chats ADD COLUMN updated_at INTEGER DEFAULT 0",
  "ALTER TABLE settings ADD COLUMN updated_at INTEGER DEFAULT 0",
  "ALTER TABLE muted_chats ADD COLUMN updated_at INTEGER DEFAULT 0",
  "ALTER TABLE friends ADD COLUMN updated_at INTEGER DEFAULT 0",
  "ALTER TABLE messages ADD COLUMN send_at INTEGER",
  "ALTER TABLE messages ADD COLUMN ttl INTEGER DEFAULT 0",
  "ALTER TABLE messages ADD COLUMN updated_at INTEGER DEFAULT 0",
  "ALTER TABLE messages ADD COLUMN scheduled_ts INTEGER",
  "ALTER TABLE link_previews ADD COLUMN video INTEGER DEFAULT 0",
  "ALTER TABLE messages ADD COLUMN thread_post_id TEXT",
  "ALTER TABLE chat_members ADD COLUMN tag TEXT DEFAULT ''",
  "ALTER TABLE stories ADD COLUMN chat_id TEXT",
  "ALTER TABLE push_subscriptions ADD COLUMN sid TEXT",
]) {
  try { db.exec(sql); } catch { /* колонка уже есть */ }
}
migratePollVotesMulti(db);
ensureProfileExtrasSchema(db);
/* Старые/восстановленные строки настроек без sound/notifications должны
   вести себя как включённые по умолчанию, а не как выключенные (NULL → 0 в JS). */
try {
  db.exec("UPDATE settings SET sound=1 WHERE sound IS NULL");
  db.exec("UPDATE settings SET notifications=1 WHERE notifications IS NULL");
} catch { /* noop */ }
/* Нормализация уже сохранённых телефонов: 8XXXXXXXXXX / 7XXXXXXXXXX → +7XXXXXXXXXX.
   Конфликтующие дубли не трогаем (их можно разобрать вручную), остальные чиним. */
try {
  const phoneRows = db.prepare("SELECT id, phone FROM users WHERE phone IS NOT NULL AND phone<>''").all();
  const groups = new Map();
  for (const r of phoneRows) {
    const canonical = normalizePhone(r.phone);
    if (!canonical) continue;
    const list = groups.get(canonical) || [];
    list.push({ id: r.id, phone: r.phone });
    groups.set(canonical, list);
  }
  for (const [canonical, list] of groups) {
    /* Конфликтующие дубли (несколько аккаунтов на один номер) не трогаем целиком:
       иначе первый стал бы каноническим, а второй остался бы дублем-сиротой. */
    if (list.length > 1) continue;
    const row = list[0];
    if (canonical !== row.phone) db.prepare("UPDATE users SET phone=? WHERE id=?").run(canonical, row.id);
  }
} catch (e) { console.warn("Phone normalization migration skipped:", e.message); }
/* Телефонная книга на сервере: старые ключи (10 цифр / 8…) → канонический E.164,
   без конфликтов первичного ключа; при дублях остаётся более свежая запись. */
try {
  const pcRows = db.prepare("SELECT owner_id, phone, name, updated_at FROM phone_contacts").all();
  for (const r of pcRows) {
    const canonical = normalizePhoneKey(r.phone);
    if (!canonical || canonical === r.phone) continue;
    const existing = db.prepare("SELECT * FROM phone_contacts WHERE owner_id=? AND phone=?").get(r.owner_id, canonical);
    if (!existing) {
      db.prepare("UPDATE phone_contacts SET phone=? WHERE owner_id=? AND phone=?").run(canonical, r.owner_id, r.phone);
    } else if (Number(r.updated_at || 0) >= Number(existing.updated_at || 0)) {
      db.prepare("DELETE FROM phone_contacts WHERE owner_id=? AND phone=?").run(r.owner_id, canonical);
      db.prepare("UPDATE phone_contacts SET phone=?, name=?, updated_at=? WHERE owner_id=? AND phone=?")
        .run(canonical, r.name, r.updated_at, r.owner_id, r.phone);
    } else {
      db.prepare("DELETE FROM phone_contacts WHERE owner_id=? AND phone=?").run(r.owner_id, r.phone);
    }
  }
} catch (e) { console.warn("Phone contacts normalization migration skipped:", e.message); }
/* Старые сессии без id нельзя было отозвать через DELETE /api/session/:id. */
try { db.exec("UPDATE sessions SET id = lower(hex(randomblob(16))) WHERE id IS NULL OR id=''"); } catch { /* noop */ }

/* Индексы по колонкам, которые добавляются ALTER-миграциями выше
   (device_id у sessions, file_ref у messages): на ПОЛУсозданной БД от
   упавшего первого запуска CREATE TABLE IF NOT EXISTS колонки не добавляет,
   поэтому создавать эти индексы можно только после миграций — иначе
   свежий/полусозданный деплой падает на старте (no such column). */
try {
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id, device_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_messages_file_ref ON messages(file_ref) WHERE file_ref IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_messages_scheduled ON messages(scheduled_ts) WHERE scheduled_ts IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_messages_thread ON messages(thread_post_id, created_at) WHERE thread_post_id IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_stories_chat ON stories(chat_id, created_at) WHERE chat_id IS NOT NULL;
  `);
} catch (e) { console.warn("⚠️ Отложенные индексы не созданы:", e.message); }

/* Бэкфилл scheduled_ts из extra.scheduledAt для уже существующих сообщений:
   иначе планировщик (запрос по колонке) не увидит старые отложенные.
   CASE с json_valid защищает от падения на невалидном JSON в extra. */
try {
  db.exec("UPDATE messages SET scheduled_ts=CAST(json_extract(CASE WHEN json_valid(extra) THEN extra ELSE '{}' END,'$.scheduledAt') AS INTEGER) WHERE scheduled_ts IS NULL AND extra LIKE '%scheduledAt%'");
} catch (e) { console.warn("⚠️ Бэкфилл scheduled_ts не выполнен:", e.message); }
searchIndexAvailable = searchIndex.ensureSearchIndex(db);
cleanupOrphanPinnedMessages();
ensureChatOwners(db);

/* Триггеры для отслеживания времени последнего изменения (нужны для инкрементальной синхронизации). */
/* Триггеры updated_at: в AFTER UPDATE SQLite отдаёт в NEW.updated_at старое
   значение (обычно 0), поэтому COALESCE(NEW.updated_at, now()) всегда давал 0
   и инкрементальный снапшот не видел изменений. Теперь всегда ставим now().
   DROP перед CREATE — чтобы исправить триггеры и на существующих БД. */
function installUpdateTriggers(targetDb) {
targetDb.exec(`
  DROP TRIGGER IF EXISTS trg_users_updated_at;
  DROP TRIGGER IF EXISTS trg_chats_updated_at;
  DROP TRIGGER IF EXISTS trg_settings_updated_at;
  DROP TRIGGER IF EXISTS trg_messages_updated_at;
  DROP TRIGGER IF EXISTS trg_chat_members_updated_at;
  CREATE TRIGGER trg_users_updated_at AFTER UPDATE ON users BEGIN
    UPDATE users SET updated_at = CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER) WHERE id = NEW.id;
  END;
  CREATE TRIGGER trg_chats_updated_at AFTER UPDATE ON chats BEGIN
    UPDATE chats SET updated_at = CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER) WHERE id = NEW.id;
  END;
  CREATE TRIGGER trg_settings_updated_at AFTER UPDATE ON settings BEGIN
    UPDATE settings SET updated_at = CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER) WHERE user_id = NEW.user_id;
  END;
  CREATE TRIGGER trg_messages_updated_at AFTER UPDATE ON messages BEGIN
    UPDATE messages SET updated_at = CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER) WHERE id = NEW.id;
  END;
  CREATE TRIGGER trg_chat_members_updated_at AFTER INSERT ON chat_members BEGIN
    UPDATE chat_members SET joined_at = COALESCE(NEW.joined_at, CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)) WHERE chat_id = NEW.chat_id AND user_id = NEW.user_id;
  END;
  CREATE TRIGGER IF NOT EXISTS trg_users_insert_updated_at AFTER INSERT ON users BEGIN
    UPDATE users SET updated_at = CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER) WHERE id = NEW.id AND COALESCE(updated_at,0) = 0;
  END;
  CREATE TRIGGER IF NOT EXISTS trg_chats_insert_updated_at AFTER INSERT ON chats BEGIN
    UPDATE chats SET updated_at = CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER) WHERE id = NEW.id AND COALESCE(updated_at,0) = 0;
  END;
  CREATE TRIGGER IF NOT EXISTS trg_settings_insert_updated_at AFTER INSERT ON settings BEGIN
    UPDATE settings SET updated_at = CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER) WHERE user_id = NEW.user_id AND COALESCE(updated_at,0) = 0;
  END;
  CREATE TRIGGER IF NOT EXISTS trg_messages_insert_updated_at AFTER INSERT ON messages BEGIN
    UPDATE messages SET updated_at = CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER) WHERE id = NEW.id AND COALESCE(updated_at,0) = 0;
  END;
  CREATE TRIGGER IF NOT EXISTS trg_friends_insert_updated_at AFTER INSERT ON friends BEGIN
    UPDATE friends SET updated_at = CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER) WHERE user_id = NEW.user_id AND friend_id = NEW.friend_id AND COALESCE(updated_at,0) = 0;
  END;
  CREATE TRIGGER IF NOT EXISTS trg_friends_update_updated_at AFTER UPDATE ON friends BEGIN
    UPDATE friends SET updated_at = CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER) WHERE user_id = NEW.user_id AND friend_id = NEW.friend_id;
  END;
  CREATE TRIGGER IF NOT EXISTS trg_muted_insert_updated_at AFTER INSERT ON muted_chats BEGIN
    UPDATE muted_chats SET updated_at = CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER) WHERE user_id = NEW.user_id AND chat_id = NEW.chat_id AND COALESCE(updated_at,0) = 0;
  END;
`);
}
installUpdateTriggers(db);

/* ================= ADMIN SECURITY / SUPPORT SCHEMA ================= */
db.exec(`
  CREATE TABLE IF NOT EXISTS security_events(
    id TEXT PRIMARY KEY,
    type TEXT NOT NULL,
    severity TEXT NOT NULL DEFAULT 'medium',
    user_id TEXT,
    chat_id TEXT,
    message_id TEXT,
    details TEXT,
    status TEXT NOT NULL DEFAULT 'open',
    created_at INTEGER NOT NULL,
    resolved_at INTEGER DEFAULT 0,
    resolved_by TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_security_events_status ON security_events(status, created_at);
  CREATE INDEX IF NOT EXISTS idx_security_events_user ON security_events(user_id, created_at);
  CREATE INDEX IF NOT EXISTS idx_security_events_type ON security_events(type, created_at);

  CREATE TABLE IF NOT EXISTS spam_reports(
    id TEXT PRIMARY KEY,
    reporter_id TEXT NOT NULL,
    target_type TEXT NOT NULL,
    target_id TEXT NOT NULL,
    chat_id TEXT,
    message_id TEXT,
    reason TEXT NOT NULL,
    details TEXT,
    status TEXT NOT NULL DEFAULT 'open',
    created_at INTEGER NOT NULL,
    resolved_at INTEGER DEFAULT 0,
    resolved_by TEXT,
    resolution TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_spam_reports_status ON spam_reports(status, created_at);
  CREATE INDEX IF NOT EXISTS idx_spam_reports_target ON spam_reports(target_type, target_id);

  CREATE TABLE IF NOT EXISTS chat_flags(
    chat_id TEXT PRIMARY KEY,
    frozen INTEGER DEFAULT 0,
    reason TEXT,
    updated_at INTEGER NOT NULL,
    updated_by TEXT
  );

  CREATE TABLE IF NOT EXISTS support_tickets(
    chat_id TEXT PRIMARY KEY,
    user_id TEXT,
    status TEXT NOT NULL DEFAULT 'new',
    priority TEXT NOT NULL DEFAULT 'normal',
    assigned_to TEXT,
    subject TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    last_message_at INTEGER DEFAULT 0
  );
  CREATE INDEX IF NOT EXISTS idx_support_tickets_status ON support_tickets(status, last_message_at);
  CREATE TABLE IF NOT EXISTS admin_settings(
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
`);

/* ================= NOTIFICATIONS SCHEMA ================= */
db.exec(`
  CREATE TABLE IF NOT EXISTS notifications(
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    type TEXT NOT NULL,
    title TEXT NOT NULL,
    body TEXT,
    payload TEXT,
    read INTEGER DEFAULT 0,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, created_at);
  CREATE INDEX IF NOT EXISTS idx_notifications_unread ON notifications(user_id, read, created_at);
`);

/* Значения по умолчанию для порогов анти-спама */
try {
  const insertSetting = db.prepare("INSERT OR IGNORE INTO admin_settings(key,value) VALUES(?,?)");
  for (const [key, value] of Object.entries(adminCore.DEFAULT_ADMIN_SETTINGS)) {
    insertSetting.run(key, JSON.stringify(value));
  }
} catch (e) {
  console.error("Failed to seed admin settings:", e.message);
}

/* ================= ADMIN SETUP ================= */
/* Число итераций PBKDF2 объявляем ЗДЕСЬ (до ensureAdminUser): константа объявленная
   ниже по модулю попадает в TDZ и роняла создание админа при старте. */
const PBKDF2_ITER = 600000;

/** Создаёт админ-пользователя из переменных окружения при старте сервера */
function ensureAdminUser() {
  const adminUsername = process.env.ADMIN_USERNAME;
  const adminPassword = process.env.ADMIN_PASSWORD;
  const adminEmail = process.env.ADMIN_EMAIL || "";

  if (!adminUsername || !adminPassword) {
    return; // Нет переменных окружения — не создаём админа
  }

  try {
    const existing = db.prepare("SELECT id, is_admin FROM users WHERE username=?").get(adminUsername.toLowerCase());
    const nowTs = now();
    const salt = crypto.randomBytes(16).toString("hex");
    const passHash = hashPasswordSyncForBoot(adminPassword, salt);
    const legalVersion = "1.0.0";

    if (existing) {
      // Обновляем существующего: гарантируем is_admin=1 и пароль
      db.prepare(`UPDATE users SET pass_hash=?, salt=?, is_admin=1, terms_accepted=1, privacy_accepted=1, legal_version=?, legal_accepted_at=?
        WHERE username=?`)
        .run(passHash, salt, legalVersion, nowTs, adminUsername.toLowerCase());
      console.log(`👑 Admin user updated: ${adminUsername}`);
    } else {
      // Создаём нового админа
      const id = crypto.randomUUID();
      db.prepare(`INSERT INTO users(id,name,username,pass_hash,salt,avatar,status,created_at,last_seen,email,email_verified,terms_accepted,privacy_accepted,legal_version,legal_accepted_at,is_admin)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
        .run(id, "Administrator", adminUsername.toLowerCase(), passHash, salt, null, "", nowTs, nowTs,
          adminEmail.toLowerCase(), 1, 1, 1, legalVersion, nowTs, 1);
      db.prepare("INSERT OR IGNORE INTO settings(user_id) VALUES(?)").run(id);
      console.log(`👑 Admin user created: ${adminUsername}`);
    }
  } catch (e) {
    console.error(`❌ Failed to ensure admin user:`, e.message);
  }
}

/* Человекочитаемое имя устройства: приоритет — явная платформа клиента
   (присылается при входе: tauri-windows / capacitor-android / web / ...),
   иначе определение по User-Agent (старые сессии без platform). */
function deviceName(ua, platform) {
  const p = String(platform || "");
  if (p === "tauri-windows") return "Windows · приложение";
  if (p === "tauri-macos") return "macOS · приложение";
  if (p === "tauri-linux") return "Linux · приложение";
  if (p === "capacitor-android") return "Android · приложение";
  if (p === "capacitor-ios") return "iOS · приложение";

  const s = String(ua || "");
  let os = "Неизвестное устройство";
  if (/Windows/i.test(s)) os = "Windows";
  else if (/iPhone|iPad|iPod/i.test(s)) os = "iOS";
  else if (/Android/i.test(s)) os = "Android";
  else if (/CrOS/i.test(s)) os = "ChromeOS";
  else if (/Mac OS X|Macintosh/i.test(s)) os = "macOS";
  else if (/Linux/i.test(s)) os = "Linux";

  /* Нативные WebView без явной platform (старые сессии):
     Android WebView помечается «; wv)», iOS WKWebView не имеет токена Safari/ */
  const isNativeWebView =
    (/Android/i.test(s) && /;\s*wv\)/i.test(s)) ||
    (/iPhone|iPad|iPod/i.test(s) && !/Safari\//i.test(s));
  if (isNativeWebView) return os + " · приложение";

  let br = "";
  if (/YaBrowser/i.test(s)) br = "Яндекс Браузер";
  else if (/Edg\//i.test(s)) br = "Edge";
  else if (/OPR\//i.test(s)) br = "Opera";
  else if (/SamsungBrowser\//i.test(s)) br = "Samsung Internet";
  else if (/Vivaldi\//i.test(s)) br = "Vivaldi";
  else if (/CriOS\//i.test(s)) br = "Chrome";
  else if (/FxiOS\//i.test(s)) br = "Firefox";
  else if (/Chrome\//i.test(s)) br = "Chrome";
  else if (/Safari\//i.test(s)) br = "Safari";
  else if (/Firefox\//i.test(s)) br = "Firefox";
  return br ? `${os} · ${br}` : os;
}

/* Тип клиента для сессии: нативное приложение или браузер (для UI и обновлений) */
function sessionAppKind(platform, ua) {
  const p = String(platform || "");
  if (p.startsWith("tauri") || p.startsWith("capacitor")) return "Приложение";
  if (p === "web") return "Браузер";
  const s = String(ua || "");
  if ((/Android/i.test(s) && /;\s*wv\)/i.test(s)) || (/iPhone|iPad|iPod/i.test(s) && !/Safari\//i.test(s))) return "Приложение";
  return "Браузер";
}

/* ================= УТИЛИТЫ ================= */
const now = () => Date.now();

// Запускаем создание админа после инициализации БД
ensureAdminUser();

/* ================= DAILY STATS ================= */
/** Вычисляет и сохраняет статистику за вчерашний день */
function computeDailyStats() {
  const nowTs = now();
  const oneDay = 86400000;
  const oneMonth = 30 * oneDay;
  
  // Вчера в UTC
  const yesterday = new Date(nowTs - oneDay);
  const dateStr = yesterday.toISOString().split('T')[0]; // YYYY-MM-DD
  const yesterdayStart = new Date(dateStr + 'T00:00:00.000Z').getTime();
  const yesterdayEnd = yesterdayStart + oneDay;
  const monthAgo = nowTs - oneMonth;

  try {
    /* Инкрементальный подсчёт через user_activity_daily вместо полного
       сканирования таблиц users и messages. Таблица обновляется при каждом
       действии пользователя (отправка сообщения, вход, активность). */
    
    // DAU: уникальные активные пользователи за вчера
    const dauResult = db.prepare(
      `SELECT COUNT(DISTINCT user_id) as cnt FROM user_activity_daily WHERE date = ?`
    ).get(dateStr);
    const dau = dauResult?.cnt || 0;

    // MAU: уникальные активные пользователи за последние 30 дней
    const mauResult = db.prepare(
      `SELECT COUNT(DISTINCT user_id) as cnt FROM user_activity_daily
       WHERE date >= date(?, '-29 days') AND date <= ?`
    ).get(dateStr, dateStr);
    const mau = mauResult?.cnt || 0;

    // New users: зарегистрировавшиеся вчера (без изменений — используем индекс на created_at)
    const newUsersResult = db.prepare(`
      SELECT COUNT(*) as cnt FROM users WHERE created_at >= ? AND created_at < ?
    `).get(yesterdayStart, yesterdayEnd);
    const new_users = newUsersResult?.cnt || 0;

    // Messages sent: сумма сообщений за вчера из инкрементальной таблицы
    const messagesResult = db.prepare(
      `SELECT COALESCE(SUM(messages_count), 0) as cnt FROM user_activity_daily WHERE date = ?`
    ).get(dateStr);
    const messages_sent = messagesResult?.cnt || 0;

    // Active chats: чатов с сообщениями вчера (используем индекс на created_at)
    const activeChatsResult = db.prepare(`
      SELECT COUNT(DISTINCT chat_id) as cnt FROM messages WHERE created_at >= ? AND created_at < ?
    `).get(yesterdayStart, yesterdayEnd);
    const active_chats = activeChatsResult?.cnt || 0;

    // Sessions: активных сессий (уникальных токенов) вчера
    const sessionsResult = db.prepare(`
      SELECT COUNT(*) as cnt FROM sessions WHERE created_at >= ? AND created_at < ?
    `).get(yesterdayStart, yesterdayEnd);
    const sessions = sessionsResult?.cnt || 0;

    // Retention D1: из пользователей, зарегистрировавшихся позавчера, сколько были активны вчера
    const dayBeforeYesterdayStart = yesterdayStart - oneDay;
    const retentionD1Result = db.prepare(`
      SELECT 
        (SELECT COUNT(*) FROM users WHERE created_at >= ? AND created_at < ?) as total_new,
        (SELECT COUNT(DISTINCT u.id) FROM users u
         WHERE u.created_at >= ? AND u.created_at < ?
           AND EXISTS (
             SELECT 1 FROM user_activity_daily ua WHERE ua.user_id = u.id AND ua.date = ?
             UNION
             SELECT 1 FROM users u2 WHERE u2.id = u.id AND u2.last_seen >= ? AND u2.last_seen < ?
           )
        ) as retained
    `).get(dayBeforeYesterdayStart, yesterdayStart, dayBeforeYesterdayStart, yesterdayStart, dateStr, yesterdayStart, yesterdayEnd);
    const retention_d1 = retentionD1Result?.total_new > 0 
      ? (retentionD1Result.retained / retentionD1Result.total_new) * 100 
      : 0;

    // Retention D7: из пользователей, зарегистрировавшихся 8 дней назад, сколько были активны вчера
    const weekAgoStart = yesterdayStart - 7 * oneDay;
    const weekAgoEnd = weekAgoStart + oneDay;
    const retentionD7Result = db.prepare(`
      SELECT 
        (SELECT COUNT(*) FROM users WHERE created_at >= ? AND created_at < ?) as total_new,
        (SELECT COUNT(DISTINCT u.id) FROM users u
         WHERE u.created_at >= ? AND u.created_at < ?
           AND EXISTS (
             SELECT 1 FROM user_activity_daily ua WHERE ua.user_id = u.id AND ua.date = ?
             UNION
             SELECT 1 FROM users u2 WHERE u2.id = u.id AND u2.last_seen >= ? AND u2.last_seen < ?
           )
        ) as retained
    `).get(weekAgoStart, weekAgoEnd, weekAgoStart, weekAgoEnd, dateStr, yesterdayStart, yesterdayEnd);
    const retention_d7 = retentionD7Result?.total_new > 0 
      ? (retentionD7Result.retained / retentionD7Result.total_new) * 100 
      : 0;

    // Upsert into daily_stats
    db.prepare(`
      INSERT INTO daily_stats(date, dau, mau, new_users, messages_sent, active_chats, sessions, retention_d1, retention_d7)
      VALUES(?,?,?,?,?,?,?,?,?)
      ON CONFLICT(date) DO UPDATE SET
        dau=excluded.dau, mau=excluded.mau, new_users=excluded.new_users,
        messages_sent=excluded.messages_sent, active_chats=excluded.active_chats,
        sessions=excluded.sessions, retention_d1=excluded.retention_d1, retention_d7=excluded.retention_d7
    `).run(dateStr, dau, mau, new_users, messages_sent, active_chats, sessions, retention_d1, retention_d7);

    console.log(`📊 Daily stats computed for ${dateStr}: DAU=${dau}, MAU=${mau}, New=${new_users}, Msgs=${messages_sent}`);
  } catch (e) {
    console.error(`❌ Failed to compute daily stats:`, e.message);
  }
}

/** Запускает ежедневный cron для статистики (каждый день в 00:05 UTC) */
function startDailyStatsCron() {
  // Считаем время до следующего 00:05 UTC
  const scheduleNext = () => {
    const now = new Date();
    const next = new Date(now);
    next.setUTCHours(0, 5, 0, 0); // 00:05 UTC
    if (next <= now) next.setUTCDate(next.getUTCDate() + 1);
    const msUntilNext = next.getTime() - now.getTime();
    
    setTimeout(() => {
      computeDailyStats();
      scheduleNext(); // Планируем следующий запуск
    }, msUntilNext);
  };
  scheduleNext();
  console.log(`⏰ Daily stats cron scheduled`);
}

// Запускаем cron для ежедневной статистики
startDailyStatsCron();

// Каждые 5 минут проверяем спам, фишинг и аномалии (дубли отсекает logSecurityEvent)
setInterval(() => {
  try { scanSecurityEvents(); } catch (e) { console.error("Security scan timer error:", e.message); }
}, 5 * 60 * 1000);

/* Публичная проекция пользователя. Телефон отдаём ТОЛЬКО владельцу (self=true) —
   раньше он утекал всем участникам чатов через snapshot и поиск пользователей. */
const pub = (u, self = false) => {
  const display = ["full", "dayMonth", "age", "hidden"].includes(String(u.birth_date_display || "")) ? String(u.birth_date_display) : "full";
  const rawBirth = typeof u.birth_date === "string" ? u.birth_date : null;
  const validBirth = !!rawBirth && /^\d{4}-\d{2}-\d{2}$/.test(rawBirth);
  let birthDate = rawBirth;
  if (!self) {
    if (display === "hidden") birthDate = null;
    else if (display === "dayMonth") birthDate = validBirth ? `2000-${rawBirth.slice(5)}` : null;
    else if (display === "age") {
      /* Клиент показывает возраст из birth_date; подставляем синтетическую дату
         1 января нужного возраста, чтобы не раскрывать реальные месяц/день/год. */
      if (!validBirth) birthDate = null;
      else {
        const [y, m, d] = rawBirth.split("-").map(Number);
        const dt = new Date();
        let age = dt.getFullYear() - y;
        if (dt.getMonth() + 1 < m || (dt.getMonth() + 1 === m && dt.getDate() < d)) age--;
        birthDate = age >= 0 ? `${dt.getFullYear() - age}-01-01` : null;
      }
    }
  }
  return {
    id: u.id, name: u.name, username: u.username, avatar: u.avatar ?? null, video_avatar: u.video_avatar ?? null,
    ...(self || display !== "hidden" ? { birth_date: birthDate } : {}),
    birth_date_display: display,
    profile_stories_audience: ["all", "friends", "none"].includes(String(u.profile_stories_audience || "")) ? String(u.profile_stories_audience) : "all",
    profile_saved_stories: Number(u.profile_saved_stories ?? 1) ? 1 : 0,
    profile_avatars_visibility: normalizeAvatarVisibility(u.profile_avatars_visibility),
    ...(self ? {
      pinned_channel_id: u.pinned_channel_id ?? null,
      pinned_channel_visibility: normalizePinnedChannelVisibility(u.pinned_channel_visibility),
    } : {}),
    status: u.status ?? "", created_at: u.created_at, last_seen: u.last_seen ?? 0,
    terms_accepted: u.terms_accepted ?? 0, privacy_accepted: u.privacy_accepted ?? 0,
    legal_version: u.legal_version ?? "", legal_accepted_at: u.legal_accepted_at ?? 0,
    /* is_admin раскрывается только владельцу своего профиля: иначе любой
       пользователь (снапшот/поиск/контакты) видел бы, кто админ. */
    ...(self ? { is_admin: u.is_admin ?? 0, phone: u.phone ?? null, phone_verified: u.phone_verified ?? 0 } : {}),
  };
};
/* Асинхронный PBKDF2 (B7): crypto.pbkdf2 не блокирует event loop на 600k итерациях,
   в отличие от pbkdf2Sync на логине/регистрации. Формат хранения не меняется. */
function pbkdf2Async(password, saltHex, iter) {
  return new Promise((resolve, reject) => {
    crypto.pbkdf2(String(password), Buffer.from(saltHex, "hex"), iter, 64, "sha256", (err, derivedKey) => {
      if (err) reject(err);
      else resolve(derivedKey.toString("hex"));
    });
  });
}
async function hashPassword(password, saltHex) {
  return `pbkdf2$${PBKDF2_ITER}$` + await pbkdf2Async(password, saltHex, PBKDF2_ITER);
}
/* Sync-вариант ТОЛЬКО для синхронного boot-контекста (ensureAdminUser при старте):
   там await недоступен, блокировка на старте приемлема. В рантайме использовать
   async hashPassword. */
function hashPasswordSyncForBoot(password, saltHex) {
  return `pbkdf2$${PBKDF2_ITER}$` + crypto.pbkdf2Sync(password, Buffer.from(saltHex, "hex"), PBKDF2_ITER, 64, "sha256").toString("hex");
}
/* Проверка пароля с ленивой миграцией: старые хеши (pbkdf2$<hex>, 120k) принимаются,
   при успешном входе вызывающий код перехеширует на актуальное число итераций. */
async function verifyPassword(password, saltHex, stored) {
  const parts = String(stored || "").split("$");
  let iter = 120000;
  let expected = "";
  if (parts[0] === "pbkdf2" && parts.length === 3) { iter = Number(parts[1]) || 120000; expected = parts[2]; }
  else if (parts[0] === "pbkdf2" && parts.length === 2) { expected = parts[1]; }
  else return { ok: false, needsRehash: false };
  const got = await pbkdf2Async(String(password), saltHex, iter);
  const ok = timingSafeEqualStr(got, expected);
  return { ok, needsRehash: ok && iter < PBKDF2_ITER };
}

/* ================= TOTP (2FA) ================= */
const TOTP_BASE32_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
function base32Encode(bytes) {
  let bits = 0, value = 0, output = "";
  for (const b of bytes) {
    value = (value << 8) | b;
    bits += 8;
    while (bits >= 5) {
      output += TOTP_BASE32_CHARS[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) output += TOTP_BASE32_CHARS[(value << (5 - bits)) & 31];
  return output;
}
function base32Decode(str) {
  let bits = 0, value = 0, output = [];
  for (const c of str.toUpperCase()) {
    const d = TOTP_BASE32_CHARS.indexOf(c);
    if (d < 0) continue;
    value = (value << 5) | d;
    bits += 5;
    if (bits >= 8) {
      output.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return new Uint8Array(output);
}
function generateTOTPSecret() {
  const random = crypto.randomBytes(20);
  return base32Encode(random);
}
function totpCounterBuf(counter) {
  /* КРИТИЧНО: сдвиги >>> в JS маскируются по модулю 32 — старый код
     (counter >>> 56/48/40/32) давал мусор в старших байтах, и стандартные
     коды аутентификаторов НЕ совпадали с серверными. Пишем через BigInt. */
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64BE(BigInt(counter >>> 0), 0);
  return buf;
}
function computeTOTP(secretBase32, timeStep = 30, digits = 6) {
  const key = base32Decode(secretBase32);
  const counter = Math.floor(Date.now() / 1000 / timeStep);
  const counterBuf = totpCounterBuf(counter);
  const hmac = crypto.createHmac("sha1", key).update(Buffer.from(counterBuf)).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const binary = ((hmac[offset] & 0x7f) << 24) | ((hmac[offset + 1] & 0xff) << 16) | ((hmac[offset + 2] & 0xff) << 8) | (hmac[offset + 3] & 0xff);
  const code = (binary % Math.pow(10, digits)).toString().padStart(digits, "0");
  return code;
}
/* Возвращает счётчик (тайм-слот 30 с), для которого код совпал, либо null.
   Счётчик нужен для защиты от повторного использования одного и того же кода. */
function verifyTOTPWithCounter(secretBase32, code, window = 1) {
  const str = String(code || "").trim();
  if (!/^\d{6}$/.test(str)) return null;
  const key = base32Decode(secretBase32);
  for (let i = -window; i <= window; i++) {
    const adjustedTime = Math.floor((Date.now() + i * 30000) / 1000 / 30);
    const counterBuf = totpCounterBuf(adjustedTime);
    const hmac = crypto.createHmac("sha1", key).update(Buffer.from(counterBuf)).digest();
    const offset = hmac[hmac.length - 1] & 0x0f;
    const binary = ((hmac[offset] & 0x7f) << 24) | ((hmac[offset + 1] & 0xff) << 16) | ((hmac[offset + 2] & 0xff) << 8) | (hmac[offset + 3] & 0xff);
    const validCode = (binary % 1000000).toString().padStart(6, "0");
    if (validCode === str) return adjustedTime;
  }
  return null;
}
function verifyTOTP(secretBase32, code, window = 1) {
  return verifyTOTPWithCounter(secretBase32, code, window) !== null;
}
function auth(req) {
  /* JWT принимается ТОЛЬКО из заголовка Authorization: query-токен (?token=)
     утекал в логи/историю/Referer и больше не поддерживается. */
  const token = (req.headers.authorization || "").replace(/^Bearer\s+/i, "");
  if (!token) return null;
  try {
    /* ЮWT: подпись + активная сессия (jti) + пользователь не забанен. */
    const jwtUserId = authenticateToken(token);
    if (jwtUserId) return jwtUserId;
    /* Сырой сессионный токен НЕ принимаем: он равен jti внутри JWT, и фолбэк
       превращал его в вечный (до 90 дней) ключ в обход 7-дневного срока JWT. */
    return null;
  } catch (e) {
    if (e.code === 'SQLITE_CORRUPT') {
      console.error(`⚠️ База данных повреждена при проверке токена`);
      return null;
    }
    throw e;
  }
}

/* ================= ADMIN MIDDLEWARE ================= */
/** Хранилище для rate limiting (в продакшене лучше использовать Redis) */
const adminRateLimit = new Map();

/** Логирование действий админа в аудит */
function logAdminAction(adminId, action, targetType, targetId, details, req) {
  try {
    const id = crypto.randomUUID();
    const nowTs = now();
    const ip = req.ip || req.connection?.remoteAddress || req.headers['x-forwarded-for'] || 'unknown';
    const userAgent = req.headers['user-agent'] || 'unknown';
    db.prepare(`
      INSERT INTO admin_audit(id, admin_id, action, target_type, target_id, details, ip, user_agent, created_at)
      VALUES(?,?,?,?,?,?,?,?,?)
    `).run(id, adminId, action, targetType, targetId, JSON.stringify(details), ip, userAgent, nowTs);
  } catch (e) {
    console.error("Failed to log admin action:", e);
  }
}

/** Rate limiting для админских эндпоинтов */
function checkAdminRateLimit(adminId, action) {
  const key = `${adminId}:${action}`;
  const now = Date.now();
  const windowMs = 60000; // 1 минута
  const maxRequests = 120; // макс 120 запросов в минуту на действие

  const record = adminRateLimit.get(key) || { count: 0, resetTime: now + windowMs };
  
  if (now > record.resetTime) {
    record.count = 0;
    record.resetTime = now + windowMs;
  }
  
  record.count++;
  adminRateLimit.set(key, record);
  
  if (record.count > maxRequests) {
    return false;
  }
  return true;
}

/** Middleware: проверяет, что пользователь — админ, с аудитом и rate limiting */
function requireAdmin(req, res, next) {
  const userId = auth(req);
  if (!userId) return res.status(401).json({ error: "unauthorized" });
  
  const user = db.prepare("SELECT is_admin FROM users WHERE id=?").get(userId);
  if (!user || user.is_admin !== 1) return res.status(403).json({ error: "forbidden: admin only" });
  
  req.adminId = userId;
  
  // Rate limiting check
  const action = req.path.split('/').pop() || 'unknown';
  if (!checkAdminRateLimit(userId, action)) {
    return res.status(429).json({ error: "rate_limit_exceeded", message: "Слишком много запросов. Попробуйте позже." });
  }
  
  next();
}

/* ================= JWT ================= */
const JWT_SECRET = process.env.JWT_SECRET || crypto.randomBytes(32).toString("hex");
const JWT_EXPIRES_IN = 30 * 24 * 3600 * 1000; // 30 дней (сессия отзывается через jti/sessions)

/* Секреты TOTP в БД шифруются AES-256-GCM: отдельный TWO_FACTOR_SECRET_KEY,
   иначе ключ выводится из стабильного JWT_SECRET. Старые открытые значения
   поддерживаются и шифруются миграцией при старте. */
const TOTP_ENC_KEY = (() => {
  const raw = String(process.env.TWO_FACTOR_SECRET_KEY || "").trim();
  if (/^[0-9a-fA-F]{64}$/.test(raw)) return Buffer.from(raw, "hex");
  if (raw) return crypto.createHash("sha256").update(raw).digest();
  return crypto.createHash("sha256").update("maxandra-totp:" + JWT_SECRET).digest();
})();
function encryptTotpSecret(secret) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", TOTP_ENC_KEY, iv);
  const ct = Buffer.concat([cipher.update(String(secret), "utf8"), cipher.final()]);
  return "enc:v1:" + Buffer.concat([iv, cipher.getAuthTag(), ct]).toString("base64");
}
function decryptTotpSecret(stored) {
  const s = String(stored || "");
  if (!s) return null;
  if (!s.startsWith("enc:v1:")) return s; // legacy plaintext
  try {
    const raw = Buffer.from(s.slice(7), "base64");
    if (raw.length < 29) return null;
    const decipher = crypto.createDecipheriv("aes-256-gcm", TOTP_ENC_KEY, raw.subarray(0, 12));
    decipher.setAuthTag(raw.subarray(12, 28));
    return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString("utf8");
  } catch { return null; }
}
function migratePlaintextTotpSecrets() {
  try {
    const rows = db.prepare("SELECT id, totp_secret FROM users WHERE totp_secret IS NOT NULL AND totp_secret<>'' AND totp_secret NOT LIKE 'enc:v1:%'").all();
    const upd = db.prepare("UPDATE users SET totp_secret=? WHERE id=?");
    for (const r of rows) upd.run(encryptTotpSecret(r.totp_secret), r.id);
    if (rows.length) console.log(`🔐 Зашифровано TOTP-секретов в БД: ${rows.length}`);
  } catch (e) {
    console.error("TOTP secret migration failed:", e.message);
  }
}

function base64UrlEncode(obj) {
  const json = JSON.stringify(obj);
  const str = Buffer.from(json, "utf8").toString("base64");
  return str.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function generateJWT(userId, jti) {
  const nowSec = Math.floor(Date.now() / 1000);
  const header = base64UrlEncode({ alg: "HS256", typ: "JWT" });
  const payload = base64UrlEncode({ sub: userId, ...(jti ? { jti } : {}), iat: nowSec, exp: nowSec + Math.floor(JWT_EXPIRES_IN / 1000) });
  const sig = crypto.createHmac("sha256", JWT_SECRET).update(`${header}.${payload}`).digest("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  return `${header}.${payload}.${sig}`;
}
/* Constant-time сравнение строк (подписи/хеши): защита от timing-атак. */
function timingSafeEqualStr(a, b) {
  const ba = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}
function verifyJWTPayload(token) {
  try {
    const parts = token.split(".");
    if (parts.length !== 3) return null;
    const [headerB64, payloadB64, sigB64] = parts;
    const expectedSig = crypto.createHmac("sha256", JWT_SECRET).update(`${headerB64}.${payloadB64}`).digest("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    if (!timingSafeEqualStr(sigB64, expectedSig)) return null;
    const payload = JSON.parse(Buffer.from(payloadB64, "base64").toString("utf8"));
    /* exp обязателен: токен без срока жизни не принимаем (defense-in-depth). */
    if (!payload.exp || Math.floor(Date.now() / 1000) > Number(payload.exp)) return null;
    return payload;
  } catch { return null; }
}
function verifyJWT(token) {
  const p = verifyJWTPayload(token);
  return p ? p.sub : null;
}
/* Полная аутентификация JWT: подпись + активная сессия (jti) + пользователь не забанен.
   Без jti (старые токены до этого изменения) — отклоняем: иначе отзыв при логауте/бане
   не работает. После деплоя потребуется однократный повторный вход. */
function authenticateToken(token) {
  if (!token) return null;
  const payload = verifyJWTPayload(token);
  if (!payload || !payload.sub) return null;
  if (!payload.jti) return null;
  const sess = prep("SELECT user_id FROM sessions WHERE token=? AND user_id=?").get(payload.jti, payload.sub);
  if (!sess) return null; /* сессия отозвана (logout / revoke / смена пароля / бан) */
  const u = prep("SELECT banned_until FROM users WHERE id=?").get(payload.sub);
  if (u && Number(u.banned_until || 0) > now()) return null;
  return payload.sub;
}

/* ================= EMAIL (SMTP) ================= */
const APP_NAME = process.env.APP_NAME || "MAXandra";
const MAIL_FROM = process.env.MAIL_FROM || "MAXandra <noreply@maxandra.local>";

async function sendMail({ to, subject, html, text }) {
  if (!mailTransport) {
    console.warn(`📧 SMTP не настроен — пропускаем письмо "${subject}" для ${to}`);
    return false;
  }
  try {
    await mailTransport.sendMail({ from: MAIL_FROM, to, subject, html, text });
    console.log(`📧 Письмо "${subject}" отправлено на ${to}`);
    return true;
  } catch (e) {
    console.error(`❌ Не удалось отправить письмо "${subject}" на ${to}: ${e.message}`);
    return false;
  }
}

const emailVerificationHtml = (username, link) => `
<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#0b0f17;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#e8eef7;">
  <div style="max-width:480px;margin:0 auto;padding:32px 20px;">
    <h1 style="font-size:22px;margin:0 0 8px;">${APP_NAME}</h1>
    <p style="font-size:15px;line-height:1.5;margin:0 0 20px;color:#aeb9cc;">
      Здравствуйте, <b>${escapeHtml(username)}</b>!
      Подтвердите адрес электронной почты, чтобы активировать аккаунт.
    </p>
    <p style="margin:0 0 28px;">
      <a href="${escapeHtml(link)}" style="display:inline-block;padding:14px 22px;background:#45e0c0;color:#06231d;text-decoration:none;border-radius:12px;font-weight:600;font-size:15px;">
        Подтвердить email
      </a>
    </p>
    <p style="font-size:12px;color:#6b7690;line-height:1.5;">
      Ссылка действует 24 часа. Если вы не регистрировались в ${APP_NAME} — просто проигнорируйте письмо.
    </p>
  </div>
</body></html>`;

const passwordResetHtml = (username, link) => `
<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#0b0f17;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#e8eef7;">
  <div style="max-width:480px;margin:0 auto;padding:32px 20px;">
    <h1 style="font-size:22px;margin:0 0 8px;">${APP_NAME}</h1>
    <p style="font-size:15px;line-height:1.5;margin:0 0 20px;color:#aeb9cc;">
      Здравствуйте, <b>${escapeHtml(username)}</b>!
      Вы запросили сброс пароля. Нажмите кнопку ниже, чтобы задать новый пароль.
    </p>
    <p style="margin:0 0 28px;">
      <a href="${escapeHtml(link)}" style="display:inline-block;padding:14px 22px;background:#45e0c0;color:#06231d;text-decoration:none;border-radius:12px;font-weight:600;font-size:15px;">
        Сбросить пароль
      </a>
    </p>
    <p style="font-size:12px;color:#6b7690;line-height:1.5;">
      Ссылка действует 1 час. Если вы не запрашивали сброс — проигнорируйте письмо, пароль не изменится.
    </p>
  </div>
</body></html>`;

function escapeHtml(s) {
  return String(s || "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

/** Базовый URL для писем (для ссылок подтверждения/сброса).
 *  КРИТИЧНО: хост берётся только из allowlist-конфига (APP_URL или первый
 *  CORS_ORIGIN). Заголовки X-Forwarded-Host/Host НЕ доверяем: атакующий
 *  подставлял свой хост в forgot-password и получал токен сброса жертвы. */
function baseUrl(req) {
  const configured = String(process.env.APP_URL || String(process.env.CORS_ORIGIN || "").split(",")[0] || "").trim();
  if (configured) {
    try {
      const u = new URL(configured);
      const reqHost = String(req.headers.host || "");
      const host = reqHost === u.host ? reqHost : u.host;
      return `${u.protocol}//${host}`;
    } catch { /* битый конфиг — падаем в фолбэк ниже */ }
  }
  const proto = String(req.headers["x-forwarded-proto"] || req.protocol || "https").split(",")[0].trim();
  const host = String(req.headers["x-forwarded-host"] || req.headers.host || "");
  return `${proto}://${host}`;
}

/* Проверка support-доступа (для админских эндпоинтов восстановления/диагностики) */
function isSupport(req) {
  const login = String(process.env.SUPPORT_LOGIN || "");
  const pass = String(process.env.SUPPORT_PASSWORD || "");
  if (!login || !pass) return false;
  const header = String(req.headers.authorization || "");
  if (header.startsWith("Basic ")) {
    const decoded = Buffer.from(header.slice(6), "base64").toString("utf8");
    return timingSafeEqualStr(decoded, `${login}:${pass}`);
  }
  if (header.startsWith("Bearer ")) {
    return timingSafeEqualStr(header.slice(7), pass);
  }
  return false;
}
/* Отдельный жёсткий лимит на support-попытки с одного IP: доступ даёт ВСЮ БД,
   перебор пароля общим лимитом (200/мин) сдерживался слишком слабо. */
const supportAttempts = new Map();
function requireSupport(req, res, next) {
  const ip = req.ip || "unknown";
  const t = Date.now();
  const hits = (supportAttempts.get(ip) || []).filter((x) => t - x < 60000);
  if (hits.length >= 20) return res.status(429).json({ error: "too many attempts" });
  hits.push(t);
  supportAttempts.set(ip, hits);
  if (!isSupport(req)) return res.status(401).json({ error: "unauthorized" });
  next();
}

/* ================= ПРИМЕНЕНИЕ ОПЕРАЦИЙ ================= */
const g = (op, k) => (op.row && typeof op.row === "object" ? op.row[k] ?? op[k] : op[k]);

/* ВАЖНО: хелперы шардов и открытие шардов должны жить на верхнем уровне модуля.
   Изначально этот блок случайно оказался внутри try в forceRecoverDatabase(), из-за
   чего getShardDb/getAllShardDbs были недоступны снаружи (ReferenceError в планировщике
   отложенных сообщений, админском broadcast и ответах поддержки). */
if (SHARD_COUNT > 1) {
  const SHARD_DIR_TOP = path.join(DATA_DIR, "shards");
  fs.mkdirSync(SHARD_DIR_TOP, { recursive: true });
  for (let i = 0; i < SHARD_COUNT; i++) {
    const shardFile = path.join(SHARD_DIR_TOP, `shard_${i}.db`);
    const shardDbTop = new Database(shardFile);
    shardDbTop.pragma("journal_mode = WAL");
    shardDbTop.pragma("synchronous = NORMAL");
    shardDbTop.pragma("foreign_keys = ON");
    shardDbTop.pragma("busy_timeout = 5000");
    shardDbTop.pragma("cache_size = -32000");
    shardDbTop.pragma("temp_store = MEMORY");
    shardDbs.set(i, shardDbTop);
    console.log(`📦 Шард ${i}: ${shardFile}`);
  }
  console.log(`✅ Sharding активировано: ${SHARD_COUNT} шардов`);
}

function getShardIndex(userId) {
  if (SHARD_COUNT <= 1) return 0;
  let hash = 0;
  for (let i = 0; i < String(userId).length; i++) {
    hash = ((hash << 5) - hash) + String(userId).charCodeAt(i);
    hash |= 0;
  }
  return Math.abs(hash) % SHARD_COUNT;
}

function getShardDb(userId) {
  const idx = getShardIndex(userId);
  return SHARD_COUNT > 1 ? shardDbs.get(idx) : db;
}

function getShardDbForChat(chatId) {
  if (SHARD_COUNT <= 1) return db;
  let hash = 0;
  for (let i = 0; i < String(chatId).length; i++) {
    hash = ((hash << 5) - hash) + String(chatId).charCodeAt(i);
    hash |= 0;
  }
  const idx = Math.abs(hash) % SHARD_COUNT;
  return shardDbs.get(idx);
}

function getAllShardDbs() {
  if (SHARD_COUNT <= 1) return [db];
  return [...shardDbs.values()];
}

function initShardSchemas() {
  if (SHARD_COUNT <= 1) return;
  const shardSchema = `
    CREATE TABLE IF NOT EXISTS messages(id TEXT PRIMARY KEY, chat_id TEXT NOT NULL, sender_id TEXT NOT NULL,
      kind TEXT NOT NULL DEFAULT 'text', text TEXT, file_name TEXT, file_mime TEXT, file_data TEXT, file_ref TEXT, created_at INTEGER NOT NULL,
      reply_to TEXT, edited INTEGER DEFAULT 0, forwarded_from TEXT, extra TEXT, scheduled_ts INTEGER, thread_post_id TEXT);
    CREATE INDEX IF NOT EXISTS idx_shard_messages_chat ON messages(chat_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_shard_messages_sender ON messages(sender_id);
    CREATE TABLE IF NOT EXISTS message_reads(message_id TEXT NOT NULL, user_id TEXT NOT NULL, read_at INTEGER NOT NULL, PRIMARY KEY(message_id, user_id));
    CREATE TABLE IF NOT EXISTS message_hides(message_id TEXT NOT NULL, user_id TEXT NOT NULL, hidden_at INTEGER NOT NULL, PRIMARY KEY(message_id, user_id));
    CREATE INDEX IF NOT EXISTS idx_shard_reads_message ON message_reads(message_id);
    CREATE TABLE IF NOT EXISTS message_deliveries(message_id TEXT NOT NULL, user_id TEXT NOT NULL, delivered_at INTEGER NOT NULL, PRIMARY KEY(message_id, user_id));
    CREATE INDEX IF NOT EXISTS idx_shard_deliveries_message ON message_deliveries(message_id);
    CREATE TABLE IF NOT EXISTS reactions(message_id TEXT NOT NULL, user_id TEXT NOT NULL, emoji TEXT NOT NULL, created_at INTEGER NOT NULL, PRIMARY KEY(message_id, user_id));
    CREATE TABLE IF NOT EXISTS settings(user_id TEXT PRIMARY KEY, theme TEXT DEFAULT 'midnight', sound INTEGER DEFAULT 1,
      notifications INTEGER DEFAULT 1, glass INTEGER DEFAULT 1, calls_seen INTEGER DEFAULT 0, prefs TEXT DEFAULT '{}');
    CREATE TABLE IF NOT EXISTS pinned_chats(user_id TEXT NOT NULL, chat_id TEXT NOT NULL, pinned_at INTEGER NOT NULL, PRIMARY KEY(user_id, chat_id));
    CREATE TABLE IF NOT EXISTS deleted_chats(user_id TEXT NOT NULL, chat_id TEXT NOT NULL, deleted_at INTEGER NOT NULL, PRIMARY KEY(user_id, chat_id));
    CREATE TABLE IF NOT EXISTS drafts(user_id TEXT NOT NULL, chat_id TEXT NOT NULL, text TEXT, updated_at INTEGER NOT NULL, PRIMARY KEY(user_id, chat_id));
    CREATE TABLE IF NOT EXISTS user_activity_daily(user_id TEXT NOT NULL, date TEXT NOT NULL,
      messages_count INTEGER DEFAULT 0, last_activity INTEGER NOT NULL, PRIMARY KEY(user_id, date));
    CREATE INDEX IF NOT EXISTS idx_shard_user_activity_date ON user_activity_daily(date);
    CREATE INDEX IF NOT EXISTS idx_shard_user_activity_user_date ON user_activity_daily(user_id, date);
  `;
  for (const shardDb of getAllShardDbs()) {
    try { shardDb.exec(shardSchema); } catch { /* схема уже есть */ }
    /* Миграция шардов задним числом: колонка + индекс ПОСЛЕ неё + бэкфилл
       (CREATE TABLE IF NOT EXISTS не добавляет колонки существующим шардам). */
    try { shardDb.exec("ALTER TABLE messages ADD COLUMN scheduled_ts INTEGER"); } catch { /* колонка уже есть */ }
    try { shardDb.exec("ALTER TABLE messages ADD COLUMN thread_post_id TEXT"); } catch { /* колонка уже есть */ }
    try {
      shardDb.exec("CREATE INDEX IF NOT EXISTS idx_shard_messages_scheduled ON messages(scheduled_ts) WHERE scheduled_ts IS NOT NULL");
      shardDb.exec("CREATE INDEX IF NOT EXISTS idx_shard_messages_thread ON messages(thread_post_id, created_at) WHERE thread_post_id IS NOT NULL");
      shardDb.exec("UPDATE messages SET scheduled_ts=CAST(json_extract(CASE WHEN json_valid(extra) THEN extra ELSE '{}' END,'$.scheduledAt') AS INTEGER) WHERE scheduled_ts IS NULL AND extra LIKE '%scheduledAt%'");
    } catch { /* индекс/бэкфилл не критичны: планировщик упадёт в LIKE-фолбэк */ }
  }
}

initShardSchemas();

/* scheduled_ts для планировщика: достаём из extra.scheduledAt (epoch ms или null). */
function scheduledTsOf(extra) {
  try {
    const o = typeof extra === "string" ? JSON.parse(extra || "{}") : extra;
    const v = Number(o?.scheduledAt);
    return Number.isFinite(v) && v > 0 ? v : null;
  } catch { return null; }
}

/* ================= ОБЩИЕ ПРОВЕРКИ БЛОКИРОВОК / ДРУЖБЫ / ОТЛОЖЕННЫХ ================= */
function isBlockedBetween(a, b) {
  if (!a || !b || a === b) return false;
  try {
    return !!db.prepare(
      "SELECT 1 FROM blocked_users WHERE (user_id=? AND blocked_user_id=?) OR (user_id=? AND blocked_user_id=?) LIMIT 1"
    ).get(a, b, b, a);
  } catch { return false; }
}
/** Все пользователи, с которыми есть блокировка в любую сторону (для фильтрации чтения). */
function blockedRelationIds(userId) {
  const out = new Set();
  try {
    for (const r of db.prepare("SELECT blocked_user_id AS id FROM blocked_users WHERE user_id=? UNION SELECT user_id AS id FROM blocked_users WHERE blocked_user_id=?").all(userId, userId)) {
      out.add(String(r.id));
    }
  } catch { /* optional table */ }
  return out;
}
/** Взаимные друзья (в friends две строки — заявка и принятие). */
function mutualFriendIds(userId) {
  if (!userId) return [];
  try {
    return db.prepare(
      `SELECT f.friend_id FROM friends f
       WHERE f.user_id=? AND EXISTS(SELECT 1 FROM friends f2 WHERE f2.user_id=f.friend_id AND f2.friend_id=?)
       UNION
       SELECT f.user_id FROM friends f
       WHERE f.friend_id=? AND EXISTS(SELECT 1 FROM friends f2 WHERE f2.user_id=? AND f2.friend_id=f.user_id)`
    ).all(userId, userId, userId, userId).map((r) => r.friend_id || r.user_id);
  } catch { return []; }
}
function isMutualFriend(a, b) {
  if (!a || !b || a === b) return false;
  try {
    return !!db.prepare(
      "SELECT 1 FROM friends f WHERE f.user_id=? AND f.friend_id=? AND EXISTS(SELECT 1 FROM friends f2 WHERE f2.user_id=? AND f2.friend_id=?) LIMIT 1"
    ).get(a, b, b, a);
  } catch { return false; }
}
function ownerAllowsSavedStories(ownerId, viewerId) {
  if (!ownerId || !viewerId) return false;
  if (String(ownerId) === String(viewerId)) return true;
  try {
    const u = db.prepare("SELECT profile_stories_audience, profile_saved_stories FROM users WHERE id=?").get(ownerId);
    if (!u || Number(u.profile_saved_stories ?? 1) === 0) return false;
    const aud = ["all", "friends", "none"].includes(String(u.profile_stories_audience || "")) ? String(u.profile_stories_audience) : "all";
    return aud === "all" || (aud === "friends" && isMutualFriend(ownerId, viewerId));
  } catch { return false; }
}
/** Будущее отложенное сообщение: видно только отправителю (и его устройствам). */
function isFutureScheduledRow(row) {
  const ts = scheduledTsOf(row && row.extra);
  return !!ts && ts > now();
}
/* scheduledAt в прошлом — не откладываем (иначе сообщение уйдёт сразу и
   планировщик доставит его второй раз): снимаем метку и помечаем delivered. */
function normalizeScheduledExtra(extra) {
  if (typeof extra !== "string" || !extra) return { extra, changed: false };
  try {
    const o = JSON.parse(extra);
    if (!o || typeof o !== "object" || o.scheduledAt == null) return { extra, changed: false };
    const ts = Number(o.scheduledAt);
    if (!Number.isFinite(ts) || ts <= Date.now()) {
      delete o.scheduledAt;
      o.delivered = o.delivered ?? Date.now();
      return { extra: JSON.stringify(o), changed: true };
    }
    if (ts > Date.now() + 366 * 24 * 3600000) return { error: "bad scheduledAt" };
    return { extra, changed: false };
  } catch { return { extra, changed: false }; }
}
/* Единый текст превью для push/in-app/WS info — строится на сервере, чтобы
   клиент не мог подменить имя отправителя или текст уведомления. */
function messagePreviewFor(row, lang = "ru") {
  const en = lang === "en";
  const kind = String((row && row.kind) || "text");
  const text = String((row && row.text) || "");
  if (kind === "text") return text.slice(0, 100);
  if (kind === "image") return en ? "📷 Photo" : "📷 Фото";
  if (kind === "video") return en ? "🎥 Video message" : "🎥 Видеосообщение";
  if (kind === "voice" || kind === "audio") return en ? "🎤 Voice message" : "🎤 Голосовое сообщение";
  if (kind === "file") return en ? `📎 File: ${(row && row.file_name) || "attachment"}` : `📎 Файл: ${(row && row.file_name) || "вложение"}`;
  if (kind === "poll") return en ? "📊 Poll" : "📊 Опрос";
  if (kind === "sticker") return en ? "Sticker" : "Стикер";
  if (kind === "album") {
    let n = 0;
    try { const ex = typeof row.extra === "string" ? JSON.parse(row.extra) : row.extra; n = Array.isArray(ex?.media) ? ex.media.length : 0; } catch { /* noop */ }
    return en ? `🖼 Album · ${n}` : `🖼 Альбом · ${n}`;
  }
  if (kind === "gif") return "GIF";
  if (kind === "location") return en ? "📍 Location" : "📍 Геолокация";
  return en ? "New message" : "Новое сообщение";
}

/* ================= КАНОНИЗАЦИЯ SYNC-ОПЕРАЦИИ ================= */
/* Авторизация в /api/sync и applyOp раньше читали поля с разным приоритетом
   (op[k] vs op.row[k], id vs chat_id). Злоумышленник мог прислать конфликтующие
   значения: проверка прав смотрела на свой чат, а применение — на чужой.
   Здесь все алиасы сводятся к одному значению; любой конфликт = отказ. */
function normalizeSyncOp(op) {
  if (!op || typeof op !== "object") return "bad op";
  const row = op.row && typeof op.row === "object" ? op.row : null;
  const valsOf = (keys) => {
    const out = [];
    for (const k of keys) {
      if (op[k] !== undefined && op[k] !== null) out.push(op[k]);
      if (row && row[k] !== undefined && row[k] !== null) out.push(row[k]);
    }
    return out;
  };
  const resolve = (keys, required = true) => {
    const vals = valsOf(keys);
    if (!vals.length) return required ? { err: "missing " + keys[0] } : { v: undefined };
    const v = String(vals[0]);
    if (!v) return required ? { err: "missing " + keys[0] } : { v: undefined };
    for (const x of vals) if (String(x) !== v) return { err: "conflicting fields" };
    return { v };
  };
  const put = (keys, v) => {
    for (const k of keys) { op[k] = v; if (row) row[k] = v; }
  };
  const field = (keys) => {
    const vals = [];
    for (const k of keys) {
      if (op[k] !== undefined) vals.push(op[k]);
      if (row && row[k] !== undefined) vals.push(row[k]);
    }
    if (!vals.length) return { present: false };
    const first = vals[0];
    if (first !== null && typeof first === "object") return { err: "bad " + keys[0] };
    for (const x of vals) {
      if ((x === null) !== (first === null)) return { err: "conflicting fields" };
      if (x !== null && String(x) !== String(first)) return { err: "conflicting fields" };
    }
    return { present: true, v: first };
  };
  const setField = (keys, v) => {
    for (const k of keys) { op[k] = v; if (row && (k in row || k === keys[0])) row[k] = v; }
  };
  const kind = String(op.kind || "");
  switch (kind) {
    case "msg.upsert": {
      const id = resolve(["id"]); if (id.err) return id.err;
      const cid = resolve(["chat_id"]); if (cid.err) return cid.err;
      put(["id"], id.v); put(["chat_id"], cid.v);
      break;
    }
    case "msg.update":
    case "msg.delete":
    case "msg.hide": {
      const id = resolve(["id"]); if (id.err) return id.err;
      put(["id"], id.v);
      break;
    }
    case "react.set": case "react.del": case "vote.set": case "vote.del": {
      const mid = resolve(["message_id"]); if (mid.err) return mid.err;
      put(["message_id"], mid.v);
      break;
    }
    case "read.add":
      if (op.rows !== undefined && !Array.isArray(op.rows)) return "bad rows";
      break;
    case "chat.rename": {
      const cid = resolve(["id", "chat_id"]); if (cid.err) return cid.err;
      put(["id", "chat_id"], cid.v);
      const title = field(["title"]); if (title.err) return title.err;
      if (!title.present || typeof title.v !== "string" || !title.v.trim() || title.v.length > 200) return "bad title";
      setField(["title"], title.v);
      break;
    }
    case "chat.meta": {
      const cid = resolve(["chat_id", "id"]); if (cid.err) return cid.err;
      put(["chat_id", "id"], cid.v);
      /* avatar: клиент шлёт сжатый data-URL (обычно 10–40 КБ base64); старый лимит 800 символов отклонял все фото. */
      for (const [keys, max] of [[["title"], 200], [["description"], 4000], [["avatar"], 300000], [["privacy"], 20], [["inviteLink", "invite_link"], 200]]) {
        const f = field(keys); if (f.err) return f.err;
        if (!f.present) continue;
        if (f.v !== null && (typeof f.v !== "string" || f.v.length > max)) return "bad " + keys[0];
        if (keys[0] === "privacy" && f.v !== null && !["public", "private"].includes(String(f.v))) return "bad privacy";
        if (keys[0] === "title" || keys[0] === "avatar" || keys[0] === "description" || keys[0] === "privacy") {
          op[keys[0]] = f.v; if (row) row[keys[0]] = f.v;
        } else {
          op.inviteLink = f.v; op.invite_link = f.v;
          if (row) { row.inviteLink = f.v; row.invite_link = f.v; }
        }
      }
      /* Видеоаватар и обои чата: ссылка на загруженный файл (uuid) или пресет preset:* */
      for (const keys of [["videoAvatar", "video_avatar"], ["wallpaper"]]) {
        const f = field(keys); if (f.err) return f.err;
        if (!f.present) continue;
        if (f.v !== null && (typeof f.v !== "string" || f.v.length > 128 || !/^[A-Za-z0-9:_-]+$/.test(f.v))) return "bad " + keys[0];
        if (keys[0] === "videoAvatar") {
          op.videoAvatar = f.v; op.video_avatar = f.v;
          if (row) { row.videoAvatar = f.v; row.video_avatar = f.v; }
        } else {
          op.wallpaper = f.v;
          if (row) row.wallpaper = f.v;
        }
      }
      const ad = field(["autoDeleteTimer", "auto_delete_timer"]); if (ad.err) return ad.err;
      if (ad.present) {
        const n = Number(ad.v);
        if (!Number.isFinite(n) || n < 0 || n > 31536000) return "bad autoDeleteTimer";
        op.autoDeleteTimer = n; op.auto_delete_timer = n;
        if (row) { row.autoDeleteTimer = n; row.auto_delete_timer = n; }
      }
      break;
    }
    case "chat.auto_delete": {
      const cid = resolve(["chat_id", "id"]); if (cid.err) return cid.err;
      put(["chat_id", "id"], cid.v);
      const t = field(["auto_delete_timer", "autoDeleteTimer"]); if (t.err) return t.err;
      const n = Number(t.present ? t.v : 0);
      if (!Number.isFinite(n) || n < 0 || n > 31536000) return "bad timer";
      setField(["auto_delete_timer", "autoDeleteTimer"], n);
      break;
    }
    case "chat.delete": {
      const cid = resolve(["chat_id", "id"]); if (cid.err) return cid.err;
      put(["chat_id", "id"], cid.v);
      break;
    }
    case "member.add": case "member.role": case "member.tag": case "member.remove": {
      const cid = resolve(["chat_id"]); if (cid.err) return cid.err;
      const uid = resolve(["user_id"]); if (uid.err) return uid.err;
      put(["chat_id"], cid.v); put(["user_id"], uid.v);
      break;
    }
    case "pinmsg.add": {
      const id = resolve(["id"], false); if (id.err) return id.err;
      const cid = resolve(["chat_id"]); if (cid.err) return cid.err;
      const mid = resolve(["message_id"]); if (mid.err) return mid.err;
      if (id.v) put(["id"], id.v);
      put(["chat_id"], cid.v); put(["message_id"], mid.v);
      break;
    }
    case "pinmsg.del": {
      const cid = resolve(["chat_id"]); if (cid.err) return cid.err;
      const mid = resolve(["message_id"]); if (mid.err) return mid.err;
      put(["chat_id"], cid.v); put(["message_id"], mid.v);
      break;
    }
    case "pin.set": case "pin.del": case "archive.set": case "archive.del":
    case "mute.set": case "mute.del": case "draft.set": case "draft.del": {
      const cid = resolve(["chat_id"]); if (cid.err) return cid.err;
      put(["chat_id"], cid.v);
      break;
    }
    case "friend.add": case "friend.del": {
      /* friend_id и user_id — разные значения (кто добавляет / кого добавляют),
         поэтому resolve с проверкой на равенство не подходит: берём friend_id,
         а при отсутствии — user_id. */
      const fid = g(op, "friend_id") ?? g(op, "user_id");
      if (fid == null || String(fid) === "") return { err: "missing friend_id" };
      op.friend_id = String(fid); if (op.row) op.row.friend_id = String(fid);
      break;
    }
    case "story.update": case "story.del": {
      const id = resolve(["id"]); if (id.err) return id.err;
      put(["id"], id.v);
      break;
    }
    case "storyview.add": {
      const sid = resolve(["story_id"]); if (sid.err) return sid.err;
      put(["story_id"], sid.v);
      break;
    }
    case "storylike.set": {
      const sid = resolve(["story_id"]); if (sid.err) return sid.err;
      put(["story_id"], sid.v);
      const liked = field(["liked"]); if (liked.err) return "bad liked";
      setField(["liked"], liked.present && Number(liked.v) ? 1 : 0);
      break;
    }
    case "chat.upsert": {
      const id = resolve(["id"]); if (id.err) return id.err;
      put(["id"], id.v);
      const members = Array.isArray(op.members) ? op.members : (op.members = []);
      for (const m of members) {
        if (!m || typeof m !== "object") return "bad member";
        if (m.chat_id != null && String(m.chat_id) !== id.v) return "conflicting member chat_id";
        m.chat_id = id.v;
        const muid = m.user_id ?? m.id;
        if (!muid) return "bad member";
        m.user_id = String(muid);
      }
      break;
    }
    default:
      break;
  }
  return null;
}

function validateProfileFields(r, me) {
  if (r.name !== undefined && r.name !== null) {
    if (typeof r.name !== "string" || r.name.trim().length < 1 || r.name.length > 64) return { error: "bad name" };
  }
  if (r.username !== undefined && r.username !== null) {
    if (typeof r.username !== "string" || !/^[a-z0-9_.-]{4,24}$/i.test(r.username.trim())) return { error: "bad username" };
    const lower = r.username.trim().toLowerCase();
    if (db.prepare("SELECT 1 FROM users WHERE LOWER(username)=? AND id<>?").get(lower, me)) return { error: "username taken", status: 409 };
    r.username = lower;
  }
  if (r.status !== undefined && r.status !== null) {
    if (typeof r.status !== "string" || r.status.length > 140) return { error: "bad status" };
  }
  if (r.avatar !== undefined && r.avatar !== null) {
    if (typeof r.avatar !== "string" || r.avatar.length > 300000) return { error: "bad avatar" };
  }
  if (r.videoAvatar !== undefined && r.video_avatar === undefined) r.video_avatar = r.videoAvatar;
  delete r.videoAvatar;
  if (r.video_avatar !== undefined) {
    const v = r.video_avatar;
    if (v === null || v === "") r.video_avatar = null;
    else if (typeof v !== "string" || v.length > 128 || !/^[A-Za-z0-9:_-]+$/.test(v)) return { error: "bad video_avatar" };
    else if (!ownsFileRef(v, me)) return { error: "file_ref forbidden", status: 403 };
  }
  if (r.birthDate !== undefined && r.birth_date === undefined) r.birth_date = r.birthDate;
  delete r.birthDate;
  if (r.birth_date !== undefined) {
    const v = r.birth_date;
    if (v === null || v === "") r.birth_date = null;
    else {
      if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return { error: "bad birth_date" };
      const [y, m, d] = v.split("-").map(Number);
      const dt = new Date(Date.UTC(y, m - 1, d));
      if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return { error: "bad birth_date" };
      if (y < 1900 || dt.getTime() > Date.now()) return { error: "bad birth_date" };
      r.birth_date = v;
    }
  }
  if (r.birthDateDisplay !== undefined && r.birth_date_display === undefined) r.birth_date_display = r.birthDateDisplay;
  delete r.birthDateDisplay;
  if (r.birth_date_display !== undefined) {
    const v = r.birth_date_display;
    if (v === null || v === "") r.birth_date_display = "full";
    else if (!["full", "dayMonth", "age", "hidden"].includes(String(v))) return { error: "bad birth_date_display" };
  }
  if (r.profileStoriesAudience !== undefined && r.profile_stories_audience === undefined) r.profile_stories_audience = r.profileStoriesAudience;
  delete r.profileStoriesAudience;
  if (r.profile_stories_audience !== undefined) {
    const v = r.profile_stories_audience;
    if (v === null || v === "") r.profile_stories_audience = "all";
    else if (!["all", "friends", "none"].includes(String(v))) return { error: "bad profile_stories_audience" };
    else r.profile_stories_audience = String(v);
  }
  if (r.profileSavedStories !== undefined && r.profile_saved_stories === undefined) r.profile_saved_stories = r.profileSavedStories;
  delete r.profileSavedStories;
  if (r.profile_saved_stories !== undefined) {
    const v = r.profile_saved_stories;
    if (v === true || v === 1 || v === "1") r.profile_saved_stories = 1;
    else if (v === false || v === 0 || v === "0") r.profile_saved_stories = 0;
    else return { error: "bad profile_saved_stories" };
  }
  if (r.profileAvatarsVisibility !== undefined && r.profile_avatars_visibility === undefined) r.profile_avatars_visibility = r.profileAvatarsVisibility;
  delete r.profileAvatarsVisibility;
  if (r.profile_avatars_visibility !== undefined) {
    const v = r.profile_avatars_visibility;
    if (v === null || v === "") r.profile_avatars_visibility = "all";
    else if (!["all", "main"].includes(String(v))) return { error: "bad profile_avatars_visibility" };
    else r.profile_avatars_visibility = String(v);
  }
  if (r.pinnedChannelId !== undefined && r.pinned_channel_id === undefined) r.pinned_channel_id = r.pinnedChannelId;
  delete r.pinnedChannelId;
  if (r.pinned_channel_id !== undefined) {
    const v = r.pinned_channel_id;
    if (v === null || v === "") r.pinned_channel_id = null;
    else {
      if (typeof v !== "string" || v.length > 128) return { error: "bad pinned_channel_id" };
      if (!isOwnPublicChannel(me, v)) return { error: "Можно закрепить только свой публичный канал", status: 403 };
      r.pinned_channel_id = v;
    }
  }
  if (r.pinnedChannelVisibility !== undefined && r.pinned_channel_visibility === undefined) r.pinned_channel_visibility = r.pinnedChannelVisibility;
  delete r.pinnedChannelVisibility;
  if (r.pinned_channel_visibility !== undefined) {
    const v = r.pinned_channel_visibility;
    if (v === null || v === "") r.pinned_channel_visibility = "all";
    else if (!["all", "friends", "none"].includes(String(v))) return { error: "bad pinned_channel_visibility" };
    else r.pinned_channel_visibility = String(v);
  }
  return null;
}

/** Ссылки на файлы внутри extra: миниатюра фото и элементы альбома (extra.media). */
function collectExtraAssetRefs(extra) {
  const refs = [];
  const thumbs = [];
  let ex = extra;
  if (typeof extra === "string") { try { ex = JSON.parse(extra); } catch { ex = null; } }
  if (ex && typeof ex === "object") {
    if (typeof ex.thumbFileId === "string" && /^[0-9a-f-]{36}$/.test(ex.thumbFileId)) thumbs.push(ex.thumbFileId);
    if (Array.isArray(ex.media)) {
      for (const m of ex.media) {
        if (!m || typeof m !== "object") continue;
        if (typeof m.file_ref === "string" && /^[0-9a-f-]{36}$/.test(m.file_ref)) refs.push(m.file_ref);
        if (typeof m.thumbFileId === "string" && /^[0-9a-f-]{36}$/.test(m.thumbFileId)) thumbs.push(m.thumbFileId);
      }
    }
  }
  return { refs: [...new Set(refs)], thumbs: [...new Set(thumbs)] };
}
function extraReferencesFile(extra, fileRef) {
  const { refs, thumbs } = collectExtraAssetRefs(extra);
  return refs.includes(fileRef) || thumbs.includes(fileRef);
}
/** Доп. поля профиля: история аватаров, закреплённый канал и их приватность. */
function ensureProfileExtrasSchema(conn = db) {
  if (!conn) return;
  for (const sql of [
    "ALTER TABLE users ADD COLUMN profile_avatars_visibility TEXT DEFAULT 'all'",
    "ALTER TABLE users ADD COLUMN pinned_channel_id TEXT",
    "ALTER TABLE users ADD COLUMN pinned_channel_visibility TEXT DEFAULT 'all'",
  ]) { try { conn.exec(sql); } catch { /* уже есть */ } }
  try {
    conn.exec(`CREATE TABLE IF NOT EXISTS user_avatars(
      id TEXT PRIMARY KEY, user_id TEXT NOT NULL, avatar TEXT NOT NULL, created_at INTEGER NOT NULL
    )`);
    conn.exec("CREATE INDEX IF NOT EXISTS idx_user_avatars_user ON user_avatars(user_id, created_at DESC)");
    conn.exec("CREATE TABLE IF NOT EXISTS app_release_state(key TEXT PRIMARY KEY, value TEXT NOT NULL)");
  } catch { /* noop */ }
}
function saveAvatarHistory(userId, oldAvatar) {
  if (!userId || typeof oldAvatar !== "string" || !oldAvatar || oldAvatar.length > 300000) return;
  try {
    if (!/^data:image\//i.test(oldAvatar)) return;
    const dup = db.prepare("SELECT 1 FROM user_avatars WHERE user_id=? AND avatar=? LIMIT 1").get(userId, oldAvatar);
    if (dup) return;
    db.prepare("INSERT INTO user_avatars(id,user_id,avatar,created_at) VALUES(?,?,?,?)")
      .run(crypto.randomUUID(), userId, oldAvatar, now());
    db.prepare(`DELETE FROM user_avatars WHERE user_id=? AND id NOT IN (
      SELECT id FROM user_avatars WHERE user_id=? ORDER BY created_at DESC LIMIT 12
    )`).run(userId, userId);
  } catch (e) { console.warn("saveAvatarHistory:", e?.message || e); }
}
function normalizeAvatarVisibility(v) {
  return String(v || "") === "main" ? "main" : "all";
}
function normalizePinnedChannelVisibility(v) {
  const s = String(v || "");
  return ["all", "friends", "none"].includes(s) ? s : "all";
}
function isOwnPublicChannel(userId, channelId) {
  if (!userId || !channelId) return false;
  const ch = db.prepare("SELECT id, type, privacy FROM chats WHERE id=?").get(String(channelId));
  if (!ch || ch.type !== "channel" || ch.privacy !== "public") return false;
  const r = db.prepare("SELECT role FROM chat_members WHERE chat_id=? AND user_id=?").get(String(channelId), userId);
  return !!r && (r.role === "owner" || r.role === "admin");
}
/** Миграция poll_votes на составной ключ (message_id,user_id,option_id) для
 *  множественного выбора в опросах. Идемпотентно; старые голоса сохраняются. */
function migratePollVotesMulti(conn) {
  if (!conn) return;
  try {
    const info = conn.prepare("PRAGMA table_info(poll_votes)").all();
    if (!info.length) return;
    const pks = info.filter((c) => Number(c.pk) > 0).map((c) => String(c.name)).sort();
    if (pks.length === 3 && pks.join(",") === "message_id,option_id,user_id") return;
    conn.exec(`
      BEGIN;
      ALTER TABLE poll_votes RENAME TO poll_votes_old;
      CREATE TABLE poll_votes(message_id TEXT NOT NULL, user_id TEXT NOT NULL, option_id TEXT NOT NULL, created_at INTEGER NOT NULL, PRIMARY KEY(message_id, user_id, option_id));
      INSERT OR IGNORE INTO poll_votes(message_id,user_id,option_id,created_at)
        SELECT message_id,user_id,option_id,created_at FROM poll_votes_old;
      DROP TABLE poll_votes_old;
      COMMIT;
    `);
  } catch (e) {
    try { conn.exec("ROLLBACK"); } catch { /* noop */ }
    console.warn("poll_votes migration skipped:", e?.message || e);
  }
}

/** Проверяет структуру опроса до записи в БД: битый extra.poll больше не должен
 *  ронять рендер чата у всех участников (PollBubble ожидает question/options). */
function validatePollExtra(rawExtra) {
  let ex = rawExtra;
  if (typeof rawExtra === "string") {
    if (!rawExtra.trim()) return "bad poll";
    try { ex = JSON.parse(rawExtra); } catch { return "bad poll"; }
  }
  if (!ex || typeof ex !== "object" || Array.isArray(ex)) return "bad poll";
  const poll = ex.poll;
  if (!poll || typeof poll !== "object" || Array.isArray(poll)) return "bad poll";
  if (typeof poll.question !== "string" || !poll.question.trim() || poll.question.length > 1000) return "bad poll";
  if (poll.multiple !== undefined && typeof poll.multiple !== "boolean") return "bad poll";
  if (poll.anonymous !== undefined && typeof poll.anonymous !== "boolean") return "bad poll";
  if (poll.allowAddOptions !== undefined && typeof poll.allowAddOptions !== "boolean") return "bad poll";
  if (!Array.isArray(poll.options) || poll.options.length < 2 || poll.options.length > 20) return "bad poll";
  const ids = new Set();
  for (const o of poll.options) {
    if (!o || typeof o !== "object" || Array.isArray(o)) return "bad poll";
    if (typeof o.id !== "string" || !o.id || o.id.length > 64 || ids.has(o.id)) return "bad poll";
    if (typeof o.text !== "string" || !o.text.trim() || o.text.length > 300) return "bad poll";
    ids.add(o.id);
  }
  return null;
}

function applyOp(op) {
  const deferredFileCleanup = [];
  const applyTransaction = db.transaction(() => {
  try {
    switch (op.kind) {
    case "user.upsert": {
      const r = op.row ?? op;
      db.prepare(`INSERT INTO users(id,name,username,pass_hash,salt,avatar,video_avatar,birth_date,birth_date_display,profile_stories_audience,profile_saved_stories,status,created_at,last_seen,terms_accepted,privacy_accepted,legal_version,legal_accepted_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
        ON CONFLICT(id) DO UPDATE SET name=excluded.name, username=excluded.username, avatar=excluded.avatar, video_avatar=excluded.video_avatar, birth_date=excluded.birth_date, birth_date_display=excluded.birth_date_display, profile_stories_audience=excluded.profile_stories_audience, profile_saved_stories=excluded.profile_saved_stories, status=excluded.status, last_seen=excluded.last_seen`)
        .run(r.id, r.name, r.username, r.pass_hash ?? "", r.salt ?? "", r.avatar ?? null, r.video_avatar ?? null, r.birth_date ?? null, r.birth_date_display ?? "full", r.profile_stories_audience ?? "all", r.profile_saved_stories ?? 1, r.status ?? "", r.created_at ?? now(), r.last_seen ?? 0, r.terms_accepted ?? 0, r.privacy_accepted ?? 0, r.legal_version ?? "", r.legal_accepted_at ?? 0);
      break;
    }
    case "user.patch": {
      const r = op.row ?? op;
      const prevAvatarRow = db.prepare("SELECT avatar FROM users WHERE id=?").get(r.id);
      db.prepare(`UPDATE users SET name=COALESCE(?,name), username=COALESCE(?,username), status=COALESCE(?,status),
        avatar=COALESCE(?,avatar), last_seen=COALESCE(?,last_seen) WHERE id=?`)
        .run(r.name ?? null, r.username ?? null, r.status ?? null, r.avatar ?? null, r.last_seen ?? null, r.id);
      if (Object.prototype.hasOwnProperty.call(r, "avatar")) {
        const nextAvatar = r.avatar ?? null;
        if (prevAvatarRow && prevAvatarRow.avatar && prevAvatarRow.avatar !== nextAvatar) saveAvatarHistory(r.id, prevAvatarRow.avatar);
        if (r.avatar === null) db.prepare("UPDATE users SET avatar=NULL WHERE id=?").run(r.id);
      }
      if (Object.prototype.hasOwnProperty.call(r, "profile_avatars_visibility") && r.profile_avatars_visibility !== undefined) {
        db.prepare("UPDATE users SET profile_avatars_visibility=? WHERE id=?").run(normalizeAvatarVisibility(r.profile_avatars_visibility), r.id);
      }
      if (Object.prototype.hasOwnProperty.call(r, "pinned_channel_id") && r.pinned_channel_id !== undefined) {
        db.prepare("UPDATE users SET pinned_channel_id=? WHERE id=?").run(r.pinned_channel_id ?? null, r.id);
      }
      if (Object.prototype.hasOwnProperty.call(r, "pinned_channel_visibility") && r.pinned_channel_visibility !== undefined) {
        db.prepare("UPDATE users SET pinned_channel_visibility=? WHERE id=?").run(normalizePinnedChannelVisibility(r.pinned_channel_visibility), r.id);
      }
      if (Object.prototype.hasOwnProperty.call(r, "video_avatar") && r.video_avatar !== undefined) {
        db.prepare("UPDATE users SET video_avatar=? WHERE id=?").run(r.video_avatar ?? null, r.id);
      }
      if (Object.prototype.hasOwnProperty.call(r, "birth_date") && r.birth_date !== undefined) {
        db.prepare("UPDATE users SET birth_date=? WHERE id=?").run(r.birth_date ?? null, r.id);
      }
      if (Object.prototype.hasOwnProperty.call(r, "birth_date_display") && r.birth_date_display !== undefined) {
        db.prepare("UPDATE users SET birth_date_display=? WHERE id=?").run(r.birth_date_display ?? "full", r.id);
      }
      if (Object.prototype.hasOwnProperty.call(r, "profile_stories_audience") && r.profile_stories_audience !== undefined) {
        db.prepare("UPDATE users SET profile_stories_audience=? WHERE id=?").run(r.profile_stories_audience ?? "all", r.id);
      }
      if (Object.prototype.hasOwnProperty.call(r, "profile_saved_stories") && r.profile_saved_stories !== undefined) {
        db.prepare("UPDATE users SET profile_saved_stories=? WHERE id=?").run(Number(r.profile_saved_stories) ? 1 : 0, r.id);
      }
      break;
    }
    case "msg.upsert": {
      const r = op.row ?? op;
      const prevFiles = db.prepare("SELECT file_ref, extra FROM messages WHERE id=?").get(r.id);
      const oldFileRef = prevFiles?.file_ref ? String(prevFiles.file_ref) : "";
      const oldThumbId = String(parseExtraSafe(prevFiles?.extra).thumbFileId || "");
      /* Шардирование сообщений по chat_id: все сообщения чата на одном шарде для
         эффективного чтения истории. Активность пользователя — на шарде пользователя. */
      const shardDb = SHARD_COUNT <= 1 ? db : getShardDbForChat(r.chat_id);
      const userShardDb = SHARD_COUNT <= 1 ? db : getShardDb(r.sender_id);
      shardDb.prepare(`INSERT INTO messages(id,chat_id,sender_id,kind,text,file_name,file_mime,file_data,file_ref,created_at,reply_to,edited,forwarded_from,extra,scheduled_ts,thread_post_id)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
        ON CONFLICT(id) DO UPDATE SET text=excluded.text, file_name=excluded.file_name, file_mime=excluded.file_mime,
        file_data=COALESCE(excluded.file_data,messages.file_data), file_ref=COALESCE(excluded.file_ref,messages.file_ref),
        reply_to=excluded.reply_to, edited=excluded.edited, forwarded_from=excluded.forwarded_from, extra=excluded.extra, scheduled_ts=excluded.scheduled_ts`)
        .run(r.id, r.chat_id, r.sender_id, r.kind ?? "text", r.text ?? "", r.file_name ?? null, r.file_mime ?? null,
          r.file_data ?? null, r.file_ref ?? null, r.created_at ?? now(), r.reply_to ?? null, r.edited ?? 0, r.forwarded_from ?? null, r.extra ?? null, scheduledTsOf(r.extra ?? null), r.thread_post_id ?? null);
      if (oldFileRef) deleteFileRef(oldFileRef, deferredFileCleanup);
      if (/^[0-9a-f-]{36}$/.test(oldThumbId)) deleteFileRef(oldThumbId, deferredFileCleanup);
      /* Инкрементальный подсчёт активности пользователя для daily stats (в шард пользователя) */
      try {
        const msgDate = new Date((r.created_at ?? now())).toISOString().split('T')[0];
        userShardDb.prepare(`
          INSERT INTO user_activity_daily(user_id, date, messages_count, last_activity)
          VALUES(?, ?, 1, ?)
          ON CONFLICT(user_id, date) DO UPDATE SET
            messages_count = messages_count + 1,
            last_activity = excluded.last_activity
        `).run(r.sender_id, msgDate, r.created_at ?? now());
      } catch { /* игнорируем ошибки подсчёта статистики */ }
      break;
    }
    case "msg.hide": {
      const r = op.row && typeof op.row === "object" ? op.row : op;
      const id = String(g(op, "id") || r.id || "");
      const uid = String(r.user_id || op.user_id || "");
      if (id && uid) {
        db.prepare("INSERT OR REPLACE INTO message_hides(message_id,user_id,hidden_at) VALUES(?,?,?)").run(id, uid, Number(r.hidden_at ?? op.hidden_at) || now());
      }
      break;
    }
    case "msg.delete": {
      const id = g(op, "id");
      /* Удаление поста удаляет и комментарии под ним (вместе с их реакциями/голосами/файлами). */
      const toDelete = [id, ...db.prepare("SELECT id FROM messages WHERE thread_post_id=?").all(id).map((r) => String(r.id))];
      for (const mid of toDelete) {
        const msg = db.prepare("SELECT file_ref, extra FROM messages WHERE id=?").get(mid);
        for (const t of ["reactions", "message_reads", "message_deliveries", "poll_votes", "message_hides"]) {
          db.prepare(`DELETE FROM ${t} WHERE message_id=?`).run(mid);
        }
        db.prepare("DELETE FROM pinned_messages WHERE message_id=?").run(mid);
        db.prepare("DELETE FROM messages WHERE id=?").run(mid);
        try { db.prepare("UPDATE spam_reports SET status='resolved', resolved_at=?, resolution='message_deleted' WHERE status='open' AND (message_id=? OR (target_type='message' AND target_id=?))").run(now(), mid, mid); } catch { /* optional */ }
        if (msg && msg.file_ref) deleteFileRef(msg.file_ref, deferredFileCleanup);
        try {
          const thumbId = String(parseExtraSafe(msg && msg.extra).thumbFileId || "");
          if (/^[0-9a-f-]{36}$/.test(thumbId)) deleteFileRef(thumbId, deferredFileCleanup);
        } catch { /* thumb cleanup best effort */ }
      }
      break;
    }
    case "msg.update": {
      const prevFiles = db.prepare("SELECT file_ref, extra FROM messages WHERE id=?").get(op.id);
      const oldFileRef = prevFiles?.file_ref ? String(prevFiles.file_ref) : "";
      const oldThumbId = String(parseExtraSafe(prevFiles?.extra).thumbFileId || "");
      const newRef = op.fileRef != null ? String(op.fileRef) : null;
      const replaceData = typeof op.fileData === "string" && op.fileData.length > 0;
      if (newRef) {
        db.prepare(`UPDATE messages SET text=COALESCE(?,text), file_name=COALESCE(?,file_name), file_mime=COALESCE(?,file_mime),
          file_data=?, file_ref=?, extra=COALESCE(?,extra),
          scheduled_ts=CASE WHEN ? IS NULL THEN scheduled_ts ELSE ? END, edited=1 WHERE id=?`)
          .run(op.text ?? null, op.fileName ?? null, op.fileMime ?? null, op.fileData ?? null, newRef, op.extra ?? null, op.extra ?? null, scheduledTsOf(op.extra ?? null), op.id);
      } else if (replaceData) {
        db.prepare(`UPDATE messages SET text=COALESCE(?,text), file_name=COALESCE(?,file_name), file_mime=COALESCE(?,file_mime),
          file_data=?, file_ref=NULL, extra=COALESCE(?,extra),
          scheduled_ts=CASE WHEN ? IS NULL THEN scheduled_ts ELSE ? END, edited=1 WHERE id=?`)
          .run(op.text ?? null, op.fileName ?? null, op.fileMime ?? null, op.fileData ?? null, op.extra ?? null, op.extra ?? null, scheduledTsOf(op.extra ?? null), op.id);
      } else {
        db.prepare(`UPDATE messages SET text=COALESCE(?,text), file_name=COALESCE(?,file_name), file_mime=COALESCE(?,file_mime),
          extra=COALESCE(?,extra),
          scheduled_ts=CASE WHEN ? IS NULL THEN scheduled_ts ELSE ? END, edited=1 WHERE id=?`)
          .run(op.text ?? null, op.fileName ?? null, op.fileMime ?? null, op.extra ?? null, op.extra ?? null, scheduledTsOf(op.extra ?? null), op.id);
      }
      if (oldFileRef) deleteFileRef(oldFileRef, deferredFileCleanup);
      if (/^[0-9a-f-]{36}$/.test(oldThumbId)) deleteFileRef(oldThumbId, deferredFileCleanup);
      break;
    }
    case "react.set":
      db.prepare(`INSERT INTO reactions(message_id,user_id,emoji,created_at) VALUES(?,?,?,?)
        ON CONFLICT(message_id,user_id) DO UPDATE SET emoji=excluded.emoji`)
        .run(g(op, "message_id"), g(op, "user_id"), g(op, "emoji"), now());
      break;
    case "react.del":
      db.prepare("DELETE FROM reactions WHERE message_id=? AND user_id=?").run(g(op, "message_id"), g(op, "user_id"));
      break;
    case "read.add":
      for (const r of op.rows ?? []) {
        db.prepare("INSERT OR IGNORE INTO message_reads(message_id,user_id,read_at) VALUES(?,?,?)").run(r.message_id, r.user_id, now());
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
      db.prepare("INSERT OR IGNORE INTO chats(id,type,title,avatar,video_avatar,description,privacy,invite_link,wallpaper,created_by,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)")
        .run(r.id, r.type, r.title ?? null, r.avatar ?? null, r.video_avatar ?? null, r.description ?? "", r.privacy ?? "public", r.invite_link ?? null, r.wallpaper ?? null, r.created_by ?? null, r.created_at ?? now());
      for (const m of members) {
        /* chat_id участника всегда равен id чата операции (никаких «подсадок» в чужой чат). */
        db.prepare("INSERT OR IGNORE INTO chat_members(chat_id,user_id,role,joined_at) VALUES(?,?,?,?)")
          .run(r.id, m.user_id ?? m.id, m.role ?? "member", m.joined_at ?? now());
      }
      break;
    }
    case "chat.rename":
      db.prepare("UPDATE chats SET title=? WHERE id=?").run(op.title, op.id);
      break;
    case "chat.auto_delete": {
      const cid = g(op, "chat_id") ?? g(op, "id");
      db.prepare("UPDATE chats SET auto_delete_timer=? WHERE id=?").run(Number(g(op, "auto_delete_timer") ?? g(op, "autoDeleteTimer") ?? 0) || 0, cid);
      break;
    }
    case "chat.meta": {
      const cid = g(op, "chat_id");
      const ti = g(op, "title"); if (ti != null) db.prepare("UPDATE chats SET title=? WHERE id=?").run(ti, cid);
      const hasAvatar = Object.prototype.hasOwnProperty.call(op, "avatar") || !!(op.row && Object.prototype.hasOwnProperty.call(op.row, "avatar"));
      if (hasAvatar) db.prepare("UPDATE chats SET avatar=? WHERE id=?").run(op.avatar ?? (op.row ? op.row.avatar : null) ?? null, cid);
      const de = g(op, "description"); if (de != null) db.prepare("UPDATE chats SET description=? WHERE id=?").run(de, cid);
      const pr = g(op, "privacy"); if (pr != null) db.prepare("UPDATE chats SET privacy=? WHERE id=?").run(pr, cid);
      if ("inviteLink" in op) db.prepare("UPDATE chats SET invite_link=? WHERE id=?").run(op.inviteLink, cid);
      if ("autoDeleteTimer" in op) db.prepare("UPDATE chats SET auto_delete_timer=? WHERE id=?").run(Number(op.autoDeleteTimer) || 0, cid);
      const va = op.video_avatar !== undefined ? op.video_avatar : (op.videoAvatar !== undefined ? op.videoAvatar : undefined);
      if (va !== undefined) db.prepare("UPDATE chats SET video_avatar=? WHERE id=?").run(va, cid);
      if (Object.prototype.hasOwnProperty.call(op, "wallpaper") && op.wallpaper !== undefined) db.prepare("UPDATE chats SET wallpaper=? WHERE id=?").run(op.wallpaper, cid);
      break;
    }
    case "member.role":
      db.prepare("UPDATE chat_members SET role=? WHERE chat_id=? AND user_id=?")
        .run(g(op, "role"), g(op, "chat_id"), g(op, "user_id"));
      break;
    case "member.tag":
      db.prepare("UPDATE chat_members SET tag=? WHERE chat_id=? AND user_id=?")
        .run(String(g(op, "tag") || ""), g(op, "chat_id"), g(op, "user_id"));
      break;
    case "chat.delete": {
      const cid = g(op, "chat_id");
      const scope = String(op.scope ?? (op.row && op.row.scope) ?? "all");
      if (scope !== "me") {
        const cht = db.prepare("SELECT type FROM chats WHERE id=?").get(cid);
        const cnt = Number(db.prepare("SELECT COUNT(*) AS n FROM chat_members WHERE chat_id=?").get(cid)?.n || 0);
        if (cht && cht.type === "direct" && cnt <= 1) break;
      }
      if (scope === "me") {
        const uid = String(op.actor_id ?? op.user_id ?? (op.row && (op.row.actor_id ?? op.row.user_id)) ?? "");
        if (!cid || !uid) break;
        const nowTs = now();
        db.prepare("INSERT OR IGNORE INTO message_hides(message_id,user_id,hidden_at) SELECT id, ?, ? FROM messages WHERE chat_id=?").run(uid, nowTs, cid);
        db.prepare("INSERT OR REPLACE INTO deleted_chats(user_id,chat_id,deleted_at) VALUES(?,?,?)").run(uid, cid, nowTs);
        try { db.prepare("DELETE FROM drafts WHERE user_id=? AND chat_id=?").run(uid, cid); } catch { /* optional */ }
        try { db.prepare("DELETE FROM pinned_chats WHERE user_id=? AND chat_id=?").run(uid, cid); } catch { /* optional */ }
        try { db.prepare("DELETE FROM archived_chats WHERE user_id=? AND chat_id=?").run(uid, cid); } catch { /* optional */ }
        try { db.prepare("DELETE FROM muted_chats WHERE user_id=? AND chat_id=?").run(uid, cid); } catch { /* optional */ }
        break;
      }
      const msgs = db.prepare("SELECT id, file_ref, extra FROM messages WHERE chat_id=?").all(cid);
      const refs = msgs.map((r) => r.file_ref).filter(Boolean);
      const thumbs = msgs.map((r) => String(parseExtraSafe(r.extra).thumbFileId || "")).filter((x) => /^[0-9a-f-]{36}$/.test(x));
      for (const t of ["reactions", "message_reads", "message_deliveries", "poll_votes", "message_hides", "pinned_messages"]) {
        db.prepare(`DELETE FROM ${t} WHERE message_id IN (SELECT id FROM messages WHERE chat_id=?)`).run(cid);
      }
      try {
        db.prepare("DELETE FROM story_views WHERE story_id IN (SELECT id FROM stories WHERE chat_id=?)").run(cid);
        db.prepare("DELETE FROM story_likes WHERE story_id IN (SELECT id FROM stories WHERE chat_id=?)").run(cid);
        db.prepare("DELETE FROM stories WHERE chat_id=?").run(cid);
      } catch { /* optional table */ }
      try { db.prepare("DELETE FROM live_comments WHERE live_id IN (SELECT id FROM chat_lives WHERE chat_id=?)").run(cid); } catch { /* optional table */ }
      for (const t of ["messages", "chat_members", "pinned_messages", "drafts", "chat_folder_chats", "pinned_chats", "archived_chats", "muted_chats", "deleted_chats", "chat_flags", "support_tickets", "chat_mutes", "chat_bans", "chat_lives"]) {
        try { db.prepare(`DELETE FROM ${t} WHERE chat_id=?`).run(cid); } catch { /* optional table */ }
      }
      db.prepare("DELETE FROM chats WHERE id=?").run(cid);
      try { db.prepare("UPDATE spam_reports SET status='resolved', resolved_at=?, resolution='chat_deleted' WHERE status='open' AND (chat_id=? OR (target_type='chat' AND target_id=?))").run(now(), cid, cid); } catch { /* optional */ }
      for (const ref of refs) deleteFileRef(ref, deferredFileCleanup);
      for (const thumbId of thumbs) deleteFileRef(thumbId, deferredFileCleanup);
      break;
    }
    case "member.add": {
      const r = op.row ?? op;
      db.prepare("INSERT OR IGNORE INTO chat_members(chat_id,user_id,role,joined_at) VALUES(?,?,?,?)")
        .run(g(op, "chat_id"), g(op, "user_id"), g(op, "role") ?? "member", g(op, "joined_at") ?? now());
      break;
    }
    case "member.remove": {
      const cid = String(g(op, "chat_id") || "");
      const uid = String(g(op, "user_id") || "");
      const cht = db.prepare("SELECT type FROM chats WHERE id=?").get(cid);
      if (cht && (cht.type === "group" || cht.type === "channel")) {
        const tRole = db.prepare("SELECT role FROM chat_members WHERE chat_id=? AND user_id=?").get(cid, uid)?.role;
        if (tRole === "owner") {
          const nextAdmin = db.prepare(
            "SELECT user_id FROM chat_members WHERE chat_id=? AND user_id<>? AND role='admin' ORDER BY joined_at ASC LIMIT 1"
          ).get(cid, uid);
          if (!nextAdmin) {
            deleteChatCascade(cid);
            break;
          }
          db.prepare("UPDATE chat_members SET role='owner' WHERE chat_id=? AND user_id=?").run(cid, nextAdmin.user_id);
        }
      }
      db.prepare("DELETE FROM chat_members WHERE chat_id=? AND user_id=?").run(cid, uid);
      if (cht && (cht.type === "group" || cht.type === "channel")) {
        const left = Number(db.prepare("SELECT COUNT(*) AS n FROM chat_members WHERE chat_id=?").get(cid)?.n || 0);
        if (left <= 0) deleteChatCascade(cid);
      }
      break;
    }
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
    case "vote.set": {
      const mid = String(g(op, "message_id") ?? "");
      const uid = String(g(op, "user_id") ?? "");
      const oid = String(g(op, "option_id") ?? "");
      if (!mid || !uid || !oid) break;
      let multiple = false;
      try {
        const msgRow = db.prepare("SELECT extra FROM messages WHERE id=?").get(mid);
        multiple = !!parseExtraSafe(msgRow && msgRow.extra).poll?.multiple;
      } catch { /* noop */ }
      if (!multiple) db.prepare("DELETE FROM poll_votes WHERE message_id=? AND user_id=?").run(mid, uid);
      db.prepare("INSERT OR REPLACE INTO poll_votes(message_id,user_id,option_id,created_at) VALUES(?,?,?,?)")
        .run(mid, uid, oid, now());
      break;
    }
    case "vote.del": {
      const mid = String(g(op, "message_id") ?? "");
      const uid = String(g(op, "user_id") ?? "");
      const oid = op.option_id != null ? String(op.option_id) : (g(op, "option_id") != null ? String(g(op, "option_id")) : "");
      if (oid) db.prepare("DELETE FROM poll_votes WHERE message_id=? AND user_id=? AND option_id=?").run(mid, uid, oid);
      else db.prepare("DELETE FROM poll_votes WHERE message_id=? AND user_id=?").run(mid, uid);
      break;
    }
    case "poll.addOption": {
      const mid = String(g(op, "message_id") ?? "");
      const oid = String(g(op, "option_id") ?? "");
      const text = String(g(op, "text") ?? "").trim().slice(0, 300);
      if (!mid || !oid || !text) break;
      const msgRow = db.prepare("SELECT extra, kind FROM messages WHERE id=?").get(mid);
      if (!msgRow || msgRow.kind !== "poll") break;
      const ex = parseExtraSafe(msgRow.extra);
      const poll = ex.poll;
      if (!poll || !Array.isArray(poll.options) || poll.options.length >= 20) break;
      if (poll.options.some((o) => String(o?.id ?? o) === oid)) break;
      poll.options.push({ id: oid, text });
      db.prepare("UPDATE messages SET extra=?, updated_at=? WHERE id=?").run(JSON.stringify({ ...ex, poll }), now(), mid);
      break;
    }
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
      db.prepare("INSERT OR IGNORE INTO stories(id,user_id,data,caption,created_at,duration_h,privacy,saved,chat_id) VALUES(?,?,?,?,?,?,?,?,?)")
        .run(r.id, r.user_id, r.data, r.caption ?? null, r.created_at ?? now(), r.duration_h ?? 24, r.privacy ?? "all", r.saved ?? 0, r.chat_id ?? null);
      break;
    }
    case "chat.mute": {
      db.prepare(`INSERT INTO chat_mutes(chat_id,user_id,muted_until,muted_by,muted_at) VALUES(?,?,?,?,?)
        ON CONFLICT(chat_id,user_id) DO UPDATE SET muted_until=excluded.muted_until, muted_by=excluded.muted_by, muted_at=excluded.muted_at`)
        .run(g(op, "chat_id"), g(op, "user_id"), Number(g(op, "muted_until") ?? 0) || 0, g(op, "muted_by") ?? null, Number(g(op, "muted_at")) || now());
      break;
    }
    case "chat.unmute":
      db.prepare("DELETE FROM chat_mutes WHERE chat_id=? AND user_id=?").run(g(op, "chat_id"), g(op, "user_id"));
      break;
    case "chat.ban": {
      const cid = g(op, "chat_id"), uid = g(op, "user_id");
      db.prepare("INSERT OR REPLACE INTO chat_bans(chat_id,user_id,banned_by,banned_at,reason) VALUES(?,?,?,?,?)")
        .run(cid, uid, g(op, "banned_by") ?? null, Number(g(op, "banned_at")) || now(), String(g(op, "reason") ?? "").slice(0, 200));
      db.prepare("DELETE FROM chat_members WHERE chat_id=? AND user_id=?").run(cid, uid);
      db.prepare("DELETE FROM chat_mutes WHERE chat_id=? AND user_id=?").run(cid, uid);
      break;
    }
    case "chat.unban":
      db.prepare("DELETE FROM chat_bans WHERE chat_id=? AND user_id=?").run(g(op, "chat_id"), g(op, "user_id"));
      break;
    case "story.update":
      db.prepare("UPDATE stories SET saved=? WHERE id=?").run(op.saved ?? 0, op.id);
      break;
    case "story.del": {
      const id = g(op, "id");
      db.prepare("DELETE FROM stories WHERE id=?").run(id);
      db.prepare("DELETE FROM story_views WHERE story_id=?").run(id);
      db.prepare("DELETE FROM story_likes WHERE story_id=?").run(id);
      break;
    }
    case "storyview.add": {
      const r = op.row ?? op;
      db.prepare("INSERT OR IGNORE INTO story_views(story_id,user_id,viewed_at) VALUES(?,?,?)")
        .run(r.story_id, r.user_id, r.viewed_at ?? now());
      break;
    }
    case "storylike.set": {
      const r = op.row ?? op;
      if (!r.story_id || !r.user_id) break;
      if (Number(r.liked)) db.prepare("INSERT OR REPLACE INTO story_likes(story_id,user_id,liked_at) VALUES(?,?,?)").run(r.story_id, r.user_id, Number(r.liked_at) || now());
      else db.prepare("DELETE FROM story_likes WHERE story_id=? AND user_id=?").run(r.story_id, r.user_id);
      break;
    }
    case "contact.set": {
      const owner = String(g(op, "owner_id") ?? op.owner_id ?? "");
      const target = String(g(op, "user_id") ?? op.user_id ?? "");
      const name = String(g(op, "name") ?? op.name ?? "").trim();
      if (!owner || !target) break;
      if (name) db.prepare("INSERT INTO contact_names(owner_id,target_user_id,name,updated_at) VALUES(?,?,?,?) ON CONFLICT(owner_id,target_user_id) DO UPDATE SET name=excluded.name, updated_at=excluded.updated_at").run(owner, target, name, Number(g(op, "updated_at") ?? op.updated_at) || now());
      else db.prepare("DELETE FROM contact_names WHERE owner_id=? AND target_user_id=?").run(owner, target);
      try { invalidatePresenceContacts(); } catch { /* noop */ }
      break;
    }
    case "phonecontact.set": {
      const owner = String(g(op, "owner_id") ?? op.owner_id ?? "");
      const key = normalizePhoneKey(g(op, "phone") ?? op.phone);
      const name = String(g(op, "name") ?? op.name ?? "").trim();
      if (!owner || !key) break;
      if (name) db.prepare("INSERT INTO phone_contacts(owner_id,phone,name,updated_at) VALUES(?,?,?,?) ON CONFLICT(owner_id,phone) DO UPDATE SET name=excluded.name, updated_at=excluded.updated_at").run(owner, key, name, Number(g(op, "updated_at") ?? op.updated_at) || now());
      else db.prepare("DELETE FROM phone_contacts WHERE owner_id=? AND phone=?").run(owner, key);
      try { invalidatePresenceContacts(); } catch { /* noop */ }
      break;
    }
    case "phonecontacts.sync": {
      const owner = String(op.owner_id ?? g(op, "owner_id") ?? "");
      if (!owner) break;
      const list = Array.isArray(op.contacts) ? op.contacts.slice(0, 2000) : [];
      db.prepare("DELETE FROM phone_contacts WHERE owner_id=?").run(owner);
      const ts = now();
      for (const c of list) {
        if (!c || typeof c !== "object") continue;
        const key = normalizePhoneKey(c.phone);
        const name = String(c.name || "").trim().slice(0, 100);
        if (!key || !name) continue;
        db.prepare("INSERT OR REPLACE INTO phone_contacts(owner_id,phone,name,updated_at) VALUES(?,?,?,?)").run(owner, key, name, ts);
      }
      try { invalidatePresenceContacts(); } catch { /* noop */ }
      break;
    }
    case "settings.upsert": {
      const r = op.row ?? op;
      const cur = db.prepare("SELECT theme, sound, notifications, glass, calls_seen, prefs FROM settings WHERE user_id=?").get(r.user_id);
      db.prepare(`INSERT INTO settings(user_id,theme,sound,notifications,glass,calls_seen,prefs) VALUES(?,?,?,?,?,?,?)
        ON CONFLICT(user_id) DO UPDATE SET theme=excluded.theme, sound=excluded.sound, notifications=excluded.notifications,
        glass=excluded.glass, calls_seen=excluded.calls_seen, prefs=excluded.prefs`)
        .run(r.user_id, r.theme ?? cur?.theme ?? "midnight", r.sound ?? cur?.sound ?? 1, r.notifications ?? cur?.notifications ?? 1,
          r.glass ?? cur?.glass ?? 1, r.calls_seen ?? cur?.calls_seen ?? 0, r.prefs ?? cur?.prefs ?? "{}");
      /* Инвалидация кэша prefs-sets: смена hideLastSeen/readReceipts применяется сразу */
      prefsSetsCache = null;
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
  });
  applyTransaction();
  for (const [id, isS3] of deferredFileCleanup) {
    try { unlinkFileRef(id, isS3); } catch (e) { console.warn("File cleanup failed:", e.message); }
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
/* Инициализация восстановленной БД: применяет идемпотентные ALTER-миграции.
   Раньше этой функции не существовало, и вызовы в recover/restore падали
   с ReferenceError (recover после этого создавал ПУСТУЮ базу вместо бэкапа!). */
function initializeDatabase() {
  /* Восстановленное/новое соединение должно иметь тот же ulower, что и стартовое. */
  try { db.function("ulower", { deterministic: true }, (s) => String(s ?? "").toLowerCase()); } catch { /* noop */ }
  const migrations = [
    "ALTER TABLE messages ADD COLUMN reply_to TEXT",
    "ALTER TABLE messages ADD COLUMN edited INTEGER DEFAULT 0",
    "ALTER TABLE messages ADD COLUMN forwarded_from TEXT",
    "ALTER TABLE messages ADD COLUMN extra TEXT",
    "ALTER TABLE settings ADD COLUMN prefs TEXT DEFAULT '{}'",
    "ALTER TABLE users ADD COLUMN last_seen INTEGER DEFAULT 0",
    "ALTER TABLE users ADD COLUMN video_avatar TEXT",
    "ALTER TABLE users ADD COLUMN birth_date TEXT",
    "ALTER TABLE users ADD COLUMN birth_date_display TEXT DEFAULT 'full'",
    "ALTER TABLE users ADD COLUMN profile_stories_audience TEXT DEFAULT 'all'",
    "ALTER TABLE users ADD COLUMN profile_saved_stories INTEGER DEFAULT 1",
    "ALTER TABLE user_music ADD COLUMN position INTEGER DEFAULT 0",
    "ALTER TABLE chats ADD COLUMN video_avatar TEXT",
    "ALTER TABLE chats ADD COLUMN wallpaper TEXT",
    "ALTER TABLE stories ADD COLUMN saved INTEGER DEFAULT 0",
    "ALTER TABLE chats ADD COLUMN avatar TEXT",
    "ALTER TABLE chats ADD COLUMN description TEXT DEFAULT ''",
    "ALTER TABLE chats ADD COLUMN privacy TEXT DEFAULT 'public'",
    "ALTER TABLE chats ADD COLUMN invite_link TEXT",
    "ALTER TABLE chats ADD COLUMN auto_delete_timer INTEGER DEFAULT 0",
    "ALTER TABLE sessions ADD COLUMN id TEXT",
    "ALTER TABLE sessions ADD COLUMN ua TEXT DEFAULT ''",
    "ALTER TABLE sessions ADD COLUMN device_id TEXT",
  "ALTER TABLE sessions ADD COLUMN platform TEXT",
  "ALTER TABLE ws_tokens ADD COLUMN sid TEXT",
    "ALTER TABLE messages ADD COLUMN file_ref TEXT",
    "ALTER TABLE users ADD COLUMN push_enabled INTEGER DEFAULT 1",
    "ALTER TABLE users ADD COLUMN email TEXT",
    "ALTER TABLE users ADD COLUMN email_verified INTEGER DEFAULT 0",
    "ALTER TABLE users ADD COLUMN verification_token TEXT",
    "ALTER TABLE users ADD COLUMN verification_expires INTEGER",
    "ALTER TABLE users ADD COLUMN reset_token TEXT",
    "ALTER TABLE users ADD COLUMN reset_expires INTEGER",
    "ALTER TABLE users ADD COLUMN failed_logins INTEGER DEFAULT 0",
    "ALTER TABLE users ADD COLUMN locked_until INTEGER DEFAULT 0",
    "ALTER TABLE users ADD COLUMN totp_secret TEXT",
    "ALTER TABLE users ADD COLUMN totp_enabled INTEGER DEFAULT 0",
  "ALTER TABLE users ADD COLUMN totp_last_counter INTEGER DEFAULT 0",
    "ALTER TABLE users ADD COLUMN terms_accepted INTEGER DEFAULT 0",
    "ALTER TABLE users ADD COLUMN privacy_accepted INTEGER DEFAULT 0",
    "ALTER TABLE users ADD COLUMN legal_version TEXT DEFAULT ''",
    "ALTER TABLE users ADD COLUMN legal_accepted_at INTEGER DEFAULT 0",
    "ALTER TABLE users ADD COLUMN is_admin INTEGER DEFAULT 0",
    "ALTER TABLE users ADD COLUMN is_bot INTEGER DEFAULT 0",
    "ALTER TABLE users ADD COLUMN banned_until INTEGER DEFAULT 0",
    "ALTER TABLE users ADD COLUMN updated_at INTEGER DEFAULT 0",
    "ALTER TABLE chats ADD COLUMN updated_at INTEGER DEFAULT 0",
    "ALTER TABLE settings ADD COLUMN updated_at INTEGER DEFAULT 0",
    "ALTER TABLE muted_chats ADD COLUMN updated_at INTEGER DEFAULT 0",
    "ALTER TABLE friends ADD COLUMN updated_at INTEGER DEFAULT 0",
    "ALTER TABLE messages ADD COLUMN send_at INTEGER",
    "ALTER TABLE messages ADD COLUMN ttl INTEGER DEFAULT 0",
    "ALTER TABLE messages ADD COLUMN updated_at INTEGER DEFAULT 0",
    "ALTER TABLE messages ADD COLUMN scheduled_ts INTEGER",
    "ALTER TABLE link_previews ADD COLUMN video INTEGER DEFAULT 0",
    "ALTER TABLE messages ADD COLUMN thread_post_id TEXT",
    "ALTER TABLE chat_members ADD COLUMN tag TEXT DEFAULT ''",
    "ALTER TABLE stories ADD COLUMN chat_id TEXT",
  ];
  for (const sql of migrations) {
    try { db.exec(sql); } catch { /* колонка уже есть */ }
  }
  for (const sql of [
    "ALTER TABLE users ADD COLUMN phone TEXT",
    "ALTER TABLE users ADD COLUMN phone_verified INTEGER DEFAULT 0",
    "ALTER TABLE push_subscriptions ADD COLUMN sid TEXT",
  ]) { try { db.exec(sql); } catch { /* уже есть */ } }
  try { db.exec("UPDATE sessions SET id = lower(hex(randomblob(16))) WHERE id IS NULL OR id=''"); } catch { /* noop */ }
  /* Полный набор таблиц: восстановленная/новая БД должна работать без рестарта. */
  try {
    db.exec(`
      CREATE TABLE IF NOT EXISTS chat_mutes(chat_id TEXT NOT NULL, user_id TEXT NOT NULL, muted_until INTEGER DEFAULT 0, muted_by TEXT, muted_at INTEGER NOT NULL, PRIMARY KEY(chat_id, user_id));
      CREATE TABLE IF NOT EXISTS chat_bans(chat_id TEXT NOT NULL, user_id TEXT NOT NULL, banned_by TEXT, banned_at INTEGER NOT NULL, reason TEXT DEFAULT '', PRIMARY KEY(chat_id, user_id));
      CREATE TABLE IF NOT EXISTS chat_lives(id TEXT PRIMARY KEY, chat_id TEXT NOT NULL, host_id TEXT NOT NULL, title TEXT DEFAULT '', status TEXT DEFAULT 'live', started_at INTEGER NOT NULL, ended_at INTEGER DEFAULT 0, peak_viewers INTEGER DEFAULT 0);
      CREATE TABLE IF NOT EXISTS live_comments(id TEXT PRIMARY KEY, live_id TEXT NOT NULL, user_id TEXT NOT NULL, text TEXT NOT NULL, created_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS poll_votes(message_id TEXT NOT NULL, user_id TEXT NOT NULL, option_id TEXT NOT NULL, created_at INTEGER NOT NULL, PRIMARY KEY(message_id, user_id, option_id));
      CREATE TABLE IF NOT EXISTS pinned_messages(id TEXT PRIMARY KEY, chat_id TEXT NOT NULL, message_id TEXT NOT NULL, pinned_by TEXT, pinned_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS archived_chats(user_id TEXT NOT NULL, chat_id TEXT NOT NULL, archived_at INTEGER NOT NULL, PRIMARY KEY(user_id, chat_id));
      CREATE TABLE IF NOT EXISTS muted_chats(user_id TEXT NOT NULL, chat_id TEXT NOT NULL, PRIMARY KEY(user_id, chat_id));
      CREATE TABLE IF NOT EXISTS friends(user_id TEXT NOT NULL, friend_id TEXT NOT NULL, created_at INTEGER NOT NULL, PRIMARY KEY(user_id, friend_id));
      CREATE TABLE IF NOT EXISTS stories(id TEXT PRIMARY KEY, user_id TEXT NOT NULL, data TEXT NOT NULL, caption TEXT,
        created_at INTEGER NOT NULL, duration_h INTEGER DEFAULT 24, privacy TEXT DEFAULT 'all', saved INTEGER DEFAULT 0, chat_id TEXT);
      CREATE TABLE IF NOT EXISTS story_views(story_id TEXT NOT NULL, user_id TEXT NOT NULL, viewed_at INTEGER NOT NULL, PRIMARY KEY(story_id, user_id));
      CREATE TABLE IF NOT EXISTS story_likes(story_id TEXT NOT NULL, user_id TEXT NOT NULL, liked_at INTEGER NOT NULL, PRIMARY KEY(story_id, user_id));
      CREATE TABLE IF NOT EXISTS reactions(message_id TEXT NOT NULL, user_id TEXT NOT NULL, emoji TEXT NOT NULL, created_at INTEGER NOT NULL, PRIMARY KEY(message_id, user_id));
      CREATE TABLE IF NOT EXISTS message_deliveries(message_id TEXT NOT NULL, user_id TEXT NOT NULL, delivered_at INTEGER NOT NULL, PRIMARY KEY(message_id, user_id));
      CREATE TABLE IF NOT EXISTS files(id TEXT PRIMARY KEY, name TEXT, mime TEXT, size INTEGER DEFAULT 0, created_at INTEGER NOT NULL, owner_id TEXT);
      CREATE TABLE IF NOT EXISTS link_previews(url TEXT PRIMARY KEY, title TEXT, description TEXT, image_url TEXT, site_name TEXT, fetched_at INTEGER NOT NULL, video INTEGER DEFAULT 0);
      CREATE TABLE IF NOT EXISTS link_preview_images(hash TEXT PRIMARY KEY, content_type TEXT NOT NULL, data BLOB NOT NULL, fetched_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS contact_names(owner_id TEXT NOT NULL, target_user_id TEXT NOT NULL, name TEXT NOT NULL, updated_at INTEGER NOT NULL, PRIMARY KEY(owner_id, target_user_id));
      CREATE TABLE IF NOT EXISTS phone_contacts(owner_id TEXT NOT NULL, phone TEXT NOT NULL, name TEXT NOT NULL, updated_at INTEGER NOT NULL, PRIMARY KEY(owner_id, phone));
      CREATE TABLE IF NOT EXISTS blocked_users(user_id TEXT NOT NULL, blocked_user_id TEXT NOT NULL, blocked_at INTEGER NOT NULL, PRIMARY KEY(user_id, blocked_user_id));
      CREATE TABLE IF NOT EXISTS chat_folders(id TEXT PRIMARY KEY, user_id TEXT NOT NULL, title TEXT NOT NULL, emoji TEXT DEFAULT '📁', created_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS chat_folder_chats(folder_id TEXT NOT NULL, chat_id TEXT NOT NULL, added_at INTEGER NOT NULL, PRIMARY KEY(folder_id, chat_id));
      CREATE TABLE IF NOT EXISTS daily_stats(date TEXT PRIMARY KEY, dau INTEGER DEFAULT 0, mau INTEGER DEFAULT 0, new_users INTEGER DEFAULT 0,
        messages_sent INTEGER DEFAULT 0, active_chats INTEGER DEFAULT 0, sessions INTEGER DEFAULT 0, retention_d1 REAL DEFAULT 0, retention_d7 REAL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS user_activity_daily(user_id TEXT NOT NULL, date TEXT NOT NULL, messages_count INTEGER DEFAULT 0,
        last_activity INTEGER NOT NULL, PRIMARY KEY(user_id, date));
      CREATE TABLE IF NOT EXISTS admin_audit(id TEXT PRIMARY KEY, admin_id TEXT NOT NULL, action TEXT NOT NULL, target_type TEXT,
        target_id TEXT, details TEXT, ip TEXT, user_agent TEXT, created_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS admin_settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS support_tickets(chat_id TEXT PRIMARY KEY, user_id TEXT, status TEXT NOT NULL DEFAULT 'new',
        priority TEXT NOT NULL DEFAULT 'normal', assigned_to TEXT, subject TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, last_message_at INTEGER DEFAULT 0);
      CREATE TABLE IF NOT EXISTS chat_flags(chat_id TEXT PRIMARY KEY, frozen INTEGER DEFAULT 0, reason TEXT, updated_at INTEGER NOT NULL, updated_by TEXT);
      CREATE TABLE IF NOT EXISTS spam_reports(id TEXT PRIMARY KEY, reporter_id TEXT NOT NULL, target_type TEXT NOT NULL, target_id TEXT NOT NULL,
        chat_id TEXT, message_id TEXT, reason TEXT NOT NULL, details TEXT, status TEXT NOT NULL DEFAULT 'open', created_at INTEGER NOT NULL,
        resolved_at INTEGER DEFAULT 0, resolved_by TEXT, resolution TEXT);
      CREATE TABLE IF NOT EXISTS security_events(id TEXT PRIMARY KEY, type TEXT NOT NULL, severity TEXT NOT NULL DEFAULT 'medium', user_id TEXT,
        chat_id TEXT, message_id TEXT, details TEXT, status TEXT NOT NULL DEFAULT 'open', created_at INTEGER NOT NULL, resolved_at INTEGER DEFAULT 0, resolved_by TEXT);
      CREATE TABLE IF NOT EXISTS notifications(id TEXT PRIMARY KEY, user_id TEXT NOT NULL, type TEXT NOT NULL, title TEXT NOT NULL, body TEXT,
        payload TEXT, read INTEGER DEFAULT 0, created_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS push_subscriptions(id TEXT PRIMARY KEY, user_id TEXT NOT NULL, endpoint TEXT NOT NULL DEFAULT '', p256dh TEXT, auth TEXT,
        platform TEXT DEFAULT 'web', token TEXT, created_at INTEGER NOT NULL, last_used INTEGER DEFAULT 0, sid TEXT);
      CREATE TABLE IF NOT EXISTS user_music(id TEXT PRIMARY KEY, user_id TEXT NOT NULL, file_ref TEXT NOT NULL, title TEXT NOT NULL,
        artist TEXT DEFAULT '', pinned INTEGER DEFAULT 0, created_at INTEGER NOT NULL, position INTEGER DEFAULT 0);
      CREATE TABLE IF NOT EXISTS pinned_chats(user_id TEXT NOT NULL, chat_id TEXT NOT NULL, pinned_at INTEGER NOT NULL, PRIMARY KEY(user_id, chat_id));
      CREATE TABLE IF NOT EXISTS deleted_chats(user_id TEXT NOT NULL, chat_id TEXT NOT NULL, deleted_at INTEGER NOT NULL, PRIMARY KEY(user_id, chat_id));
      CREATE TABLE IF NOT EXISTS drafts(user_id TEXT NOT NULL, chat_id TEXT NOT NULL, text TEXT, updated_at INTEGER NOT NULL, PRIMARY KEY(user_id, chat_id));
      CREATE TABLE IF NOT EXISTS settings(user_id TEXT PRIMARY KEY, theme TEXT DEFAULT 'midnight', sound INTEGER DEFAULT 1,
        notifications INTEGER DEFAULT 1, glass INTEGER DEFAULT 1, calls_seen INTEGER DEFAULT 0, prefs TEXT DEFAULT '{}');
      CREATE INDEX IF NOT EXISTS idx_messages_thread ON messages(thread_post_id, created_at) WHERE thread_post_id IS NOT NULL;
      CREATE INDEX IF NOT EXISTS idx_stories_chat ON stories(chat_id, created_at) WHERE chat_id IS NOT NULL;
      CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id, device_id, created_at);
      CREATE INDEX IF NOT EXISTS idx_messages_file_ref ON messages(file_ref) WHERE file_ref IS NOT NULL;
      CREATE INDEX IF NOT EXISTS idx_messages_scheduled ON messages(scheduled_ts) WHERE scheduled_ts IS NOT NULL;
    `);
  } catch { /* noop */ }
  try { installUpdateTriggers(db); } catch { /* noop */ }
  try {
    const insertSetting = db.prepare("INSERT OR IGNORE INTO admin_settings(key,value) VALUES(?,?)");
    for (const [key, value] of Object.entries(adminCore.DEFAULT_ADMIN_SETTINGS || {})) insertSetting.run(key, JSON.stringify(value));
  } catch { /* noop */ }
  searchIndexAvailable = searchIndex.ensureSearchIndex(db);
  cleanupOrphanPinnedMessages();
  ensureChatOwners(db);
  migratePollVotesMulti(db);
  ensureProfileExtrasSchema(db);
}

function forceRecoverDatabase() {
  if (dbRecoveryInProgress) {
    console.log(`⚠️ Восстановление уже выполняется, пропускаем`);
    return false;
  }
  
  dbRecoveryInProgress = true;
  console.log(`🔄 Принудительное восстановление БД...`);
  
  // Сначала пробуем восстановить из последнего бэкапа
  try {
    const backups = fs.readdirSync(BACKUP_DIR)
      .filter(f => f.startsWith("backup-") && f.endsWith(".sqlite3"))
      .sort()
      .reverse();
    
    if (backups.length > 0) {
      const latestBackup = path.join(BACKUP_DIR, backups[0]);
      if (fs.statSync(latestBackup).size === 0) throw new Error("backup file is empty");
      console.log(`🔄 Попытка восстановления из бэкапа: ${backups[0]}`);
      
      // Закрываем текущую БД
      try { if (db) { db.close(); } } catch {}
      db = null;
      /* Старые -wal/-shm от повреждённой БД иначе применятся поверх восстановленного файла. */
      for (const suffix of ["-wal", "-shm"]) {
        try { if (fs.existsSync(DB_FILE + suffix)) fs.unlinkSync(DB_FILE + suffix); } catch { /* нет файла */ }
      }
      
      // Копируем бэкап поверх текущей БД
      fs.copyFileSync(latestBackup, DB_FILE);
      
      // Переподключаемся
      const Database = require("better-sqlite3");
      db = new Database(DB_FILE, { fileMustExist: true });
      db.pragma("journal_mode = WAL");
      db.pragma("foreign_keys = ON");
      db.pragma("busy_timeout = 5000");
      
      // Пересоздаем таблицы (на случай изменения схемы)
      initializeDatabase();
      
      console.log(`✅ БД восстановлена из бэкапа: ${backups[0]}`);
      dbRecoveryInProgress = false;
      return true;
    }
  } catch (e) {
    console.warn(`⚠️ Не удалось восстановить из бэкапа, создаём новую БД:`, e.message);
  }
  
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
/* Права на файл БД: в ней хеши паролей и токены сессий — только владелец (600). */
for (const suffix of ["", "-wal", "-shm"]) {
  try { if (fs.existsSync(DB_FILE + suffix)) fs.chmodSync(DB_FILE + suffix, 0o600); } catch { /* не критично */ }
}

/* ================= SHARDING БД ================= */
/* Для масштабирования за пределы одного файла SQLite реализовано шардирование
   по пользователям. Пользователи распределяются по N файлам БД на основе хеша
   их user_id. Основная БД (users, chats, chat_members и т.д.) остаётся на
   центральном файле, а пользовательские данные (сообщения, прочтения, реакции,
   настройки, черновики) могут храниться на шардах.
   
    Количество шардов задаётся переменной SHARD_COUNT (по умолчанию 1 = без шардирования). */
const SHARD_DIR = path.join(DATA_DIR, "shards");

if (SHARD_COUNT > 1) {
  fs.mkdirSync(SHARD_DIR, { recursive: true });
  for (let i = 0; i < SHARD_COUNT; i++) {
    const shardFile = path.join(SHARD_DIR, `shard_${i}.db`);
    const shardDb = new Database(shardFile);
    shardDb.pragma("journal_mode = WAL");
    shardDb.pragma("synchronous = NORMAL");
    shardDb.pragma("foreign_keys = ON");
    shardDb.pragma("busy_timeout = 5000");
    shardDb.pragma("cache_size = -32000");
    shardDb.pragma("temp_store = MEMORY");
    shardDbs.set(i, shardDb);
    console.log(`📦 Шард ${i}: ${shardFile}`);
  }
  console.log(`✅ Sharding активировано: ${SHARD_COUNT} шардов`);
}

/* Вычисляет индекс шарда для пользователя на основе хеша user_id. */
function getShardIndex(userId) {
  if (SHARD_COUNT <= 1) return 0;
  let hash = 0;
  for (let i = 0; i < String(userId).length; i++) {
    hash = ((hash << 5) - hash) + String(userId).charCodeAt(i);
    hash |= 0;
  }
  return Math.abs(hash) % SHARD_COUNT;
}

/* Возвращает соединение с БД шарда для указанного пользователя. */
function getShardDb(userId) {
  const idx = getShardIndex(userId);
  return SHARD_COUNT > 1 ? shardDbs.get(idx) : db;
}

/* Возвращает соединение с БД шарда для указанного чата (сообщения шардируются по chat_id
   для эффективного чтения всей истории чата с одного шарда). */
function getShardDbForChat(chatId) {
  if (SHARD_COUNT <= 1) return db;
  let hash = 0;
  for (let i = 0; i < String(chatId).length; i++) {
    hash = ((hash << 5) - hash) + String(chatId).charCodeAt(i);
    hash |= 0;
  }
  const idx = Math.abs(hash) % SHARD_COUNT;
  return shardDbs.get(idx);
}

/* Возвращает все соединения с шардами (для крошардовых операций). */
function getAllShardDbs() {
  if (SHARD_COUNT <= 1) return [db];
  return [...shardDbs.values()];
}

/* Инициализирует схему на всех шардах (выполняется при старте). */
function initShardSchemas() {
  if (SHARD_COUNT <= 1) return;
  const shardSchema = `
    CREATE TABLE IF NOT EXISTS messages(id TEXT PRIMARY KEY, chat_id TEXT NOT NULL, sender_id TEXT NOT NULL,
      kind TEXT NOT NULL DEFAULT 'text', text TEXT, file_name TEXT, file_mime TEXT, file_data TEXT, file_ref TEXT, created_at INTEGER NOT NULL,
      reply_to TEXT, edited INTEGER DEFAULT 0, forwarded_from TEXT, extra TEXT, scheduled_ts INTEGER, thread_post_id TEXT);
    CREATE INDEX IF NOT EXISTS idx_shard_messages_chat ON messages(chat_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_shard_messages_sender ON messages(sender_id);
    CREATE TABLE IF NOT EXISTS message_reads(message_id TEXT NOT NULL, user_id TEXT NOT NULL, read_at INTEGER NOT NULL, PRIMARY KEY(message_id, user_id));
    CREATE TABLE IF NOT EXISTS message_hides(message_id TEXT NOT NULL, user_id TEXT NOT NULL, hidden_at INTEGER NOT NULL, PRIMARY KEY(message_id, user_id));
    CREATE INDEX IF NOT EXISTS idx_shard_reads_message ON message_reads(message_id);
    CREATE TABLE IF NOT EXISTS message_deliveries(message_id TEXT NOT NULL, user_id TEXT NOT NULL, delivered_at INTEGER NOT NULL, PRIMARY KEY(message_id, user_id));
    CREATE INDEX IF NOT EXISTS idx_shard_deliveries_message ON message_deliveries(message_id);
    CREATE TABLE IF NOT EXISTS reactions(message_id TEXT NOT NULL, user_id TEXT NOT NULL, emoji TEXT NOT NULL, created_at INTEGER NOT NULL, PRIMARY KEY(message_id, user_id));
    CREATE TABLE IF NOT EXISTS settings(user_id TEXT PRIMARY KEY, theme TEXT DEFAULT 'midnight', sound INTEGER DEFAULT 1,
      notifications INTEGER DEFAULT 1, glass INTEGER DEFAULT 1, calls_seen INTEGER DEFAULT 0, prefs TEXT DEFAULT '{}');
    CREATE TABLE IF NOT EXISTS pinned_chats(user_id TEXT NOT NULL, chat_id TEXT NOT NULL, pinned_at INTEGER NOT NULL, PRIMARY KEY(user_id, chat_id));
    CREATE TABLE IF NOT EXISTS deleted_chats(user_id TEXT NOT NULL, chat_id TEXT NOT NULL, deleted_at INTEGER NOT NULL, PRIMARY KEY(user_id, chat_id));
    CREATE TABLE IF NOT EXISTS drafts(user_id TEXT NOT NULL, chat_id TEXT NOT NULL, text TEXT, updated_at INTEGER NOT NULL, PRIMARY KEY(user_id, chat_id));
    CREATE TABLE IF NOT EXISTS user_activity_daily(user_id TEXT NOT NULL, date TEXT NOT NULL,
      messages_count INTEGER DEFAULT 0, last_activity INTEGER NOT NULL, PRIMARY KEY(user_id, date));
    CREATE INDEX IF NOT EXISTS idx_shard_user_activity_date ON user_activity_daily(date);
    CREATE INDEX IF NOT EXISTS idx_shard_user_activity_user_date ON user_activity_daily(user_id, date);
  `;
  for (const shardDb of getAllShardDbs()) {
    try { shardDb.exec(shardSchema); } catch { /* схема уже есть */ }
    /* Миграция шардов задним числом: колонка + индекс ПОСЛЕ неё + бэкфилл
       (CREATE TABLE IF NOT EXISTS не добавляет колонки существующим шардам). */
    try { shardDb.exec("ALTER TABLE messages ADD COLUMN scheduled_ts INTEGER"); } catch { /* колонка уже есть */ }
    try { shardDb.exec("ALTER TABLE messages ADD COLUMN thread_post_id TEXT"); } catch { /* колонка уже есть */ }
    try {
      shardDb.exec("CREATE INDEX IF NOT EXISTS idx_shard_messages_scheduled ON messages(scheduled_ts) WHERE scheduled_ts IS NOT NULL");
      shardDb.exec("CREATE INDEX IF NOT EXISTS idx_shard_messages_thread ON messages(thread_post_id, created_at) WHERE thread_post_id IS NOT NULL");
      shardDb.exec("UPDATE messages SET scheduled_ts=CAST(json_extract(CASE WHEN json_valid(extra) THEN extra ELSE '{}' END,'$.scheduledAt') AS INTEGER) WHERE scheduled_ts IS NULL AND extra LIKE '%scheduledAt%'");
    } catch { /* индекс/бэкфилл не критичны: планировщик упадёт в LIKE-фолбэк */ }
  }
}

initShardSchemas();
    
    // Создаём все таблицы
    db.exec(`
      CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY, name TEXT NOT NULL, username TEXT NOT NULL UNIQUE,
        pass_hash TEXT NOT NULL, salt TEXT NOT NULL, avatar TEXT, video_avatar TEXT, birth_date TEXT, birth_date_display TEXT DEFAULT 'full', profile_stories_audience TEXT DEFAULT 'all', profile_saved_stories INTEGER DEFAULT 1, status TEXT DEFAULT '', created_at INTEGER NOT NULL, last_seen INTEGER DEFAULT 0);
      CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY, user_id TEXT NOT NULL, created_at INTEGER NOT NULL, ua TEXT, device_id TEXT, platform TEXT);
      CREATE TABLE IF NOT EXISTS ws_tokens(token TEXT PRIMARY KEY, user_id TEXT NOT NULL, expires_at INTEGER NOT NULL, sid TEXT);
      CREATE TABLE IF NOT EXISTS auto_login_tokens(code_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, expires_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS chats(id TEXT PRIMARY KEY, type TEXT NOT NULL CHECK(type IN ('direct','group','channel')),
        title TEXT, avatar TEXT, description TEXT DEFAULT '', privacy TEXT DEFAULT 'public', invite_link TEXT,
        created_by TEXT, created_at INTEGER NOT NULL, video_avatar TEXT, wallpaper TEXT);
      CREATE TABLE IF NOT EXISTS chat_members(chat_id TEXT NOT NULL, user_id TEXT NOT NULL, role TEXT DEFAULT 'member',
        tag TEXT DEFAULT '', joined_at INTEGER NOT NULL, PRIMARY KEY(chat_id, user_id));
      CREATE TABLE IF NOT EXISTS chat_mutes(chat_id TEXT NOT NULL, user_id TEXT NOT NULL, muted_until INTEGER DEFAULT 0, muted_by TEXT, muted_at INTEGER NOT NULL, PRIMARY KEY(chat_id, user_id));
      CREATE TABLE IF NOT EXISTS chat_bans(chat_id TEXT NOT NULL, user_id TEXT NOT NULL, banned_by TEXT, banned_at INTEGER NOT NULL, reason TEXT DEFAULT '', PRIMARY KEY(chat_id, user_id));
      CREATE TABLE IF NOT EXISTS chat_lives(id TEXT PRIMARY KEY, chat_id TEXT NOT NULL, host_id TEXT NOT NULL, title TEXT DEFAULT '', status TEXT DEFAULT 'live', started_at INTEGER NOT NULL, ended_at INTEGER DEFAULT 0, peak_viewers INTEGER DEFAULT 0);
      CREATE TABLE IF NOT EXISTS live_comments(id TEXT PRIMARY KEY, live_id TEXT NOT NULL, user_id TEXT NOT NULL, text TEXT NOT NULL, created_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS messages(id TEXT PRIMARY KEY, chat_id TEXT NOT NULL, sender_id TEXT NOT NULL,
        kind TEXT NOT NULL DEFAULT 'text', text TEXT, file_name TEXT, file_mime TEXT, file_data TEXT, file_ref TEXT, created_at INTEGER NOT NULL,
        reply_to TEXT, edited INTEGER DEFAULT 0, forwarded_from TEXT, extra TEXT, thread_post_id TEXT);
      CREATE TABLE IF NOT EXISTS message_reads(message_id TEXT NOT NULL, user_id TEXT NOT NULL, read_at INTEGER NOT NULL, PRIMARY KEY(message_id, user_id));
      CREATE TABLE IF NOT EXISTS message_hides(message_id TEXT NOT NULL, user_id TEXT NOT NULL, hidden_at INTEGER NOT NULL, PRIMARY KEY(message_id, user_id));
      CREATE TABLE IF NOT EXISTS message_deliveries(message_id TEXT NOT NULL, user_id TEXT NOT NULL, delivered_at INTEGER NOT NULL, PRIMARY KEY(message_id, user_id));
      CREATE TABLE IF NOT EXISTS reactions(message_id TEXT NOT NULL, user_id TEXT NOT NULL, emoji TEXT NOT NULL, created_at INTEGER NOT NULL, PRIMARY KEY(message_id, user_id));
      CREATE TABLE IF NOT EXISTS settings(user_id TEXT PRIMARY KEY, theme TEXT DEFAULT 'midnight', sound INTEGER DEFAULT 1,
        notifications INTEGER DEFAULT 1, glass INTEGER DEFAULT 1, calls_seen INTEGER DEFAULT 0, prefs TEXT DEFAULT '{}');
      CREATE TABLE IF NOT EXISTS pinned_chats(user_id TEXT NOT NULL, chat_id TEXT NOT NULL, pinned_at INTEGER NOT NULL, PRIMARY KEY(user_id, chat_id));
      CREATE TABLE IF NOT EXISTS deleted_chats(user_id TEXT NOT NULL, chat_id TEXT NOT NULL, deleted_at INTEGER NOT NULL, PRIMARY KEY(user_id, chat_id));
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
      CREATE TABLE IF NOT EXISTS user_music(id TEXT PRIMARY KEY, user_id TEXT NOT NULL, file_ref TEXT NOT NULL,
        title TEXT NOT NULL, artist TEXT DEFAULT '', pinned INTEGER DEFAULT 0, created_at INTEGER NOT NULL, position INTEGER DEFAULT 0);
      CREATE INDEX IF NOT EXISTS idx_user_music_user ON user_music(user_id, created_at);
      CREATE TABLE IF NOT EXISTS files(id TEXT PRIMARY KEY, name TEXT, mime TEXT, size INTEGER DEFAULT 0,
        created_at INTEGER NOT NULL, owner_id TEXT);
      CREATE TABLE IF NOT EXISTS link_previews(url TEXT PRIMARY KEY, title TEXT, description TEXT, image_url TEXT,
        site_name TEXT, fetched_at INTEGER NOT NULL, video INTEGER DEFAULT 0);
      CREATE TABLE IF NOT EXISTS link_preview_images(hash TEXT PRIMARY KEY, content_type TEXT NOT NULL, data BLOB NOT NULL, fetched_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS contact_names(owner_id TEXT NOT NULL, target_user_id TEXT NOT NULL, name TEXT NOT NULL,
        updated_at INTEGER NOT NULL, PRIMARY KEY(owner_id, target_user_id));
      CREATE TABLE IF NOT EXISTS phone_contacts(owner_id TEXT NOT NULL, phone TEXT NOT NULL, name TEXT NOT NULL,
        updated_at INTEGER NOT NULL, PRIMARY KEY(owner_id, phone));
      CREATE INDEX IF NOT EXISTS idx_phone_contacts_owner ON phone_contacts(owner_id);
      CREATE INDEX IF NOT EXISTS idx_messages_chat ON messages(chat_id, created_at);
      CREATE INDEX IF NOT EXISTS idx_members_user ON chat_members(user_id);
      CREATE INDEX IF NOT EXISTS idx_message_reads_message ON message_reads(message_id);
      CREATE INDEX IF NOT EXISTS idx_message_deliveries_message ON message_deliveries(message_id);
      CREATE INDEX IF NOT EXISTS idx_drafts_user_chat ON drafts(user_id, chat_id);
      CREATE INDEX IF NOT EXISTS idx_chat_members_chat ON chat_members(chat_id);
      CREATE INDEX IF NOT EXISTS idx_messages_sender ON messages(sender_id);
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
          last_used INTEGER DEFAULT 0,
          sid TEXT
        );
      `);
      db.exec(`CREATE INDEX IF NOT EXISTS idx_push_user ON push_subscriptions(user_id)`);
    } catch {}
    
    /* Доводим схему новой БД до актуальной (иначе после recover сервер падал на
       отсутствующих таблицах/колонках до перезапуска). */
    try { initializeDatabase(); } catch (e) { console.error("init after recover failed:", e.message); }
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

/* Express 4 не ловит reject из async-обработчиков: ошибка БД внутри async-роута
   подвешивала запрос навсегда. Оборачиваем все async-хендлеры в catch(next). */
for (const method of ["get", "post", "put", "patch", "delete", "all"]) {
  const orig = app[method].bind(app);
  app[method] = (routePath, ...handlers) => orig(routePath, ...handlers.map((h) => (
    typeof h === "function" && h.constructor && h.constructor.name === "AsyncFunction"
      ? (req, res, next) => { Promise.resolve(h(req, res, next)).catch(next); }
      : h
  )));
}

/* Trust proxy: по умолчанию ВЫКЛ — иначе любой клиент может подделать X-Forwarded-For
   и обойти IP-based rate limiting (express-rate-limit ERR_ERL_PERMISSIVE_TRUST_PROXY).
   Включать только при реальном reverse-proxy перед сервером: TRUST_PROXY=1 (один прокси)
   или TRUST_PROXY=true. */
{
  const tp = process.env.TRUST_PROXY;
  if (tp === "true") app.set('trust proxy', true);
  else if (tp && /^\d+$/.test(tp)) app.set('trust proxy', Number(tp));
  else app.set('trust proxy', false);
}

/* ================= Security middleware ================= */
/* Gzip: снапшоты и статика на порядки легче по сети (снапшот до капа — десятки МБ). */
app.use(compression());
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      /* blob: в scriptSrc нужен воркеру ffmpeg.wasm (ядро бандлится локально). */
      scriptSrc: ["'self'", "'unsafe-eval'", "'wasm-eval'", "blob:"],
      styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
      imgSrc: ["'self'", "data:", "blob:", "https://media.tenor.com", "https://media1.tenor.com", "https://media2.tenor.com", "https://media3.tenor.com", "https://media4.tenor.com", "https://c.tenor.com", "https://media.giphy.com", "https://media0.giphy.com", "https://media1.giphy.com", "https://media2.giphy.com", "https://media3.giphy.com", "https://media4.giphy.com", "https://i.giphy.com"],
      connectSrc: ["'self'", "ws:", "wss:", "https://api.github.com"],
      fontSrc: ["'self'", "data:", "https://fonts.gstatic.com"],
      objectSrc: ["'none'"],
      mediaSrc: ["'self'", "blob:", "data:"],
      workerSrc: ["'self'", "blob:"],
      frameSrc: ["'none'"],
      frameAncestors: ["'none'"],
      baseUri: ["'self'"]
    }
  }
}));
/* upgrade-insecure-requests от helmet: на чисто-HTTP хостах (LAN, эмулятор
   10.0.2.2, dev) браузер апгрейдит ВСЕ подресурсы в HTTPS → ERR_SSL_PROTOCOL_ERROR
   и белая страница (найдено тестом на Android-эмуляторе). Директиву оставляем
   только для реально-secure запросов (прод за TLS-терминацией Amvera). */
app.use((req, res, next) => {
  if (!req.secure) {
    const csp = res.getHeader("Content-Security-Policy");
    if (typeof csp === "string" && csp.includes("upgrade-insecure-requests")) {
      res.setHeader(
        "Content-Security-Policy",
        csp.replace(/;?\s*upgrade-insecure-requests/g, "").replace(/;\s*$/, "")
      );
    }
  }
  next();
});
/* Без CORS_ORIGIN — запрет кросс-ориджинного доступа (раньше cors() по умолчанию отдавал *).
   Тот же origin работает без CORS; для Capacitor/внешнего API задайте CORS_ORIGIN явно. */
/* CORS_ORIGIN может быть списком через запятую. Нативные оболочки (Capacitor/Tauri)
   всегда в белом списке — их WebView-источники фиксированы и не являются сайтами. */
const CORS_ALLOWED = new Set([
  ...String(process.env.CORS_ORIGIN || "").split(",").map((s) => s.trim()).filter(Boolean),
  "capacitor://localhost", "https://localhost", "http://localhost", "ionic://localhost",
  "tauri://localhost", "http://tauri.localhost", "https://tauri.localhost",
]);
app.use(cors({
  origin(origin, cb) {
    if (!origin) return cb(null, true);
    return cb(null, CORS_ALLOWED.has(origin));
  },
  credentials: true,
}));

/* Rate limiting for auth endpoints */
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: Math.max(1, Number(process.env.AUTH_RATE_LIMIT_MAX) || 100), // limit each IP to 100 requests per window
  standardHeaders: true,
  legacyHeaders: false
});
app.use("/api/auth/", authLimiter);

/* Чанки загрузки идут отдельным щедрым лимитом: общий 200/мин резал легитимные
   загрузки больших файлов (при 450 КБ/чанк 6 ГБ = ~14000 запросов). Защита от злоупотреблений
   остаётся на уровне владельца загрузки, капа размера (10 ГБ) и лимита параллельных загрузок. */
const uploadChunkLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 20000,
  standardHeaders: true,
  legacyHeaders: false
});
app.use("/api/upload/chunk", uploadChunkLimiter);

/* Rate limiting for all other endpoints */
const generalLimiter = rateLimit({
  windowMs: 60 * 1000, // 1 minute
  max: process.env.NODE_ENV === "test" ? 5000 : 200,
  standardHeaders: true,
  legacyHeaders: false,
  skip: (req) => req.path.includes("upload/chunk"),
});
app.use("/api/", generalLimiter);
app.use(express.json({ limit: "40mb" }));

/* ================= CSRF ЗАЩИТА ================= */
/* Double-submit cookie: сервер устанавливает cookie csrf_token,
   клиент отправляет его в заголовке X-CSRF-Token на все state-changing запросы.
   GET/HEAD/OPTIONS не требуют токена. */
function generateCsrfToken() {
  return crypto.randomBytes(16).toString("hex");
}
function parseCookies(req) {
  const cookieHeader = req.headers.cookie || "";
  const cookies = {};
  for (const pair of cookieHeader.split(";")) {
    const eq = pair.indexOf("=");
    if (eq > 0) {
      const name = pair.slice(0, eq).trim();
      const value = pair.slice(eq + 1).trim();
      cookies[name] = value;
    }
  }
  return cookies;
}
function setCsrfCookie(req, res, token) {
  /* Secure — только для реальных HTTPS-запросов: при NODE_ENV=production
     Secure на чисто-HTTP хостах (LAN/10.0.2.2 эмулятора) браузер не хранит
     cookie → все POST падают с CSRF mismatch (найдено на Android-эмуляторе).
     Прод за TLS-терминацией: req.secure=true при TRUST_PROXY. */
  const secure = !!req.secure;
  res.setHeader("Set-Cookie", `csrf_token=${token}; Path=/; HttpOnly; SameSite=Strict${secure ? "; Secure" : ""}; Max-Age=${7 * 24 * 3600}`);
}
function csrfProtection(req, res, next) {
  if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return next();
  /* Bearer-аутентификация не использует cookies; доверенные CORS-origin
     (включая нативные Capacitor/Tauri схемы) не подделываются чужим сайтом. */
  if (/^Bearer\s+\S+/i.test(String(req.headers.authorization || ""))) return next();
  const origin = String(req.headers.origin || "");
  if (origin && CORS_ALLOWED.has(origin)) return next();
  const cookies = parseCookies(req);
  const cookieToken = cookies.csrf_token || "";
  const headerToken = String(req.headers["x-csrf-token"] || "");
  if (!cookieToken || !headerToken || !timingSafeEqualStr(cookieToken, headerToken)) {
    return res.status(403).json({ error: "CSRF token mismatch" });
  }
  next();
}
app.use("/api/", csrfProtection);

/* Эндпоинт получения CSRF-токена (для SPA после загрузки). Стабильный:
   переиспользуем уже выданную cookie, чтобы вкладки/клиенты не ломали токен. */
app.get("/api/csrf-token", (req, res) => {
  const existing = parseCookies(req).csrf_token || "";
  const token = /^[0-9a-f]{32}$/.test(existing) ? existing : generateCsrfToken();
  setCsrfCookie(req, res, token);
  res.json({ csrfToken: token });
});

/* Эндпоинт для ручного восстановления БД */
/* Восстановление БД — ТОЛЬКО POST (деструктивная операция не должна вызываться GET-ом:
   префетч/краулер мог бы случайно запустить восстановление). */
app.post("/api/recover-db", requireSupport, (req, res) => {
  console.log(`🔧 Запрошено ручное восстановление БД`);
  const success = forceRecoverDatabase();
  if (success) {
    res.json({ ok: true, message: "База данных восстановлена. Все данные будут утеряны." });
  } else {
    res.status(500).json({ ok: false, message: "Не удалось восстановить БД. Проверьте логи." });
  }
});

/* ================= BACKUP / RESTORE ================= */
if (!fs.existsSync(BACKUP_DIR)) {
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
}
try {
  fs.chmodSync(BACKUP_DIR, 0o700);
  for (const f of fs.readdirSync(BACKUP_DIR)) {
    const p = path.join(BACKUP_DIR, f);
    if (fs.lstatSync(p).isFile()) fs.chmodSync(p, 0o600);
  }
} catch { /* noop */ }

/* Атомарный снимок БД: better-sqlite3 v11 db.backup() принимает ПУТЬ К ФАЙЛУ
   (не объект Database — тот возвращал rejected Promise и пустой файл 0 байт).
   Пишем во временный файл и переименовываем; пустой/битый бэкап не оставляем. */
async function createBackupSnapshot() {
  const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
  const backupFile = path.join(BACKUP_DIR, `backup-${timestamp}.sqlite3`);
  const tmpFile = backupFile + ".tmp";
  try {
    await db.backup(tmpFile);
    if (!fs.existsSync(tmpFile) || fs.statSync(tmpFile).size === 0) throw new Error("backup file is empty");
    try { fs.chmodSync(tmpFile, 0o600); } catch { /* noop */ }
    fs.renameSync(tmpFile, backupFile);
  } catch (e) {
    try { fs.rmSync(tmpFile, { force: true }); } catch { /* нет файла */ }
    throw e;
  }
  /* Оставляем только последние 7 бэкапов (пустые файлы не считаем). */
  const backups = fs.readdirSync(BACKUP_DIR)
    .filter((f) => f.startsWith("backup-") && f.endsWith(".sqlite3"))
    .map((f) => ({ f, size: fs.statSync(path.join(BACKUP_DIR, f)).size }))
    .filter((x) => x.size > 0)
    .sort((a, b) => b.f.localeCompare(a.f));
  for (let i = 7; i < backups.length; i++) {
    try { fs.unlinkSync(path.join(BACKUP_DIR, backups[i].f)); } catch { /* уже удалён */ }
  }
  return { file: path.basename(backupFile), timestamp };
}

/* Создать бэкап БД (админ или support-доступ) */
function requireAdminOrSupport(req, res, next) {
  if (isSupport(req)) return next();
  const userId = auth(req);
  if (userId && db.prepare("SELECT is_admin FROM users WHERE id=?").get(userId)?.is_admin === 1) {
    req.adminId = userId;
    return next();
  }
  return res.status(401).json({ error: "unauthorized" });
}
app.post("/api/admin/backup", requireAdminOrSupport, async (req, res) => {
  try {
    const r = await createBackupSnapshot();
    console.log(`💾 Backup created: ${r.file}`);
    res.json({ ok: true, file: r.file, timestamp: r.timestamp });
  } catch (e) {
    console.error("Backup failed:", e);
    res.status(500).json({ error: "internal error" });
  }
});

/* Список доступных бэкапов */
app.get("/api/admin/backups", requireAdminOrSupport, (req, res) => {
  try {
    const backups = fs.readdirSync(BACKUP_DIR)
      .filter(f => f.startsWith("backup-") && f.endsWith(".sqlite3"))
      .map(f => {
        const stats = fs.statSync(path.join(BACKUP_DIR, f));
        return { file: f, size: stats.size, created: stats.mtime.toISOString() };
      })
      .sort((a, b) => b.created.localeCompare(a.created));
    res.json({ backups });
  } catch (e) {
    res.status(500).json({ error: "internal error" });
  }
});

/* Скачать резервную копию БД (для хранения вне сервера) */
app.get("/api/admin/backups/:file/download", requireAdminOrSupport, (req, res) => {
  const file = String(req.params.file || "");
  if (!/^backup-[A-Za-z0-9._-]+\.sqlite3$/.test(file) || path.basename(file) !== file) {
    return res.status(400).json({ error: "Invalid backup file name" });
  }
  const backupPath = path.join(BACKUP_DIR, file);
  if (!fs.existsSync(backupPath)) return res.status(404).json({ error: "Backup file not found" });
  try {
    if (fs.statSync(backupPath).size === 0) return res.status(400).json({ error: "Backup file is empty" });
    res.setHeader("Content-Type", "application/vnd.sqlite3");
    res.setHeader("Content-Disposition", `attachment; filename="${file}"`);
    res.setHeader("Cache-Control", "no-store");
    res.sendFile(backupPath);
  } catch (e) {
    console.error("Backup download failed:", e?.message || e);
    res.status(500).json({ error: "internal error" });
  }
});

/* Восстановить БД из бэкапа */
app.post("/api/admin/restore", requireSupport, async (req, res) => {
  const { file } = req.body || {};
  if (!file || typeof file !== "string" || !/^backup-[A-Za-z0-9._-]+\.sqlite3$/.test(file) || path.basename(file) !== file) {
    return res.status(400).json({ error: "Invalid backup file name" });
  }
  
  const backupPath = path.join(BACKUP_DIR, file);
  if (!fs.existsSync(backupPath)) {
    return res.status(404).json({ error: "Backup file not found" });
  }
  if (fs.statSync(backupPath).size === 0) {
    return res.status(400).json({ error: "Backup file is empty" });
  }
  
  try {
    /* Проверяем бэкап до подмены: битый файл не должен затереть рабочую БД. */
    const Database = require("better-sqlite3");
    try {
      const probe = new Database(backupPath, { readonly: true, fileMustExist: true });
      const qc = probe.pragma("quick_check", { simple: true });
      probe.close();
      if (!/^ok$/i.test(String(qc))) return res.status(400).json({ error: "Backup file is corrupted" });
    } catch (e) {
      return res.status(400).json({ error: "Backup file is corrupted" });
    }
    // Закрываем текущее соединение
    db.close();
    db = null;
    /* Старые -wal/-shm текущей БД не должны примениться поверх восстановленного файла. */
    for (const suffix of ["-wal", "-shm"]) {
      try { if (fs.existsSync(DB_FILE + suffix)) fs.unlinkSync(DB_FILE + suffix); } catch { /* нет файла */ }
    }
    // Копируем бэкап поверх текущей БД
    fs.copyFileSync(backupPath, DB_FILE);
    try { fs.chmodSync(DB_FILE, 0o600); } catch { /* noop */ }
    
    // Переподключаемся (модульная переменная db, НЕ global.db — иначе хендлеры
    // продолжали бы работать с закрытым соединением)
    db = new Database(DB_FILE, { fileMustExist: true });
    db.pragma("journal_mode = WAL");
    db.pragma("foreign_keys = ON");
    db.pragma("busy_timeout = 5000");

    // Применяем миграции (на случай, если бэкап старше текущей схемы)
    initializeDatabase();
    
    console.log(`🔄 Database restored from: ${backupPath}`);
    res.json({ ok: true, message: "Database restored successfully" });
  } catch (e) {
    console.error("Restore failed:", e);
    /* Если БД не открыта после сбоя — пробуем открыть текущий файл, чтобы не остаться без соединения. */
    if (!db) { try { const D = require("better-sqlite3"); db = new D(DB_FILE, { fileMustExist: true }); initializeDatabase(); } catch { /* уже не восстановить */ } }
    res.status(500).json({ error: "internal error" });
  }
});

/* Автоматический ежедневный бэкап (каждый день в 03:00) */
if (process.env.NODE_ENV !== "test") {
  const scheduleDailyBackup = () => {
    const now = new Date();
    const tomorrow = new Date(now);
    tomorrow.setHours(3, 0, 0, 0); // 03:00
    if (tomorrow <= now) tomorrow.setDate(tomorrow.getDate() + 1);
    const msUntil = tomorrow - now;
    
    setTimeout(async () => {
      try {
        const r = await createBackupSnapshot();
        console.log(`💾 Daily backup created: ${r.file}`);
      } catch (e) {
        console.error("Daily backup failed:", e);
      }
      scheduleDailyBackup(); // планируем следующий
    }, msUntil);
  };
  scheduleDailyBackup();
  console.log("⏰ Daily backup scheduled for 03:00");
}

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
    last_used INTEGER DEFAULT 0,
    sid TEXT
  );
`);
try { db.exec("ALTER TABLE push_subscriptions ADD COLUMN sid TEXT"); } catch { /* уже есть */ }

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

/** Постоянные ошибки push-провайдера: подписку пора удалить, иначе она копит ошибки. */
function isPermanentPushFailure(error) {
  if (!error) return false;
  const status = Number(error.statusCode || error.status || 0);
  const code = String(error.code || "");
  const message = String(error.message || "");
  if (status === 400 || status === 404 || status === 410) return true;
  if (/messaging\/(invalid-registration-token|registration-token-not-registered)/i.test(code)) return true;
  if (/NotRegistered|invalid.*registration.?token|not a valid FCM registration token|requested entity was not found/i.test(message)) return true;
  if (/p256dh value should|auth value should|subscription.*(invalid|expired|unregistered|no longer)/i.test(message)) return true;
  return false;
}

// Функция отправки push-уведомления пользователю
async function sendPushNotification(userId, payload) {
  const subs = db.prepare("SELECT * FROM push_subscriptions WHERE user_id = ?").all(userId);
  /* soundOn раньше была объявлена только в notifyNewMessage — здесь это давало
     ReferenceError при сборке FCM/APNs payload для мобильных подписок (пуши
     звонков молча не уходили). */
  const soundOn = !(payload && (payload.silent === true || payload.sound === false || payload.silent === "true"));
  const isCallPush = !!(payload && (payload.type === "call" || (payload.data && payload.data.type === "call")));
  const recipientSettings = db.prepare("SELECT sound, prefs FROM settings WHERE user_id=?").get(userId);
  const recipientSoundOn = soundOn && Number(recipientSettings?.sound ?? 1) !== 0;
  const vibrationOn = parseJsonObject(recipientSettings?.prefs).vibration !== false;
  const pushChannelId = isCallPush
    ? (!recipientSoundOn ? "silent" : (vibrationOn ? "calls_v2" : "calls_v2_no_vib"))
    : (!recipientSoundOn ? "silent" : (vibrationOn ? "messages" : "messages_no_vib"));
  /* Web Push (sw-push.js) смотрит на silent; для звонков он раньше не пробрасывался. */
  const webPayload = isCallPush ? { ...payload, silent: !recipientSoundOn } : payload;
  
  for (const sub of subs) {
    try {
      if (sub.platform === 'web' && sub.endpoint && sub.p256dh && sub.auth) {
        // Web Push
        if (!(await isPushEndpointAllowed(sub.endpoint))) {
          console.warn(`⚠️ Web Push endpoint отклонён (приватный адрес) для ${userId}`);
          continue;
        }
        await webPush.sendNotification(
          {
            endpoint: sub.endpoint,
            keys: {
              p256dh: sub.p256dh,
              auth: sub.auth
            }
          },
          JSON.stringify(webPayload),
          { agent: pushHttpsAgent }
        );
        console.log(`🔔 Web Push отправлен пользователю ${userId}`);
      } else if ((sub.platform === 'android' || sub.platform === 'ios' || sub.platform === 'mobile') && sub.token) {
        // Mobile Push (FCM/APN) - через Firebase Admin SDK
        if (admin) {
          try {
            await admin.messaging().send({
              token: sub.token,
              notification: {
                title: payload.title || 'MAXandra',
                body: payload.body || (payload.lang === 'en' ? 'New message' : 'Новое сообщение')
              },
              /* Пробрасываем data целиком (callId/fromName/type для звонков и т.п.) —
                 раньше здесь уходили только пустые chatId/messageId, и мобильный
                 получатель не мог принять звонок из пуша. */
              data: {
                chatId: String(payload.chatId || ''),
                messageId: String(payload.messageId || ''),
                ...(payload.data && typeof payload.data === "object"
                  ? Object.fromEntries(Object.entries(payload.data).map(([k, v]) => [k, String(v ?? "")]))
                  : {}),
              },
              android: {
                priority: 'high',
                notification: {
                  sound: recipientSoundOn ? 'notification_sound' : undefined,
                  channelId: pushChannelId
                }
              },
              apns: {
                payload: {
                  aps: {
                    sound: recipientSoundOn ? (isCallPush ? 'default' : 'notification-sound.mp3') : undefined
                  }
                }
              }
            });
            console.log(`📱 FCM Push отправлен пользователю ${userId} (${sub.platform})`);
          } catch (fcmError) {
            console.error(`❌ Ошибка FCM для ${userId}:`, fcmError.message);
            if (isPermanentPushFailure(fcmError)) db.prepare("DELETE FROM push_subscriptions WHERE id = ?").run(sub.id);
          }
        } else {
          console.warn(`⚠️ Firebase Admin SDK не инициализирован, пропускаем FCM push для ${userId}`);
        }
      }
      // Обновляем last_used
      db.prepare("UPDATE push_subscriptions SET last_used = ? WHERE id = ?").run(now(), sub.id);
    } catch (error) {
      console.error(`❌ Ошибка отправки push пользователю ${userId}:`, error.message);
      if (isPermanentPushFailure(error)) {
        db.prepare("DELETE FROM push_subscriptions WHERE id = ?").run(sub.id);
      }
    }
  }
}

/* Типы уведомлений в prefs.notify*: false выключает только этот тип, остальные работают. */
const NOTIF_TYPE_PREF = {
  message: "notifyMessages", mention: "notifyMessages",
  reaction: "notifyReactions", friend: "notifyFriends", contact: "notifyFriends",
  call: "notifyCalls", live: "notifyLive",
};
function notifTypeAllowed(prefs, type) {
  const key = NOTIF_TYPE_PREF[String(type || "")];
  return !key || !prefs || prefs[key] !== false;
}
function notifSettingsFor(userId) {
  let notifications = true, sound = true, prefs = {};
  try {
    const st = prep("SELECT notifications, sound, prefs FROM settings WHERE user_id = ?").get(userId);
    if (st) {
      notifications = st.notifications == null ? true : Number(st.notifications) !== 0;
      sound = st.sound == null ? true : Number(st.sound) !== 0;
      prefs = parseJsonObject(st.prefs);
    }
  } catch { /* optional tables */ }
  return { notifications, sound, prefs };
}
function notifLangFromPrefs(prefs) {
  return prefs && prefs.language === "en" ? "en" : "ru";
}
function notifLangFor(userId) {
  return notifLangFromPrefs(notifSettingsFor(userId).prefs);
}

// Отправка уведомления о новом сообщении
async function notifyNewMessage(chatId, messageId, recipientIds, senderName, preview, senderId = "", notifType = "message", previewEn = "") {
  console.log(`🔔 [notifyNewMessage] Начинаем отправку уведомлений для чата ${chatId}, сообщение ${messageId}`);
  console.log(`🔔 [notifyNewMessage] Получатели: ${recipientIds.join(', ')}`);
  /* текст сообщения и push-токены в логи НЕ пишем: только длины/хеши тел. */
  /* Заголовок системного уведомления: в личке — имя собеседника, в группе/канале —
     название чата (иначе в групповых пушах было непонятно, откуда сообщение). */
  const chatMetaRow = prep("SELECT title, type FROM chats WHERE id = ?").get(chatId);
  const chatType = String(chatMetaRow?.type || "direct");
  const chatTitle = String(chatMetaRow?.title || "").trim();
  const isDirectChat = chatType === "direct";
  const isChannelChat = chatType === "channel";
  const pushTitle = isDirectChat ? (senderName || "MAXandra") : (chatTitle || senderName || "MAXandra");
  
  for (const recipientId of recipientIds) {
    // Проверяем, не заглушил ли пользователь уведомления для этого чата
    const muted = prep("SELECT 1 FROM muted_chats WHERE user_id = ? AND chat_id = ?").get(recipientId, chatId);
    if (muted) {
      console.log(`🔕 [notifyNewMessage] Пользователь ${recipientId} заглушил чат ${chatId}, пропускаем`);
      continue;
    }

    /* Настройки уведомлений получателя: общий тумблер («Уведомления» в настройках)
       выключает и пуши, а не только тосты в приложении; тип события проверяется
       по prefs.notify*; «Текст в уведомлениях» (prefs.notifPreview) решает,
       показывать ли текст сообщения в пуше. */
    const nset = notifSettingsFor(recipientId);
    if (!nset.notifications || !notifTypeAllowed(nset.prefs, notifType)) {
      console.log(`🔕 [notifyNewMessage] Уведомления выключены пользователем ${recipientId} (${notifType}), пропускаем`);
      continue;
    }
    const lang = notifLangFromPrefs(nset.prefs);
    const en = lang === "en";
    const soundOn = nset.sound;
    const previewOn = nset.prefs.notifPreview !== false;
    const vibrationOn = nset.prefs.vibration !== false;
    const rawPreview = (en && previewEn ? previewEn : preview) || (en ? "New message" : "Новое сообщение");
    /* Имя отправителя в пуше — контактное имя получателя (если задано/из телефонной книги). */
    const displaySender = (senderId && contactAliasOf(recipientId, senderId)) || senderName || "";
    const pushTitleFor = isDirectChat ? (displaySender || "MAXandra") : (chatTitle || displaySender || "MAXandra");
    /* В группах в теле пуша добавляем автора: «Имя: текст». */
    const notifBody = previewOn
      ? (isDirectChat || isChannelChat ? rawPreview : `${displaySender || (en ? "Message" : "Сообщение")}: ${rawPreview}`)
      : (en ? "New message" : "Новое сообщение");
    const bodyHash = crypto.createHash("sha256").update(String(notifBody || "")).digest("hex").slice(0, 16);
    console.log(`📱 [notifyNewMessage] Уведомление bodyLen=${String(notifBody || "").length} bodyHash=${bodyHash}`);
    const payload = {
      title: pushTitleFor,
      body: notifBody,
      chatId,
      chatTitle,
      messageId,
      senderName: displaySender,
      /* PNG-иконки: Chrome не показывает SVG в уведомлениях, а favicon.svg ещё и весит 1.1 МБ. */
      icon: '/android-chrome-192x192.png',
      badge: '/favicon-32x32.png',
      /* tag по чату: уведомления одного чата сворачиваются в одно (как в Telegram),
         раньше уникальный tag плодил стопку уведомлений на каждое сообщение. */
      tag: `chat-${chatId}`,
      requireInteraction: false,
      silent: !soundOn,
      vibrate: soundOn && vibrationOn ? [200, 100, 200] : [],
      timestamp: Date.now(),
      lang
    };

    // Получаем подписки пользователя
    const subs = prep("SELECT * FROM push_subscriptions WHERE user_id = ?").all(recipientId);
    console.log(`🔔 [notifyNewMessage] У пользователя ${recipientId} найдено ${subs.length} push-подписок`);
    if (subs.length === 0) {
      console.log(`⚠️ [notifyNewMessage] У пользователя ${recipientId} нет активных push-подписок`);
      continue;
    }

    // Отправляем push каждой подписке (параллельно: медленный endpoint не блокирует остальные)
    await Promise.all(subs.map(async (sub) => {
      try {
        // Определяем тип подписки: web или mobile (android/ios)
        const isMobilePlatform = sub.platform === 'android' || sub.platform === 'ios' || sub.platform === 'mobile';
        const isWebPlatform = sub.platform === 'web' || (!sub.platform && sub.endpoint);
        
        if (isWebPlatform && sub.endpoint && sub.p256dh && sub.auth) {
          console.log(`🔔 [notifyNewMessage] Отправляем Web Push пользователю ${recipientId}`);
          if (!(await isPushEndpointAllowed(sub.endpoint))) {
            console.warn(`⚠️ [notifyNewMessage] Web Push endpoint отклонён (приватный адрес) для ${recipientId}`);
            return;
          }
          
          await webPush.sendNotification(
            {
              endpoint: sub.endpoint,
              keys: {
                p256dh: sub.p256dh,
                auth: sub.auth
              }
            },
            JSON.stringify(payload),
            { agent: pushHttpsAgent }
          );
          
          console.log(`✅ [notifyNewMessage] Web Push успешно отправлен пользователю ${recipientId}`);
        } else if (isMobilePlatform && sub.token) {
          console.log(`📱 [notifyNewMessage] Отправляем FCM Push пользователю ${recipientId} (platform=${sub.platform})`);
          
          // Отправляем FCM уведомление
          if (admin) {
            
            const message = {
              token: sub.token,
              notification: {
                title: payload.title || 'MAXandra',
                body: payload.body || (payload.lang === 'en' ? 'New message' : 'Новое сообщение')
              },
              data: {
                chatId: String(payload.chatId || ''),
                messageId: String(payload.messageId || ''),
                senderName: String(payload.senderName || ''),
                lang: String(payload.lang || 'ru')
              },
              android: {
                priority: 'high',
                notification: {
                  sound: soundOn ? 'notification_sound' : undefined,
                  channelId: soundOn ? (vibrationOn ? 'messages' : 'messages_no_vib') : 'silent',
                  icon: 'ic_notification',
                  color: '#45e0c0'
                }
              },
              apns: {
                payload: {
                  aps: soundOn ? { sound: 'notification-sound.mp3' } : {}
                }
              }
            };
            
            const response = await admin.messaging().send(message);
            console.log(`✅ [notifyNewMessage] FCM Push успешно отправлен пользователю ${recipientId}, ответ: ${response}`);
          } else {
            console.warn(`⚠️ [notifyNewMessage] Firebase Admin SDK не инициализирован, пропускаем FCM push для ${recipientId}`);
          }
        } else {
          console.warn(`⚠️ [notifyNewMessage] Неизвестный тип подписки у пользователя ${recipientId}: platform=${sub.platform}, hasToken=${!!sub.token}, hasEndpoint=${!!sub.endpoint}`);
        }
        
        prep("UPDATE push_subscriptions SET last_used = ? WHERE id = ?").run(now(), sub.id);
      } catch (error) {
        console.error(`❌ [notifyNewMessage] Ошибка отправки push пользователю ${recipientId}:`, error.message);
        if (isPermanentPushFailure(error)) {
          console.log(`🗑️ [notifyNewMessage] Подписка недействительна, удаляем её`);
          prep("DELETE FROM push_subscriptions WHERE id = ?").run(sub.id);
        }
      }
    }));
  }
  
  console.log(`🔔 [notifyNewMessage] Завершили отправку уведомлений`);
}

/* Push для событий без нового сообщения (реакции, заявки в друзья):
   уважает тумблер уведомлений и звука, канал/звук выбирает sendPushNotification. */
async function pushEventNotification(userId, { type, title, body, data = {} }) {
  try {
    const nset = notifSettingsFor(userId);
    if (!nset.notifications || !notifTypeAllowed(nset.prefs, type)) return;
    const lang = notifLangFromPrefs(nset.prefs);
    const soundOn = nset.sound;
    const chatId = String(data.chatId || "");
    const payload = {
      title,
      body,
      chatId,
      messageId: String(data.messageId || ""),
      senderId: String(data.senderId || ""),
      senderName: String(data.senderName || ""),
      type,
      icon: "/android-chrome-192x192.png",
      badge: "/favicon-32x32.png",
      tag: chatId ? `chat-${chatId}` : `notif-${type}`,
      requireInteraction: false,
      silent: !soundOn,
      vibrate: soundOn ? [200, 100, 200] : [],
      timestamp: Date.now(),
      lang,
      data: { type, ...data },
    };
    await sendPushNotification(userId, payload);
  } catch (e) {
    console.error(`[pushEventNotification] ${type} error:`, e.message);
  }
}

/* ---------- монитор релизов: пуш-уведомления об обновлении нативного приложения ---------- */
const RELEASE_REPO = String(process.env.GITHUB_REPO || "SnipGOAT/maxandra").trim();
const RELEASE_CHECK_INTERVAL_MS = Math.max(30000, Number(process.env.UPDATE_CHECK_INTERVAL_MS) || 5 * 60 * 1000);
let latestReleaseCache = null;
let releaseCheckPromise = null;
function compareSemverStrings(a, b) {
  const parse = (v) => {
    const clean = String(v || "").trim().replace(/^v/i, "");
    const [core, pre = ""] = clean.split("-", 2);
    const nums = core.split(".").map((n) => parseInt(n, 10) || 0);
    while (nums.length < 3) nums.push(0);
    return { nums, pre };
  };
  const pa = parse(a), pb = parse(b);
  for (let i = 0; i < Math.max(pa.nums.length, pb.nums.length); i++) {
    const d = (pa.nums[i] || 0) - (pb.nums[i] || 0);
    if (d !== 0) return d > 0 ? 1 : -1;
  }
  if (pa.pre === pb.pre) return 0;
  if (!pa.pre) return 1;
  if (!pb.pre) return -1;
  return pa.pre < pb.pre ? -1 : 1;
}
async function fetchLatestGitHubRelease() {
  const token = String(process.env.GITHUB_RELEASES_TOKEN || process.env.GITHUB_TOKEN || "").trim();
  const res = await fetch(`https://api.github.com/repos/${RELEASE_REPO}/releases/latest`, {
    headers: {
      Accept: "application/vnd.github+json",
      "User-Agent": "MAXandra-Release-Monitor/1.0",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    signal: AbortSignal.timeout(12000),
  });
  if (!res.ok) throw new Error(`github ${res.status}`);
  const j = await res.json();
  const version = String(j.tag_name || "").replace(/^v/i, "").trim();
  if (!version) throw new Error("release has no tag");
  const assets = (Array.isArray(j.assets) ? j.assets : []).map((a) => ({
    name: String(a.name || ""),
    browser_download_url: String(a.browser_download_url || ""),
    size: Number(a.size) || 0,
  }));
  const apk = assets.find((a) => /\.apk$/i.test(a.name) && /android/i.test(a.name)) || assets.find((a) => /\.apk$/i.test(a.name));
  return {
    version,
    notes: String(j.body || "").slice(0, 8000),
    releaseUrl: String(j.html_url || `https://github.com/${RELEASE_REPO}/releases/tag/v${version}`),
    apkUrl: apk?.browser_download_url || "",
    apkName: apk?.name || "",
    publishedAt: String(j.published_at || ""),
    assets,
  };
}
function releaseClientShape(r) {
  if (!r) return null;
  return {
    tag_name: "v" + String(r.version || "").replace(/^v/i, ""),
    name: "MAXandra v" + String(r.version || "").replace(/^v/i, ""),
    body: String(r.notes || ""),
    html_url: String(r.releaseUrl || ""),
    published_at: String(r.publishedAt || ""),
    assets: Array.isArray(r.assets) && r.assets.length
      ? r.assets
      : (r.apkUrl ? [{ name: r.apkName || "maxandra-android.apk", browser_download_url: r.apkUrl }] : []),
  };
}
async function broadcastReleasePush(release) {
  if (!admin) { console.warn("[release] Firebase Admin не инициализирован — push об обновлении пропущен"); return 0; }
  let subs = [];
  try {
    subs = db.prepare(
      `SELECT * FROM push_subscriptions
       WHERE token IS NOT NULL AND token<>'' AND platform IN ('android','ios','mobile')`
    ).all();
  } catch { return 0; }
  const seen = new Set();
  const firstLine = String(release.notes || "").split(/\r?\n/).map((s) => s.replace(/^[#*\-\s]+/, "").trim()).find((s) => s.length > 2) || "";
  let sent = 0;
  const queue = subs.filter((s) => { if (!s.token || seen.has(s.token)) return false; seen.add(s.token); return true; });
  for (let i = 0; i < queue.length; i += 20) {
    await Promise.all(queue.slice(i, i + 20).map(async (sub) => {
      try {
        const nset = notifSettingsFor(sub.user_id);
        if (!nset.notifications) return;
        const en = notifLangFromPrefs(nset.prefs) === "en";
        const soundOn = nset.sound;
        const vibrationOn = nset.prefs.vibration !== false;
        const title = en ? `MAXandra ${release.version} is available` : `Доступно обновление MAXandra ${release.version}`;
        const body = firstLine
          ? firstLine.slice(0, 160)
          : (en ? "Tap to install the new version." : "Нажмите, чтобы установить новую версию.");
        await admin.messaging().send({
          token: sub.token,
          notification: { title, body },
          data: {
            type: "app-update",
            version: String(release.version || ""),
            url: String(release.releaseUrl || ""),
            apkUrl: String(release.apkUrl || ""),
            releaseUrl: String(release.releaseUrl || ""),
          },
          android: {
            priority: "high",
            notification: {
              sound: soundOn ? "notification_sound" : undefined,
              channelId: soundOn ? (vibrationOn ? "messages" : "messages_no_vib") : "silent",
              icon: "ic_notification",
              color: "#45e0c0",
            },
          },
          apns: {
            payload: {
              aps: soundOn ? { sound: "notification-sound.mp3" } : {},
            },
          },
        });
        sent++;
        try { db.prepare("UPDATE push_subscriptions SET last_used=? WHERE id=?").run(now(), sub.id); } catch { /* noop */ }
      } catch (e) {
        console.error(`[release] push error (${sub.platform}):`, e?.message || e);
        if (isPermanentPushFailure(e)) { try { db.prepare("DELETE FROM push_subscriptions WHERE id=?").run(sub.id); } catch { /* noop */ } }
      }
    }));
  }
  console.log(`[release] Уведомлено устройств о версии ${release.version}: ${sent}`);
  return sent;
}
async function checkLatestRelease({ notify = true, force = false } = {}) {
  if (releaseCheckPromise && !force) return releaseCheckPromise;
  releaseCheckPromise = (async () => {
    try {
      const release = await fetchLatestGitHubRelease();
      releaseCheckPromise = null;
      latestReleaseCache = release;
      let prevVersion = "";
      try { prevVersion = String(db.prepare("SELECT value FROM app_release_state WHERE key='last_notified_version'").get()?.value || ""); } catch { /* noop */ }
      try {
        db.prepare("INSERT OR REPLACE INTO app_release_state(key,value) VALUES('latest_release',?)").run(JSON.stringify(release));
        if (!prevVersion) db.prepare("INSERT OR REPLACE INTO app_release_state(key,value) VALUES('last_notified_version',?)").run(release.version);
        else if (compareSemverStrings(release.version, prevVersion) > 0) {
          db.prepare("INSERT OR REPLACE INTO app_release_state(key,value) VALUES('last_notified_version',?)").run(release.version);
          if (notify) await broadcastReleasePush(release);
        }
      } catch (e) { console.warn("[release] state save failed:", e?.message || e); }
      return release;
    } catch (e) {
      releaseCheckPromise = null;
      if (force) throw e;
      console.warn("[release] check failed:", e?.message || e);
      return null;
    }
  })();
  return releaseCheckPromise;
}
function ensureReleaseMonitor() {
  if (process.env.NODE_ENV === "test" || process.env.DISABLE_RELEASE_MONITOR === "1") return;
  setTimeout(() => { void checkLatestRelease({ notify: true }).catch(() => undefined); }, 4000);
  const timer = setInterval(() => { void checkLatestRelease({ notify: true }).catch(() => undefined); }, RELEASE_CHECK_INTERVAL_MS);
  try { timer.unref?.(); } catch { /* noop */ }
}
app.get("/api/app/latest-release", async (_req, res) => {
  try {
    let release = latestReleaseCache;
    if (!release) {
      try { release = JSON.parse(db.prepare("SELECT value FROM app_release_state WHERE key='latest_release'").get()?.value || "null"); } catch { release = null; }
    }
    if (!release) {
      try { release = await checkLatestRelease({ notify: false }); } catch { release = null; }
    }
    res.json({ release: releaseClientShape(release) });
  } catch { res.json({ release: null }); }
});
app.post("/api/internal/release-check", async (req, res) => {
  const secret = String(process.env.RELEASE_WEBHOOK_SECRET || "");
  if (!secret) return res.status(404).json({ error: "not found" });
  const given = String(req.headers["x-release-secret"] || "");
  if (!given || !timingSafeEqualStr(given, secret)) return res.status(403).json({ error: "forbidden" });
  try { const r = await checkLatestRelease({ notify: true, force: true }); res.json({ ok: true, version: r?.version || null }); }
  catch (e) { res.status(502).json({ error: "release check failed" }); }
});

/**
 * Создаёт in-app уведомление и рассылает его через WebSocket.
 * @param {string} userId - ID получателя
 * @param {string} type - Тип уведомления (message, reaction, mention, call, admin, etc.)
 * @param {string} title - Заголовок
 * @param {string} body - Текст
 * @param {object} payload - Дополнительные данные (chatId, messageId, etc.)
 */
async function createNotification(userId, type, title, body, payload = {}) {
  /* Уважаем настройки получателя: выключенные уведомления и заглушённый чат
     не должны добавлять запись в колокольчик и WS-тост. */
  const notifChatId = payload && payload.chatId ? String(payload.chatId) : "";
  try {
    const nset = notifSettingsFor(userId);
    if (!nset.notifications || !notifTypeAllowed(nset.prefs, type)) return null;
    if (notifChatId && db.prepare("SELECT 1 FROM muted_chats WHERE user_id=? AND chat_id=?").get(userId, notifChatId)) return null;
  } catch { /* optional tables */ }
  const id = crypto.randomUUID();
  const createdAt = now();
  
  // Сохраняем в БД
  db.prepare(`
    INSERT INTO notifications(id, user_id, type, title, body, payload, read, created_at)
    VALUES(?, ?, ?, ?, ?, ?, 0, ?)
  `).run(id, userId, type, title, body, JSON.stringify(payload), createdAt);
  
  // Отправляем через WebSocket если пользователь онлайн
  const wsMsg = {
    t: "notification",
    notification: {
      id, type, title, body, payload, read: 0, created_at: createdAt
    }
  };
  
  // Используем существующую функцию broadcastAudience
  try {
    broadcastAudience([userId], wsMsg, null);
  } catch (e) {
    console.error(`[createNotification] WS broadcast failed for ${userId}:`, e.message);
  }
  
  console.log(`🔔 [createNotification] Created for user ${userId}: ${type} - ${title}`);
  return id;
}

/**
 * Создаёт уведомление для нескольких пользователей
 */
async function createNotifications(userIds, type, title, body, payload = {}) {
  const results = [];
  for (const userId of userIds) {
    try {
      const id = await createNotification(userId, type, title, body, payload);
      results.push({ userId, id, success: true });
    } catch (e) {
      results.push({ userId, success: false, error: e.message });
    }
  }
  return results;
}

/** Уведомление владельцу телефонной книги: его контакт зарегистрировался в MAXandra. */
async function notifyContactJoined(ownerId, targetUser, contactName = "") {
  try {
    const owner = String(ownerId || "");
    const targetId = String(targetUser?.id || "");
    if (!owner || !targetId || owner === targetId) return;
    const dup = db.prepare("SELECT 1 FROM notifications WHERE user_id=? AND type='contact' AND payload LIKE ? LIMIT 1")
      .get(owner, `%"userId":"${targetId}"%`);
    if (dup) return;
    const en = notifLangFor(owner) === "en";
    const display = String(contactName || targetUser.name || (en ? "Contact" : "Контакт")).trim().slice(0, 100);
    const title = en ? "Contact joined MAXandra" : "Контакт в MAXandra";
    const body = en
      ? `${display} is now on MAXandra. Tap to open the profile.`
      : `${display} теперь в MAXandra. Нажмите, чтобы открыть профиль.`;
    const payload = { userId: targetId, username: String(targetUser.username || ""), name: display };
    const id = await createNotification(owner, "contact", title, body, payload);
    if (!id) return;
    await pushEventNotification(owner, { type: "contact", title, body, data: payload });
  } catch (e) { console.error("[contact notify]", e.message); }
}
/** Новый пользователь: уведомить владельцев контактов с тем же номером телефона. */
function notifyContactsAboutNewUser(userId) {
  try {
    const u = db.prepare("SELECT id, name, username, phone FROM users WHERE id=?").get(userId);
    if (!u || !u.phone) return;
    const key = normalizePhoneKey(u.phone);
    if (!key) return;
    const rows = db.prepare("SELECT owner_id, name FROM phone_contacts WHERE phone=?").all(key);
    for (const r of rows) {
      if (String(r.owner_id) === String(userId)) continue;
      void notifyContactJoined(r.owner_id, u, r.name);
    }
  } catch (e) { console.error("[contact notify new user]", e.message); }
}
/** Владелец синхронизировал телефонную книгу: уведомить о уже зарегистрированных контактах. */
function notifyRegisteredContactsForOwner(ownerId) {
  try {
    const rows = db.prepare("SELECT phone, name FROM phone_contacts WHERE owner_id=?").all(ownerId);
    for (const r of rows) {
      const key = normalizePhoneKey(r.phone);
      if (!key) continue;
      const u = db.prepare("SELECT id, name, username FROM users WHERE phone=?").get(key);
      if (u && String(u.id) !== String(ownerId)) void notifyContactJoined(ownerId, u, r.name);
    }
  } catch (e) { console.error("[contact notify sync]", e.message); }
}

/* Единая рассылка уведомлений о новом сообщении (sync, админ-рассылка,
   публикация в канал, поддержка, отложенные). info и preview строятся только
   на сервере; заблокированные, заглушённые и отключившие уведомления пропускаются. */
function dispatchNewMessageNotifications(row, { includeInfo = true } = {}) {
  const chatId = String((row && row.chat_id) || "");
  const senderId = String((row && row.sender_id) || "");
  if (!chatId || !senderId) return null;
  const sender = db.prepare("SELECT name FROM users WHERE id=?").get(senderId);
  const chat = db.prepare("SELECT id, title, type FROM chats WHERE id=?").get(chatId);
  if (!sender || !chat) return null;
  const isDirectChat = String(chat.type || "direct") === "direct";
  const chatTitle = String(chat.title || "").trim();
  const members = db.prepare("SELECT user_id FROM chat_members WHERE chat_id=?").all(chatId);
  let recipientIds = members.map((m) => String(m.user_id)).filter((id) => id && id !== senderId);
  /* Комментарий в ветке: уведомляем автора поста и админов чата (а не всех подписчиков). */
  if (row.thread_post_id) {
    const parent = db.prepare("SELECT sender_id FROM messages WHERE id=?").get(String(row.thread_post_id));
    const managers = db.prepare("SELECT user_id FROM chat_members WHERE chat_id=? AND role IN ('owner','admin')").all(chatId).map((m) => String(m.user_id));
    recipientIds = [...new Set([parent?.sender_id, ...managers].filter(Boolean).map(String))].filter((id) => id !== senderId);
  }
  const preview = messagePreviewFor(row);
  const previewEn = messagePreviewFor(row, "en");
  const info = {
    chatId,
    senderId,
    senderName: String(sender.name || "MAXandra").slice(0, 100),
    preview,
    kind: String((row && row.kind) || "text"),
  };
  const allowed = recipientIds.filter((id) => !isBlockedBetween(id, senderId));
  if (!allowed.length) return { info, recipients: [] };
  const mentionedIds = new Set();
  if (info.kind === "text" && row.text) {
    const mentionRegex = /@([a-z0-9_.-]{4,24})/gi;
    let match;
    while ((match = mentionRegex.exec(String(row.text))) !== null) {
      const username = match[1].toLowerCase();
      const mu = db.prepare("SELECT id FROM users WHERE LOWER(username) = ?").get(username);
      if (!mu || String(mu.id) === senderId) continue;
      const mid = String(mu.id);
      /* Упоминание в комментарии уведомляет упомянутого участника чата, даже если он не автор поста/админ. */
      if (!allowed.includes(mid) && row.thread_post_id && members.some((m) => String(m.user_id) === mid) && !isBlockedBetween(mid, senderId)) {
        allowed.push(mid);
      }
      if (allowed.includes(mid)) mentionedIds.add(mid);
    }
  }
  if (includeInfo) broadcastAudience(allowed, { t: "info", info, src: null });
  notifyNewMessage(chatId, String(row.id || ""), allowed, sender.name, preview, senderId, "message", previewEn).catch((err) => {
    console.error("[notify] error:", err);
  });
  for (const recipientId of allowed) {
    const muted = db.prepare("SELECT 1 FROM muted_chats WHERE user_id=? AND chat_id=?").get(recipientId, chatId);
    if (muted) continue;
    const nset = notifSettingsFor(recipientId);
    if (!nset.notifications || !notifTypeAllowed(nset.prefs, "message")) continue;
    /* Контактное имя получателя для уведомления (синхронизируется из телефонной книги). */
    const displaySender = contactAliasOf(recipientId, senderId) || String(sender.name || "MAXandra");
    const en = notifLangFromPrefs(nset.prefs) === "en";
    const localPreview = en ? previewEn : preview;
    if (mentionedIds.has(recipientId)) {
      const mentionTitle = isDirectChat ? (en ? "Mention" : "Упоминание") : (chatTitle || (en ? "Mention" : "Упоминание"));
      const mentionBody = en ? `${displaySender} mentioned you` : `${displaySender} упомянул вас`;
      createNotification(recipientId, "mention", mentionTitle, mentionBody, {
        chatId, messageId: String(row.id || ""), senderId, senderName: displaySender,
      }).catch((err) => console.error("[createNotification] mention error:", err));
    } else {
      const inAppTitle = isDirectChat || !chatTitle ? displaySender : chatTitle;
      const inAppBody = isDirectChat || !chatTitle ? localPreview : `${displaySender}: ${localPreview}`;
      createNotification(recipientId, "message", inAppTitle, inAppBody, {
        chatId, messageId: String(row.id || ""), senderId, senderName: displaySender,
      }).catch((err) => console.error("[createNotification] error:", err));
    }
  }
  return { info, recipients: allowed };
}

/* ================= ЗАЩИЩЁННЫЕ ENDPOINTS ================= */
async function isPushEndpointAllowed(endpoint) {
  try {
    const u = new URL(String(endpoint));
    const host = u.hostname;
    if (/^\d+\.\d+\.\d+\.\d+$/.test(host) || host.includes(":")) return !isPrivateIp(host);
    const ips = (await dns.promises.lookup(host, { all: true })).map((r) => r.address);
    return !ips.some(isPrivateIp);
  } catch { return false; }
}
/* DNS-lookup, закреплённый в https-агенте web-push: защищает от DNS rebinding
   между проверкой isPushEndpointAllowed и реальным TCP-соединением. */
function publicPushLookup(hostname, options, callback) {
  const opts = typeof options === "function" ? {} : { ...(options || {}) };
  const cb = typeof options === "function" ? options : callback;
  const wantAll = !!opts.all;
  dns.lookup(hostname, { ...opts, all: true }, (err, addresses) => {
    if (err) return cb(err);
    const list = Array.isArray(addresses) ? addresses : [];
    if (!list.length || list.some((a) => isPrivateIp(a.address))) {
      const e = new Error("push endpoint resolves to private address");
      e.code = "EPRIVATEADDR";
      return cb(e);
    }
    if (wantAll) return cb(null, list);
    return cb(null, list[0].address, list[0].family);
  });
}
const pushHttpsAgent = new https.Agent({ keepAlive: false, lookup: publicPushLookup });
/* Хост push-endpoint не должен указывать на локальные/приватные адреса:
   иначе подписка становится ограниченным SSRF (POST на внутренний сервис). */
function isPrivateHostname(hostname) {
  const h = String(hostname || "").toLowerCase().replace(/^\[|\]$/g, "");
  if (!h || h === "localhost" || h.endsWith(".localhost") || h.endsWith(".local") || h.endsWith(".internal")) return true;
  if (/^\d+\.\d+\.\d+\.\d+$/.test(h) || h.includes(":")) return isPrivateIp(h);
  return false;
}

// API для регистрации push-подписки
app.post("/api/push/register", (req, res) => {
  const userId = auth(req);
  if (!userId) return res.status(401).json({ error: "unauthorized" });
  /* Подписка привязывается к сессии: отзыв сессии удаляет и push-доставку. */
  const sid = currentSessionToken(req, userId) || null;
  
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
  /* token — это мобильный FCM/APNs токен; «web» с token раньше проваливался в
     web-ветку без endpoint → NOT NULL constraint → 500. */
  if (token && detectedPlatform === 'web') detectedPlatform = 'android';
  
  console.log(`📝 [push/register] Получен запрос на регистрацию push-подписки:`);
  console.log(`   userId: ${userId}`);
  console.log(`   platform: ${detectedPlatform}`);
  console.log(`   endpoint: ${endpoint ? 'present' : 'N/A'}`);
  console.log(`   token: ${token ? 'present' : 'N/A'}`);
  console.log(`   keys.p256dh: ${keys?.p256dh ? 'present' : 'missing'}`);
  console.log(`   keys.auth: ${keys?.auth ? 'present' : 'missing'}`);
  
  if (!endpoint && !token) {
    console.error(`❌ [push/register] Ошибка: нет endpoint или token`);
    return res.status(400).json({ error: "endpoint or token required" });
  }
  /* Валидация и капы: endpoint — только https URL разумной длины (иначе это
     поверхность SSRF при отправке), ключи/токен — с капами длин, на пользователя
     не более 10 подписок (старые вытесняются). */
  if (token && (typeof token !== "string" || token.length < 20 || token.length > 4096)) {
    return res.status(400).json({ error: "bad token" });
  }
  if (!token) {
    try {
      const eu = new URL(String(endpoint));
      if (eu.protocol !== "https:") return res.status(400).json({ error: "bad endpoint" });
      if (eu.username || eu.password) return res.status(400).json({ error: "bad endpoint" });
      if (eu.port && eu.port !== "443") return res.status(400).json({ error: "bad endpoint" });
      if (isPrivateHostname(eu.hostname)) return res.status(400).json({ error: "bad endpoint" });
    } catch { return res.status(400).json({ error: "bad endpoint" }); }
    if (String(endpoint).length > 2048) return res.status(400).json({ error: "endpoint too long" });
    if ((keys?.p256dh && String(keys.p256dh).length > 512) || (keys?.auth && String(keys.auth).length > 512)) {
      return res.status(400).json({ error: "keys too long" });
    }
  }
  
  const id = crypto.randomUUID();
  const nowTs = now();
  
  try {
    // Для мобильных устройств (с token) используем REPLACE по user_id + token
    // Для веб (с endpoint) используем REPLACE по user_id + endpoint
    if (token && detectedPlatform !== 'web') {
      /* Мобильное устройство: удаляем только запись с ЭТИМ ЖЕ токеном (перерегистрация
         того же устройства), другие устройства пользователя не трогаем (раньше второе
         устройство вытесняло первое). Endpoint = хэш токена — уникальность по индексу
         (user_id, endpoint) без выталкивания соседних устройств. */
      /* Токен принадлежит устройству: смена аккаунта на нём не должна оставлять
         пуши предыдущего пользователя. */
      db.prepare(`DELETE FROM push_subscriptions WHERE token = ?`).run(token);
      const cntM = db.prepare("SELECT COUNT(*) n FROM push_subscriptions WHERE user_id=?").get(userId).n;
      if (cntM >= 10) db.prepare("DELETE FROM push_subscriptions WHERE id IN (SELECT id FROM push_subscriptions WHERE user_id=? ORDER BY created_at ASC LIMIT ?)").run(userId, cntM - 9);
      const deviceEndpoint = "fcm:" + crypto.createHash("sha256").update(String(token)).digest("hex").slice(0, 32);

      db.prepare(`
        INSERT INTO push_subscriptions(id, user_id, endpoint, p256dh, auth, platform, token, created_at, last_used, sid)
        VALUES(?, ?, ?, NULL, NULL, ?, ?, ?, ?, ?)
      `).run(id, userId, deviceEndpoint, detectedPlatform, token, nowTs, nowTs, sid);
      
      console.log(`✅ [push/register] Push-подписка зарегистрирована для пользователя ${userId} (${detectedPlatform}), id=${id}`);
    } else {
      // Веб: endpoint принадлежит браузеру — удаляем и чужие записи (смена аккаунта)
      db.prepare(`DELETE FROM push_subscriptions WHERE endpoint = ?`).run(endpoint);
      const cntW = db.prepare("SELECT COUNT(*) n FROM push_subscriptions WHERE user_id=?").get(userId).n;
      if (cntW >= 10) db.prepare("DELETE FROM push_subscriptions WHERE id IN (SELECT id FROM push_subscriptions WHERE user_id=? ORDER BY created_at ASC LIMIT ?)").run(userId, cntW - 9);
      
      // Вставляем новую запись
      db.prepare(`
        INSERT INTO push_subscriptions(id, user_id, endpoint, p256dh, auth, platform, token, created_at, last_used, sid)
        VALUES(?, ?, ?, ?, ?, ?, NULL, ?, ?, ?)
      `).run(id, userId, endpoint, keys?.p256dh || null, keys?.auth || null, detectedPlatform, nowTs, nowTs, sid);
      
      console.log(`✅ [push/register] Push-подписка зарегистрирована для пользователя ${userId} (${detectedPlatform}), id=${id}`);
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
  
  const { subscriptionId, endpoint, token } = req.body || {};

  try {
    if (subscriptionId) {
      db.prepare("DELETE FROM push_subscriptions WHERE id = ? AND user_id = ?").run(subscriptionId, userId);
    } else if (endpoint) {
      db.prepare("DELETE FROM push_subscriptions WHERE endpoint = ? AND user_id = ?").run(endpoint, userId);
    } else if (token) {
      db.prepare("DELETE FROM push_subscriptions WHERE token = ? AND user_id = ?").run(token, userId);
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

/* ================= NOTIFICATIONS API ================= */
// Получить список уведомлений пользователя
app.get("/api/notifications", (req, res) => {
  const me = auth(req);
  if (!me) return res.status(401).json({ error: "unauthorized" });
  
  const { limit = 50, offset = 0, unreadOnly = false } = req.query;
  /* клампы с нижней границей: LIMIT -1 в SQLite = без лимита (выгрузка всей таблицы) */
  const limitNum = Math.max(1, Math.min(Number(limit) || 50, 200));
  const offsetNum = Math.max(0, Number(offset) || 0);
  
  let where = "user_id = ?";
  const params = [me];
  
  if (unreadOnly === 'true') {
    where += " AND read = 0";
  }
  
  const rows = db.prepare(`
    SELECT id, type, title, body, payload, read, created_at
    FROM notifications
    WHERE ${where}
    ORDER BY created_at DESC
    LIMIT ? OFFSET ?
  `).all(...params, limitNum, offsetNum);
  
  const unreadCount = db.prepare("SELECT COUNT(*) as cnt FROM notifications WHERE user_id = ? AND read = 0").get(me).cnt;
  
  res.json({ notifications: rows, unreadCount });
});

// Отметить уведомление как прочитанное
app.post("/api/notifications/read", (req, res) => {
  const me = auth(req);
  if (!me) return res.status(401).json({ error: "unauthorized" });
  
  const { ids, chatId } = req.body || {};
  let targetIds = Array.isArray(ids) ? ids.filter((x) => typeof x === "string" && x).slice(0, 500) : [];
  /* Открытие чата: помечаем прочитанными все уведомления этого чата на сервере,
     даже если клиент не получил WS-кадр (обрыв/переподключение/VPN). */
  if (!targetIds.length && typeof chatId === "string" && chatId) {
    try {
      const rows = db.prepare("SELECT id, payload FROM notifications WHERE user_id=? AND read=0").all(me);
      for (const r of rows) {
        try {
          const pl = JSON.parse(String(r.payload || "{}"));
          if (pl && String(pl.chatId || "") === chatId) targetIds.push(String(r.id));
        } catch { /* повреждённый payload — пропускаем */ }
      }
      targetIds = targetIds.slice(0, 500);
    } catch { /* optional */ }
  }
  if (!targetIds.length) return res.json({ ok: true, marked: 0 });
  const placeholders = targetIds.map(() => "?").join(",");
  db.prepare(`UPDATE notifications SET read = 1 WHERE user_id = ? AND id IN (${placeholders})`).run(me, ...targetIds);
  
  res.json({ ok: true, marked: targetIds.length });
});

// Отметить все уведомления как прочитанные
app.post("/api/notifications/read-all", (req, res) => {
  const me = auth(req);
  if (!me) return res.status(401).json({ error: "unauthorized" });
  
  db.prepare("UPDATE notifications SET read = 1 WHERE user_id = ? AND read = 0").run(me);
  
  res.json({ ok: true });
});

// Удалить уведомление
app.delete("/api/notifications/:id", (req, res) => {
  const me = auth(req);
  if (!me) return res.status(401).json({ error: "unauthorized" });
  
  db.prepare("DELETE FROM notifications WHERE id = ? AND user_id = ?").run(req.params.id, me);
  
  res.json({ ok: true });
});

// Очистить все уведомления
app.delete("/api/notifications", (req, res) => {
  const me = auth(req);
  if (!me) return res.status(401).json({ error: "unauthorized" });
  
  db.prepare("DELETE FROM notifications WHERE user_id = ?").run(me);
  
  res.json({ ok: true });
});

/* Общие ассеты (видеоаватар профиля/чата, обои чата) доступны тем, кому они видны в UI:
   видеоаватар пользователя — любому авторизованному; ассет чата — его участникам или
   для публичного чата/канала. Остальные файлы по-прежнему только владельцу/чату сообщения. */
function isSharedAssetFile(fileRef, me) {
  try {
    if (db.prepare("SELECT 1 FROM users WHERE video_avatar=? LIMIT 1").get(fileRef)) return true;
    /* Любимая музыка в профиле: треки доступны любому авторизованному пользователю
       (иначе чужой профиль не смог бы воспроизвести закреплённый трек). */
    if (db.prepare("SELECT 1 FROM user_music WHERE file_ref=? LIMIT 1").get(fileRef)) return true;
    /* Проверяем ВСЕ чаты, ссылающиеся на файл (раньше LIMIT 1 давал случайный
       результат: приватный чат мог перекрыть публичный и наоборот). */
    const chs = db.prepare("SELECT id, privacy FROM chats WHERE video_avatar=? OR wallpaper=?").all(fileRef, fileRef);
    if (!chs.length) return false;
    for (const ch of chs) {
      if (ch.privacy === "public") return true;
      if (db.prepare("SELECT 1 FROM chat_members WHERE chat_id=? AND user_id=?").get(ch.id, me)) return true;
    }
    return false;
  } catch { return false; }
}

/* ================= FILE ACCESS TOKEN (для защиты JWT в URL файлов) ================= */
/* Выдаёт короткоживущий токен (15 мин) для доступа к конкретному файлу.
   Используется вместо основного JWT в URL вложений. */
const FILE_TOKEN_SECRET = process.env.FILE_TOKEN_SECRET || crypto.randomBytes(32).toString("hex");
const FILE_TOKEN_EXPIRES_MS = 15 * 60 * 1000; // 15 минут

function generateFileToken(userId, fileRef, sessionJti) {
  const now = Math.floor(Date.now() / 1000);
  const header = base64UrlEncode({ alg: "HS256", typ: "JWT" });
  const payload = base64UrlEncode({ sub: userId, fileRef, sid: sessionJti || "", iat: now, exp: now + Math.floor(FILE_TOKEN_EXPIRES_MS / 1000) });
  const sig = crypto.createHmac("sha256", FILE_TOKEN_SECRET).update(`${header}.${payload}`).digest("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  return `${header}.${payload}.${sig}`;
}

function verifyFileToken(token) {
  try {
    const parts = token.split(".");
    if (parts.length !== 3) return null;
    const [headerB64, payloadB64, sigB64] = parts;
    const expectedSig = crypto.createHmac("sha256", FILE_TOKEN_SECRET).update(`${headerB64}.${payloadB64}`).digest("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    if (!timingSafeEqualStr(sigB64, expectedSig)) return null;
    const payload = JSON.parse(Buffer.from(payloadB64, "base64").toString("utf8"));
    if (!payload.exp || Math.floor(Date.now() / 1000) > payload.exp) return null;
    return { userId: payload.sub, fileRef: payload.fileRef, sid: payload.sid || "" };
  } catch { return null; }
}

/* Кэш выданных токенов по fileRef (в памяти, достаточно для 15 мин) */
const fileTokenCache = new Map();

app.get("/api/file-token", (req, res) => {
  const me = auth(req);
  if (!me) return res.status(401).json({ error: "unauthorized" });
  const fileRef = String(req.query.fileRef || "");
  if (!fileRef || !/^[0-9a-f-]{36}$/.test(fileRef)) return res.status(400).json({ error: "bad fileRef" });

  /* Проверяем доступ к файлу */
  const fileMetaPath = path.join(UPLOADS_DIR, fileRef + ".meta");
  if (!fs.existsSync(fileMetaPath)) return res.status(404).json({ error: "file not found" });
  let meta;
  try { meta = JSON.parse(fs.readFileSync(fileMetaPath, "utf8")); } catch { return res.status(500).json({ error: "bad meta" }); }

  let allowed = String(meta.owner || "") === me;
  if (!allowed) {
    try {
      allowed = !!db.prepare(
        `SELECT 1 FROM messages m JOIN chat_members cm ON cm.chat_id=m.chat_id
         WHERE (m.file_ref=? OR m.extra LIKE ? OR m.extra LIKE ?) AND cm.user_id=? LIMIT 1`
      ).get(fileRef, `%"thumbFileId":"${fileRef}"%`, `%"file_ref":"${fileRef}"%`, me);
    } catch { allowed = false; }
  }
  if (!allowed) allowed = isSharedAssetFile(fileRef, me);
  if (!allowed) {
    try {
      const isAdm = db.prepare("SELECT 1 FROM users WHERE id=? AND is_admin=1").get(me);
      if (isAdm) allowed = !!db.prepare("SELECT 1 FROM messages WHERE file_ref=? OR extra LIKE ? OR extra LIKE ? LIMIT 1").get(fileRef, `%"thumbFileId":"${fileRef}"%`, `%"file_ref":"${fileRef}"%`);
    } catch { /* noop */ }
  }
  if (!allowed) return res.status(403).json({ error: "forbidden" });

  /* Файл-токен привязан к текущей сессии (sid = jti JWT): после логаута, отзыва
     сессии или бана ранее выданный токен перестаёт работать. */
  const sid = jwtJtiOf(req);
  if (!sid) return res.status(401).json({ error: "unauthorized" });
  /* Кэш по (пользователь+сессия+файл): токен выпускается под sub/sid запрашивающего. */
  const cacheKey = `${me}:${sid}:${fileRef}`;
  const cached = fileTokenCache.get(cacheKey);
  const now = Date.now();
  if (cached && cached.expires > now) {
    return res.json({ token: cached.token, expiresIn: Math.floor((cached.expires - now) / 1000) });
  }

  /* Генерируем новый токен */
  const token = generateFileToken(me, fileRef, sid);
  const expires = now + FILE_TOKEN_EXPIRES_MS;
  fileTokenCache.set(cacheKey, { token, expires });

  /* Чистим устаревшие записи кэша раз в минуту */
  if (fileTokenCache.size > 1000) {
    for (const [key, val] of fileTokenCache.entries()) {
      if (val.expires <= now) fileTokenCache.delete(key);
    }
  }

  res.json({ token, expiresIn: Math.floor(FILE_TOKEN_EXPIRES_MS / 1000) });
});

app.get("/api/health", (_req, res) => {
  let dbOk = false;
  try {
    db.prepare("SELECT 1").get();
    dbOk = true;
  } catch { /* БД не готова — ok: false */ }
  /* 503 при сломанной БД — healthcheck/оркестратор должны видеть сбой, а не 200. */
  res.status(dbOk ? 200 : 503).json({ ok: dbOk, name: "maxandra", ts: now(), persistent: DATA_PERSISTENT });
});
/* Журнал клиентских ошибок рендера (ErrorBoundary). Раньше клиент слал POST
   на несуществующий маршрут и получал 404. Логируем минимум без чувствительных данных. */
app.post("/api/error-report", (req, res) => {
  const me = auth(req);
  if (!me) return res.status(401).json({ error: "unauthorized" });
  const { boundary = "", message = "", stack = "" } = req.body || {};
  console.error("[client-error]", JSON.stringify({
    boundary: String(boundary).slice(0, 60),
    message: String(message).slice(0, 300),
    stack: String(stack || "").slice(0, 1200),
  }));
  res.json({ ok: true });
});

app.get("/api/config", (_req, res) => res.json({
  typingTtlMs: 3200, // TTL для индикатора «печатает…» в мс
  presenceIntervalMs: 15000, // интервал presence-all broadcast
  maxUploadSizeBytes: MAX_UPLOAD_BYTES,
}));
app.get("/api/debug", requireSupport, (_req, res) => res.json({
  name: "maxandra",
  mode: fs.existsSync(path.join(DIST_DIR, "index.html")) ? "web+api" : "api-only",
  dataDir: DATA_DIR, dataPersistent: DATA_PERSISTENT, dbExists: fs.existsSync(DB_FILE),
  uploads: UPLOAD_PROTOCOL, // «chunked-v1» = сервер принимает файлы любого размера
}));

/* --- авторизация --- */
function sanitizeDisplayName(value) {
  let s = String(value ?? "");
  s = s.replace(/<[^>]*>?/g, "");
  s = s.replace(/\bon[a-zA-Z]+\s*=/gi, "");
  s = s.replace(/\b(javascript|data|vbscript|file)\s*:/gi, "");
  /* HTML-экранирование НЕ делаем при хранении: React/клиент рендерят текст
     экранированным, а сохранённые сущности (&amp;, &#x27;) показывались как есть. */
  return s.replace(/[\u0000-\u001f\u007f]/g, "").trim();
}

/* Расширения, которые никогда не принимаются к загрузке (скрипты, исполняемые файлы, макросы). */
const DANGEROUS_EXTS = new Set([
  "html","htm","xhtml","js","jsx","ts","tsx","mjs","cjs",
  "php","phtml","php3","php4","php5","phps","phar",
  "exe","bat","cmd","com","msi","dll","sys","vbs","vbe","wsf","wsh","ps1","psm1","ps1xml",
  "sh","bash","zsh","ksh","csh","py","pyc","pyo","rb","pl","cgi","asp","aspx","ashx","mx",
  "jar","class","war","ear",
  "dmg","pkg","app","deb","rpm",
  "reg","inf","lnk","scf","sct","wsc",
]);
function dangerousExtension(filename) {
  /* Windows/браузеры срезают хвостовые точки и пробелы: file.exe. / "file.exe " → .exe */
  const m = String(filename || "").replace(/[.\s]+$/g, "").match(/\.([^.]+)$/);
  return m ? DANGEROUS_EXTS.has(m[1].toLowerCase()) : false;
}
/* Безопасные медиа MIME, которым можно отдавать inline (всё остальное — только attachment). */
const SAFE_MEDIA_MIME = new Set([
  /* SVG намеренно НЕ здесь: inline-SVG со скриптом выполнился бы в origin приложения (stored XSS). SVG отдаётся только attachment. */
  "image/jpeg","image/png","image/gif","image/webp","image/bmp","image/ico",
  "audio/mpeg","audio/wav","audio/ogg","audio/webm","audio/mp4","audio/aac","audio/flac",
  "video/mp4","video/webm","video/ogg","video/quicktime","video/x-matroska",
]);
function isSafeMedia(mime) {
  return SAFE_MEDIA_MIME.has(String(mime || "").toLowerCase());
}

/** Допустимый file_data/fileData: base64 или безопасный data:-URL (без SVG/HTML/JS). */
function isSafeInlineFileData(value) {
  const raw = String(value || "");
  if (!raw) return true;
  if (!/^data:/i.test(raw)) return /^[a-z0-9+/=\s]+$/i.test(raw);
  const m = /^data:([a-z0-9.+-]+\/[a-z0-9.+-]+)(?:;[a-z0-9=.+-]+)*;base64,([a-z0-9+/=\s]+)$/i.exec(raw);
  if (!m) return false;
  const mime = m[1].toLowerCase();
  if (/^image\/(jpeg|jpg|png|gif|webp|avif|bmp)$/.test(mime)) return true;
  if (/^(audio|video)\/[a-z0-9.+-]+$/.test(mime)) return true;
  if (mime === "text/plain" || mime === "application/pdf" || mime === "application/octet-stream") return true;
  return false;
}

/* ================= ШИФРОВАНИЕ ФАЙЛОВ НА ДИСКЕ (AES-256-GCM) ================= */
const FILE_ENCRYPTION_KEY_HEX = process.env.FILE_ENCRYPTION_KEY || "";
const FILE_ENCRYPTION_KEY = FILE_ENCRYPTION_KEY_HEX ? Buffer.from(FILE_ENCRYPTION_KEY_HEX, "hex") : null;
const FILE_ENCRYPTION_ENABLED = !!FILE_ENCRYPTION_KEY && FILE_ENCRYPTION_KEY.length === 32;

if (FILE_ENCRYPTION_ENABLED) {
  console.log("🔐 Шифрование файлов на диске: ВКЛЮЧЕНО (AES-256-GCM)");
} else {
  console.warn("⚠️ FILE_ENCRYPTION_KEY не задан или некорректен — файлы хранятся в открытом виде. Сгенерируйте: node -e \"console.log(require('crypto').randomBytes(32).toString('hex'))\"");
}

/* Защита продакшена: без заданных секретов при рестарте инвалидируются все JWT,
   файловые токены и зашифрованные файлы становятся нерасшифруемыми. Отказываемся стартовать. */
if (process.env.NODE_ENV === "production") {
  const bad = [];
  if (!process.env.JWT_SECRET) bad.push("JWT_SECRET (missing)");
  else if (String(process.env.JWT_SECRET).length < 32) bad.push("JWT_SECRET (min 32 chars)");
  if (!process.env.FILE_TOKEN_SECRET) bad.push("FILE_TOKEN_SECRET (missing)");
  else if (String(process.env.FILE_TOKEN_SECRET).length < 32) bad.push("FILE_TOKEN_SECRET (min 32 chars)");
  if (!/^[0-9a-fA-F]{64}$/.test(String(process.env.FILE_ENCRYPTION_KEY || ""))) bad.push("FILE_ENCRYPTION_KEY (64 hex chars)");
  const publicOrigin = String(process.env.APP_URL || String(process.env.CORS_ORIGIN || "").split(",")[0] || "").trim();
  if (!publicOrigin || !/^https?:\/\//i.test(publicOrigin)) bad.push("APP_URL (or CORS_ORIGIN)");
  if (bad.length) {
    console.error(`Production secrets invalid: ${bad.join(", ")}`);
    process.exit(1);
  }
}

/* Шифрует файл: возвращает зашифрованные данные (IV prefix + ciphertext) и IV base64. */
function encryptFileData(inputBuffer) {
  if (!FILE_ENCRYPTION_ENABLED) throw new Error("Шифрование файлов не включено");
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", FILE_ENCRYPTION_KEY, iv);
  const ciphertext = Buffer.concat([cipher.update(inputBuffer), cipher.final()]);
  const tag = cipher.getAuthTag();
  return { encrypted: Buffer.concat([iv, tag, ciphertext]), iv: iv.toString("base64") };
}

/* Расшифровывает файл: вход — зашифрованные данные (IV prefix + tag + ciphertext). */
function decryptFileData(encryptedBuffer) {
  if (!FILE_ENCRYPTION_ENABLED) throw new Error("Шифрование файлов не включено");
  const iv = encryptedBuffer.subarray(0, 12);
  const tag = encryptedBuffer.subarray(12, 28);
  const ciphertext = encryptedBuffer.subarray(28);
  const decipher = crypto.createDecipheriv("aes-256-gcm", FILE_ENCRYPTION_KEY, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
}

/* Потоковое шифрование файла на диск (для больших файлов — без загрузки в память).
   Формат совместим с буферным: IV(12) + tag(16, дописывается seek-back) + ciphertext. */
async function encryptFileStreaming(srcPath, destPath) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", FILE_ENCRYPTION_KEY, iv);
  const ws = fs.createWriteStream(destPath, { mode: 0o600 });
  ws.write(iv);
  ws.write(Buffer.alloc(16)); /* placeholder под auth tag */
  await pipeline(fs.createReadStream(srcPath), cipher, ws);
  const tag = cipher.getAuthTag();
  const fd = fs.openSync(destPath, "r+");
  try { fs.writeSync(fd, tag, 0, 16, 12); } finally { fs.closeSync(fd); }
  return iv.toString("base64");
}

/* Поток расшифровки произвольного byte-range из AES-256-GCM файла (CTR-режим).
   GCM — это AES-CTR с начальным счётчиком IV||2; поэтому можно расшифровать
   только нужный диапазон, не читая весь файл (нужна лишь проверка тега один раз). */
function createEncryptedRangeStream(filePath, ivB64, rangeStart, rangeEnd) {
  const iv = Buffer.from(String(ivB64 || ""), "base64");
  if (iv.length !== 12) throw new Error("bad iv");
  const blockIndex = Math.floor(rangeStart / 16);
  const skip = rangeStart - blockIndex * 16;
  const want = rangeEnd - rangeStart + 1;
  const ctr = Buffer.alloc(4);
  ctr.writeUInt32BE((2 + blockIndex) >>> 0, 0);
  const decipher = crypto.createDecipheriv("aes-256-ctr", FILE_ENCRYPTION_KEY, Buffer.concat([iv, ctr]));
  let skipped = 0;
  let sent = 0;
  const trim = new Transform({
    transform(chunk, _enc, cb) {
      try {
        let buf = chunk;
        if (skipped < skip) {
          const cut = Math.min(skip - skipped, buf.length);
          skipped += cut;
          buf = buf.subarray(cut);
        }
        if (buf.length && sent < want) {
          const take = Math.min(want - sent, buf.length);
          sent += take;
          this.push(buf.subarray(0, take));
        }
        cb();
      } catch (e) { cb(e); }
    },
  });
  return fs.createReadStream(filePath, { start: 28 + blockIndex * 16, end: 28 + rangeEnd })
    .pipe(decipher)
    .pipe(trim);
}
/* Поток расшифровки S3-диапазона: байты зашифрованного объекта [start..end] уже
   без заголовка (первые 28 байт IV+tag запрашиваем/проверяем отдельно). */
function createS3EncryptedRangeStream(bodyStream, ivB64, rangeStart, rangeEnd) {
  const iv = Buffer.from(String(ivB64 || ""), "base64");
  if (iv.length !== 12) throw new Error("bad iv");
  const blockIndex = Math.floor(rangeStart / 16);
  const skip = rangeStart - blockIndex * 16;
  const want = rangeEnd - rangeStart + 1;
  const ctr = Buffer.alloc(4);
  ctr.writeUInt32BE((2 + blockIndex) >>> 0, 0);
  const decipher = crypto.createDecipheriv("aes-256-ctr", FILE_ENCRYPTION_KEY, Buffer.concat([iv, ctr]));
  let skipped = 0;
  let sent = 0;
  const trim = new Transform({
    transform(chunk, _enc, cb) {
      try {
        let buf = chunk;
        if (skipped < skip) {
          const cut = Math.min(skip - skipped, buf.length);
          skipped += cut;
          buf = buf.subarray(cut);
        }
        if (buf.length && sent < want) {
          const take = Math.min(want - sent, buf.length);
          sent += take;
          this.push(buf.subarray(0, take));
        }
        cb();
      } catch (e) { cb(e); }
    },
  });
  return bodyStream.pipe(decipher).pipe(trim);
}

/* Поток расшифровки для S3: первые 28 байт (IV+tag) отделяются из потока и
   передаются в decipher, остальное идёт через него. */
const verifiedEncryptedFiles = new Map();
function createS3DecryptStream() {
  let header = Buffer.alloc(0);
  let decipher = null;
  return new Transform({
    transform(chunk, _enc, cb) {
      try {
        if (!decipher) {
          header = Buffer.concat([header, chunk]);
          if (header.length < 28) return cb();
          const iv = header.subarray(0, 12);
          const tag = header.subarray(12, 28);
          const rest = header.subarray(28);
          decipher = crypto.createDecipheriv("aes-256-gcm", FILE_ENCRYPTION_KEY, iv);
          decipher.setAuthTag(tag);
          const out = decipher.update(rest);
          if (out.length) this.push(out);
          return cb();
        }
        const out = decipher.update(chunk);
        if (out.length) this.push(out);
        cb();
      } catch (e) { cb(e); }
    },
    flush(cb) {
      try {
        if (!decipher || header.length < 28) return cb(new Error("Повреждённый зашифрованный файл"));
        const out = decipher.final();
        if (out.length) this.push(out);
        cb();
      } catch (e) { cb(e); }
    },
  });
}

/* Защита от подбора TOTP-кодов: без этого злоумышленник мог бы перебирать
   6-значный код бесконечно (маршрут не имел лимита и блокировки). */
const totpAttempts = new Map(); // userId -> { fail, lockedUntil }
const TOTP_MAX_FAIL = 5;
const TOTP_LOCKOUT_MS = 60 * 60 * 1000; // 1 час
function totpLockStatus(userId) {
  const rec = totpAttempts.get(userId);
  const nowTs = Date.now();
  if (rec && rec.lockedUntil && nowTs < rec.lockedUntil) return { locked: true, retryAfter: Math.ceil((rec.lockedUntil - nowTs) / 1000) };
  if (rec && rec.lockedUntil && nowTs >= rec.lockedUntil) totpAttempts.delete(userId);
  return { locked: false };
}
function totpFail(userId) {
  const nowTs = Date.now();
  const rec = totpAttempts.get(userId) || { fail: 0, lockedUntil: 0 };
  rec.fail += 1;
  if (rec.fail >= TOTP_MAX_FAIL) { rec.lockedUntil = nowTs + TOTP_LOCKOUT_MS; rec.fail = 0; }
  totpAttempts.set(userId, rec);
}
function totpOk(userId) { totpAttempts.delete(userId); }

app.post("/api/auth/register", async (req, res) => {
  const { name = "", username = "", password = "", email = "", phone = "", termsAccepted = false, privacyAccepted = false, is_admin } = req.body || {};
  // ЯВНАЯ ЗАЩИТА: отклоняем любую попытку передать is_admin при регистрации
  if (is_admin === true || is_admin === 1 || is_admin === "1") {
    return res.status(400).json({ error: "Недопустимое поле: is_admin" });
  }
  const n = sanitizeDisplayName(String(name));
  const u = String(username).trim().toLowerCase();
  const mail = String(email || "").trim().toLowerCase();
  // Валидация обязательного согласия с документами
  if (!termsAccepted) return res.status(400).json({ error: "Необходимо согласие с Пользовательским соглашением" });
  if (!privacyAccepted) return res.status(400).json({ error: "Необходимо согласие с Политикой конфиденциальности" });
  if (n.length < 2 || n.length > 64) return res.status(400).json({ error: "Введите имя (2–64 символа)" });
  if (mail.length > 254) return res.status(400).json({ error: "Некорректный email" });
  if (!/^[a-z0-9_.-]{4,24}$/.test(u)) return res.status(400).json({ error: "Логин: 4–24 символа, латиница, цифры, «_», «.» и «-»" });
  if (String(password).length < 8) return res.status(400).json({ error: "Пароль: минимум 8 символов" });
  if (String(password).length > 256) return res.status(400).json({ error: "Пароль слишком длинный (максимум 256 символов)" });
  if (db.prepare("SELECT id FROM users WHERE username=?").get(u)) return res.status(409).json({ error: "Этот логин уже занят" });
  if (mail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(mail)) return res.status(400).json({ error: "Некорректный email" });
  /* Номер телефона при регистрации обязателен, но БЕЗ подтверждения по SMS:
     сохраняется как самозаявленный (phone_verified=0) и используется только
     для поиска контактов; подтверждение аккаунта — по email (см. ниже). */
  const ph = normalizePhone(phone);
  if (!/^\+\d{10,15}$/.test(ph)) return res.status(400).json({ error: "Укажите номер телефона (10–15 цифр)" });
  if (db.prepare("SELECT id FROM users WHERE phone=?").get(ph)) return res.status(409).json({ error: "Этот номер уже привязан к другому аккаунту" });
  const salt = crypto.randomBytes(16).toString("hex");
  const nowTs = now();
  /* Подтверждение email требуем только если SMTP реально настроен: иначе в
     production любой аккаунт с email навсегда блокировался на входе (письмо
     неоткуда было отправить). */
  const emailVerified = process.env.NODE_ENV === "production" && mail && mailTransport ? 0 : 1;
  const legalVersion = "1.0.0";
  const row = { id: crypto.randomUUID(), name: n, username: u, pass_hash: await hashPassword(password, salt), salt, avatar: null, status: "", created_at: nowTs, last_seen: nowTs, email: mail || null, email_verified: emailVerified, terms_accepted: 1, privacy_accepted: 1, legal_version: legalVersion, legal_accepted_at: nowTs, phone: ph, phone_verified: 0 };
  try {
    db.prepare(`INSERT INTO users(id,name,username,pass_hash,salt,avatar,status,created_at,last_seen,email,email_verified,terms_accepted,privacy_accepted,legal_version,legal_accepted_at,phone,phone_verified) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(row.id, row.name, row.username, row.pass_hash, row.salt, row.avatar, row.status, row.created_at, row.last_seen, row.email, row.email_verified, row.terms_accepted, row.privacy_accepted, row.legal_version, row.legal_accepted_at, ph, 0);
  } catch (e) {
    /* Без этого try/catch ошибка prepare уходила в unhandledRejection и запрос
       зависал до таймаута клиента (случилось с плейсхолдером 16/17). */
    console.error("❌ register insert failed:", e.message);
    return res.status(500).json({ error: "internal error" });
  }
  db.prepare("INSERT OR IGNORE INTO settings(user_id) VALUES(?)").run(row.id);
  notifyContactsAboutNewUser(row.id);
  /* Email задан, но не подтверждён (прод + задан SMTP-сценарий): полноценную
     сессию НЕ выдаём — иначе регистрация с чужим email без доступа к ящику
     сразу давала рабочий аккаунт. Токен — только после перехода по ссылке. */
  let needsEmailVerify = !!(mail && row.email_verified === 0);
  if (needsEmailVerify) {
    const vt = crypto.randomBytes(24).toString("hex");
    const vtHash = crypto.createHash("sha256").update(vt).digest("hex");
    db.prepare("UPDATE users SET verification_token=? , verification_expires=? WHERE id=?").run(vtHash, now() + 24 * 3600000, row.id);
    const verifyUrl = `${baseUrl(req)}/verify-email?token=${vt}`;
    const sent = await sendMail({ to: mail, subject: `${APP_NAME}: подтверждение email`, html: emailVerificationHtml(n, verifyUrl), text: verifyUrl });
    if (!sent) {
      /* Письмо не ушло — не выдаём сессию и не помечаем email подтверждённым.
         Пользователь сможет запросить письмо повторно со страницы входа. */
      return res.status(502).json({ error: "Аккаунт создан, но письмо не отправлено. Войдите и запросите подтверждение повторно.", email_verification_required: true });
    }
  }
  const token = needsEmailVerify ? null : issueToken(row.id, req);
  res.json({ user: pub(row, true), token, email_verification_required: needsEmailVerify });
});
app.post("/api/auth/login", async (req, res) => {
  const { username = "", password = "" } = req.body || {};
  const u = String(username).trim().toLowerCase();
  /* Кап длины пароля: PBKDF2 на мегабайтном входе — дешёвый CPU-DoS. */
  if (String(password).length > 256) return res.status(401).json({ error: "Неверный логин или пароль" });
  const row = db.prepare("SELECT * FROM users WHERE username=?").get(u);
  /* Анти-enumeration: для несуществующего пользователя делаем такую же дорогую
     проверку пароля и отдаём ту же ошибку, что и при неверном пароле. */
  if (!row) {
    await verifyPassword(String(password), "00000000000000000000000000000000", `pbkdf2$${PBKDF2_ITER}$${"0".repeat(128)}`);
    return res.status(401).json({ error: "Неверный логин или пароль" });
  }
  /* Пароль проверяем ДО статусов блокировки/бана: иначе любой мог узнать,
     заблокирован ли чужой аккаунт, не зная пароля (оракул перечисления). */
  const pwCheck = await verifyPassword(String(password), row.salt, row.pass_hash);
  const nowTs = now();
  const prevLockedUntil = Number(row.locked_until || 0);
  if (!pwCheck.ok) {
    /* Пока действует блокировка — НЕ увеличиваем счётчик и НЕ продлеваем
       locked_until: иначе злоумышленник мог держать чужой аккаунт заблокированным
       вечно, просто продолжая слать неверные пароли. */
    if (prevLockedUntil > nowTs) return res.status(401).json({ error: "Неверный логин или пароль" });
    /* Истёкшая блокировка сбрасывает счётчик один раз и обнуляется в БД;
       после 5 неудач — блок на 15 минут. */
    const lockExpired = prevLockedUntil > 0 && prevLockedUntil <= nowTs;
    const fails = (lockExpired ? 0 : Number(row.failed_logins || 0)) + 1;
    if (fails >= 5) {
      db.prepare("UPDATE users SET failed_logins=0, locked_until=? WHERE id=?").run(nowTs + 15 * 60000, row.id);
      return res.status(401).json({ error: "Неверный логин или пароль" });
    }
    db.prepare("UPDATE users SET failed_logins=?, locked_until=0 WHERE id=?").run(fails, row.id);
    return res.status(401).json({ error: "Неверный логин или пароль" });
  }
  /* Пароль верный — теперь можно показать специальные статусы. */
  const lockedUntil = prevLockedUntil;
  if (lockedUntil > nowTs) {
    const mins = Math.ceil((lockedUntil - now()) / 60000);
    return res.status(423).json({ error: `Аккаунт временно заблокирован на ${mins} мин. из-за неудачных попыток входа` });
  }
  const bannedUntil = Number(row.banned_until || 0);
  if (bannedUntil > now()) {
    return res.status(403).json({ error: "Ваш аккаунт заблокирован администратором" });
  }
  /* Успешный вход — сбрасываем счётчик неудачных попыток и блокировку;
     старый хеш (120k) лениво перехешируем на актуальные 600k итераций. */
  if (pwCheck.needsRehash) {
    try { db.prepare("UPDATE users SET pass_hash=? WHERE id=?").run(await hashPassword(String(password), row.salt), row.id); } catch { /* не критично */ }
  }
  db.prepare("UPDATE users SET last_seen=?, failed_logins=0, locked_until=0 WHERE id=?").run(now(), row.id);
  /* Инкрементальный подсчёт активности при входе */
  try {
    const today = new Date(now()).toISOString().split('T')[0];
    db.prepare(`
      INSERT INTO user_activity_daily(user_id, date, messages_count, last_activity)
      VALUES(?, ?, 0, ?)
      ON CONFLICT(user_id, date) DO UPDATE SET
        last_activity = excluded.last_activity
    `).run(row.id, today, now());
  } catch { /* игнорируем ошибки подсчёта статистики */ }
  if (row.email && Number(row.email_verified) !== 1) return res.status(403).json({ error: "Email не подтверждён" });
  
  /* ПРИНУДИТЕЛЬНЫЙ 2FA ДЛЯ АДМИНОВ отключён для удобства доступа к админ-панели
  if (Number(row.is_admin || 0) === 1 && Number(row.totp_enabled || 0) !== 1) {
    return res.status(403).json({ 
      error: "Для входа в админ-аккаунт необходимо включить двухфакторную аутентификацию (2FA)",
      totp_required: true,
      totp_setup_required: true,
      user: pub(row)
    });
  }
  */
  
  /* Если включён 2FA — требуем код TOTP вместо немедленного выпуска токена.
     Выдаём одноразовый промежуточный токен (5 мин), привязанный к паролю:
     без него totp/verify не принимает коды (раньше достаточно было знать userId). */
  if (Number(row.totp_enabled || 0) === 1 && row.totp_secret) {
    return res.json({ totp_required: true, totp_token: signTotpLoginToken(row.id), user: pub(row, true) });
  }
  res.json({ user: pub(row, true), token: issueToken(row.id, req) });
});

/* Промежуточный токен входа для 2FA: выпускается ТОЛЬКО после верного пароля,
   живёт 5 минут, подменяемый userId из тела не принимается (sub — из токена). */
function signTotpLoginToken(userId) {
  /* base64UrlEncode принимает ОБЪЕКТ (внутри JSON.stringify) — строку не передаём */
  const payloadB64 = base64UrlEncode({ sub: userId, purpose: "totp-login", jti: crypto.randomBytes(12).toString("hex"), exp: Math.floor(Date.now() / 1000) + 300 });
  const sig = crypto.createHmac("sha256", JWT_SECRET).update(payloadB64).digest("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  return `${payloadB64}.${sig}`;
}
/* Использованные промежуточные токены 2FA (одноразовые): jti -> exp (сек). */
const usedTotpLoginTokens = new Map();
function verifyTotpLoginToken(token, userId) {
  try {
    const parts = String(token || "").split(".");
    if (parts.length !== 2) return null;
    const [payloadB64, sigB64] = parts;
    const expectedSig = crypto.createHmac("sha256", JWT_SECRET).update(payloadB64).digest("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    if (!timingSafeEqualStr(sigB64, expectedSig)) return null;
    const payload = JSON.parse(Buffer.from(payloadB64, "base64").toString("utf8"));
    const ok = payload.purpose === "totp-login" && payload.sub === userId && payload.jti && Math.floor(Date.now() / 1000) < Number(payload.exp || 0);
    return ok ? payload : null;
  } catch { return null; }
}

/* Подтвердить TOTP код и получить токен сессии (для 2FA).
   Защита от перебора: блокировка после 5 неверных кодов на 1 час. */
app.post("/api/auth/totp/verify", (req, res) => {
  const { userId = "", code = "", totpToken = "" } = req.body || {};
  const tokPayload = userId ? verifyTotpLoginToken(totpToken, String(userId)) : null;
  if (!tokPayload || usedTotpLoginTokens.has(tokPayload.jti)) {
    return res.status(401).json({ error: "Сессия входа истекла. Войдите снова." });
  }
  const lock = totpLockStatus(userId);
  if (lock.locked) return res.status(429).json({ error: "Слишком много неверных кодов. Повторите через " + lock.retryAfter + " с", retryAfter: lock.retryAfter });
  const row = db.prepare("SELECT * FROM users WHERE id=?").get(userId);
  if (!row) return res.status(401).json({ error: "Неверный код" });
  if (Number(row.banned_until || 0) > now()) return res.status(403).json({ error: "Ваш аккаунт заблокирован администратором" });
  if (row.email && Number(row.email_verified) !== 1) return res.status(403).json({ error: "Email не подтверждён" });
  if (Number(row.totp_enabled || 0) !== 1 || !row.totp_secret) {
    return res.status(400).json({ error: "2FA не включён" });
  }
  const decrypted = decryptTotpSecret(row.totp_secret);
  if (!decrypted) return res.status(400).json({ error: "2FA повреждён, включите заново" });
  const matchedCounter = verifyTOTPWithCounter(decrypted, code);
  if (matchedCounter === null) { totpFail(userId); return res.status(401).json({ error: "Неверный код" }); }
  /* Одноразовость: тот же код (тот же тайм-слот) больше не принимается. */
  if (matchedCounter <= Number(row.totp_last_counter || 0)) {
    return res.status(401).json({ error: "Код уже использован. Введите новый код" });
  }
  totpOk(userId);
  /* Помечаем промежуточный токен использованным; подчищаем истёкшие. */
  const nowSec = Math.floor(Date.now() / 1000);
  usedTotpLoginTokens.set(tokPayload.jti, Number(tokPayload.exp) || nowSec + 300);
  if (usedTotpLoginTokens.size > 5000) {
    for (const [k, exp] of usedTotpLoginTokens) if (exp < nowSec) usedTotpLoginTokens.delete(k);
  }
  db.prepare("UPDATE users SET totp_last_counter=? WHERE id=?").run(matchedCounter, userId);
  /* Инкрементальный подсчёт активности при входе через 2FA */
  try {
    const today = new Date(now()).toISOString().split('T')[0];
    db.prepare(`
      INSERT INTO user_activity_daily(user_id, date, messages_count, last_activity)
      VALUES(?, ?, 0, ?)
      ON CONFLICT(user_id, date) DO UPDATE SET
        last_activity = excluded.last_activity
    `).run(userId, today, now());
  } catch { /* игнорируем ошибки подсчёта статистики */ }
  /* Реальный req: deviceId/platform/UA — иначе все 2FA-входы с разных устройств
     попадали в одну сессию с пустым UA и вытесняли друг друга. */
  res.json({ user: pub(row, true), token: issueToken(row.id, req) });
});

/* Выдаёт короткоживущий токен для WebSocket-подключения (5 минут).
   Отдельный от основного JWT, чтобы основной токен не светился в query string WS. */
app.post("/api/auth/ws-token", (req, res) => {
  const userId = auth(req);
  if (!userId) return res.status(401).json({ error: "unauthorized" });
  const token = crypto.randomBytes(24).toString("hex");
  const expiresAt = now() + 5 * 60000; // 5 минут
  /* sid = сессия (jti JWT), выдавшая ws-токен: при логауте/отзыве этой сессии
     ws-токен и её сокеты отключаются/удаляются. */
  db.prepare("INSERT OR REPLACE INTO ws_tokens(token, user_id, expires_at, sid) VALUES(?,?,?,?)").run(token, userId, expiresAt, jwtJtiOf(req) || "");
  res.json({ wsToken: token, expiresAt });
});

/* Запрос ссылки на подтверждение email (для повторной отправки). */
app.post("/api/auth/request-verification", async (req, res) => {
  const { username = "" } = req.body || {};
  const u = String(username).trim().toLowerCase();
  const row = db.prepare("SELECT * FROM users WHERE username=?").get(u);
  /* Единый ответ без оракула существования пользователя. */
  if (!row) return res.json({ ok: true });
  if (row.email && Number(row.email_verified) !== 1) {
    const vt = crypto.randomBytes(24).toString("hex");
    const vtHash = crypto.createHash("sha256").update(vt).digest("hex");
    db.prepare("UPDATE users SET verification_token=? , verification_expires=? WHERE id=?").run(vtHash, now() + 24 * 3600000, row.id);
    sendMail({ to: row.email, subject: `${APP_NAME}: подтверждение email`, html: emailVerificationHtml(row.name, `${baseUrl(req)}/verify-email?token=${vt}`), text: `${baseUrl(req)}/verify-email?token=${vt}` });
  }
  res.json({ ok: true });
});

/* Общая верификация email по токену (используется страницей подтверждения и GET-совместимостью) */
function verifyEmailByToken(token) {
  if (!token) return { ok: false, status: 400, error: "missing token", code: "invalid" };
  const tokenHash = crypto.createHash("sha256").update(String(token)).digest("hex");
  /* Новые токены хранятся только как SHA-256; fallback по сырому значению — для
     ссылок, выданных до этого изменения, и старых записей БД. */
  const row = db.prepare("SELECT * FROM users WHERE verification_token=?").get(tokenHash)
    || db.prepare("SELECT * FROM users WHERE verification_token=?").get(token);
  if (!row) return { ok: false, status: 400, error: "Недействительная ссылка", code: "invalid" };
  if (!row.verification_expires || row.verification_expires < now()) {
    db.prepare("UPDATE users SET verification_token=NULL, verification_expires=NULL WHERE id=?").run(row.id);
    return { ok: false, status: 400, error: "Ссылка истекла", code: "expired" };
  }
  db.prepare("UPDATE users SET email_verified=1, verification_token=NULL, verification_expires=NULL WHERE id=?").run(row.id);
  return { ok: true, userId: String(row.id) };
}

/* Одноразовый код автовхода (10 минут, хранится только SHA-256-хеш). */
function issueAutoLoginCode(userId) {
  try { db.prepare("DELETE FROM auto_login_tokens WHERE expires_at < ?").run(now()); } catch { /* noop */ }
  const code = crypto.randomBytes(24).toString("hex");
  const hash = crypto.createHash("sha256").update(code).digest("hex");
  db.prepare("INSERT OR REPLACE INTO auto_login_tokens(code_hash,user_id,expires_at) VALUES(?,?,?)").run(hash, userId, now() + 10 * 60 * 1000);
  return code;
}

/* Подтверждение со страницы /verify-email (SPA шлёт токен из адресной строки).
   Сразу выдаём сессию (для кнопки автовхода в браузере) и одноразовый код
   для deep link в нативное приложение / fallback-страницы. */
app.post("/api/auth/verify-email", (req, res) => {
  const token = String((req.body || {}).token || "");
  const r = verifyEmailByToken(token);
  if (!r.ok) return res.status(r.status).json({ error: r.error, code: r.code });
  const row = db.prepare("SELECT * FROM users WHERE id=?").get(r.userId);
  if (!row) return res.status(400).json({ error: "Пользователь не найден", code: "invalid" });
  if (Number(row.banned_until || 0) > now()) return res.status(403).json({ error: "Аккаунт заблокирован", code: "banned" });
  /* Если включена 2FA — не выдаём сессию/код автовхода в обход второго фактора. */
  if (Number(row.totp_enabled || 0) === 1) {
    return res.json({ ok: true, totp_required: true });
  }
  const sessionToken = issueToken(row.id, req);
  const deepLinkCode = issueAutoLoginCode(row.id);
  res.json({ ok: true, token: sessionToken, user: pub(row, true), deepLinkCode });
});

/* Совместимость со ссылками из ранее отправленных писем: подтверждаем и редиректим на страницу результата.
   НЕ выдаём здесь код/сессию в URL (утечка в логи/Referer/историю); автовход — только через POST-страницу. */
app.get("/api/auth/verify-email", (req, res) => {
  const token = String(req.query.token || "");
  const r = verifyEmailByToken(token);
  const status = r.ok ? "success" : (r.code === "expired" ? "expired" : "invalid");
  res.redirect(302, `${baseUrl(req)}/verify-email?status=${status}`);
});

/* Обмен одноразового кода автовхода (из deep link maxandra://auth?code=... или
   fallback-страницы ?auto=...) на полноценную сессию. Код одноразовый, 10 минут. */
app.post("/api/auth/auto-login", (req, res) => {
  const raw = String((req.body || {}).code || "").trim();
  if (!raw || raw.length < 16 || raw.length > 128) return res.status(400).json({ error: "Недействительный код" });
  const hash = crypto.createHash("sha256").update(raw).digest("hex");
  const rec = db.prepare("SELECT user_id, expires_at FROM auto_login_tokens WHERE code_hash=?").get(hash);
  if (!rec) return res.status(401).json({ error: "Код недействителен или уже использован" });
  db.prepare("DELETE FROM auto_login_tokens WHERE code_hash=?").run(hash);
  if (Number(rec.expires_at) < now()) return res.status(401).json({ error: "Срок действия кода истёк" });
  const row = db.prepare("SELECT * FROM users WHERE id=?").get(rec.user_id);
  if (!row) return res.status(401).json({ error: "Пользователь не найден" });
  if (Number(row.banned_until || 0) > now()) return res.status(403).json({ error: "Аккаунт заблокирован" });
  if (row.email && Number(row.email_verified) !== 1) return res.status(403).json({ error: "Email не подтверждён" });
  if (Number(row.totp_enabled || 0) === 1) return res.status(403).json({ error: "Для входа включите двухфакторную аутентификацию" });
  const sessionToken = issueToken(row.id, req);
  res.json({ ok: true, user: pub(row, true), token: sessionToken });
});

/* ================= TOTP (2FA) ================= */
/* Настройка 2FA: генерирует секрет и возвращает URL для QR-кода. Требует аутентификации. */
app.post("/api/auth/totp/setup", async (req, res) => {
  const userId = auth(req);
  if (!userId) return res.status(401).json({ error: "unauthorized" });
  const row = db.prepare("SELECT username, totp_enabled, pass_hash, salt FROM users WHERE id=?").get(userId);
  if (!row) return res.status(404).json({ error: "Пользователь не найден" });
  /* Перевыпуск секрета поверх уже включённой 2FA — только с подтверждением пароля. */
  if (Number(row.totp_enabled || 0) === 1) {
    const password = String((req.body || {}).password || "");
    if (!password || !(await verifyPassword(password, row.salt, row.pass_hash)).ok) {
      return res.status(403).json({ error: "Неверный пароль" });
    }
  }
  const secret = generateTOTPSecret();
  const issuer = encodeURIComponent("MAXandra");
  const account = encodeURIComponent(`${row.username} (MAXandra)`);
  const qrUrl = `otpauth://totp/${account}?secret=${secret}&issuer=${issuer}`;
  res.json({ secret, qrUrl });
});
/* Подтвердить и включить 2FA: проверяет пароль и код, затем сохраняет секрет.
   Пароль обязателен: одного украденного JWT недостаточно, чтобы включить/переписать 2FA. */
app.post("/api/auth/totp/enable", async (req, res) => {
  const userId = auth(req);
  if (!userId) return res.status(401).json({ error: "unauthorized" });
  const { secret, code, password = "" } = req.body || {};
  if (!secret || !code) return res.status(400).json({ error: "Требуются secret и code" });
  const row = db.prepare("SELECT pass_hash, salt FROM users WHERE id=?").get(userId);
  if (!row) return res.status(404).json({ error: "Пользователь не найден" });
  if (!password || !(await verifyPassword(String(password), row.salt, row.pass_hash)).ok) {
    return res.status(403).json({ error: "Неверный пароль" });
  }
  const matched = verifyTOTPWithCounter(secret, code);
  if (matched === null) return res.status(400).json({ error: "Неверный код" });
  db.prepare("UPDATE users SET totp_secret=?, totp_enabled=1, totp_last_counter=? WHERE id=?").run(encryptTotpSecret(secret), matched, userId);
  try { db.prepare("DELETE FROM auto_login_tokens WHERE user_id=?").run(userId); } catch { /* noop */ }
  res.json({ ok: true });
});
/* Выключить 2FA. Требует пароль (reauth): одного украденного JWT недостаточно,
   чтобы снять второй фактор защиты. */
app.post("/api/auth/totp/disable", async (req, res) => {
  const userId = auth(req);
  if (!userId) return res.status(401).json({ error: "unauthorized" });
  const password = String((req.body || {}).password || "");
  if (!password) return res.status(400).json({ error: "Требуется пароль для отключения 2FA" });
  const row = db.prepare("SELECT pass_hash, salt FROM users WHERE id=?").get(userId);
  if (!row || !(await verifyPassword(password, row.salt, row.pass_hash)).ok) {
    return res.status(403).json({ error: "Неверный пароль" });
  }
  db.prepare("UPDATE users SET totp_secret=NULL, totp_enabled=0, totp_last_counter=0 WHERE id=?").run(userId);
  try { db.prepare("DELETE FROM auto_login_tokens WHERE user_id=?").run(userId); } catch { /* noop */ }
  res.json({ ok: true });
});
/* Статус 2FA для текущего пользователя. */
app.get("/api/auth/totp/status", (req, res) => {
  const userId = auth(req);
  if (!userId) return res.status(401).json({ error: "unauthorized" });
  const row = db.prepare("SELECT totp_enabled FROM users WHERE id=?").get(userId);
  res.json({ enabled: Number(row?.totp_enabled || 0) === 1 });
});

/* Экспорт своих данных (право доступа по политике конфиденциальности):
   профиль, настройки, мои чаты и сообщения в них (без содержимого файлов — только ссылки). */
app.get("/api/auth/export", (req, res) => {
  const me = auth(req);
  if (!me) return res.status(401).json({ error: "unauthorized" });
  try {
    const user = db.prepare("SELECT id,name,username,email,email_verified,avatar,status,phone,phone_verified,created_at,last_seen,terms_accepted,privacy_accepted,legal_version,legal_accepted_at,is_admin FROM users WHERE id=?").get(me);
    if (!user) return res.status(404).json({ error: "Пользователь не найден" });
    const settingsRow = db.prepare("SELECT theme,sound,notifications,glass,prefs FROM settings WHERE user_id=?").get(me) || null;
    const chats = db.prepare(
      `SELECT c.id, c.type, c.title, c.description, c.created_at, cm.role
       FROM chats c JOIN chat_members cm ON cm.chat_id=c.id WHERE cm.user_id=? ORDER BY c.created_at`
    ).all(me);
    const messages = db.prepare(
      `SELECT m.id, m.chat_id, m.sender_id, m.kind, m.text, m.file_name, m.file_mime, m.file_ref,
              (m.file_data IS NOT NULL AND m.file_data != '') AS has_inline_file,
              m.created_at, m.reply_to, m.edited
       FROM messages m JOIN chat_members cm ON cm.chat_id=m.chat_id
       WHERE cm.user_id=? AND (m.sender_id=? OR m.scheduled_ts IS NULL OR m.scheduled_ts<=?)
         AND NOT EXISTS (SELECT 1 FROM message_hides mh WHERE mh.message_id=m.id AND mh.user_id=?)
       ORDER BY m.created_at`
    ).all(me, me, now(), me);
    const stories = db.prepare("SELECT id,caption,created_at,duration_h,privacy,saved FROM stories WHERE user_id=? ORDER BY created_at DESC").all(me);
    const data = {
      exported_at: new Date().toISOString(),
      profile: user,
      settings: settingsRow,
      chats,
      messages,
      stories,
      _note: "Содержимое файлов не включено (только ссылки file_ref) — файлы можно скачать в соответствующих чатах.",
    };
    res.setHeader("Content-Disposition", `attachment; filename="maxandra-export-${user.username}.json"`);
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.json(data);
  } catch (e) {
    console.error("Export error:", e);
    res.status(500).json({ error: "Не удалось сформировать экспорт" });
  }
});

/* Самоудаление аккаунта: требует подтверждение паролем, удаляет пользователя
   со всеми данными (тот же каскад, что у админского удаления), отключает сессии. */
app.post("/api/auth/delete-account", async (req, res) => {
  const userId = auth(req);
  if (!userId) return res.status(401).json({ error: "unauthorized" });
  const password = String((req.body || {}).password || "");
  if (!password) return res.status(400).json({ error: "Требуется пароль" });
  try {
    const user = db.prepare("SELECT id, username, pass_hash, salt, is_admin FROM users WHERE id=?").get(userId);
    if (!user) return res.status(404).json({ error: "Пользователь не найден" });
    /* Последнего администратора удалять нельзя — иначе некому будет администрировать. */
    if (Number(user.is_admin) === 1) {
      const admins = db.prepare("SELECT COUNT(*) AS n FROM users WHERE is_admin=1").get().n;
      if (admins <= 1) return res.status(400).json({ error: "Нельзя удалить единственного администратора" });
    }
    if (!(await verifyPassword(password, user.salt, user.pass_hash)).ok) {
      return res.status(403).json({ error: "Неверный пароль" });
    }
    const affectedUsers = new Set();
    for (const c of db.prepare("SELECT chat_id FROM chat_members WHERE user_id=?").all(userId)) {
      for (const m of db.prepare("SELECT user_id FROM chat_members WHERE chat_id=?").all(c.chat_id)) {
        if (m.user_id !== userId) affectedUsers.add(m.user_id);
      }
    }
    for (const f of db.prepare("SELECT user_id FROM friends WHERE friend_id=? UNION SELECT friend_id FROM friends WHERE user_id=?").all(userId, userId)) {
      if (f.user_id !== userId) affectedUsers.add(f.user_id);
    }
    detachUserFromChats(userId);
    purgeUserAccountData(userId);
    db.prepare(`UPDATE spam_reports SET status='resolved', resolved_at=?, resolution='user_deleted'
      WHERE status='open' AND target_type='user' AND target_id=?`).run(now(), userId);
    disconnectUser(userId, "account_deleted");
    db.prepare("DELETE FROM users WHERE id=?").run(userId);
    for (const uid of affectedUsers) {
      sendToUsers([uid], { t: "resync", src: null });
    }
    res.json({ ok: true });
  } catch (e) {
    console.error("Delete account error:", e);
    res.status(500).json({ error: "internal error" });
  }
});

/* Запрос сброса пароля: отправляет на email ссылку со сбросным токеном (SMTP). */
app.post("/api/auth/forgot-password", async (req, res) => {
  const { username = "" } = req.body || {};
  const u = String(username || "").trim().toLowerCase();
  const row = db.prepare("SELECT * FROM users WHERE username=?").get(u);
  if (row && row.email) {
    const rt = crypto.randomBytes(24).toString("hex");
    /* В БД храним только SHA-256 токена: утечка дампа не даёт готовых ссылок сброса. */
    const rtHash = crypto.createHash("sha256").update(rt).digest("hex");
    db.prepare("UPDATE users SET reset_token=? , reset_expires=? WHERE id=?").run(rtHash, now() + 3600000, row.id);
    const resetUrl = `${baseUrl(req)}/reset-password?token=${rt}`;
    sendMail({ to: row.email, subject: `${APP_NAME}: сброс пароля`, html: passwordResetHtml(row.name, resetUrl), text: resetUrl });
  }
  res.json({ ok: true });
});

/* Совместимость со старыми письмами: GET-ссылка теперь ведёт на SPA-страницу сброса. */
app.get("/api/auth/reset-password", (req, res) => {
  const token = String(req.query.token || "");
  res.redirect(302, `${baseUrl(req)}/reset-password?token=${encodeURIComponent(token)}`);
});

/* Сброс пароля по токену из ссылки (SMTP). Новый пароль → все сессии завершаются,
   сброс блокировки входа и 2FA (письмо — единственный канал восстановления). */
app.post("/api/auth/reset-password", async (req, res) => {
  const token = String((req.body || {}).token || "");
  const newPassword = String((req.body || {}).newPassword || "");
  if (!token) return res.status(400).json({ error: "Требуется токен сброса" });
  if (newPassword.length < 8) return res.status(400).json({ error: "Пароль: минимум 8 символов" });
  if (newPassword.length > 256) return res.status(400).json({ error: "Пароль слишком длинный" });
  const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
  const row = db.prepare("SELECT * FROM users WHERE reset_token=?").get(tokenHash);
  if (!row) return res.status(400).json({ error: "Недействительный токен сброса" });
  if (!row.reset_expires || row.reset_expires < now()) {
    db.prepare("UPDATE users SET reset_token=NULL, reset_expires=NULL WHERE id=?").run(row.id);
    return res.status(400).json({ error: "Ссылка сброса истекла" });
  }
  const salt = crypto.randomBytes(16).toString("hex");
  db.prepare("UPDATE users SET pass_hash=?, salt=?, reset_token=NULL, reset_expires=NULL, failed_logins=0, locked_until=0, totp_secret=NULL, totp_enabled=0, totp_last_counter=0 WHERE id=?")
    .run(await hashPassword(newPassword, salt), salt, row.id);
  db.prepare("DELETE FROM sessions WHERE user_id=?").run(row.id);
  db.prepare("DELETE FROM ws_tokens WHERE user_id=?").run(row.id);
  try { db.prepare("DELETE FROM push_subscriptions WHERE user_id=?").run(row.id); } catch { /* noop */ }
  try { db.prepare("DELETE FROM auto_login_tokens WHERE user_id=?").run(row.id); } catch { /* noop */ }
  disconnectUser(row.id, "password_reset");
  res.json({ ok: true });
});

/* ================= НОМЕР ТЕЛЕФОНА (привязка к аккаунту без SMS) ================= */
/* SMS-подтверждение и регистрация по телефону УБРАНЫ (2026-12-11): GoSMS отправлял
   SMS с вашей SIM и тарифицировался оператором. Номер теперь просто сохраняется
   на аккаунте (phone_verified=0 — самозаявленный) и используется ТОЛЬКО для поиска
   контактов по номеру (см. /api/users/search). Вход/доступ он не даёт. */
export function normalizePhone(phone) {
  const raw = String(phone || "").trim();
  if (!raw) return "";
  const hadPlus = raw.startsWith("+") || raw.startsWith("00");
  let p = raw.replace(/\D/g, "");
  if (!p) return "";
  if (raw.startsWith("00")) p = p.slice(2);
  if (!hadPlus) {
    /* Российские/казахстанские локальные форматы: 10 цифр или 8XXXXXXXXXX → +7.
       Явный «+» не трогаем — +86/ +1/ +44 и т.д. остаются международными. */
    if (p.length === 11 && p.startsWith("8")) p = "7" + p.slice(1);
    else if (p.length === 10) p = "7" + p;
    else if (p.length === 11 && p.startsWith("7")) { /* уже 7XXXXXXXXXX */ }
  } else if (p.length === 11 && p.startsWith("89")) {
    /* +8 (916)... — ошибочный +8, на самом деле российский/казахстанский +7. */
    p = "7" + p.slice(1);
  }
  return "+" + p;
}

/* Установить/снять номер телефона на своём аккаунте. Требует аутентификации. */
app.post("/api/auth/phone/set", authLimiter, (req, res) => {
  const userId = auth(req);
  if (!userId) return res.status(401).json({ error: "unauthorized" });
  const raw = String((req.body || {}).phone || "").trim();
  if (!raw) {
    db.prepare("UPDATE users SET phone=NULL, phone_verified=0 WHERE id=?").run(userId);
    return res.json({ ok: true, phone: null });
  }
  const p = normalizePhone(raw);
  if (!/^\+\d{7,15}$/.test(p)) return res.status(400).json({ error: "Некорректный номер телефона" });
  const existing = db.prepare("SELECT id FROM users WHERE phone=? AND id<>?").get(p, userId);
  if (existing) return res.status(409).json({ error: "Этот номер уже привязан к другому аккаунту" });
  try {
    db.prepare("UPDATE users SET phone=?, phone_verified=0 WHERE id=?").run(p, userId);
  } catch (e) {
    if (/UNIQUE/i.test(String(e && e.message || ""))) return res.status(409).json({ error: "Этот номер уже привязан к другому аккаунту" });
    throw e;
  }
  const row = db.prepare("SELECT id,name,username,avatar,video_avatar,status,phone,phone_verified FROM users WHERE id=?").get(userId);
  res.json({ ok: true, phone: p, user: row });
});

/* ================= PUSH-УВЕДОМЛЕНИЯ О ЗВОНКАХ ================= */
/* Пуш о входящем звонке нужен тем, у кого приложение в фоне: WebSocket там может быть
   недоступен. Раньше эндпоинт был без аутентификации — любой мог заспамить пушами
   чужое устройство. Теперь: только для себя (от чужого имени звонить нельзя),
   только существующему получателю, с лимитом 30 звонков в минуту. */
const callNotifyHits = new Map();
const wsCallHits = new Map();
/* Звонить можно только тем, с кем есть личный чат или дружба: без этого любой
   авторизованный пользователь спамил пушами «входящий звонок» кому угодно. */
function hasCallRelation(a, b) {
  if (!a || !b || a === b) return false;
  try {
    /* Заблокированный не может звонить/слать push о звонке. */
    if (isBlockedBetween(a, b)) return false;
    const direct = db.prepare(`
      SELECT 1 FROM chat_members x
      JOIN chat_members y ON y.chat_id = x.chat_id
      JOIN chats c ON c.id = x.chat_id
      WHERE x.user_id = ? AND y.user_id = ? AND c.type = 'direct' LIMIT 1
    `).get(a, b);
    if (direct) return true;
    /* Только взаимная дружба: односторонняя заявка не даёт права звонить. */
    const friend = db.prepare(
      "SELECT 1 FROM friends f1 JOIN friends f2 ON f2.user_id=f1.friend_id AND f2.friend_id=f1.user_id WHERE f1.user_id=? AND f1.friend_id=? LIMIT 1"
    ).get(a, b);
    return !!friend;
  } catch { return false; }
}
app.post("/api/call-notify", async (req, res) => {
  const me = auth(req);
  if (!me) return res.status(401).json({ error: "unauthorized" });

  const { userId = "", callId = "", chatId = "" } = req.body || {};
  /* Групповой звонок: уведомляем всех участников группы (кроме звонящего). */
  if (chatId) {
    const gid = String(chatId);
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(gid)) return res.status(400).json({ error: "bad chatId" });
    if (!/^[A-Za-z0-9_.-]{1,128}$/.test(String(callId))) return res.status(400).json({ error: "bad callId" });
    const grp = db.prepare("SELECT id, title, type FROM chats WHERE id=?").get(gid);
    if (!grp || grp.type !== "group") return res.status(404).json({ error: "group not found" });
    const member = db.prepare("SELECT 1 FROM chat_members WHERE chat_id=? AND user_id=?").get(gid, me);
    if (!member) return res.status(403).json({ error: "no relationship" });
    const tsG = now();
    const hitsG = (callNotifyHits.get(me) || []).filter((x) => tsG - x < 60000);
    if (hitsG.length >= 30) return res.status(429).json({ error: "too many call notifications" });
    hitsG.push(tsG);
    callNotifyHits.set(me, hitsG);
    try {
      const caller = db.prepare("SELECT name FROM users WHERE id=?").get(me);
      const fromName = caller?.name || "MAXandra";
      const targets = db.prepare("SELECT user_id FROM chat_members WHERE chat_id=? AND user_id<>?").all(gid, me)
        .map((t) => String(t.user_id))
        .filter((uid) => uid && !isBlockedBetween(uid, me)
          && !db.prepare("SELECT 1 FROM muted_chats WHERE user_id=? AND chat_id=?").get(uid, gid)
          && (() => { const ns = notifSettingsFor(uid); return ns.notifications && notifTypeAllowed(ns.prefs, "call"); })());
      for (const uid of targets) {
        const en = notifLangFor(uid) === "en";
        const title = grp.title || (en ? "Group" : "Группа");
        const displayFrom = contactAliasOf(uid, me) || fromName;
        void sendPushNotification(uid, {
          title: en ? `📹 Group call · ${title}` : `📹 Групповой звонок · ${title}`,
          body: en ? `${displayFrom} invites you to a group call. Tap to join.` : `${displayFrom} приглашает в групповой звонок. Нажмите, чтобы присоединиться.`,
          chatId: gid,
          type: "call",
          senderName: displayFrom,
          lang: en ? "en" : "ru",
          data: { chatId: gid, callId: String(callId), fromName: displayFrom, fromUserId: String(me), type: "call", group: true },
          sound: "default",
          badge: "1",
        }).catch((e) => console.error("❌ Ошибка отправки push о групповом звонке:", e.message));
      }
      return res.json({ ok: true, notified: targets.length });
    } catch (e) {
      console.error("❌ Ошибка группового call-notify:", e.message);
      return res.status(500).json({ error: "push failed" });
    }
  }
  if (!userId) return res.status(400).json({ error: "missing userId" });
  if (userId === me) return res.status(400).json({ error: "cannot call yourself" });
  const target = db.prepare("SELECT id FROM users WHERE id=?").get(userId);
  if (!target) return res.status(404).json({ error: "user not found" });
  if (!/^[A-Za-z0-9_.-]{1,128}$/.test(String(callId))) return res.status(400).json({ error: "bad callId" });
  if (!hasCallRelation(me, userId)) return res.status(403).json({ error: "no relationship" });

  const ts = now();
  const hits = (callNotifyHits.get(me) || []).filter((x) => ts - x < 60000);
  if (hits.length >= 30) return res.status(429).json({ error: "too many call notifications" });
  hits.push(ts);
  callNotifyHits.set(me, hits);

  try {
    const name = db.prepare("SELECT name FROM users WHERE id=?").get(me)?.name || "MAXandra";
    const directChat = db.prepare(`
      SELECT c.id FROM chats c
      JOIN chat_members m1 ON m1.chat_id=c.id AND m1.user_id=?
      JOIN chat_members m2 ON m2.chat_id=c.id AND m2.user_id=?
      WHERE c.type='direct' LIMIT 1
    `).get(me, userId);
    const chatId = directChat ? String(directChat.id) : "";
    /* Уважаем настройки получателя: выключенные уведомления, тип «Звонки» и заглушённый чат. */
    const recSettings = db.prepare("SELECT notifications FROM settings WHERE user_id=?").get(userId);
    if (recSettings && recSettings.notifications != null && Number(recSettings.notifications) === 0) return res.json({ ok: true, skipped: true });
    if (!notifTypeAllowed(notifSettingsFor(userId).prefs, "call")) return res.json({ ok: true, skipped: true });
    if (chatId && db.prepare("SELECT 1 FROM muted_chats WHERE user_id=? AND chat_id=?").get(userId, chatId)) {
      return res.json({ ok: true, skipped: true });
    }
    const callEn = notifLangFor(userId) === "en";
    const displayName = contactAliasOf(userId, me) || name;
    void sendPushNotification(userId, {
      title: callEn ? "📹 Incoming call" : "📹 Входящий звонок",
      body: callEn ? `From ${displayName}. Tap to answer.` : `От ${displayName}. Нажмите, чтобы ответить.`,
      chatId,
      type: "call",
      senderName: displayName,
      lang: callEn ? "en" : "ru",
      data: { chatId, callId: String(callId), fromName: displayName, fromUserId: String(me), type: "call" },
      sound: "default",
      badge: "1",
    }).catch((e) => console.error(`❌ Ошибка отправки push о звонке:`, e.message));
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
  /* Платформа клиента (tauri-windows/capacitor-android/web/...): клиент присылает
     при входе, сервер только валидирует allowlist-ом и хранит для точного
     отображения устройства в «Активных сессиях». */
  const rawPlatform = String((req.body && req.body.platform) || "");
  const platform = /^[a-z]+(-[a-z]+)?$/.test(rawPlatform) ? rawPlatform : null;
  try {
    /* чистим старые сессии пользователя (старше 30 дней) */
    db.prepare("DELETE FROM sessions WHERE user_id=? AND created_at < ?").run(userId, now() - 30 * 86400000);
    let existing = null;
    if (deviceId) {
      existing = db.prepare("SELECT token FROM sessions WHERE user_id=? AND device_id=? LIMIT 1").get(userId, deviceId);
      /* Старые сессии того же браузера без device_id (до появления идентификатора,
         например после 2FA-входа) больше не нужны и выглядели как отдельные устройства. */
      db.prepare("DELETE FROM sessions WHERE user_id=? AND device_id IS NULL AND ua=?").run(userId, ua);
    } else {
      existing = db.prepare("SELECT token FROM sessions WHERE user_id=? AND device_id IS NULL AND ua=? LIMIT 1").get(userId, ua);
    }
    const sessionToken = crypto.randomBytes(24).toString("hex");
    if (existing) {
      /* Ротация токена сессии: старые JWT/WS-сокеты этой сессии больше не действительны. */
      disconnectSession(userId, existing.token, "session_rotated");
      try { db.prepare("DELETE FROM ws_tokens WHERE user_id=? AND sid=?").run(userId, existing.token); } catch { /* optional */ }
      /* platform обновляем только если клиент её прислал (COALESCE сохраняет старую) */
      db.prepare("UPDATE sessions SET created_at=?, ua=?, device_id=?, platform=COALESCE(?, platform), token=?, id=COALESCE(id, ?) WHERE token=?").run(now(), ua, deviceId, platform, sessionToken, crypto.randomUUID(), existing.token);
      try { db.prepare("UPDATE push_subscriptions SET sid=? WHERE user_id=? AND sid=?").run(sessionToken, userId, existing.token); } catch { /* optional */ }
    } else {
      db.prepare("INSERT INTO sessions(token,user_id,created_at,id,ua,device_id,platform) VALUES(?,?,?,?,?,?,?)")
        .run(sessionToken, userId, now(), crypto.randomUUID(), ua, deviceId, platform);
    }
    /* Кэшируем сессию в Redis для быстрого доступа (TTL 5 мин) */
    if (REDIS_ENABLED && redis) {
      try { redis.setex(REDIS_KEYS.session(sessionToken), 300, userId); } catch { /* игнорируем */ }
    }
    /* JWT привязан к сессии через jti (= sessionToken): отзыв сессии при логауте,
       смене пароля или бане сразу делает этот JWT недействительным. */
    return generateJWT(userId, sessionToken);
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
  return String((req.headers.authorization || "").replace(/^Bearer\s+/i, "") || "");
}

/** Находит запись текущей сессии в БД по device_id/ua текущего запроса. */
function getCurrentSession(req, userId) {
  const ua = String(req.headers["user-agent"] || "");
  const deviceId = String((req.body && req.body.deviceId) || "") || null;
  if (deviceId) {
    return db.prepare("SELECT * FROM sessions WHERE user_id=? AND device_id=? ORDER BY created_at DESC LIMIT 1").get(userId, deviceId);
  }
  return db.prepare("SELECT * FROM sessions WHERE user_id=? AND device_id IS NULL AND ua=? ORDER BY created_at DESC LIMIT 1").get(userId, ua);
}

/** jti (id сессии) из предъявленного JWT.
    Текущую сессию определяем по нему, а не по device/ua: поиск по device/ua
    промахивался мимо сессий с device_id (клиентский логаут deviceId не шлёт),
    из-за чего токен оставался действителен после «логаута». */
function jwtJtiOf(req) {
  const raw = String((req.headers.authorization || "").replace(/^Bearer\s+/i, "") || "");
  if (!raw) return "";
  const p = verifyJWTPayload(raw);
  return p && p.jti ? String(p.jti) : "";
}
function currentSessionToken(req, userId) {
  const jti = jwtJtiOf(req);
  if (jti) return jti;
  const s = getCurrentSession(req, userId);
  return s ? s.token : "";
}

app.post("/api/auth/logout", (req, res) => {
  const me = auth(req);
  if (!me) return res.status(401).json({ error: "unauthorized" });
  const tok = currentSessionToken(req, me);
  if (tok) {
    db.prepare("DELETE FROM sessions WHERE token=? AND user_id=?").run(tok, me);
    db.prepare("DELETE FROM ws_tokens WHERE user_id=? AND sid=?").run(me, tok);
    try { db.prepare("DELETE FROM push_subscriptions WHERE user_id=? AND sid=?").run(me, tok); } catch { /* optional */ }
    /* Закрываем сокеты именно этой сессии: иначе украденный/отозванный вход
       продолжал бы получать новые сообщения по уже открытому WebSocket. */
    disconnectSession(me, tok);
  }
  res.json({ ok: true });
});
app.get("/api/auth/me", (req, res) => {
  const me = auth(req);
  if (!me) return res.status(401).json({ error: "unauthorized" });
  const row = db.prepare("SELECT id,name,username,avatar,video_avatar,birth_date,birth_date_display,profile_stories_audience,profile_saved_stories,profile_avatars_visibility,pinned_channel_id,pinned_channel_visibility,status,email,email_verified,terms_accepted,privacy_accepted,legal_version,legal_accepted_at,is_admin,banned_until,locked_until,phone,phone_verified FROM users WHERE id=?").get(me);
  if (!row) return res.status(404).json({ error: "user not found" });
  res.json({
    id: row.id, name: row.name, username: row.username, avatar: row.avatar, video_avatar: row.video_avatar ?? null, birth_date: row.birth_date ?? null, birth_date_display: row.birth_date_display || "full",
    profile_stories_audience: ["all", "friends", "none"].includes(String(row.profile_stories_audience || "")) ? row.profile_stories_audience : "all",
    profile_saved_stories: Number(row.profile_saved_stories ?? 1) ? 1 : 0,
    profile_avatars_visibility: normalizeAvatarVisibility(row.profile_avatars_visibility),
    pinned_channel_id: row.pinned_channel_id ?? null,
    pinned_channel_visibility: normalizePinnedChannelVisibility(row.pinned_channel_visibility),
    status: row.status,
    email: row.email, email_verified: row.email_verified, terms_accepted: row.terms_accepted,
    privacy_accepted: row.privacy_accepted, legal_version: row.legal_version,
    legal_accepted_at: row.legal_accepted_at, is_admin: row.is_admin,
    banned_until: row.banned_until, locked_until: row.locked_until,
    phone: row.phone ?? null, phone_verified: row.phone_verified ?? 0
  });
});
app.get("/api/sessions", (req, res) => {
  const me = auth(req);
  if (!me) return res.status(401).json({ error: "unauthorized" });
  const curToken = currentSessionToken(req, me);
  /* по одному устройству: группируем по стабильному device_id (или user-agent, если его нет),
     берём самый свежий вход — поэтому в списке нет дублей одного и того же устройства */
  const rows = db.prepare(
    `SELECT s.id, s.token, s.created_at, s.ua, s.platform FROM sessions s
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
      device: deviceName(r.ua, r.platform),
      platform: r.platform || null,
      app: sessionAppKind(r.platform, r.ua),
      created_at: r.created_at,
      current: r.token === curToken,
    })),
  });
});
app.delete("/api/session/:id", (req, res) => {
  const me = auth(req);
  if (!me) return res.status(401).json({ error: "unauthorized" });
  const curToken = currentSessionToken(req, me);
  const target = db.prepare("SELECT token FROM sessions WHERE id=? AND user_id=?").get(req.params.id, me);
  if (target && target.token === curToken) return res.status(400).json({ error: "Нельзя завершить текущую сессию" });
  db.prepare("DELETE FROM sessions WHERE id=? AND user_id=?").run(req.params.id, me);
  if (target) {
    db.prepare("DELETE FROM ws_tokens WHERE user_id=? AND sid=?").run(me, target.token);
    try { db.prepare("DELETE FROM push_subscriptions WHERE user_id=? AND sid=?").run(me, target.token); } catch { /* optional */ }
    disconnectSession(me, target.token);
  }
  res.json({ ok: true });
});
app.post("/api/sessions/revoke-others", (req, res) => {
  const me = auth(req);
  if (!me) return res.status(401).json({ error: "unauthorized" });
  const curToken = currentSessionToken(req, me);
  if (curToken) {
    db.prepare("DELETE FROM sessions WHERE user_id=? AND token<>?").run(me, curToken);
    db.prepare("DELETE FROM ws_tokens WHERE user_id=? AND COALESCE(sid,'')<>?").run(me, curToken);
    try { db.prepare("DELETE FROM push_subscriptions WHERE user_id=? AND (sid IS NULL OR sid<>?)").run(me, curToken); } catch { /* optional */ }
    disconnectOtherSessions(me, curToken);
  }
  res.json({ ok: true });
});

/* ================= ПАПКИ ЧАТОВ ================= */
app.get("/api/chat-folders", (req, res) => {
  const me = auth(req);
  if (!me) return res.status(401).json({ error: "unauthorized" });
  const folders = db.prepare("SELECT * FROM chat_folders WHERE user_id=? ORDER BY created_at ASC").all(me);
  /* chat_ids в папках — клиенту для фильтра списка чатов и редактирования папок. */
  const byFolder = {};
  if (folders.length) {
    const ids = folders.map((f) => f.id);
    const rows = db.prepare(`SELECT folder_id, chat_id FROM chat_folder_chats WHERE folder_id IN (${ids.map(() => "?").join(",")})`).all(...ids);
    for (const r of rows) (byFolder[r.folder_id] ||= []).push(r.chat_id);
  }
  res.json({ folders: folders.map((f) => ({ ...f, chat_ids: byFolder[f.id] || [] })) });
});
app.post("/api/chat-folders", (req, res) => {
  const me = auth(req);
  if (!me) return res.status(401).json({ error: "unauthorized" });
  const { id, title, emoji = "📁" } = req.body || {};
  if (typeof id !== "string" || !id || id.length > 128 || typeof title !== "string" || !title.trim() || title.length > 100) return res.status(400).json({ error: "id, title обязательны" });
  if (typeof emoji !== "string" || emoji.length > 32) return res.status(400).json({ error: "bad emoji" });
  db.prepare("INSERT INTO chat_folders(id,user_id,title,emoji,created_at) VALUES(?,?,?,?,?)").run(id, me, title.trim(), emoji, Date.now());
  res.json({ ok: true });
});
app.patch("/api/chat-folders/:id", (req, res) => {
  const me = auth(req);
  if (!me) return res.status(401).json({ error: "unauthorized" });
  const { title, emoji } = req.body || {};
  const sets = []; const params = [];
  if (title !== undefined) {
    if (typeof title !== "string" || !title.trim() || title.length > 100) return res.status(400).json({ error: "bad title" });
    sets.push("title=?"); params.push(title.trim());
  }
  if (emoji !== undefined) {
    if (typeof emoji !== "string" || emoji.length > 32) return res.status(400).json({ error: "bad emoji" });
    sets.push("emoji=?"); params.push(emoji);
  }
  if (sets.length === 0) return res.status(400).json({ error: "ничего не меняется" });
  params.push(req.params.id, me);
  db.prepare(`UPDATE chat_folders SET ${sets.join(",")} WHERE id=? AND user_id=?`).run(...params);
  res.json({ ok: true });
});
app.delete("/api/chat-folders/:id", (req, res) => {
  const me = auth(req);
  if (!me) return res.status(401).json({ error: "unauthorized" });
  const del = db.prepare("DELETE FROM chat_folders WHERE id=? AND user_id=?").run(req.params.id, me);
  if (!del.changes) return res.status(404).json({ error: "folder not found" });
  db.prepare("DELETE FROM chat_folder_chats WHERE folder_id=?").run(req.params.id);
  res.json({ ok: true });
});
app.post("/api/chat-folders/:folderId/chats/:chatId", (req, res) => {
  const me = auth(req);
  if (!me) return res.status(401).json({ error: "unauthorized" });
  /* Папка должна принадлежать запросчику, а чат — быть его (иначе чужие folderId/clutter). */
  const own = db.prepare("SELECT 1 FROM chat_folders WHERE id=? AND user_id=?").get(req.params.folderId, me);
  if (!own) return res.status(403).json({ error: "forbidden" });
  const member = db.prepare("SELECT 1 FROM chat_members WHERE chat_id=? AND user_id=?").get(req.params.chatId, me);
  if (!member) return res.status(403).json({ error: "not a member" });
  db.prepare("INSERT OR IGNORE INTO chat_folder_chats(folder_id,chat_id,added_at) VALUES(?,?,?)").run(req.params.folderId, req.params.chatId, Date.now());
  res.json({ ok: true });
});
app.delete("/api/chat-folders/:folderId/chats/:chatId", (req, res) => {
  const me = auth(req);
  if (!me) return res.status(401).json({ error: "unauthorized" });
  const own = db.prepare("SELECT 1 FROM chat_folders WHERE id=? AND user_id=?").get(req.params.folderId, me);
  if (!own) return res.status(403).json({ error: "forbidden" });
  db.prepare("DELETE FROM chat_folder_chats WHERE folder_id=? AND chat_id=?").run(req.params.folderId, req.params.chatId);
  res.json({ ok: true });
});

/* ================= ЗАБЛОКИРОВАННЫЕ ПОЛЬЗОВАТЕЛИ ================= */
app.get("/api/blocked-users", (req, res) => {
  const me = auth(req);
  if (!me) return res.status(401).json({ error: "unauthorized" });
  /* Имя/логин заблокированного — для отображения в списке вместо raw UUID.
     LEFT JOIN: запись останется, даже если аккаунт заблокированного удалён. */
  const rows = db.prepare(
    `SELECT bu.blocked_user_id, bu.blocked_at, u.name, u.username, u.avatar
     FROM blocked_users bu
     LEFT JOIN users u ON u.id = bu.blocked_user_id
     WHERE bu.user_id=? ORDER BY bu.blocked_at DESC`
  ).all(me);
  res.json({ blocked: rows });
});
app.post("/api/blocked-users/:userId", (req, res) => {
  const me = auth(req);
  if (!me) return res.status(401).json({ error: "unauthorized" });
  if (req.params.userId === me) return res.status(400).json({ error: "нельзя заблокировать себя" });
  if (!db.prepare("SELECT 1 FROM users WHERE id=?").get(req.params.userId)) return res.status(404).json({ error: "user not found" });
  db.prepare("INSERT OR IGNORE INTO blocked_users(user_id,blocked_user_id,blocked_at) VALUES(?,?,?)").run(me, req.params.userId, Date.now());
  try { presenceContactsCache.clear(); } catch { /* ещё не инициализирован */ }
  sendToUsers([me], { t: "resync", src: null });
  res.json({ ok: true });
});
app.delete("/api/blocked-users/:userId", (req, res) => {
  const me = auth(req);
  if (!me) return res.status(401).json({ error: "unauthorized" });
  db.prepare("DELETE FROM blocked_users WHERE user_id=? AND blocked_user_id=?").run(me, req.params.userId);
  try { presenceContactsCache.clear(); } catch { /* ещё не инициализирован */ }
  /* Уведомляем только себя: второй пользователь не должен узнавать о блокировке. */
  sendToUsers([me], { t: "resync", src: null });
  res.json({ ok: true });
});

/* ================= ПРЕВЬЮ ССЫЛОК ================= */
/* Проверка IP на принадлежность к приватным/служебным диапазонам (защита от SSRF). */
function isPrivateIp(ip) {
  let addr = String(ip || "").trim().toLowerCase().replace(/^\[|\]$/g, "");
  if (!addr) return true;
  const zone = addr.indexOf("%");
  if (zone >= 0) addr = addr.slice(0, zone);
  if (addr === "::" || addr === "::1" || addr === "0:0:0:0:0:0:0:1" || addr === "0:0:0:0:0:0:0:0") return true;
  if (/^::ffff:/.test(addr)) {
    const tail = addr.slice(7);
    if (/^\d+\.\d+\.\d+\.\d+$/.test(tail)) return isPrivateIp(tail);
    const hex = addr.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
    if (hex) {
      const hi = parseInt(hex[1], 16), lo = parseInt(hex[2], 16);
      return isPrivateIp(`${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`);
    }
    const dotted = addr.match(/^::ffff:([0-9a-f]{1,4}):(\d+\.\d+\.\d+\.\d+)$/);
    if (dotted) {
      const hi = parseInt(dotted[1], 16);
      return isPrivateIp(`${hi >> 8}.${hi & 255}.${dotted[2]}`);
    }
    return true;
  }
  if (addr.includes(":")) {
    /* IPv6: блокируем loopback, ULA, link-local, multicast, documentation
       и NAT64/6to4-туннели, через которые возможен обход. */
    if (/^(fc|fd)/.test(addr)) return true;
    if (/^fe[89ab]/.test(addr)) return true;
    if (/^ff/.test(addr)) return true;
    if (/^2001:(db8|10|2|0)(:|$)/.test(addr)) return true;
    if (/^100::/.test(addr)) return true;
    if (/^(64:ff9b|2002):/.test(addr)) return true;
    return false;
  }
  const parts = addr.split(".").map(Number);
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) return true;
  const [a, b, c] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 169 && b === 254) return true; /* link-local / cloud metadata */
  if (a === 100 && b >= 64 && b <= 127) return true; /* CGNAT 100.64/10 */
  if (a >= 224) return true; /* multicast 224/4 + reserved 240/4 + broadcast */
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return true; /* IETF special / TEST-NET-1 */
  if (a === 198 && (b === 18 || b === 19)) return true; /* benchmarking 198.18/15 */
  if ((a === 198 && b === 51 && c === 100) || (a === 203 && b === 0 && c === 113)) return true; /* documentation */
  return false;
}
/* Безопасная загрузка публичного URL: только http/https, DNS-пиннинг с запретом
   приватных адресов (включая IPv6 в скобках), таймаут, лимит байт, ручные редиректы. */
async function fetchPublicResource(rawUrl, { binary = false, maxBytes = 1024 * 1024, accept = "text/html,application/xhtml+xml;q=0.9,*/*;q=0.5", headers = {} } = {}) {
  let current = rawUrl;
  for (let hop = 0; hop <= 5; hop++) {
    let u;
    try { u = new URL(current); } catch { throw new Error("bad url"); }
    if (u.protocol !== "http:" && u.protocol !== "https:") throw new Error("bad protocol");
    if (u.username || u.password) throw new Error("credentials in url forbidden");
    if (u.port && u.port !== "80" && u.port !== "443") throw new Error("bad port");
    const host = u.hostname.replace(/^\[|\]$/g, "");
    let ips = [];
    if (isIP(host)) ips = [host];
    else ips = (await dns.promises.lookup(host, { all: true })).map((r) => r.address);
    if (!ips.length || ips.some(isPrivateIp)) throw new Error("blocked address");
    const pinnedIp = ips[0];
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 6000);
    try {
      const resp = await new Promise((resolve, reject) => {
        const lib = u.protocol === "https:" ? https : http;
        const req = lib.request(u, {
          method: "GET",
          headers: {
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
            Accept: accept,
            "Accept-Language": "ru,en;q=0.8",
            Host: u.host,
            ...headers,
          },
          servername: host,
          lookup: (_h, o, cb) => {
            /* Node 20+ (autoSelectFamily) вызывает lookup с { all: true } и ждёт массив. */
            const fam = isIP(pinnedIp) || 4;
            if (o && typeof o === "object" && o.all) cb(null, [{ address: pinnedIp, family: fam }]);
            else cb(null, pinnedIp, fam);
          },
          signal: ctrl.signal,
        }, resolve);
        req.on("error", reject);
        req.end();
      });
      const status = resp.statusCode || 0;
      if (status >= 300 && status < 400) {
        const loc = resp.headers.location;
        resp.resume();
        if (!loc) throw new Error("redirect without location");
        current = new URL(String(loc), u).toString();
        continue;
      }
      if (status < 200 || status >= 300) { resp.resume(); throw new Error(`upstream ${status}`); }
      const ctype = String(resp.headers["content-type"] || "").split(";")[0].trim().toLowerCase();
      if (binary && !/^image\/(jpeg|jpg|png|webp|gif|avif|bmp)$/.test(ctype)) { resp.resume(); throw new Error("not image"); }
      const buffer = await new Promise((resolve, reject) => {
        const chunks = [];
        let total = 0;
        let done = false;
        const finish = (err) => {
          if (done) return;
          done = true;
          if (err) reject(err); else resolve(Buffer.concat(chunks));
        };
        resp.on("data", (chunk) => {
          total += chunk.length;
          if (total > maxBytes) { finish(new Error("response too large")); try { resp.destroy(); } catch { /* noop */ } return; }
          chunks.push(chunk);
        });
        resp.on("end", () => finish(null));
        resp.on("error", (e) => finish(e));
      });
      return { buffer, contentType: ctype, finalUrl: current };
    } finally {
      clearTimeout(timer);
    }
  }
  throw new Error("too many redirects");
}
function decodeHtmlEntities(s) {
  return String(s || "").replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, code) => {
    const c = String(code).toLowerCase();
    if (c === "amp") return "&";
    if (c === "lt") return "<";
    if (c === "gt") return ">";
    if (c === "quot") return '"';
    if (c === "apos" || c === "nbsp") return c === "apos" ? "'" : " ";
    const named = { mdash: "—", ndash: "–", hellip: "…", laquo: "«", raquo: "»", rsquo: "’", lsquo: "‘", ldquo: "“", rdquo: "”", copy: "©", reg: "®", trade: "™" };
    if (named[c]) return named[c];
    if (c.startsWith("#x")) { try { return String.fromCodePoint(parseInt(c.slice(2), 16)); } catch { return m; } }
    if (c.startsWith("#")) { try { return String.fromCodePoint(parseInt(c.slice(1), 10)); } catch { return m; } }
    return m;
  });
}
function cleanPreviewText(value, max = 400) {
  return decodeHtmlEntities(String(value ?? "")).replace(/\s+/g, " ").trim().slice(0, max);
}
function parseHtmlMeta(html) {
  const meta = new Map();
  const tags = String(html || "").match(/<meta\b[^>]*>/gi) || [];
  for (const tag of tags) {
    const attrs = {};
    const re = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g;
    let m;
    while ((m = re.exec(tag)) !== null) attrs[m[1].toLowerCase()] = decodeHtmlEntities(m[2] ?? m[3] ?? m[4] ?? "");
    const key = String(attrs.property || attrs.name || attrs.itemprop || "").trim().toLowerCase();
    const content = String(attrs.content || "").trim();
    if (key && content && !meta.has(key)) meta.set(key, content);
  }
  const linkImage = (() => {
    const tags = String(html || "").match(/<link\b[^>]*>/gi) || [];
    for (const tag of tags) {
      if (!/rel\s*=\s*["']?image_src["']?/i.test(tag)) continue;
      const m = /href\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/i.exec(tag);
      if (m) return decodeHtmlEntities(m[1] ?? m[2] ?? m[3] ?? "");
    }
    return "";
  })();
  const titleTag = String(html || "").match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || "";
  return { meta, linkImage, titleTag };
}
function parseYouTubeId(rawUrl) {
  try {
    const u = new URL(rawUrl);
    const host = u.hostname.replace(/^www\./m, "").toLowerCase();
    if (host === "youtu.be") return u.pathname.split("/").filter(Boolean)[0] || null;
    if (host === "youtube.com" || host === "m.youtube.com" || host === "music.youtube.com") {
      if (u.pathname === "/watch") return u.searchParams.get("v");
      const m = u.pathname.match(/^\/(?:shorts|embed|live)\/([A-Za-z0-9_-]{6,})/);
      if (m) return m[1];
    }
  } catch { /* noop */ }
  return null;
}
function resolveHttpUrl(value, base) {
  try {
    const u = new URL(String(value || ""), base);
    return (u.protocol === "http:" || u.protocol === "https:") ? u.toString() : null;
  } catch { return null; }
}
async function cachePreviewImage(imageUrl) {
  const resolved = resolveHttpUrl(imageUrl, imageUrl);
  if (!resolved) return null;
  try {
    const res = await fetchPublicResource(resolved, { binary: true, maxBytes: 3 * 1024 * 1024, accept: "image/avif,image/webp,image/*,*/*;q=0.8" });
    const hash = crypto.createHash("sha256").update(res.finalUrl).digest("hex");
    db.prepare("INSERT OR REPLACE INTO link_preview_images(hash,content_type,data,fetched_at) VALUES(?,?,?,?)").run(hash, res.contentType, res.buffer, now());
    return "/api/link-preview/image/" + hash;
  } catch { return null; }
}
function parseJsonLdMeta(html) {
  try {
    const out = { title: "", description: "", image: "", video: false };
    const scripts = String(html || "").match(/<script\b[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi) || [];
    const visit = (obj) => {
      if (!obj || out.title && out.description && out.image) return;
      if (Array.isArray(obj)) { for (const x of obj) visit(x); return; }
      if (typeof obj !== "object") return;
      if (!out.title && typeof obj.headline === "string") out.title = obj.headline;
      if (!out.title && typeof obj.name === "string") out.title = obj.name;
      if (!out.description && typeof obj.description === "string") out.description = obj.description;
      const thumb = obj.thumbnailUrl || obj.image;
      if (!out.image && thumb) {
        if (typeof thumb === "string") out.image = thumb;
        else if (Array.isArray(thumb) && typeof thumb[0] === "string") out.image = thumb[0];
        else if (thumb && typeof thumb.url === "string") out.image = thumb.url;
      }
      if (typeof obj["@type"] === "string" && /video|movie|clip/i.test(obj["@type"])) out.video = true;
      if (obj.video || obj["@graph"]) visit(obj.video || obj["@graph"]);
    };
    for (const tag of scripts) {
      const jsonText = tag.replace(/^[\s\S]*?>/i, "").replace(/<\/script>$/i, "").trim();
      try { visit(JSON.parse(jsonText)); } catch { /* skip */ }
    }
    return out;
  } catch { return { title: "", description: "", image: "", video: false }; }
}
function previewShape(row) {
  if (!row) return null;
  return {
    url: row.url,
    title: row.title ?? null,
    description: row.description ?? null,
    image_url: row.image_url ?? null,
    site_name: row.site_name ?? null,
    video: Number(row.video) || 0,
    fetched_at: Number(row.fetched_at) || 0,
  };
}
const PREVIEW_TTL_MS = 7 * 24 * 3600 * 1000;
app.get("/api/link-preview/image/:hash", (req, res) => {
  const hash = String(req.params.hash || "").toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(hash)) return res.status(400).end();
  try {
    const row = db.prepare("SELECT content_type, data FROM link_preview_images WHERE hash=?").get(hash);
    if (!row) return res.status(404).end();
    res.setHeader("Content-Type", row.content_type || "image/jpeg");
    res.setHeader("Content-Length", String(row.data.length));
    res.setHeader("Cache-Control", "public, max-age=604800, immutable");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
    res.end(row.data);
  } catch { res.status(500).end(); }
});
app.post("/api/link-preview", async (req, res) => {
  const me = auth(req);
  if (!me) return res.status(401).json({ error: "unauthorized" });
  const rawUrl = String((req.body || {}).url || "").trim();
  if (!rawUrl || rawUrl.length > 2048) return res.status(400).json({ error: "url обязателен" });
  let parsedUrl;
  try { parsedUrl = new URL(rawUrl); } catch { return res.status(400).json({ error: "bad url" }); }
  if (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:") return res.status(400).json({ error: "bad url" });
  const url = parsedUrl.toString();
  try {
    const existing = db.prepare("SELECT * FROM link_previews WHERE url=?").get(url);
    const age = existing ? now() - Number(existing.fetched_at || 0) : Infinity;
    const hasExternalImage = existing && existing.image_url && !String(existing.image_url).startsWith("/api/link-preview/image/");
    if (existing && !hasExternalImage && age < PREVIEW_TTL_MS) {
      return res.json({ preview: previewShape(existing) });
    }
    if (existing && hasExternalImage && age < PREVIEW_TTL_MS) {
      const proxied = await cachePreviewImage(String(existing.image_url));
      const updated = { ...existing, image_url: proxied };
      db.prepare("UPDATE link_previews SET image_url=? WHERE url=?").run(proxied, url);
      return res.json({ preview: previewShape(updated) });
    }
    const ytId = parseYouTubeId(url);
    let html = "";
    let finalUrl = url;
    const hostLower = parsedUrl.hostname.replace(/^www\./i, "").toLowerCase();
    /* oEmbed для соцсетей/видео: Instagram Reels, TikTok, Twitter/X, Vimeo — их страницы
       часто отдают заглушку/логин-стену без OpenGraph, а oEmbed возвращает title/thumbnail. */
    const oembedAttempts = [];
    if (/(^|\.)instagram\.com$|(^|\.)instagr\.am$/.test(hostLower)) {
      oembedAttempts.push({ url: `https://www.instagram.com/api/v1/oembed/?url=${encodeURIComponent(url)}`, headers: { "x-ig-app-id": "936619743392459" } });
      oembedAttempts.push({ url: `https://api.instagram.com/oembed/?url=${encodeURIComponent(url)}` });
    }
    if (/(^|\.)tiktok\.com$/.test(hostLower)) oembedAttempts.push({ url: `https://www.tiktok.com/oembed?url=${encodeURIComponent(url)}` });
    if (/(^|\.)(twitter\.com|x\.com)$/.test(hostLower)) oembedAttempts.push({ url: `https://publish.twitter.com/oembed?url=${encodeURIComponent(url)}` });
    if (/(^|\.)vimeo\.com$/.test(hostLower)) oembedAttempts.push({ url: `https://vimeo.com/api/oembed.json?url=${encodeURIComponent(url)}` });
    for (const attempt of oembedAttempts) {
      try {
        const oe = await fetchPublicResource(attempt.url, { maxBytes: 256 * 1024, accept: "application/json,text/plain,*/*", headers: attempt.headers || {} });
        const j = JSON.parse(oe.buffer.toString("utf8"));
        const title = cleanPreviewText(j.title || j.author_name || "", 200);
        const description = cleanPreviewText(j.description || j.author_name || "", 400);
        let imgUrl = resolveHttpUrl(j.thumbnail_url || j.thumbnail_url_large || j.thumbnail_url_small, oe.finalUrl);
        const video = /video|rich/i.test(String(j.type || "")) || /instagram|tiktok|twitter|x\.com|vimeo|youtube/i.test(hostLower);
        let imageProxy = imgUrl ? await cachePreviewImage(imgUrl) : null;
        if (!imageProxy && imgUrl) imageProxy = null;
        if (title || description || imageProxy) {
          const siteName = cleanPreviewText(j.provider_name || j.author_name || hostLower.replace(/^www\./, ""), 100) || "Instagram";
          const row = { url, title: title || siteName, description, image_url: imageProxy, site_name: siteName, fetched_at: now(), video: video ? 1 : 0 };
          db.prepare("INSERT OR REPLACE INTO link_previews(url,title,description,image_url,site_name,fetched_at,video) VALUES(?,?,?,?,?,?,?)")
            .run(row.url, row.title, row.description, row.image_url, row.site_name, row.fetched_at, row.video);
          return res.json({ preview: previewShape(row) });
        }
      } catch { /* пробуем следующий oEmbed/HTML */ }
    }
    if (ytId) {
      /* oEmbed YouTube отдаёт чистые title/thumbnail без тяжёлой страницы. */
      try {
        const oe = await fetchPublicResource("https://www.youtube.com/oembed?url=" + encodeURIComponent(url) + "&format=json", { maxBytes: 128 * 1024, accept: "application/json" });
        const j = JSON.parse(oe.buffer.toString("utf8"));
        const thumb = resolveHttpUrl(j.thumbnail_url, oe.finalUrl) || `https://i.ytimg.com/vi/${encodeURIComponent(ytId)}/hqdefault.jpg`;
        const imgUrl = await cachePreviewImage(thumb);
        const row = {
          url, title: cleanPreviewText(j.title || "YouTube", 200), description: "Видео на YouTube",
          image_url: imgUrl, site_name: "YouTube", fetched_at: now(), video: 1,
        };
        db.prepare("INSERT OR REPLACE INTO link_previews(url,title,description,image_url,site_name,fetched_at,video) VALUES(?,?,?,?,?,?,?)")
          .run(row.url, row.title, row.description, row.image_url, row.site_name, row.fetched_at, row.video);
        return res.json({ preview: previewShape(row) });
      } catch { /* ниже попробуем HTML */ }
    }
    /* HTML: сначала обычный браузерный UA, для Instagram/TikTok при пустых мета —
       повтор с краулерным UA (страницы отдают OpenGraph краулерам). */
    const uaVariants = [null];
    if (/(^|\.)instagram\.com$|(^|\.)instagr\.am$|(^|\.)tiktok\.com$/i.test(hostLower)) {
      uaVariants.push("facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)");
      uaVariants.push("Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)");
    }
    let parsedMeta = null;
    let lastErr = null;
    for (const ua of uaVariants) {
      try {
        const fetched = await fetchPublicResource(url, { maxBytes: 1024 * 1024, ...(ua ? { headers: { "User-Agent": ua } } : {}) });
        html = fetched.buffer.toString("utf8");
        finalUrl = fetched.finalUrl;
        const pm = parseHtmlMeta(html);
        parsedMeta = pm;
        if (pm.meta.get("og:title") || pm.meta.get("og:image") || pm.meta.get("twitter:title") || pm.meta.get("description")) break;
      } catch (e) { lastErr = e; }
    }
    if (!parsedMeta) throw lastErr || new Error("fetch failed");
    const { meta, linkImage, titleTag } = parsedMeta;
    const ld = parseJsonLdMeta(html);
    let title = meta.get("og:title") || meta.get("twitter:title") || titleTag || ld.title || "";
    let description = meta.get("og:description") || meta.get("twitter:description") || meta.get("description") || ld.description || "";
    let siteName = meta.get("og:site_name") || parsedUrl.hostname.replace(/^www\./, "");
    const video = !!(ytId || /video/i.test(meta.get("og:type") || "") || meta.get("og:video") || meta.get("twitter:player") || ld.video || /instagram|tiktok/i.test(hostLower));
    const imageCandidates = [
      meta.get("og:image:secure_url"), meta.get("og:image"), meta.get("og:image:url"),
      meta.get("twitter:image"), meta.get("twitter:image:src"), ld.image, linkImage,
    ].map((x) => resolveHttpUrl(x, finalUrl)).filter((x) => !!x);
    if (ytId) imageCandidates.push(`https://i.ytimg.com/vi/${encodeURIComponent(ytId)}/hqdefault.jpg`);
    let imageProxy = null;
    for (const candidate of [...new Set(imageCandidates)].slice(0, 3)) {
      imageProxy = await cachePreviewImage(candidate);
      if (imageProxy) break;
    }
    title = cleanPreviewText(title, 200) || (parsedUrl.hostname.replace(/^www\./, ""));
    description = cleanPreviewText(description, 400);
    siteName = cleanPreviewText(siteName, 100) || parsedUrl.hostname.replace(/^www\./, "");
    if (ytId && siteName === parsedUrl.hostname.replace(/^www\./, "")) siteName = "YouTube";
    const fetchedAt = now();
    db.prepare("INSERT OR REPLACE INTO link_previews(url,title,description,image_url,site_name,fetched_at,video) VALUES(?,?,?,?,?,?,?)")
      .run(url, title, description, imageProxy, siteName, fetchedAt, video ? 1 : 0);
    /* Не даём таблице расти бесконечно: чистим старые записи пачкой. */
    try {
      const count = db.prepare("SELECT COUNT(*) AS n FROM link_previews").get().n;
      if (count > 5000) db.prepare("DELETE FROM link_previews WHERE url IN (SELECT url FROM link_previews ORDER BY fetched_at ASC LIMIT ?)").run(count - 4000);
      db.prepare("DELETE FROM link_preview_images WHERE fetched_at < ? AND hash NOT IN (SELECT REPLACE(image_url, '/api/link-preview/image/', '') FROM link_previews WHERE image_url LIKE '/api/link-preview/image/%')").run(now() - 30 * 86400000);
    } catch { /* noop */ }
    res.json({ preview: { url, title, description, image_url: imageProxy, site_name: siteName, video: video ? 1 : 0, fetched_at: fetchedAt } });
  } catch (e) {
    try {
      const existing = db.prepare("SELECT * FROM link_previews WHERE url=?").get(url);
      if (existing) return res.json({ preview: previewShape(existing) });
    } catch { /* noop */ }
    res.json({ preview: null, error: "preview unavailable" });
  }
});

/* ---------- GIF-библиотека (Tenor): поиск через публичный веб-ключ Tenor ---------- */
const gifSearchCache = new Map();
let tenorWebKeyCache = { key: "", at: 0 };
async function getTenorWebKey() {
  const envKey = String(process.env.TENOR_API_KEY || "").trim();
  if (envKey) return envKey;
  const nowTs = Date.now();
  if (tenorWebKeyCache.key && nowTs - tenorWebKeyCache.at < 30 * 60 * 1000) return tenorWebKeyCache.key;
  try {
    const r = await fetch("https://tenor.com/search/cat-gifs", {
      headers: { "User-Agent": "Mozilla/5.0 (compatible; MAXandra/1.0)" },
      signal: AbortSignal.timeout(7000),
    });
    if (!r.ok) return "";
    const html = await r.text();
    const m = html.match(/<script id="data"[^>]*>([^<]+)<\/script>/);
    if (!m) return "";
    const j = JSON.parse(Buffer.from(m[1], "base64").toString("utf8"));
    const key = String(j?.API_V2_KEY || "").trim();
    if (key) tenorWebKeyCache = { key, at: nowTs };
    return key;
  } catch { return ""; }
}
async function fetchTenorGifs(query) {
  const key = await getTenorWebKey();
  if (!key) return [];
  const q = String(query || "").trim().slice(0, 80);
  const url = q
    ? `https://tenor.googleapis.com/v2/search?q=${encodeURIComponent(q)}&key=${encodeURIComponent(key)}&client_key=tenor_web&limit=24&media_filter=gif,tinygif&contentfilter=high`
    : `https://tenor.googleapis.com/v2/featured?key=${encodeURIComponent(key)}&client_key=tenor_web&limit=24&media_filter=gif,tinygif&contentfilter=high`;
  const r = await fetch(url, { signal: AbortSignal.timeout(9000) });
  if (!r.ok) return [];
  const j = await r.json();
  const list = Array.isArray(j?.results) ? j.results : [];
  return list.map((item) => {
    const gif = item?.media_formats?.gif;
    const tiny = item?.media_formats?.tinygif;
    if (!gif || typeof gif.url !== "string" || !/^https:\/\/media\d*\.tenor\.com\//.test(gif.url)) return null;
    return {
      id: String(item.id || gif.url),
      title: cleanPreviewText(item.content_description || item.h1_title || item.title || "GIF", 120),
      url: gif.url,
      preview: typeof tiny?.url === "string" && /^https:\/\/media\d*\.tenor\.com\//.test(tiny.url) ? tiny.url : gif.url,
      width: Array.isArray(gif.dims) ? Number(gif.dims[0]) || 0 : 0,
      height: Array.isArray(gif.dims) ? Number(gif.dims[1]) || 0 : 0,
    };
  }).filter(Boolean);
}
app.get("/api/gifs/search", async (req, res) => {
  const me = auth(req);
  if (!me) return res.status(401).json({ error: "unauthorized" });
  const q = String(req.query.q || "").trim().slice(0, 80);
  const cacheKey = q.toLowerCase();
  const hit = gifSearchCache.get(cacheKey);
  if (hit && Date.now() - hit.at < 5 * 60 * 1000) return res.json({ gifs: hit.gifs, cached: true });
  try {
    const gifs = await fetchTenorGifs(q);
    if (gifs.length) gifSearchCache.set(cacheKey, { gifs, at: Date.now() });
    if (gifSearchCache.size > 100) {
      const first = gifSearchCache.keys().next().value;
      if (first !== undefined) gifSearchCache.delete(first);
    }
    res.json({ gifs });
  } catch (e) {
    console.error("[gifs/search]", e?.message || e);
    res.json({ gifs: [] });
  }
});

/* --- загрузка вложений: любое расширение, максимум 10 ГБ ---
 * Прокси Amvera не пропускает большие одиночные запросы («payload too large»),
 * поэтому клиент нарезает файл на куски по ~440 КБ. Каждый кусок — маленький
 * запрос, который гарантированно проходит прокси; сервер дописывает куски в
 * один файл в /data/uploads и по finish проверяет итоговый размер (целостность). */
const UPLOADS_TMP = path.join(UPLOADS_DIR, "tmp");
fs.mkdirSync(UPLOADS_TMP, { recursive: true });
try { fs.chmodSync(UPLOADS_TMP, 0o700); } catch { /* noop */ }
const MAX_UPLOAD_BYTES = 10 * 1024 * 1024 * 1024; // 10 ГБ
/* In-memory учёт параллельных загрузок (B4): счётчик по пользователю + карта
   uploadId→owner, чтобы release срабатывал ровно один раз на загрузку (повторные
   finish/cleanup не уводят счётчик в минус). Загрузки, пережившие рестарт сервера,
   в счётчик не попадают (их .meta/.part подберёт таймер чистки через 30 мин). */
const activeUploadsByUser = new Map(); /* userId -> число активных загрузок */
const activeUploadOwners = new Map(); /* uploadId -> userId */
function trackActiveUpload(id, userId) {
  activeUploadOwners.set(id, userId);
  activeUploadsByUser.set(userId, (activeUploadsByUser.get(userId) || 0) + 1);
}
function releaseActiveUpload(id, expectedUserId) {
  const owner = activeUploadOwners.get(id);
  if (!owner) return false;
  if (expectedUserId && owner !== expectedUserId) return false;
  activeUploadOwners.delete(id);
  const n = (activeUploadsByUser.get(owner) || 0) - 1;
  if (n <= 0) activeUploadsByUser.delete(owner);
  else activeUploadsByUser.set(owner, n);
  return true;
}

app.post("/api/upload/init", (req, res) => {
  const me = auth(req);
  if (!me) return res.status(401).json({ error: "unauthorized" });
  const { name = "file", mime = "application/octet-stream", size = 0 } = req.body || {};
  if (typeof name !== "string" || !name || name.length > 255) return res.status(400).json({ error: "bad name" });
  if (typeof mime !== "string" || !/^[a-z0-9.+-]+\/[a-z0-9.+-]+(?:;[a-z0-9=.+-]+)*$/i.test(mime) || mime.length > 127) return res.status(400).json({ error: "bad mime" });
  const sz = Number(size) || 0;
  /* Нулевой/отрицательный размер раньше проходил и позволял заливать файлы в обход
     лимитов (size=0 + произвольные чанки). */
  if (!Number.isFinite(sz) || sz <= 0) {
    return res.status(400).json({ error: "Некорректный размер файла" });
  }
  if (sz > MAX_UPLOAD_BYTES) {
    return res.status(413).json({ error: "Файл слишком большой (максимум 10 ГБ)" });
  }
  if (dangerousExtension(name)) {
    return res.status(400).json({ error: "Загрузка файлов с таким расширением запрещена" });
  }
  /* Лимит параллельных незавершённых загрузок на пользователя (защита от заполнения диска).
     B4: счётчик в памяти, без чтения всех *.meta на каждый init. */
  if ((activeUploadsByUser.get(me) || 0) >= 5) return res.status(429).json({ error: "Слишком много параллельных загрузок" });
  const id = crypto.randomUUID();
  fs.writeFileSync(path.join(UPLOADS_TMP, id + ".meta"), JSON.stringify({
    name: String(name).slice(0, 255), mime: String(mime).slice(0, 127), size: sz, owner: me,
  }), { mode: 0o600 });
  trackActiveUpload(id, me);
  res.json({ id });
});

app.post("/api/upload/chunk", express.raw({ type: "application/octet-stream", limit: "2mb" }), async (req, res) => {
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
    await fs.promises.appendFile(part, req.body, { mode: 0o600 }); // B4: асинхронная дописка — файл не грузится в память целиком и не блокирует loop
    try { const nowDate = new Date(); fs.utimesSync(metaPath, nowDate, nowDate); } catch { /* noop */ }
    const gotNow = fs.statSync(part).size;
    /* Кап против заполнения диска: суммарный размер не должен превышать лимит и заявленный размер. */
    const declared = Number(meta.size) || 0;
    if (gotNow > MAX_UPLOAD_BYTES || (declared > 0 && gotNow > declared)) {
      fs.rmSync(part, { force: true });
      fs.rmSync(metaPath, { force: true });
      releaseActiveUpload(id, me);
      return res.status(413).json({ error: "Превышен максимальный размер файла" });
    }
    res.json({ ok: true, got: gotNow });
  } catch (e) {
    console.error("Upload chunk error:", e);
    releaseActiveUpload(id, me);
    res.status(500).json({ error: "Ошибка загрузки фрагмента" });
  }
});

app.post("/api/upload/finish", async (req, res) => {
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
    if (!got || got !== meta.size) {
      fs.rm(part, { force: true }, () => {});
      fs.rm(metaPath, { force: true }, () => {});
      releaseActiveUpload(id, me);
      return res.status(400).json({ error: `Файл получен не полностью (${got} из ${meta.size} байт)` });
    }
    /* --- антивирусное сканирование перед сохранением --- */
    const scanResult = await scanFileForViruses(part);
    if (!scanResult.clean) {
      const quarantinePath = path.join(UPLOADS_QUARANTINE_DIR, id);
      try { fs.renameSync(part, quarantinePath); } catch { fs.rm(part, { force: true }, () => {}); }
      fs.rm(metaPath, { force: true }, () => {});
      releaseActiveUpload(id, me);
      logSecurityEvent({
        type: "malicious_file",
        userId: me,
        details: { fileName: meta.name, mime: meta.mime, threat: scanResult.threat, fileSize: got },
        dedupeMs: 3600000,
      });
      return res.status(400).json({ error: `Файл заблокирован антивирусом: ${scanResult.threat || "угроза"}` });
    }
    const target = path.join(UPLOADS_DIR, id);
    /* Потоковое сохранение: файл НЕ читаем в память целиком (иначе файлы в гигабайты
       уронили бы сервер OOM-ом). Без шифрования и S3 — простой rename с диска. */
    let ivStored = null;
    let storedInS3 = false;
    if (FILE_ENCRYPTION_ENABLED) {
      const encPath = target + ".enc-tmp";
      try {
        ivStored = await encryptFileStreaming(part, encPath);
      } catch (encErr) {
        try { fs.rmSync(encPath, { force: true }); } catch { /* noop */ }
        throw encErr;
      }
      const encSize = fs.statSync(encPath).size;
      if (S3_ENABLED && s3Client) {
        try {
          await streamUploadToS3(id, encPath, meta.mime, encSize);
          storedInS3 = true;
          fs.rmSync(encPath, { force: true });
        } catch (s3err) {
          console.warn("S3 недоступен при сохранении файла, локальный fallback:", s3err.message);
          fs.renameSync(encPath, target);
        }
      } else {
        fs.renameSync(encPath, target);
      }
      fs.rmSync(part, { force: true });
    } else if (S3_ENABLED && s3Client) {
      try {
        await streamUploadToS3(id, part, meta.mime, got);
        storedInS3 = true;
        fs.rmSync(part, { force: true });
      } catch (s3err) {
        console.warn("S3 недоступен при сохранении файла, локальный fallback:", s3err.message);
        fs.renameSync(part, target);
      }
    } else {
      fs.renameSync(part, target);
    }
    fs.rmSync(metaPath, { force: true });
    releaseActiveUpload(id, me);
    fs.writeFileSync(target + ".meta", JSON.stringify({ name: meta.name, mime: meta.mime, owner: me, encrypted: !!ivStored, iv: ivStored, s3: storedInS3, size: got }), { mode: 0o600 });
    try { fs.chmodSync(target + ".meta", 0o600); } catch { /* noop */ }
    res.json({ id, name: meta.name, mime: meta.mime, size: got });
  } catch (e) {
    console.error("Upload finish error:", e);
    /* B4: слот параллельной загрузки освобождаем и при исключении, иначе
       пользователь навсегда упирался в лимит 5 незавершённых загрузок. */
    releaseActiveUpload(id, me);
    res.status(500).json({ error: "Не удалось завершить загрузку файла" });
  }
});

/* --- очистка частичной загрузки (при ошибке/отмене) --- */
app.post("/api/upload/cleanup", (req, res) => {
  const me = auth(req);
  if (!me) return res.status(401).json({ error: "unauthorized" });
  const id = String((req.body || {}).id || "");
  if (!id || !/^[0-9a-f-]{36}$/.test(id)) return res.status(400).json({ error: "bad upload id" });
  const metaPath = path.join(UPLOADS_TMP, id + ".meta");
  const part = path.join(UPLOADS_TMP, id + ".part");
  try {
    /* Без .meta владелец неизвестен — чужой частичный файл удалять нельзя. */
    if (!fs.existsSync(metaPath)) return res.status(404).json({ error: "upload not found" });
    const meta = JSON.parse(fs.readFileSync(metaPath, "utf8"));
    if (meta.owner !== me) return res.status(403).json({ error: "forbidden" });
    fs.rm(metaPath, { force: true }, () => {});
    if (fs.existsSync(part)) {
      fs.rm(part, { force: true }, () => {});
    }
    releaseActiveUpload(id, me);
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: "internal error" });
  }
});

/* --- реальный размер вложения без скачивания (старые сообщения без extra.size) --- */
app.get("/api/file-info/:id", (req, res) => {
  try {
    const me = auth(req);
    if (!me) return res.status(401).json({ error: "unauthorized" });
    const id = String(req.params.id || "");
    if (!/^[0-9a-f-]{36}$/.test(id)) return res.status(400).json({ error: "bad file id" });
    const metaPath = path.join(UPLOADS_DIR, id + ".meta");
    if (!fs.existsSync(metaPath)) return res.status(404).json({ error: "not found" });
    let meta = {};
    try { meta = JSON.parse(fs.readFileSync(metaPath, "utf8")) || {}; } catch { /* без метаданных */ }
    let allowed = String(meta.owner || "") === me;
    if (!allowed) {
      try {
        allowed = !!db.prepare(
          `SELECT 1 FROM messages m JOIN chat_members cm ON cm.chat_id=m.chat_id
           WHERE (m.file_ref=? OR (m.extra LIKE ? AND m.sender_id=?) OR m.extra LIKE ?) AND cm.user_id=? LIMIT 1`
        ).get(id, `%"thumbFileId":"${id}"%`, String(meta.owner || ""), `%"file_ref":"${id}"%`, me);
      } catch { allowed = false; }
    }
    if (!allowed) allowed = isSharedAssetFile(id, me);
    if (!allowed) {
      try {
        const isAdm = db.prepare("SELECT 1 FROM users WHERE id=? AND is_admin=1").get(me);
        if (isAdm) allowed = !!db.prepare("SELECT 1 FROM messages WHERE file_ref=? OR extra LIKE ? OR extra LIKE ? LIMIT 1").get(id, `%"thumbFileId":"${id}"%`, `%"file_ref":"${id}"%`);
      } catch { /* noop */ }
    }
    if (!allowed) return res.status(403).json({ error: "forbidden" });
    let size = Number(meta.size) || 0;
    if (!size) {
      try {
        const st = fs.statSync(path.join(UPLOADS_DIR, id));
        size = meta.encrypted ? Math.max(0, st.size - 28) : st.size;
      } catch { size = 0; }
    }
    res.json({ size });
  } catch (e) {
    console.error("File info error:", e);
    res.status(500).json({ error: "internal error" });
  }
});

/* --- скачивание / просмотр вложения --- */
app.get("/api/file/:id", async (req, res) => {
  const id = String(req.params.id || "");
  if (!id || !/^[0-9a-f-]{36}$/.test(id)) return res.status(400).json({ error: "bad file id" });
  const metaPath = path.join(UPLOADS_DIR, id + ".meta");
  if (!fs.existsSync(metaPath)) return res.status(404).json({ error: "not found" });
  let meta = { name: "file", mime: "application/octet-stream" };
  try { meta = { ...meta, ...JSON.parse(fs.readFileSync(metaPath, "utf8")) }; } catch { /* без метаданных */ }

  /* Проверяем доступ: сначала пробуем file access token из query,
     затем — обычный JWT (для обратной совместимости). */
  let me = null;
  const fileToken = String(req.query.file_token || "");
  if (fileToken) {
    const verified = verifyFileToken(fileToken);
    if (verified && verified.fileRef === id && verified.sid) {
      /* Токен действителен только пока жива выдавшая его сессия и пользователь не забанен. */
      const sess = db.prepare("SELECT 1 FROM sessions WHERE token=? AND user_id=?").get(verified.sid, verified.userId);
      const u = sess ? db.prepare("SELECT banned_until FROM users WHERE id=?").get(verified.userId) : null;
      if (sess && !(u && Number(u.banned_until || 0) > now())) me = verified.userId;
    }
  }
  if (!me) {
    me = auth(req);
  }
  if (!me) return res.status(401).json({ error: "unauthorized" });

  /* Доступ к вложению: загрузивший его пользователь ИЛИ участник чата,
     в котором есть сообщение с этой ссылкой на файл. Иначе любой
     авторизованный пользователь мог скачать чужое вложение по UUID. */
  let allowed = String(meta.owner || "") === me;
  if (!allowed) {
    try {
      /* Миниатюра/элемент альбома (id в extra) — доступ участнику того же чата */
      allowed = !!db.prepare(
        `SELECT 1 FROM messages m JOIN chat_members cm ON cm.chat_id=m.chat_id
         WHERE (m.file_ref=? OR (m.extra LIKE ? AND m.sender_id=?) OR m.extra LIKE ?) AND cm.user_id=? LIMIT 1`
      ).get(id, `%"thumbFileId":"${id}"%`, String(meta.owner || ""), `%"file_ref":"${id}"%`, me);
    } catch { allowed = false; }
  }
  if (!allowed) allowed = isSharedAssetFile(id, me);
  if (!allowed) {
    try {
      const isAdm = db.prepare("SELECT 1 FROM users WHERE id=? AND is_admin=1").get(me);
      if (isAdm) allowed = !!db.prepare("SELECT 1 FROM messages WHERE file_ref=? OR extra LIKE ? OR extra LIKE ? LIMIT 1").get(id, `%"thumbFileId":"${id}"%`, `%"file_ref":"${id}"%`);
    } catch { /* noop */ }
  }
  if (!allowed) return res.status(403).json({ error: "forbidden" });
  /* AES-GCM проверяет тег только в final(): при потоковой расшифровке открытый
     текст ушёл бы клиенту ДО проверки подлинности. Сначала проверяем тег
     отдельным проходом (локальный файл или S3-объект), и только затем отдаём.
     Результат проверки кэшируем по (id, размер, mtime/iv) — иначе каждый
     Range-запрос при перемотке видео заново читал бы весь файл. */
  let sourceStat = null;
  if (meta.encrypted && FILE_ENCRYPTION_ENABLED && meta.iv && !(meta.s3 && S3_ENABLED && s3Client)) {
    try { sourceStat = fs.statSync(path.join(UPLOADS_DIR, id)); } catch { sourceStat = null; }
  }
  const verifiedKey = meta.encrypted && meta.iv
    ? `${id}:${sourceStat ? `${sourceStat.mtimeMs}:${sourceStat.size}` : `${meta.size || 0}:${meta.s3 ? 1 : 0}`}:${meta.iv}`
    : "";
  if (meta.encrypted && FILE_ENCRYPTION_ENABLED && meta.iv) {
    if (verifiedKey && verifiedEncryptedFiles.has(verifiedKey)) {
      /* уже проверяли целостность этого файла в текущем процессе */
    } else {
      try {
        if (meta.s3 && S3_ENABLED && s3Client) {
          const checkObj = await s3Client.send(new GetObjectCommand({ Bucket: S3_BUCKET, Key: id }));
          await pipeline(
            checkObj.Body,
            createS3DecryptStream(),
            new Writable({ write(_chunk, _enc, cb) { cb(); } })
          );
        } else {
          const encFile = path.join(UPLOADS_DIR, id);
          if (!fs.existsSync(encFile)) return res.status(404).json({ error: "not found" });
          const hdr = Buffer.alloc(28);
          const fd = fs.openSync(encFile, "r");
          try { fs.readSync(fd, hdr, 0, 28, 0); } finally { fs.closeSync(fd); }
          const checkDecipher = crypto.createDecipheriv("aes-256-gcm", FILE_ENCRYPTION_KEY, hdr.subarray(0, 12));
          checkDecipher.setAuthTag(hdr.subarray(12, 28));
          await pipeline(
            fs.createReadStream(encFile, { start: 28 }),
            checkDecipher,
            new Writable({ write(_chunk, _enc, cb) { cb(); } })
          );
        }
        if (verifiedKey) {
          if (verifiedEncryptedFiles.size > 500) {
            const first = verifiedEncryptedFiles.keys().next().value;
            if (first !== undefined) verifiedEncryptedFiles.delete(first);
          }
          verifiedEncryptedFiles.set(verifiedKey, Date.now());
        }
      } catch {
        if (!res.headersSent) return res.status(500).json({ error: "Файл повреждён или подменён" });
        return;
      }
    }
  }
  res.setHeader("Cache-Control", "private, max-age=31536000, immutable");
  /* Нативным WebView (Capacitor/Tauri) грузить файл с другого origin как <img>/<video>. */
  res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
  /* Inline-просмотр только для безопасных медиа. Всё остальное — строго attachment,
     чтобы браузер не выполнил HTML/JS в контексте сайта. */
  /* Потоковая отдача: файл не читается в память целиком (важно для гигабайтных файлов). */
  /* Файл помечен зашифрованным, но ключ шифрования недоступен (потерян/не задан):
     отдавать шифротекст как обычный файл нельзя — это ошибка конфигурации. */
  if (meta.encrypted && !FILE_ENCRYPTION_ENABLED) {
    return res.status(500).json({ error: "Файл зашифрован, но ключ шифрования недоступен" });
  }
  const encrypted = !!(meta.encrypted && FILE_ENCRYPTION_ENABLED && meta.iv);
  let sourceStream = null;
  let plainLength = typeof meta.size === "number" && meta.size >= 0 ? meta.size : null;
  /* Range-запросы (перемотка аудио/видео, iOS-требования): поддерживаем и для
     зашифрованных файлов (AES-CTR-диапазон после однократной проверки тега). */
  if (plainLength == null && !encrypted) {
    try { plainLength = fs.statSync(path.join(UPLOADS_DIR, id)).size; } catch { plainLength = null; }
  }
  if (plainLength == null && encrypted && !(meta.s3 && S3_ENABLED && s3Client)) {
    try { plainLength = Math.max(0, fs.statSync(path.join(UPLOADS_DIR, id)).size - 28); } catch { plainLength = null; }
  }
  let rangeStart = 0;
  let rangeEnd = -1;
  let rangeApplied = false;
  let rangeInvalid = false;
  if (plainLength != null && plainLength > 0) {
    const rm = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range || "").trim());
    if (rm) {
      if (rm[1] === "" && rm[2] !== "") {
        const suffix = Number(rm[2]);
        if (suffix > 0) { rangeStart = Math.max(0, plainLength - suffix); rangeEnd = plainLength - 1; rangeApplied = true; }
      } else if (rm[1] !== "") {
        rangeStart = Number(rm[1]);
        rangeEnd = rm[2] ? Math.min(Number(rm[2]), plainLength - 1) : plainLength - 1;
        if (rangeStart < plainLength && rangeStart <= rangeEnd) rangeApplied = true;
        else rangeInvalid = true;
      }
    }
  }
  if (rangeInvalid) {
    res.setHeader("Content-Range", `bytes */${plainLength}`);
    return res.status(416).end();
  }
  if (meta.s3 && S3_ENABLED && s3Client) {
    try {
      if (encrypted && rangeApplied && meta.iv) {
        const blockStart = Math.floor(rangeStart / 16) * 16;
        const response = await s3Client.send(new GetObjectCommand({
          Bucket: S3_BUCKET, Key: id,
          Range: `bytes=${28 + blockStart}-${28 + rangeEnd}`,
        }));
        let bodyStream = response.Body;
        if (!bodyStream) throw new Error("empty s3 body");
        sourceStream = createS3EncryptedRangeStream(bodyStream, meta.iv, rangeStart, rangeEnd);
      } else {
        const response = await s3Client.send(new GetObjectCommand({ Bucket: S3_BUCKET, Key: id, ...(rangeApplied ? { Range: `bytes=${rangeStart}-${rangeEnd}` } : {}) }));
        sourceStream = response.Body;
        if (encrypted) sourceStream = sourceStream.pipe(createS3DecryptStream());
      }
    } catch (e) {
      console.error("S3 download error:", e);
      return res.status(502).json({ error: "Не удалось прочитать файл из хранилища" });
    }
  } else {
    const file = path.join(UPLOADS_DIR, id);
    if (!fs.existsSync(file)) return res.status(404).json({ error: "not found" });
    const st = fs.statSync(file);
    if (encrypted) {
      if (plainLength == null) plainLength = Math.max(0, st.size - 28);
      if (rangeApplied) {
        sourceStream = createEncryptedRangeStream(file, meta.iv, rangeStart, rangeEnd);
      } else {
        const hdr = Buffer.alloc(28);
        const fd = fs.openSync(file, "r");
        try { fs.readSync(fd, hdr, 0, 28, 0); } finally { fs.closeSync(fd); }
        const decipher = crypto.createDecipheriv("aes-256-gcm", FILE_ENCRYPTION_KEY, hdr.subarray(0, 12));
        decipher.setAuthTag(hdr.subarray(12, 28));
        sourceStream = fs.createReadStream(file, { start: 28 }).pipe(decipher);
      }
    } else {
      sourceStream = rangeApplied
        ? fs.createReadStream(file, { start: rangeStart, end: rangeEnd })
        : fs.createReadStream(file);
      if (plainLength == null) plainLength = st.size;
    }
  }
  /* Sandbox на раздаче файлов: даже при прямом открытии вложения в браузере
     скрипты не выполнятся в origin приложения. */
  res.setHeader("Content-Security-Policy", "sandbox");
  if (req.query.inline && isSafeMedia(meta.mime)) {
    res.setHeader("Content-Disposition", `inline; filename*=UTF-8''${encodeURIComponent(meta.name)}`);
  } else {
    res.setHeader("Content-Disposition", `attachment; filename*=UTF-8''${encodeURIComponent(meta.name)}`);
  }
  res.setHeader("Content-Type", /^[a-z0-9.+-]+\/[a-z0-9.+-]+(?:;[a-z0-9=.+-]+)*$/i.test(String(meta.mime || "")) ? String(meta.mime) : "application/octet-stream");
  if (plainLength != null) res.setHeader("Accept-Ranges", "bytes");
  if (rangeApplied && plainLength != null) {
    res.status(206);
    res.setHeader("Content-Range", `bytes ${rangeStart}-${rangeEnd}/${plainLength}`);
    res.setHeader("Content-Length", String(rangeEnd - rangeStart + 1));
  } else if (plainLength != null) {
    res.setHeader("Content-Length", String(plainLength));
  }
  try {
    await pipeline(sourceStream, res);
  } catch (e) {
    /* Обрыв соединения клиентом посреди скачивания — норма; ошибка расшифровки
       после отправки заголовков уже не исправима, просто завершаем. */
    if (!res.headersSent) return res.status(500).json({ error: "Не удалось прочитать файл" });
  }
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
  
  /* Скалярный подзапрос без строки возвращает null (не undefined) — проверяем != null. */
  const isMember = ch.role != null;
  const isPublic = ch.privacy === "public";
  
  /* последние посты для превью (текст/подписи) — только для публичных каналов или участников */
  let posts = [];
  if (isPublic || isMember) {
    posts = db.prepare(
      "SELECT id, kind, text, created_at FROM messages WHERE chat_id=? AND (scheduled_ts IS NULL OR scheduled_ts<=?) AND (thread_post_id IS NULL OR thread_post_id='') AND (kind='text' OR kind='image') ORDER BY created_at DESC LIMIT 3"
    ).all(ch.id, now()).reverse();
  }
  res.json({
    channel: {
      id: ch.id, title: ch.title, description: ch.description ?? "", avatar: ch.avatar ?? null,
      privacy: ch.privacy ?? "public", type: ch.type ?? "channel", members: ch.members, joined: isMember ? 1 : 0, posts,
    },
  });
});

app.get("/api/channels/public", (req, res) => {
  const me = auth(req);
  if (!me) return res.status(401).json({ error: "unauthorized" });
  const q = String(req.query.q || "").trim().toLowerCase();
  let rows = db.prepare(
    `SELECT c.id, c.title, c.description, c.avatar, c.invite_link,
            (SELECT COUNT(*) FROM chat_members m WHERE m.chat_id=c.id) AS members,
            (SELECT 1 FROM chat_members m2 WHERE m2.chat_id=c.id AND m2.user_id=?) AS joined
     FROM chats c WHERE c.type='channel' AND c.privacy='public' ORDER BY c.created_at DESC LIMIT 500`
  ).all(me);
  /* SQLite LOWER()/LIKE не сворачивают кириллицу — фильтр в JS. */
  if (q) rows = rows.filter((r) => [r.title, r.description, r.invite_link].some((v) => String(v || "").toLowerCase().includes(q))).slice(0, 100);
  res.json({ channels: rows });
});

app.get("/api/groups/public", (req, res) => {
  const me = auth(req);
  if (!me) return res.status(401).json({ error: "unauthorized" });
  const q = String(req.query.q || "").trim().toLowerCase();
  let rows = db.prepare(
    `SELECT c.id, c.title, c.description, c.avatar, c.invite_link,
            (SELECT COUNT(*) FROM chat_members m WHERE m.chat_id=c.id) AS members,
            (SELECT 1 FROM chat_members m2 WHERE m2.chat_id=c.id AND m2.user_id=?) AS joined
     FROM chats c WHERE c.type='group' AND c.privacy='public' ORDER BY c.created_at DESC LIMIT 500`
  ).all(me);
  if (q) rows = rows.filter((r) => [r.title, r.description, r.invite_link].some((v) => String(v || "").toLowerCase().includes(q))).slice(0, 100);
  res.json({ groups: rows });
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
    if (isChatBanned(ch.id, me)) return res.status(403).json({ error: "Вы заблокированы в этом чате" });
    const flag = db.prepare("SELECT frozen FROM chat_flags WHERE chat_id=?").get(ch.id);
    if (flag && flag.frozen === 1) return res.status(423).json({ error: "Чат заморожен администратором" });
    const cnt = Number(db.prepare("SELECT COUNT(*) n FROM chat_members WHERE chat_id=?").get(ch.id)?.n || 0);
    if (cnt >= 500) return res.status(413).json({ error: "Чат заполнен" });
    db.prepare("INSERT OR IGNORE INTO chat_members(chat_id,user_id,role,joined_at) VALUES(?,?,?,?)").run(ch.id, me, "member", now());
    const joinOp = { kind: "member.add", row: { chat_id: ch.id, user_id: me, role: "member", joined_at: now() } };
    broadcastAudience(audienceFor(joinOp), { t: "db", src: null, op: joinOp, info: null });
  }
  /* Resync нужен только вступившему (раньше — ВСЕМ онлайн: полный снапшот у каждого) */
  sendToUsers([me], { t: "resync", src: null });
  res.json({ chatId: ch.id, title: ch.title });
});

/* --- поиск и статистика --- */
/* Профили вне моих чатов не попадают в снапшот, поэтому поиск людей идёт
   через сервер. Скрытое время входа не отдаём и здесь. */
app.get("/api/users/search", (req, res) => {
  const me = auth(req);
  if (!me) return res.status(401).json({ error: "unauthorized" });
  const needle = String(req.query.q || "").trim().toLowerCase();
  const hiddenSeen = new Set(hiddenLastSeenSet());
  /* Точное last_seen, как и в снапшоте, видят только ЛС-собеседники и взаимные друзья. */
  const allowedSeen = new Set([String(me)]);
  try {
    for (const id of [...directPartnersOf(me), ...mutualFriendIds(me)]) {
      if (id && id !== me && !isBlockedBetween(me, id)) allowedSeen.add(String(id));
    }
  } catch { /* noop */ }
  try {
    for (const r of db.prepare("SELECT blocked_user_id AS id FROM blocked_users WHERE user_id=? UNION SELECT user_id AS id FROM blocked_users WHERE blocked_user_id=?").all(me, me)) hiddenSeen.add(String(r.id));
  } catch { /* optional table */ }
  /* Фильтр в JS: SQLite LOWER()/LIKE не сворачивают кириллицу. */
  const allUsers = db.prepare(`SELECT * FROM users WHERE id<>? ORDER BY name`).all(me);
  /* Поиск контактов также по привязанному номеру телефона (точное совпадение
     цифр, без утечки самого номера в ответе — проекция publicUser его не отдаёт). */
  const digits = needle.replace(/\D/g, "");
  const tail = (v) => {
    const d = String(v || "").replace(/\D/g, "");
    if (!d) return "";
    return d.length >= 10 ? d.slice(-10) : d;
  };
  const phoneHit = (u) => {
    if (digits.length < 10 || !u.phone) return false;
    /* Сравниваем канонические E.164: +86/ +1 / +7 с одинаковыми последними
       10 цифрами — разные номера; 8XXXXXXXXXX и +7XXXXXXXXXX — один. */
    if (!/^[+()\d\s.-]+$/.test(needle)) return false;
    const q = normalizePhone(needle);
    const p = normalizePhone(u.phone);
    return !!q && !!p && q === p;
  };
  const aliasMap = buildContactAliases(me);
  const matched = needle
    ? allUsers.filter((u) => String(u.name || "").toLowerCase().includes(needle) || String(u.username || "").toLowerCase().includes(needle) || phoneHit(u) || (aliasMap.get(String(u.id))?.name || "").toLowerCase().includes(needle))
    : allUsers;
  res.json(matched.slice(0, 30).map((u) => {
    const row = publicUser(u, hiddenSeen);
    if (!allowedSeen.has(String(u.id))) row.last_seen = 0;
    return { ...row, contact_name: aliasMap.get(String(u.id))?.name || null };
  }));
});

/* Пользователи из телефонной книги текущего пользователя: контакты, чьи номера
   привязаны к аккаунтам MAXandra. Возвращаем публичные профили (без чужих
   номеров/почты) с контактным именем — для списка «из контактов» и кнопок
   «В друзья» / «Написать» без добавления в друзья. */
app.get("/api/contacts/suggestions", (req, res) => {
  const me = auth(req);
  if (!me) return res.status(401).json({ error: "unauthorized" });
  try {
    const phones = db.prepare("SELECT phone, name, updated_at FROM phone_contacts WHERE owner_id=?").all(me);
    const byPhone = new Map();
    for (const r of phones) {
      const key = normalizePhoneKey(r.phone);
      const nm = String(r.name || "").trim();
      if (key && nm) byPhone.set(key, nm);
    }
    if (!byPhone.size) return res.json({ users: [] });
    const hiddenSeen = new Set(hiddenLastSeenSet());
    const blocked = new Set();
    for (const r of db.prepare("SELECT blocked_user_id AS id FROM blocked_users WHERE user_id=? UNION SELECT user_id AS id FROM blocked_users WHERE blocked_user_id=?").all(me, me)) {
      blocked.add(String(r.id));
    }
    const out = [];
    for (const u of db.prepare("SELECT * FROM users WHERE id<>? AND phone IS NOT NULL AND phone<>''").all(me)) {
      const id = String(u.id);
      if (blocked.has(id)) continue;
      const key = normalizePhoneKey(u.phone);
      const cname = key ? byPhone.get(key) : null;
      if (!cname) continue;
      const row = publicUser(u, hiddenSeen);
      row.last_seen = 0;
      out.push({ ...row, contact_name: cname });
    }
    out.sort((a, b) => String(a.contact_name).localeCompare(String(b.contact_name), "ru"));
    res.json({ users: out.slice(0, 500) });
  } catch (e) {
    console.error("contact suggestions error:", e.message);
    res.json({ users: [] });
  }
});

app.get("/api/stats", requireAdmin, (req, res) => {
  const n = (t) => db.prepare(`SELECT COUNT(*) n FROM ${t}`).get().n;
  res.json({ users: n("users"), chats: n("chats"), messages: n("messages") });
});

/* ================= ADMIN API ================= */
// Admin stats: DAU/MAU/retention + totals
app.get("/api/admin/stats", requireAdmin, (req, res) => {
  try {
    // Последние 30 дней статистики
    const dailyStats = db.prepare(`
      SELECT date, dau, mau, new_users, messages_sent, active_chats, sessions, retention_d1, retention_d7
      FROM daily_stats ORDER BY date DESC LIMIT 30
    `).all();

    // Итоговые суммы
    const totals = db.prepare(`
      SELECT 
        (SELECT COUNT(*) FROM users) as total_users,
        (SELECT COUNT(*) FROM chats) as total_chats,
        (SELECT COUNT(*) FROM messages) as total_messages,
        (SELECT COUNT(*) FROM users WHERE is_admin=1) as total_admins,
        (SELECT COUNT(*) FROM users WHERE banned_until > ?) as banned_users,
        (SELECT COALESCE(SUM(dau),0) FROM daily_stats) / NULLIF((SELECT COUNT(*) FROM daily_stats),0) as avg_dau,
        (SELECT COALESCE(SUM(messages_sent),0) FROM daily_stats) / NULLIF((SELECT COUNT(*) FROM daily_stats),0) as avg_messages_per_day
    `).get(now());

    // Последние 7 дней retention
    const last7 = db.prepare(`
      SELECT date, retention_d1, retention_d7 FROM daily_stats ORDER BY date DESC LIMIT 7
    `).all();

    res.json({ daily: dailyStats, totals, retention: last7 });
  } catch (e) {
    console.error("Admin stats error:", e);
    res.status(500).json({ error: "internal error" });
  }
});

// Admin users list with pagination and filters
app.get("/api/admin/users", requireAdmin, (req, res) => {
  try {
    const page = Math.max(1, parseInt(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit) || 20));
    const offset = (page - 1) * limit;
    const search = req.query.search ? `%${req.query.search.toLowerCase()}%` : null;
    const isAdmin = req.query.is_admin !== undefined ? parseInt(req.query.is_admin) : null;
    const banned = req.query.banned !== undefined ? parseInt(req.query.banned) : null;

    let where = "WHERE 1=1";
    const params = [];
    /* Поиск по имени — в JS: SQLite LOWER()/LIKE не сворачивают кириллицу.
       SQL-фильтр по имени опускаем, фильтруем выборку в памяти до пагинации. */
    const needle = search ? String(req.query.search).trim().toLowerCase() : "";
    if (isAdmin !== null) {
      where += " AND is_admin = ?";
      params.push(isAdmin);
    }
    if (banned !== null) {
      where += banned === 1 ? " AND banned_until > ?" : " AND (banned_until IS NULL OR banned_until <= ?)";
      params.push(now());
    }

    const cols = `id, name, username, avatar, status, created_at, last_seen, is_admin, banned_until, email, email_verified, locked_until, failed_logins, terms_accepted, privacy_accepted`;
    let total;
    let users;
    if (needle) {
      const filtered = db.prepare(`SELECT ${cols} FROM users ${where}`).all(...params)
        .filter((u) => String(u.name || "").toLowerCase().includes(needle) || String(u.username || "").toLowerCase().includes(needle) || String(u.id || "").toLowerCase().includes(needle));
      total = filtered.length;
      users = filtered.slice(offset, offset + limit).map(adminUserPayload);
    } else {
      total = db.prepare(`SELECT COUNT(*) as cnt FROM users ${where}`).get(...params).cnt;
      users = db.prepare(`
        SELECT ${cols}
        FROM users ${where} ORDER BY created_at DESC LIMIT ? OFFSET ?
      `).all(...params, limit, offset).map(adminUserPayload);
    }

    res.json({ users, total, page, limit, pages: Math.ceil(total / limit) });
  } catch (e) {
    console.error("Admin users error:", e);
    res.status(500).json({ error: "internal error" });
  }
});

// Ban/unban user
app.post("/api/admin/users/:id/ban", requireAdmin, (req, res) => {
  try {
    const targetId = req.params.id;
    const adminId = req.adminId;
    if (targetId === adminId) return res.status(400).json({ error: "cannot ban yourself" });
    
    const user = db.prepare("SELECT id, banned_until FROM users WHERE id=?").get(targetId);
    if (!user) return res.status(404).json({ error: "user not found" });
    
    const isBanned = user.banned_until && user.banned_until > now();
    const newBannedUntil = isBanned ? 0 : now() + 365 * 24 * 60 * 60 * 1000; // 1 year
    
    db.prepare("UPDATE users SET banned_until=? WHERE id=?").run(newBannedUntil, targetId);
    
    // Если бан — также отзываем все сессии
    if (newBannedUntil > 0) {
      db.prepare("DELETE FROM sessions WHERE user_id=?").run(targetId);
      db.prepare("DELETE FROM ws_tokens WHERE user_id=?").run(targetId);
      try { db.prepare("DELETE FROM push_subscriptions WHERE user_id=?").run(targetId); } catch { /* noop */ }
      try { db.prepare("DELETE FROM auto_login_tokens WHERE user_id=?").run(targetId); } catch { /* noop */ }
      disconnectUser(targetId, "account_banned");
    }
    
    // Аудит
    logAdminAction(adminId, isBanned ? 'unban_user' : 'ban_user', 'user', targetId, { 
      banned: newBannedUntil > 0,
      banned_until: newBannedUntil 
    }, req);
    
    res.json({ success: true, banned: newBannedUntil > 0, banned_until: newBannedUntil });
  } catch (e) {
    console.error("Admin ban error:", e);
    res.status(500).json({ error: "internal error" });
  }
});

// Grant/revoke admin
app.post("/api/admin/users/:id/admin", requireAdmin, (req, res) => {
  try {
    const targetId = req.params.id;
    const adminId = req.adminId;
    if (targetId === adminId) return res.status(400).json({ error: "cannot change your own admin status" });
    
    const user = db.prepare("SELECT id, is_admin FROM users WHERE id=?").get(targetId);
    if (!user) return res.status(404).json({ error: "user not found" });
    
    const newIsAdmin = user.is_admin === 1 ? 0 : 1;
    db.prepare("UPDATE users SET is_admin=? WHERE id=?").run(newIsAdmin, targetId);
    
    // Аудит
    logAdminAction(adminId, newIsAdmin === 1 ? 'make_admin' : 'remove_admin', 'user', targetId, { 
      is_admin: newIsAdmin 
    }, req);
    
    res.json({ success: true, is_admin: newIsAdmin });
  } catch (e) {
    console.error("Admin role error:", e);
    res.status(500).json({ error: "internal error" });
  }
});

// Broadcast message to all users
app.post("/api/admin/broadcast", requireAdmin, (req, res) => {
  try {
    const { text } = req.body;
    if (!text || !text.trim()) return res.status(400).json({ error: "message text required" });
    if (text.length > 4000) return res.status(400).json({ error: "message too long" });
    
    const adminId = req.adminId;
    const nowTs = now();
    
    // Получаем всех пользователей (кроме админа)
    const users = db.prepare("SELECT id FROM users WHERE id <> ? AND (banned_until IS NULL OR banned_until <= ?)").all(adminId, nowTs);
    
    let sent = 0;
    for (const u of users) {
      // Создаём/находим личный чат с админом
      let chat = db.prepare(`
        SELECT c.id FROM chats c
        JOIN chat_members m1 ON m1.chat_id = c.id AND m1.user_id = ?
        JOIN chat_members m2 ON m2.chat_id = c.id AND m2.user_id = ?
        WHERE c.type = 'direct' LIMIT 1
      `).get(adminId, u.id);
      
      if (!chat) {
        const chatId = crypto.randomUUID();
        db.prepare("INSERT INTO chats(id, type, created_at, created_by) VALUES(?,?,?,?)").run(chatId, "direct", nowTs, adminId);
        db.prepare("INSERT INTO chat_members(chat_id, user_id, role, joined_at) VALUES(?,?,?,?)").run(chatId, adminId, "member", nowTs);
        db.prepare("INSERT INTO chat_members(chat_id, user_id, role, joined_at) VALUES(?,?,?,?)").run(chatId, u.id, "member", nowTs);
        chat = { id: chatId };
      }
      
      const msgId = crypto.randomUUID();
      const bcastOp = { kind: "msg.upsert", row: { id: msgId, chat_id: chat.id, sender_id: adminId, kind: "text", text: text.trim(), created_at: nowTs } };
      applyOp(bcastOp);
      const bcastAudience = audienceFor(bcastOp);
      broadcastAudience(bcastAudience, { t: "db", src: null, op: bcastOp, info: null });
      dispatchNewMessageNotifications(bcastOp.row);
      sent++;
    }
    
    // Аудит
    logAdminAction(adminId, 'broadcast', 'system', null, { 
      text_length: text.length,
      recipients: sent 
    }, req);
    
    res.json({ success: true, sent });
  } catch (e) {
    console.error("Admin broadcast error:", e);
    res.status(500).json({ error: "internal error" });
  }
});

// Support chats list
/* Обращение в поддержку: создаёт (или находит) прямой чат пользователя с
   администратором. Делается на сервере, потому что локально созданный чат в
   облачном режиме не синхронизировался и «Поддержка» ничего не открывала. */
/* Единый канал поддержки: реальный личный чат пользователя с администратором.
   Админ-панель («Поддержка») читает именно такие чаты, поэтому отдельная мёртвая
   таблица support_messages больше не используется — сообщения пользователя
   реально доходят до админа и видны в истории SupportChat. */
function findSupportAdminId() {
  const a = db.prepare("SELECT id FROM users WHERE is_admin=1 ORDER BY created_at LIMIT 1").get();
  return a ? a.id : null;
}
function findSupportChatId(me, adminId) {
  return db.prepare(
    `SELECT c.id FROM chats c
      JOIN chat_members m1 ON m1.chat_id=c.id AND m1.user_id=?
      JOIN chat_members m2 ON m2.chat_id=c.id AND m2.user_id=?
     WHERE c.type='direct' LIMIT 1`
  ).get(me, adminId)?.id || null;
}
function ensureSupportChatId(me) {
  const adminId = findSupportAdminId();
  if (!adminId) return { error: "no admin", status: 404 };
  if (adminId === me) return { error: "self", status: 400 };
  const existing = findSupportChatId(me, adminId);
  if (existing) return { chatId: existing, adminId };
  const id = crypto.randomUUID();
  const ts = now();
  db.prepare("INSERT INTO chats(id,type,created_at,created_by) VALUES(?,?,?,?)").run(id, "direct", ts, me);
  db.prepare("INSERT INTO chat_members(chat_id,user_id,role,joined_at) VALUES(?,?,?,?)").run(id, me, "member", ts);
  db.prepare("INSERT INTO chat_members(chat_id,user_id,role,joined_at) VALUES(?,?,?,?)").run(id, adminId, "member", ts);
  return { chatId: id, adminId, created: true };
}

app.post("/api/support/start", (req, res) => {
  const me = auth(req);
  if (!me) return res.status(401).json({ error: "unauthorized" });
  try {
    const r = ensureSupportChatId(me);
    if (r.error) return res.status(r.status).json({ error: r.error });
    /* Тикет поддержки — только для обращений через поддержку: админ-список
       фильтруется по support_tickets и не показывает обычные личные чаты админов. */
    try { ensureSupportTicket(r.chatId); } catch { /* не критично */ }
    if (r.created) {
      /* Точечный ресайз только участникам нового диалога (раньше — всем сокетам). */
      sendToUsers([me, r.adminId], { t: "resync", src: null });
    }
    res.json({ chatId: r.chatId });
  } catch (e) {
    console.error("support/start error:", e);
    res.status(500).json({ error: "internal error" });
  }
});

/* Отправить сообщение в поддержку — реальное сообщение в чат с администратором. */
app.post("/api/support/message", (req, res) => {
  const me = auth(req);
  if (!me) return res.status(401).json({ error: "unauthorized" });
  try {
    const { message } = req.body || {};
    const text = String(message ?? "").trim();
    if (!text) return res.status(400).json({ error: "empty message" });
    if (text.length > 4000) return res.status(413).json({ error: "message too long" });
    const r = ensureSupportChatId(me);
    if (r.error) return res.status(r.status).json({ error: r.error });
    try { ensureSupportTicket(r.chatId); } catch { /* не критично */ }
    /* Замороженный админом чат поддержки не принимает сообщения. */
    const frozen = db.prepare("SELECT frozen FROM chat_flags WHERE chat_id=?").get(r.chatId);
    if (frozen && frozen.frozen === 1) return res.status(423).json({ error: "Чат заморожен администратором: отправка сообщений запрещена" });
    const id = crypto.randomUUID();
    const ts = now();
    const op = { kind: "msg.upsert", row: { id, chat_id: r.chatId, sender_id: me, kind: "text", text, created_at: ts } };
    applyOp(op);
    db.prepare(`UPDATE support_tickets SET
      status = CASE WHEN status IN ('resolved','closed') THEN 'new' ELSE status END,
      updated_at=?, last_message_at=? WHERE chat_id=?`).run(ts, ts, r.chatId);
    broadcastAudience(audienceFor(op), { t: "db", src: null, op, info: null });
    dispatchNewMessageNotifications(op.row);
    res.json({ id, created_at: ts });
  } catch (e) {
    console.error("support/message error:", e);
    res.status(500).json({ error: "internal error" });
  }
});

/* Получить историю сообщений поддержки пользователя (из реального чата с админом). */
app.get("/api/support/messages", (req, res) => {
  const me = auth(req);
  if (!me) return res.status(401).json({ error: "unauthorized" });
  try {
    const adminId = findSupportAdminId();
    const chatId = adminId && adminId !== me ? findSupportChatId(me, adminId) : null;
    const isTicket = !!(chatId && db.prepare("SELECT 1 FROM support_tickets WHERE chat_id=?").get(chatId));
    const t = now();
    const messages = isTicket
      ? db.prepare(
          `SELECT id, message, created_at, sender_id FROM (
             SELECT m.id, m.text AS message, m.created_at, m.sender_id, m.rowid AS rid
             FROM messages m
             WHERE m.chat_id=?
               AND (m.sender_id=? OR m.scheduled_ts IS NULL OR m.scheduled_ts<=?)
               AND NOT EXISTS (SELECT 1 FROM message_hides mh WHERE mh.message_id=m.id AND mh.user_id=?)
             ORDER BY m.created_at DESC, m.rowid DESC LIMIT 300
           ) ORDER BY created_at ASC, rid ASC`
        ).all(chatId, me, t, me)
      : [];
    res.json({ messages });
  } catch (e) {
    console.error("support/messages error:", e);
    res.status(500).json({ error: "internal error" });
  }
});

/* ================= ADMIN HELPERS: SETTINGS, SECURITY, REPORTS ================= */
function getAdminSettings() {
  try {
    const raw = {};
    for (const row of db.prepare("SELECT key, value FROM admin_settings").all()) {
      try { raw[row.key] = JSON.parse(row.value); } catch { raw[row.key] = row.value; }
    }
    return adminCore.sanitizeSettings(raw);
  } catch {
    return adminCore.sanitizeSettings({});
  }
}

function saveAdminSettings(patch) {
  const clean = adminCore.sanitizeSettings({ ...getAdminSettings(), ...(patch || {}) });
  const stmt = db.prepare("INSERT INTO admin_settings(key, value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value");
  for (const [key, value] of Object.entries(clean)) stmt.run(key, JSON.stringify(value));
  return clean;
}

/** Записывает инцидент безопасности с защитой от дублей. */
function logSecurityEvent({ type, userId = null, chatId = null, messageId = null, details = null, dedupeMs = 10 * 60000 }) {
  try {
    const since = now() - dedupeMs;
    const existing = db.prepare(`
      SELECT id FROM security_events
      WHERE type=? AND COALESCE(user_id,'')=COALESCE(?,'') AND COALESCE(chat_id,'')=COALESCE(?,'')
        AND COALESCE(message_id,'')=COALESCE(?,'') AND created_at > ? LIMIT 1
    `).get(type, userId, chatId, messageId, since);
    if (existing) return { id: existing.id, created: false };
    const id = crypto.randomUUID();
    db.prepare(`INSERT INTO security_events(id, type, severity, user_id, chat_id, message_id, details, status, created_at)
      VALUES(?,?,?,?,?,?,?, 'open', ?)`).run(
      id, type, adminCore.classifySeverity(type), userId, chatId, messageId,
      typeof details === "string" ? details : JSON.stringify(details || {}), now()
    );
    return { id, created: true };
  } catch (e) {
    console.error("logSecurityEvent error:", e.message);
    return { id: null, created: false };
  }
}

/** Каскадно удаляет чат вместе с сообщениями, участниками и метаданными.
 *  Возвращает СНИМОК участников (до удаления) — для broadcast аудитории:
 *  после удаления chat_members уже пуст. */
function deleteChatCascade(chatId) {
  const members = db.prepare("SELECT user_id FROM chat_members WHERE chat_id=?").all(chatId).map((r) => r.user_id);
  const msgs = db.prepare("SELECT file_ref, extra FROM messages WHERE chat_id=?").all(chatId);
  const refs = [...new Set(msgs.map((r) => r.file_ref).filter(Boolean))];
  const thumbs = msgs.map((r) => String(parseExtraSafe(r.extra).thumbFileId || "")).filter((x) => /^[0-9a-f-]{36}$/.test(x));
  db.prepare("DELETE FROM reactions WHERE message_id IN (SELECT id FROM messages WHERE chat_id=?)").run(chatId);
  db.prepare("DELETE FROM message_reads WHERE message_id IN (SELECT id FROM messages WHERE chat_id=?)").run(chatId);
  db.prepare("DELETE FROM message_deliveries WHERE message_id IN (SELECT id FROM messages WHERE chat_id=?)").run(chatId);
  db.prepare("DELETE FROM poll_votes WHERE message_id IN (SELECT id FROM messages WHERE chat_id=?)").run(chatId);
  try { db.prepare("DELETE FROM message_hides WHERE message_id IN (SELECT id FROM messages WHERE chat_id=?)").run(chatId); } catch { /* optional table */ }
  try {
    db.prepare("DELETE FROM story_views WHERE story_id IN (SELECT id FROM stories WHERE chat_id=?)").run(chatId);
    db.prepare("DELETE FROM story_likes WHERE story_id IN (SELECT id FROM stories WHERE chat_id=?)").run(chatId);
    db.prepare("DELETE FROM stories WHERE chat_id=?").run(chatId);
  } catch { /* optional table */ }
  try { removeUserFromChatLives(chatId, "*"); } catch { /* noop */ }
  try { db.prepare("DELETE FROM live_comments WHERE live_id IN (SELECT id FROM chat_lives WHERE chat_id=?)").run(chatId); } catch { /* optional table */ }
  db.prepare(`UPDATE spam_reports SET status='resolved', resolved_at=?, resolution='chat_deleted'
    WHERE status='open' AND (chat_id=? OR (target_type='chat' AND target_id=?))`).run(now(), chatId, chatId);
  for (const t of ["messages", "chat_members", "pinned_messages", "drafts", "archived_chats", "muted_chats", "pinned_chats", "deleted_chats", "chat_flags", "support_tickets", "chat_folder_chats", "chat_mutes", "chat_bans", "chat_lives"]) {
    try { db.prepare(`DELETE FROM ${t} WHERE chat_id=?`).run(chatId); } catch { /* optional table */ }
  }
  db.prepare("DELETE FROM chats WHERE id=?").run(chatId);
  /* deleteFileRef сам проверяет, используется ли файл ещё где-то (другой чат/альбом/аватар). */
  for (const ref of refs) deleteFileRef(ref);
  for (const thumbId of thumbs) deleteFileRef(thumbId);
  for (const m of msgs) {
    const assets = collectExtraAssetRefs(m.extra);
    for (const ref of [...assets.refs, ...assets.thumbs]) deleteFileRef(ref);
  }
  return members;
}

/** Снимает пользователя со всех чатов при удалении аккаунта. В группах/каналах,
 *  где он владелец, передаёт владение старшему оставшемуся участнику, а пустой чат удаляет. */
function detachUserFromChats(userId) {
  const chats = db.prepare(
    "SELECT m.chat_id, m.role, c.type FROM chat_members m JOIN chats c ON c.id=m.chat_id WHERE m.user_id=?"
  ).all(userId);
  for (const c of chats) {
    if (c.type === "direct") { deleteChatCascade(c.chat_id); continue; }
    if (c.role === "owner") {
      const next = db.prepare(`SELECT user_id FROM chat_members WHERE chat_id=? AND user_id<>?
        ORDER BY CASE role WHEN 'admin' THEN 0 WHEN 'moderator' THEN 1 ELSE 2 END, joined_at ASC LIMIT 1`).get(c.chat_id, userId);
      if (!next) { deleteChatCascade(c.chat_id); continue; }
      db.prepare("UPDATE chat_members SET role='owner' WHERE chat_id=? AND user_id=?").run(c.chat_id, next.user_id);
    }
    db.prepare("DELETE FROM chat_members WHERE chat_id=? AND user_id=?").run(c.chat_id, userId);
  }
}

function deleteMessageCascade(messageId) {
  /* Всё нужное для аудитории/файлов читаем ДО удаления строки. */
  const msg = db.prepare("SELECT chat_id FROM messages WHERE id=?").get(messageId);
  if (!msg) return;
  const audience = chatMembersOf(msg.chat_id);
  const ids = [messageId, ...db.prepare("SELECT id FROM messages WHERE thread_post_id=?").all(messageId).map((r) => String(r.id))];
  for (const mid of ids) {
    const row = db.prepare("SELECT file_ref, extra FROM messages WHERE id=?").get(mid);
    for (const t of ["reactions", "message_reads", "message_deliveries", "poll_votes", "message_hides"]) {
      db.prepare(`DELETE FROM ${t} WHERE message_id=?`).run(mid);
    }
    db.prepare("DELETE FROM pinned_messages WHERE message_id=?").run(mid);
    db.prepare("DELETE FROM messages WHERE id=?").run(mid);
    if (row && row.file_ref) deleteFileRef(row.file_ref);
    /* Миниатюра фото и файлы альбома (extra) — отдельные файлы на диске/S3. */
    try {
      const assets = collectExtraAssetRefs(row && row.extra);
      for (const assetRef of [...assets.refs, ...assets.thumbs]) deleteFileRef(assetRef);
    } catch { /* не критично */ }
  }
  db.prepare(`UPDATE spam_reports SET status='resolved', resolved_at=?, resolution='message_deleted'
    WHERE status='open' AND (message_id=? OR (target_type='message' AND target_id=?))`).run(now(), messageId, messageId);
  broadcastAudience(audience, { t: "db", src: null, op: { kind: "msg.delete", id: messageId }, info: null });
}

/** Чат поддержки: тикет поддержки в личном диалоге с администратором. */
function isSupportChat(chatId) {
  return !!db.prepare(`
    SELECT 1 FROM chats c
    JOIN support_tickets t ON t.chat_id=c.id
    WHERE c.id=? AND c.type='direct'
  `).get(chatId);
}

/** Удаляет вложение с диска/S3 и из таблицы files, если на него больше нет ссылок. */
/** Полная очистка данных удаляемого пользователя: сообщения, файлы, индексы и связи. */
function purgeUserAccountData(userId) {
  const msgs = db.prepare("SELECT id, file_ref, extra FROM messages WHERE sender_id=?").all(userId);
  /* Комментарии под постами удаляемого пользователя тоже удаляем (каскад). */
  const postIds = msgs.map((m) => String(m.id)).filter(Boolean);
  const childMsgs = [];
  for (let i = 0; i < postIds.length; i += 400) {
    const chunk = postIds.slice(i, i + 400);
    try {
      childMsgs.push(...db.prepare(`SELECT id, file_ref, extra FROM messages WHERE thread_post_id IN (${chunk.map(() => "?").join(",")})`).all(...chunk));
    } catch { /* noop */ }
  }
  const allMsgs = [...msgs, ...childMsgs];
  const musicRefs = (() => { try { return db.prepare("SELECT file_ref FROM user_music WHERE user_id=?").all(userId).map((r) => r.file_ref).filter(Boolean); } catch { return []; } })();
  /* Все загруженные этим пользователем файлы (включая так и не прикреплённые). */
  const ownedRefs = (() => {
    try {
      return fs.readdirSync(UPLOADS_DIR).filter((f) => f.endsWith(".meta")).map((f) => {
        try {
          const m = JSON.parse(fs.readFileSync(path.join(UPLOADS_DIR, f), "utf8"));
          return m && m.owner === userId ? f.slice(0, -5) : null;
        } catch { return null; }
      }).filter(Boolean);
    } catch { return []; }
  })();
  const allAssetRefs = new Set([...allMsgs.map((m) => m.file_ref).filter(Boolean), ...musicRefs, ...ownedRefs]);
  const thumbs = new Set();
  for (const m of allMsgs) {
    const a = collectExtraAssetRefs(m.extra);
    for (const r of a.refs) allAssetRefs.add(r);
    for (const t of a.thumbs) { allAssetRefs.add(t); thumbs.add(t); }
  }
  for (const m of allMsgs) {
    for (const t of ["reactions", "message_reads", "message_deliveries", "poll_votes", "message_hides"]) db.prepare(`DELETE FROM ${t} WHERE message_id=?`).run(m.id);
    db.prepare("DELETE FROM pinned_messages WHERE message_id=?").run(m.id);
    try { db.prepare("UPDATE spam_reports SET status='resolved', resolved_at=?, resolution='user_deleted' WHERE status='open' AND (message_id=? OR (target_type='message' AND target_id=?))").run(now(), m.id, m.id); } catch { /* optional */ }
  }
  for (let i = 0; i < childMsgs.length; i += 400) {
    const chunk = childMsgs.slice(i, i + 400).map((m) => String(m.id));
    try { db.prepare(`DELETE FROM messages WHERE id IN (${chunk.map(() => "?").join(",")})`).run(...chunk); } catch { /* noop */ }
  }
  try { db.prepare("DELETE FROM message_hides WHERE user_id=?").run(userId); } catch { /* optional */ }
  try {
    db.prepare("DELETE FROM story_views WHERE story_id IN (SELECT id FROM stories WHERE user_id=?)").run(userId);
    db.prepare("DELETE FROM story_likes WHERE story_id IN (SELECT id FROM stories WHERE user_id=?)").run(userId);
  } catch { /* optional */ }
  try { db.prepare("DELETE FROM chat_folder_chats WHERE folder_id IN (SELECT id FROM chat_folders WHERE user_id=?)").run(userId); } catch { /* optional */ }
  try { db.prepare("DELETE FROM live_comments WHERE user_id=? OR live_id IN (SELECT id FROM chat_lives WHERE host_id=?)").run(userId, userId); } catch { /* optional */ }
  db.prepare("DELETE FROM messages WHERE sender_id=?").run(userId);
  try { db.prepare("DELETE FROM user_avatars WHERE user_id=?").run(userId); } catch { /* optional table */ }
  for (const t of ["reactions", "message_reads", "message_deliveries", "poll_votes", "sessions", "ws_tokens", "auto_login_tokens", "settings", "drafts",
    "pinned_chats", "archived_chats", "muted_chats", "deleted_chats", "message_hides", "friends", "stories", "story_views", "story_likes", "push_subscriptions", "notifications",
    "chat_folders", "support_tickets", "user_music"]) {
    try { db.prepare(`DELETE FROM ${t} WHERE user_id=?`).run(userId); } catch { /* optional table */ }
  }
  for (const [sql, args] of [
    ["DELETE FROM blocked_users WHERE user_id=? OR blocked_user_id=?", [userId, userId]],
    ["DELETE FROM friends WHERE friend_id=?", [userId]],
    ["DELETE FROM pinned_messages WHERE pinned_by=?", [userId]],
    ["DELETE FROM contact_names WHERE owner_id=? OR target_user_id=?", [userId, userId]],
    ["DELETE FROM phone_contacts WHERE owner_id=?", [userId]],
    ["DELETE FROM chat_bans WHERE user_id=? OR banned_by=?", [userId, userId]],
    ["DELETE FROM chat_mutes WHERE user_id=? OR muted_by=?", [userId, userId]],
    ["DELETE FROM chat_lives WHERE host_id=?", [userId]],
  ]) {
    try { db.prepare(sql).run(...args); } catch { /* optional table/column */ }
  }
  for (const ref of allAssetRefs) deleteFileRef(ref);
}

function unlinkFileRef(id, isS3) {
  const metaPath = path.join(UPLOADS_DIR, id + ".meta");
  /* Локальное удаление */
  for (const p of [path.join(UPLOADS_DIR, id), metaPath]) {
    try { fs.unlinkSync(p); } catch { /* файла уже нет */ }
  }
  /* Удаление из S3 (асинхронно, fire-and-forget для очистки) */
  if (isS3 && S3_ENABLED && s3Client) {
    const cmd = new DeleteObjectCommand({
      Bucket: S3_BUCKET,
      Key: id,
    });
    s3Client.send(cmd).catch(() => { /* игнорируем ошибки удаления из S3 */ });
  }
}

/** Ссылается ли файл хоть на что-то: сообщения (включая миниатюры), музыка, ассеты. */
function isFileRefReferenced(fileRef) {
  const ref = String(fileRef || "");
  if (!ref) return false;
  try {
    const dbs = [db, ...(typeof getAllShardDbs === "function" ? getAllShardDbs() : [])];
    const seen = new Set();
    for (const d of dbs) {
      if (!d || seen.has(d)) continue;
      seen.add(d);
      try {
        if (d.prepare("SELECT 1 FROM messages WHERE file_ref=? OR extra LIKE ? OR extra LIKE ? LIMIT 1").get(ref, `%"thumbFileId":"${ref}"%`, `%"file_ref":"${ref}"%`)) return true;
      } catch { /* sql.js/шард без таблицы */ }
    }
  } catch { /* noop */ }
  for (const [sql, args] of [
    ["SELECT 1 FROM user_music WHERE file_ref=? LIMIT 1", [ref]],
    ["SELECT 1 FROM users WHERE video_avatar=? LIMIT 1", [ref]],
    ["SELECT 1 FROM chats WHERE video_avatar=? OR wallpaper=? LIMIT 1", [ref, ref]],
  ]) {
    try { if (db.prepare(sql).get(...args)) return true; } catch { /* optional table */ }
  }
  return false;
}
/* Чистит «осиротевшие» загрузки (файл загружен, но никуда не прикреплён) старше 7 дней. */
let lastOrphanUploadSweep = 0;
function sweepOrphanUploads(force = false) {
  const t = Date.now();
  if (!force && t - lastOrphanUploadSweep < 6 * 3600 * 1000) return;
  lastOrphanUploadSweep = t;
  try {
    const cutoff = t - 7 * 86400000;
    for (const f of fs.readdirSync(UPLOADS_DIR)) {
      if (!f.endsWith(".meta")) continue;
      const id = f.slice(0, -5);
      if (!/^[0-9a-f-]{36}$/.test(id)) continue;
      const p = path.join(UPLOADS_DIR, f);
      try {
        if (fs.statSync(p).mtimeMs > cutoff) continue;
        if (!isFileRefReferenced(id)) deleteFileRef(id);
      } catch { /* noop */ }
    }
  } catch { /* нет каталога */ }
}
/** Удаляет вложение с диска/S3 и из таблицы files, если на него больше нет ссылок.
 *  deferredCleanup — отложить удаление файлов до коммита транзакции. */
function deleteFileRef(fileRef, deferredCleanup) {
  const id = String(fileRef || "");
  if (!/^[0-9a-f-]{36}$/.test(id)) return;
  /* Защита от удаления файла, который всё ещё используется не-сообщением
     (аватар, музыка, обои) или другим сообщением. */
  if (isFileRefReferenced(id)) return;
  const metaPath = path.join(UPLOADS_DIR, id + ".meta");
  let isS3 = false;
  try {
    const meta = JSON.parse(fs.readFileSync(metaPath, "utf8"));
    isS3 = !!meta.s3;
  } catch { /* мета отсутствует — считаем локальным */ }
  db.prepare("DELETE FROM files WHERE id=?").run(id);
  if (deferredCleanup) deferredCleanup.push([id, isS3]);
  else unlinkFileRef(id, isS3);
}

/* Retention: старые аудит/инциденты/жалобы не храним бесконечно. */
const ADMIN_RETENTION_DAYS = Math.max(7, Number(process.env.ADMIN_RETENTION_DAYS) || 90);
function pruneAdminLogs() {
  const cutoff = now() - ADMIN_RETENTION_DAYS * 86400000;
  try {
    db.prepare("DELETE FROM admin_audit WHERE created_at < ?").run(cutoff);
    db.prepare("DELETE FROM security_events WHERE created_at < ? AND status!='open'").run(cutoff);
    db.prepare("DELETE FROM spam_reports WHERE created_at < ? AND status!='open'").run(cutoff);
  } catch (e) {
    console.error("pruneAdminLogs error:", e.message);
  }
}
pruneAdminLogs();
setInterval(pruneAdminLogs, 6 * 3600000);

function adminUserPayload(row) {
  return {
    id: row.id, name: row.name, username: row.username, avatar: row.avatar ?? null,
    status: row.status ?? "", created_at: row.created_at, last_seen: row.last_seen ?? 0,
    is_admin: row.is_admin ?? 0, banned_until: row.banned_until ?? 0,
    email: row.email ?? null, email_verified: row.email_verified ?? 0,
    locked_until: row.locked_until ?? 0, failed_logins: row.failed_logins ?? 0,
  };
}

/** Автоматический анализ последних сообщений и активности. */
function scanSecurityEvents() {
  const settings = getAdminSettings();
  const ts = now();
  let created = 0;

  const recent = db.prepare(`
    SELECT id, chat_id, sender_id, text, created_at FROM messages
    WHERE created_at > ? ORDER BY created_at DESC LIMIT 5000
  `).all(ts - Number(settings.spam_window_ms));

  for (const we of adminCore.detectSpam(recent, settings, ts)) {
    const res = logSecurityEvent({
      type: "mass_messages",
      userId: we.userId,
      chatId: we.chatId,
      details: { messages: we.count, window_ms: settings.spam_window_ms },
      dedupeMs: Number(settings.spam_window_ms),
    });
    if (res.created) created++;
  }

  const domains = String(settings.phishing_domains || "").split(",").map((s) => s.trim()).filter(Boolean);
  if (domains.length) {
    for (const row of recent.slice(0, 2000)) {
      if (row.text && adminCore.isPhishing(row.text, domains)) {
        const res = logSecurityEvent({
          type: "phishing_link",
          userId: row.sender_id,
          chatId: row.chat_id,
          messageId: row.id,
          details: { excerpt: String(row.text).slice(0, 180) },
          dedupeMs: 24 * 3600000,
        });
        if (res.created) created++;
      }
    }
  }

  const brute = db.prepare("SELECT id, failed_logins FROM users WHERE failed_logins >= 5 OR locked_until > ?").all(ts);
  for (const u of brute) {
    const res = logSecurityEvent({
      type: "brute_force",
      userId: u.id,
      details: { failed_logins: u.failed_logins },
      dedupeMs: 60 * 60000,
    });
    if (res.created) created++;
  }

  const joiners = db.prepare(`
    SELECT user_id, COUNT(*) c FROM chat_members
    WHERE joined_at > ? GROUP BY user_id HAVING c > ?
  `).all(ts - 3600000, Number(settings.max_joins_per_hour));
  for (const j of joiners) {
    const res = logSecurityEvent({
      type: "mass_invites",
      userId: j.user_id,
      details: { joins: j.c },
      dedupeMs: 3600000,
    });
    if (res.created) created++;
  }

  const noisyChats = db.prepare(`
    SELECT chat_id, COUNT(*) c FROM spam_reports
    WHERE status='open' AND chat_id IS NOT NULL AND created_at > ?
    GROUP BY chat_id HAVING c >= ?
  `).all(ts - 24 * 3600000, Number(settings.reports_for_autoban));
  for (const r of noisyChats) {
    const res = logSecurityEvent({
      type: "suspicious_chat",
      chatId: r.chat_id,
      details: { reports: r.c },
      dedupeMs: 6 * 3600000,
    });
    if (res.created) created++;
  }

  return created;
}

/* ================= ADMIN: USERS ================= */
app.get("/api/admin/users/:id", requireAdmin, (req, res) => {
  try {
    const user = db.prepare("SELECT * FROM users WHERE id=?").get(req.params.id);
    if (!user) return res.status(404).json({ error: "user not found" });
    const sessions = db.prepare("SELECT id, device_id, ua, platform, created_at FROM sessions WHERE user_id=? ORDER BY created_at DESC").all(user.id)
      .map((s) => ({ id: s.id, device: deviceName(s.ua, s.platform) || s.device_id || "Устройство", platform: s.platform || null, app: sessionAppKind(s.platform, s.ua), ua: s.ua, created_at: s.created_at }));
    const stats = {
      messages: db.prepare("SELECT COUNT(*) n FROM messages WHERE sender_id=?").get(user.id).n,
      chats: db.prepare("SELECT COUNT(*) n FROM chat_members WHERE user_id=?").get(user.id).n,
    };
    const audit = db.prepare(`
      SELECT id, action, target_type, target_id, details, created_at FROM admin_audit
      WHERE target_type='user' AND target_id=? ORDER BY created_at DESC LIMIT 25
    `).all(user.id);
    res.json({ user: adminUserPayload(user), sessions, stats, audit });
  } catch (e) {
    console.error("Admin user detail error:", e);
    res.status(500).json({ error: "internal error" });
  }
});

app.post("/api/admin/users/:id/sessions/revoke", requireAdmin, (req, res) => {
  try {
    const n = db.prepare("DELETE FROM sessions WHERE user_id=?").run(req.params.id).changes;
    db.prepare("DELETE FROM ws_tokens WHERE user_id=?").run(req.params.id);
    try { db.prepare("DELETE FROM push_subscriptions WHERE user_id=?").run(req.params.id); } catch { /* noop */ }
    disconnectUser(req.params.id, "sessions_revoked");
    logAdminAction(req.adminId, "revoke_sessions", "user", req.params.id, { revoked: n }, req);
    res.json({ success: true, revoked: n });
  } catch (e) {
    console.error("Admin revoke sessions error:", e);
    res.status(500).json({ error: "internal error" });
  }
});

app.post("/api/admin/users/:id/delete", requireAdmin, (req, res) => {
  try {
    const targetId = req.params.id;
    if (targetId === req.adminId) return res.status(400).json({ error: "cannot delete yourself" });
    const user = db.prepare("SELECT id, username FROM users WHERE id=?").get(targetId);
    if (!user) return res.status(404).json({ error: "user not found" });

    const chats = db.prepare("SELECT m.chat_id, c.type FROM chat_members m JOIN chats c ON c.id=m.chat_id WHERE m.user_id=?").all(targetId);
    const affectedUsers = new Set();
    for (const c of chats) {
      for (const m of db.prepare("SELECT user_id FROM chat_members WHERE chat_id=?").all(c.chat_id)) {
        if (m.user_id !== targetId) affectedUsers.add(m.user_id);
      }
    }
    for (const f of db.prepare("SELECT user_id FROM friends WHERE friend_id=? UNION SELECT friend_id FROM friends WHERE user_id=?").all(targetId, targetId)) {
      if (f.user_id !== targetId) affectedUsers.add(f.user_id);
    }
    detachUserFromChats(targetId);
    purgeUserAccountData(targetId);
    db.prepare(`UPDATE spam_reports SET status='resolved', resolved_at=?, resolution='user_deleted'
      WHERE status='open' AND target_type='user' AND target_id=?`).run(now(), targetId);
    disconnectUser(targetId, "account_deleted");
    db.prepare("DELETE FROM users WHERE id=?").run(targetId);
    logAdminAction(req.adminId, "delete_user", "user", targetId, { username: user.username }, req);
    /* Участники чатов/друзья удалённого должны сразу увидеть актуальный снапшот
       (без этого открытый чат остаётся с сообщениями удалённого до перезагрузки). */
    for (const uid of affectedUsers) {
      sendToUsers([uid], { t: "resync" });
    }
    res.json({ success: true });
  } catch (e) {
    console.error("Admin delete user error:", e);
    res.status(500).json({ error: "internal error" });
  }
});

/* ================= ADMIN: CHATS ================= */
app.get("/api/admin/chats", requireAdmin, (req, res) => {
  try {
    const page = Math.max(1, parseInt(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit) || 25));
    const offset = (page - 1) * limit;
    const type = req.query.type;
    const where = [];
    const params = [];
    if (type && ["direct", "group", "channel"].includes(type)) { where.push("c.type=?"); params.push(type); }
    if (req.query.flagged === "1") {
      where.push(`(EXISTS(SELECT 1 FROM chat_flags f WHERE f.chat_id=c.id AND f.frozen=1)
        OR EXISTS(SELECT 1 FROM spam_reports r WHERE r.status='open' AND (r.chat_id=c.id OR (r.target_type='chat' AND r.target_id=c.id))))`);
    }
    const clause = where.length ? `WHERE ${where.join(" AND ")}` : "";
    const allChats = db.prepare(`
      SELECT c.id, c.type, c.title, c.avatar, c.description, c.privacy, c.created_at,
        (SELECT COUNT(*) FROM chat_members m WHERE m.chat_id=c.id) members,
        (SELECT text FROM messages WHERE chat_id=c.id ORDER BY created_at DESC LIMIT 1) last_text,
        (SELECT created_at FROM messages WHERE chat_id=c.id ORDER BY created_at DESC LIMIT 1) last_at,
        COALESCE((SELECT frozen FROM chat_flags f WHERE f.chat_id=c.id), 0) frozen,
        (SELECT COUNT(*) FROM spam_reports r WHERE r.status='open' AND (r.chat_id=c.id OR (r.target_type='chat' AND r.target_id=c.id))) reports
      FROM chats c ${clause}
      ORDER BY COALESCE(last_at, c.created_at) DESC LIMIT 10000
    `).all(...params);
    /* SQLite LOWER() не сворачивает кириллицу — поиск в JS. */
    const q = req.query.search ? String(req.query.search).toLowerCase() : "";
    const filtered = q ? allChats.filter((c) => [c.title, c.id, c.description].some((v) => String(v || "").toLowerCase().includes(q))) : allChats;
    const total = filtered.length;
    const chats = filtered.slice(offset, offset + limit);
    res.json({ chats, total, page, limit, pages: Math.ceil(total / limit) });
  } catch (e) {
    console.error("Admin chats error:", e);
    res.status(500).json({ error: "internal error" });
  }
});

app.get("/api/admin/chats/:id", requireAdmin, (req, res) => {
  try {
    const chat = db.prepare(`
      SELECT c.*, COALESCE((SELECT frozen FROM chat_flags f WHERE f.chat_id=c.id),0) frozen,
        (SELECT COUNT(*) FROM chat_members m WHERE m.chat_id=c.id) members
      FROM chats c WHERE c.id=?
    `).get(req.params.id);
    if (!chat) return res.status(404).json({ error: "chat not found" });
    const members = db.prepare(`
      SELECT u.id, u.name, u.username, u.avatar, m.role, m.joined_at FROM chat_members m
      JOIN users u ON u.id=m.user_id WHERE m.chat_id=? ORDER BY m.joined_at
    `).all(chat.id);
    const messages = db.prepare(`
      SELECT m.id, m.sender_id, u.name sender_name, m.kind, m.text, m.file_ref, m.file_name, m.file_mime, m.created_at FROM messages m
      LEFT JOIN users u ON u.id=m.sender_id WHERE m.chat_id=? ORDER BY m.created_at DESC LIMIT 100
    `).all(chat.id).reverse();
    const reports = db.prepare("SELECT COUNT(*) n FROM spam_reports WHERE status='open' AND (chat_id=? OR (target_type='chat' AND target_id=?))").get(chat.id, chat.id).n;
    res.json({ chat, members, messages, reports });
  } catch (e) {
    console.error("Admin chat detail error:", e);
    res.status(500).json({ error: "internal error" });
  }
});

app.post("/api/admin/chats/:id/freeze", requireAdmin, (req, res) => {
  try {
    const chat = db.prepare("SELECT id FROM chats WHERE id=?").get(req.params.id);
    if (!chat) return res.status(404).json({ error: "chat not found" });
    const frozen = req.body && req.body.frozen ? 1 : 0;
    db.prepare(`INSERT INTO chat_flags(chat_id, frozen, reason, updated_at, updated_by) VALUES(?,?,?,?,?)
      ON CONFLICT(chat_id) DO UPDATE SET frozen=excluded.frozen, reason=excluded.reason, updated_at=excluded.updated_at, updated_by=excluded.updated_by`)
      .run(chat.id, frozen, (req.body && req.body.reason) || null, now(), req.adminId);
    logAdminAction(req.adminId, frozen ? "freeze_chat" : "unfreeze_chat", "chat", chat.id, { frozen }, req);
    res.json({ success: true, frozen: frozen === 1 });
  } catch (e) {
    console.error("Admin freeze chat error:", e);
    res.status(500).json({ error: "internal error" });
  }
});

app.post("/api/admin/chats/:id/delete", requireAdmin, (req, res) => {
  try {
    const chat = db.prepare("SELECT id, title, type FROM chats WHERE id=?").get(req.params.id);
    if (!chat) return res.status(404).json({ error: "chat not found" });
    if (chat.type === "direct") {
      const cnt = Number(db.prepare("SELECT COUNT(*) AS n FROM chat_members WHERE chat_id=?").get(chat.id)?.n || 0);
      if (cnt <= 1) return res.status(403).json({ error: "saved chat cannot be deleted" });
    }
    const members = deleteChatCascade(chat.id);
    broadcastAudience(members, { t: "db", src: null, op: { kind: "chat.delete", chat_id: chat.id }, info: null });
    logAdminAction(req.adminId, "delete_chat", chat.type || "chat", chat.id, { title: chat.title }, req);
    res.json({ success: true });
  } catch (e) {
    console.error("Admin delete chat error:", e);
    res.status(500).json({ error: "internal error" });
  }
});

/* Публикация сообщения в канал от имени администратора.
   Администратор может publicar в любой канал, даже не являясь участником. */
app.post("/api/admin/chats/:id/publish", requireAdmin, (req, res) => {
  try {
    const chat = db.prepare("SELECT id, title, type FROM chats WHERE id=?").get(req.params.id);
    if (!chat) return res.status(404).json({ error: "чат не найден" });
    if (chat.type !== "channel") return res.status(400).json({ error: "публикация доступна только для каналов" });
    const flag = db.prepare("SELECT frozen FROM chat_flags WHERE chat_id=?").get(chat.id);
    if (flag && flag.frozen === 1) return res.status(423).json({ error: "chat is frozen" });
    const { text, file_ref, file_name, file_mime } = req.body || {};
    if (!text && !file_ref) return res.status(400).json({ error: "text или file_ref требуются" });
    if (text != null && (typeof text !== "string" || text.length > 1000000)) return res.status(413).json({ error: "text too large" });
    if (file_ref != null && (typeof file_ref !== "string" || !canAttachFileRef(file_ref, req.adminId))) return res.status(403).json({ error: "file_ref forbidden" });
    const id = crypto.randomUUID();
    const createdAt = now();
    const msgKind = file_ref ? "file" : "text";
    const pubOp = { kind: "msg.upsert", row: { id, chat_id: chat.id, sender_id: req.adminId, kind: msgKind, text: text || "", file_name: file_name || (file_ref ? "file" : null), file_mime: file_mime || null, file_ref: file_ref || null, created_at: createdAt } };
    applyOp(pubOp);
    broadcastAudience(audienceFor(pubOp), { t: "db", src: null, op: pubOp, info: null });
    dispatchNewMessageNotifications(pubOp.row);
    logAdminAction(req.adminId, "channel_publish", "channel", chat.id, { text_length: (text || "").length }, req);
    res.json({ success: true, message_id: id });
  } catch (e) {
    console.error("Admin channel publish error:", e);
    res.status(500).json({ error: "internal error" });
  }
});

app.post("/api/admin/chats/:id/members/:userId/role", requireAdmin, (req, res) => {
  try {
    const role = String((req.body && req.body.role) || "member");
    if (!["owner", "admin", "moderator", "member"].includes(role)) return res.status(400).json({ error: "invalid role" });
    const changed = db.prepare("UPDATE chat_members SET role=? WHERE chat_id=? AND user_id=?").run(role, req.params.id, req.params.userId).changes;
    if (!changed) return res.status(404).json({ error: "member not found" });
    broadcastAudience(chatMembersOf(req.params.id), { t: "db", src: null, op: { kind: "member.role", chat_id: req.params.id, user_id: req.params.userId, role }, info: null });
    logAdminAction(req.adminId, "chat_member_role", "chat", req.params.id, { user_id: req.params.userId, role }, req);
    res.json({ success: true, role });
  } catch (e) {
    console.error("Admin chat role error:", e);
    res.status(500).json({ error: "internal error" });
  }
});

app.post("/api/admin/chats/:id/members/:userId/remove", requireAdmin, (req, res) => {
  try {
    const membersBefore = chatMembersOf(req.params.id);
    const changed = db.prepare("DELETE FROM chat_members WHERE chat_id=? AND user_id=?").run(req.params.id, req.params.userId).changes;
    if (!changed) return res.status(404).json({ error: "member not found" });
    try { removeUserFromChatLives(req.params.id, req.params.userId); } catch { /* noop */ }
    const audience = [...new Set([...membersBefore, String(req.params.userId)])];
    broadcastAudience(audience, { t: "db", src: null, op: { kind: "member.remove", chat_id: req.params.id, user_id: req.params.userId }, info: null });
    sendToUsers([req.params.userId], { t: "resync", src: null });
    logAdminAction(req.adminId, "chat_member_remove", "chat", req.params.id, { user_id: req.params.userId }, req);
    res.json({ success: true });
  } catch (e) {
    console.error("Admin chat member remove error:", e);
    res.status(500).json({ error: "internal error" });
  }
});

/* ================= ADMIN: MESSAGES ================= */
app.get("/api/admin/messages", requireAdmin, (req, res) => {
  try {
    const page = Math.max(1, parseInt(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit) || 30));
    const offset = (page - 1) * limit;
    const where = [];
    const params = [];
    if (req.query.chat_id) { where.push("m.chat_id=?"); params.push(req.query.chat_id); }
    if (req.query.sender_id) { where.push("m.sender_id=?"); params.push(req.query.sender_id); }
    const clause = where.length ? `WHERE ${where.join(" AND ")}` : "";
    const all = db.prepare(`
      SELECT m.id, m.chat_id, m.sender_id, m.kind, m.text, m.file_ref, m.file_name, m.created_at, c.title chat_title, c.type chat_type, u.name sender_name
      FROM messages m LEFT JOIN chats c ON c.id=m.chat_id LEFT JOIN users u ON u.id=m.sender_id
      ${clause} ORDER BY m.created_at DESC LIMIT 10000
    `).all(...params);
    /* SQLite LOWER() не сворачивает кириллицу — фильтруем поиск в JS. */
    const q = req.query.search ? String(req.query.search).toLowerCase() : "";
    const filtered = q ? all.filter((r) => String(r.text || "").toLowerCase().includes(q)) : all;
    const total = filtered.length;
    const messages = filtered.slice(offset, offset + limit);
    res.json({ messages, total, page, limit, pages: Math.ceil(total / limit) });
  } catch (e) {
    console.error("Admin messages error:", e);
    res.status(500).json({ error: "internal error" });
  }
});

app.post("/api/admin/messages/:id/delete", requireAdmin, (req, res) => {
  try {
    const msg = db.prepare("SELECT id, chat_id, sender_id, text FROM messages WHERE id=?").get(req.params.id);
    if (!msg) return res.status(404).json({ error: "message not found" });
    deleteMessageCascade(msg.id);
    logAdminAction(req.adminId, "delete_message", "message", msg.id, { chat_id: msg.chat_id, sender_id: msg.sender_id }, req);
    res.json({ success: true });
  } catch (e) {
    console.error("Admin delete message error:", e);
    res.status(500).json({ error: "internal error" });
  }
});

/* ================= ADMIN: SECURITY ================= */
app.get("/api/admin/security/events", requireAdmin, (req, res) => {
  try {
    const page = Math.max(1, parseInt(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit) || 30));
    const offset = (page - 1) * limit;
    const where = [];
    const params = [];
    if (req.query.status) { where.push("e.status=?"); params.push(req.query.status); }
    if (req.query.severity) { where.push("e.severity=?"); params.push(req.query.severity); }
    if (req.query.type) { where.push("e.type=?"); params.push(req.query.type); }
    const clause = where.length ? `WHERE ${where.join(" AND ")}` : "";
    const total = db.prepare(`SELECT COUNT(*) n FROM security_events e ${clause}`).get(...params).n;
    const events = db.prepare(`
      SELECT e.*, u.name user_name, u.username user_username, c.title chat_title
      FROM security_events e
      LEFT JOIN users u ON u.id=e.user_id
      LEFT JOIN chats c ON c.id=e.chat_id
      ${clause} ORDER BY e.created_at DESC LIMIT ? OFFSET ?
    `).all(...params, limit, offset);
    res.json({ events, total, page, limit, pages: Math.ceil(total / limit) });
  } catch (e) {
    console.error("Admin security events error:", e);
    res.status(500).json({ error: "internal error" });
  }
});

app.get("/api/admin/security/stats", requireAdmin, (req, res) => {
  try {
    const open = db.prepare("SELECT COUNT(*) n FROM security_events WHERE status='open'").get().n;
    const critical = db.prepare("SELECT COUNT(*) n FROM security_events WHERE status='open' AND severity='critical'").get().n;
    const last24h = db.prepare("SELECT COUNT(*) n FROM security_events WHERE created_at > ?").get(now() - 86400000).n;
    const bySeverity = {};
    for (const r of db.prepare("SELECT severity, COUNT(*) n FROM security_events GROUP BY severity").all()) bySeverity[r.severity] = r.n;
    const byType = {};
    for (const r of db.prepare("SELECT type, COUNT(*) n FROM security_events GROUP BY type").all()) byType[r.type] = r.n;
    res.json({ open, critical, last24h, bySeverity, byType });
  } catch (e) {
    console.error("Admin security stats error:", e);
    res.status(500).json({ error: "internal error" });
  }
});

app.post("/api/admin/security/scan", requireAdmin, (req, res) => {
  try {
    const created = scanSecurityEvents();
    logAdminAction(req.adminId, "security_scan", "system", null, { created }, req);
    res.json({ success: true, created });
  } catch (e) {
    console.error("Admin security scan error:", e);
    res.status(500).json({ error: "internal error" });
  }
});

app.post("/api/admin/security/events/:id/resolve", requireAdmin, (req, res) => {
  try {
    const changed = db.prepare("UPDATE security_events SET status='resolved', resolved_at=?, resolved_by=? WHERE id=? AND status='open'")
      .run(now(), req.adminId, req.params.id).changes;
    if (!changed) return res.status(404).json({ error: "event not found or already resolved" });
    logAdminAction(req.adminId, "resolve_event", "system", req.params.id, {}, req);
    res.json({ success: true });
  } catch (e) {
    console.error("Admin resolve event error:", e);
    res.status(500).json({ error: "internal error" });
  }
});

/* ================= ADMIN: REPORTS ================= */
app.get("/api/admin/reports", requireAdmin, (req, res) => {
  try {
    const page = Math.max(1, parseInt(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit) || 30));
    const offset = (page - 1) * limit;
    const where = [];
    const params = [];
    if (req.query.status) { where.push("r.status=?"); params.push(req.query.status); }
    if (req.query.target_type) { where.push("r.target_type=?"); params.push(req.query.target_type); }
    const clause = where.length ? `WHERE ${where.join(" AND ")}` : "";
    const total = db.prepare(`SELECT COUNT(*) n FROM spam_reports r ${clause}`).get(...params).n;
    const reports = db.prepare(`
      SELECT r.*, rep.name reporter_name, rep.username reporter_username,
        tu.name target_user_name, tc.title target_chat_title, tm.text target_text
      FROM spam_reports r
      LEFT JOIN users rep ON rep.id=r.reporter_id
      LEFT JOIN users tu ON tu.id=r.target_id
      LEFT JOIN chats tc ON tc.id=COALESCE(r.chat_id, CASE WHEN r.target_type='chat' THEN r.target_id END)
      LEFT JOIN messages tm ON tm.id=COALESCE(r.message_id, CASE WHEN r.target_type='message' THEN r.target_id END)
      ${clause} ORDER BY r.created_at DESC LIMIT ? OFFSET ?
    `).all(...params, limit, offset);
    res.json({ reports, total, page, limit, pages: Math.ceil(total / limit) });
  } catch (e) {
    console.error("Admin reports error:", e);
    res.status(500).json({ error: "internal error" });
  }
});

app.post("/api/admin/reports/:id/action", requireAdmin, (req, res) => {
  try {
    const report = db.prepare("SELECT * FROM spam_reports WHERE id=?").get(req.params.id);
    if (!report) return res.status(404).json({ error: "report not found" });
    const action = String((req.body && req.body.action) || "");
    if (!["dismiss", "ban_user", "delete_chat", "delete_message", "resolve"].includes(action)) {
      return res.status(400).json({ error: "invalid action" });
    }

    let resolution = action;
    if (action === "ban_user") {
      let targetUserId = report.target_type === "user" ? report.target_id : null;
      if (!targetUserId) {
        const mid = report.message_id || (report.target_type === "message" ? report.target_id : null);
        if (mid) {
          const m = db.prepare("SELECT sender_id FROM messages WHERE id=?").get(mid);
          targetUserId = m && m.sender_id;
        }
      }
      if (!targetUserId) return res.status(400).json({ error: "target user not found" });
      if (targetUserId === req.adminId) return res.status(400).json({ error: "cannot ban yourself" });
      const banned = db.prepare("UPDATE users SET banned_until=? WHERE id=?").run(now() + 365 * 86400000, targetUserId).changes;
      if (!banned) return res.status(404).json({ error: "user not found" });
      db.prepare("DELETE FROM sessions WHERE user_id=?").run(targetUserId);
      try { db.prepare("DELETE FROM auto_login_tokens WHERE user_id=?").run(targetUserId); } catch { /* noop */ }
      disconnectUser(targetUserId, "account_banned");
      logAdminAction(req.adminId, "ban_user", "user", targetUserId, { from_report: report.id }, req);
      resolution = `ban_user:${targetUserId}`;
    } else if (action === "delete_chat") {
      const chatId = report.target_type === "chat" ? report.target_id : report.chat_id;
      if (!chatId) return res.status(400).json({ error: "chat not found" });
      if (!db.prepare("SELECT 1 FROM chats WHERE id=?").get(chatId)) return res.status(404).json({ error: "chat not found" });
      const members = deleteChatCascade(chatId);
      broadcastAudience(members, { t: "db", src: null, op: { kind: "chat.delete", chat_id: chatId }, info: null });
      logAdminAction(req.adminId, "delete_chat", "chat", chatId, { from_report: report.id }, req);
      resolution = `delete_chat:${chatId}`;
    } else if (action === "delete_message") {
      const msgId = report.message_id || (report.target_type === "message" ? report.target_id : null);
      if (!msgId) return res.status(400).json({ error: "message not found" });
      if (!db.prepare("SELECT 1 FROM messages WHERE id=?").get(msgId)) return res.status(404).json({ error: "message not found" });
      deleteMessageCascade(msgId);
      logAdminAction(req.adminId, "delete_message", "message", msgId, { from_report: report.id }, req);
      resolution = `delete_message:${msgId}`;
    }

    db.prepare("UPDATE spam_reports SET status=?, resolved_at=?, resolved_by=?, resolution=? WHERE id=?")
      .run(action === "dismiss" ? "dismissed" : "resolved", now(), req.adminId, resolution, report.id);
    logAdminAction(req.adminId, "resolve_report", "system", report.id, { action }, req);
    res.json({ success: true });
  } catch (e) {
    console.error("Admin report action error:", e);
    res.status(500).json({ error: "internal error" });
  }
});

/* Пользовательская жалоба на спам, мошенничество или взлом */
app.post("/api/reports", (req, res) => {
  const me = auth(req);
  if (!me) return res.status(401).json({ error: "unauthorized" });
  try {
    const { target_type, target_id, reason, details, chat_id, message_id } = req.body || {};
    if (!adminCore.isValidReportTarget(target_type) || !target_id) {
      return res.status(400).json({ error: "invalid target" });
    }
    const targetId = String(target_id);
    if (targetId.length > 128) return res.status(400).json({ error: "invalid target" });
    const allowedReasons = ["spam", "scam", "abuse", "illegal", "impersonation", "other"];
    if (!allowedReasons.includes(reason)) return res.status(400).json({ error: "invalid reason" });

    const target =
      target_type === "user" ? db.prepare("SELECT 1 FROM users WHERE id=?").get(targetId)
      : target_type === "chat" ? db.prepare("SELECT id FROM chats WHERE id=?").get(targetId)
      : db.prepare("SELECT chat_id FROM messages WHERE id=?").get(targetId);
    /* Не различаем «не существует» и «нет доступа»: жаловаться можно только на
       чат/сообщение, где пользователь состоит участником. */
    if (!target) return res.status(404).json({ error: "target not found" });
    const targetChatId = target_type === "chat" ? targetId : target_type === "message" ? String(target.chat_id || "") : "";
    if (targetChatId) {
      const member = db.prepare("SELECT 1 FROM chat_members WHERE chat_id=? AND user_id=?").get(targetChatId, me);
      if (!member) return res.status(404).json({ error: "target not found" });
    }
    const recentCount = db.prepare("SELECT COUNT(*) n FROM spam_reports WHERE reporter_id=? AND created_at > ?").get(me, now() - 3600000)?.n ?? 0;
    if (recentCount >= 30) return res.status(429).json({ error: "too many reports" });

    const dup = db.prepare(`SELECT id FROM spam_reports WHERE reporter_id=? AND target_type=? AND target_id=? AND status='open' AND created_at > ?`)
      .get(me, target_type, targetId, now() - 3600000);
    if (dup) return res.json({ success: true, id: dup.id, duplicate: true });

    const relatedChatId = target_type === "chat" ? targetId : target_type === "message" ? targetChatId : null;
    const relatedMessageId = target_type === "message" ? targetId : null;
    const id = crypto.randomUUID();
    db.prepare(`INSERT INTO spam_reports(id, reporter_id, target_type, target_id, chat_id, message_id, reason, details, status, created_at)
      VALUES(?,?,?,?,?,?,?,?, 'open', ?)`).run(
      id, me, target_type, targetId, relatedChatId, relatedMessageId, reason, String(details || "").slice(0, 1000), now()
    );
    logSecurityEvent({
      type: reason === "scam" ? "scam_report" : "spam_report",
      userId: target_type === "user" ? target_id : null,
      chatId: relatedChatId,
      messageId: relatedMessageId,
      details: { reason, report_id: id },
    });
    res.json({ success: true, id });
  } catch (e) {
    console.error("Report create error:", e);
    res.status(500).json({ error: "internal error" });
  }
});

/* ================= ADMIN: SUPPORT ================= */
function ensureSupportTicket(chatId) {
  let ticket = db.prepare("SELECT * FROM support_tickets WHERE chat_id=?").get(chatId);
  if (ticket) return ticket;
  const other = db.prepare(`
    SELECT u.id FROM chat_members m JOIN users u ON u.id=m.user_id
    WHERE m.chat_id=? AND u.is_admin=0 LIMIT 1
  `).get(chatId);
  db.prepare(`INSERT OR IGNORE INTO support_tickets(chat_id, user_id, status, priority, created_at, updated_at, last_message_at)
    VALUES(?,?, 'new', 'normal', ?, ?, ?)`).run(chatId, other ? other.id : null, now(), now(), now());
  return db.prepare("SELECT * FROM support_tickets WHERE chat_id=?").get(chatId);
}

app.get("/api/admin/support", requireAdmin, (req, res) => {
  try {
    const tickets = db.prepare(`
      SELECT c.id chat_id, u.id user_id, u.name user_name, u.username user_username,
        COALESCE(t.status, 'new') status, COALESCE(t.priority, 'normal') priority,
        t.assigned_to, a.name assigned_name, t.subject,
        (SELECT text FROM messages WHERE chat_id=c.id ORDER BY created_at DESC LIMIT 1) last_text,
        (SELECT created_at FROM messages WHERE chat_id=c.id ORDER BY created_at DESC LIMIT 1) last_at
      FROM chats c
      JOIN chat_members m1 ON m1.chat_id=c.id AND m1.user_id IN (SELECT id FROM users WHERE is_admin=1)
      JOIN chat_members m2 ON m2.chat_id=c.id AND m2.user_id != m1.user_id
      JOIN users u ON u.id=m2.user_id AND u.is_admin=0
      /* Только реальные обращения в поддержку (тикет создаётся support/start|message),
         а не любые личные переписки администраторов. */
      JOIN support_tickets t ON t.chat_id=c.id
      LEFT JOIN users a ON a.id=t.assigned_to
      WHERE c.type='direct'
      ORDER BY COALESCE(last_at, c.created_at) DESC LIMIT 200
    `).all();
    res.json({ tickets });
  } catch (e) {
    console.error("Admin support list error:", e);
    res.status(500).json({ error: "internal error" });
  }
});

app.get("/api/admin/support/:chatId", requireAdmin, (req, res) => {
  try {
    if (!isSupportChat(req.params.chatId)) return res.status(404).json({ error: "support chat not found" });
    const ticket = ensureSupportTicket(req.params.chatId);
    const messages = db.prepare(`
      SELECT * FROM (
        SELECT m.id, m.sender_id, u.name sender_name, m.kind, m.text, m.created_at, m.rowid AS rid
        FROM messages m LEFT JOIN users u ON u.id=m.sender_id
        WHERE m.chat_id=? ORDER BY m.created_at DESC, m.rowid DESC LIMIT 300
      ) ORDER BY created_at ASC, rid ASC
    `).all(req.params.chatId);
    res.json({ ticket, messages });
  } catch (e) {
    console.error("Admin support detail error:", e);
    res.status(500).json({ error: "internal error" });
  }
});

app.post("/api/admin/support/:chatId/reply", requireAdmin, (req, res) => {
  try {
    if (!isSupportChat(req.params.chatId)) return res.status(404).json({ error: "support chat not found" });
    const text = String((req.body && req.body.text) || "").trim();
    if (!text) return res.status(400).json({ error: "text required" });
    if (text.length > 4000) return res.status(400).json({ error: "message too long" });

    const id = crypto.randomUUID();
    const createdAt = now();
    const replyOp = { kind: "msg.upsert", row: { id, chat_id: req.params.chatId, sender_id: req.adminId, kind: "text", text, created_at: createdAt } };
    applyOp(replyOp);
    ensureSupportTicket(req.params.chatId);
    db.prepare("UPDATE support_tickets SET status='in_progress', assigned_to=?, updated_at=?, last_message_at=? WHERE chat_id=?")
      .run(req.adminId, createdAt, createdAt, req.params.chatId);
    broadcastAudience(audienceFor(replyOp), { t: "db", src: null, op: replyOp, info: null });
    dispatchNewMessageNotifications(replyOp.row);
    logAdminAction(req.adminId, "support_reply", "chat", req.params.chatId, { length: text.length }, req);
    res.json({ success: true, id });
  } catch (e) {
    console.error("Admin support reply error:", e);
    res.status(500).json({ error: "internal error" });
  }
});

app.post("/api/admin/support/:chatId/status", requireAdmin, (req, res) => {
  try {
    const status = String((req.body && req.body.status) || "");
    if (!adminCore.isValidSupportStatus(status)) return res.status(400).json({ error: "invalid status" });
    if (!isSupportChat(req.params.chatId)) return res.status(404).json({ error: "support chat not found" });
    ensureSupportTicket(req.params.chatId);
    const priority = String((req.body && req.body.priority) || "normal");
    if (!["low", "normal", "high", "urgent"].includes(priority)) return res.status(400).json({ error: "invalid priority" });
    const assignee = req.body && req.body.assigned_to ? String(req.body.assigned_to) : req.adminId;
    if (assignee && !db.prepare("SELECT 1 FROM users WHERE id=?").get(assignee)) return res.status(400).json({ error: "invalid assignee" });
    db.prepare("UPDATE support_tickets SET status=?, priority=?, assigned_to=COALESCE(?, assigned_to), updated_at=? WHERE chat_id=?")
      .run(status, priority, assignee, now(), req.params.chatId);
    logAdminAction(req.adminId, "support_status", "chat", req.params.chatId, { status, priority }, req);
    res.json({ success: true, status });
  } catch (e) {
    console.error("Admin support status error:", e);
    res.status(500).json({ error: "internal error" });
  }
});

/* ================= ADMIN: AUDIT & SETTINGS ================= */
app.get("/api/admin/audit", requireAdmin, (req, res) => {
  try {
    const page = Math.max(1, parseInt(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit) || 40));
    const offset = (page - 1) * limit;
    const where = [];
    const params = [];
    if (req.query.action) { where.push("a.action=?"); params.push(req.query.action); }
    if (req.query.admin_id) { where.push("a.admin_id=?"); params.push(req.query.admin_id); }
    if (req.query.target_type) { where.push("a.target_type=?"); params.push(req.query.target_type); }
    const clause = where.length ? `WHERE ${where.join(" AND ")}` : "";
    const total = db.prepare(`SELECT COUNT(*) n FROM admin_audit a ${clause}`).get(...params).n;
    const logs = db.prepare(`
      SELECT a.*, u.name admin_name, u.username admin_username FROM admin_audit a
      LEFT JOIN users u ON u.id=a.admin_id ${clause}
      ORDER BY a.created_at DESC LIMIT ? OFFSET ?
    `).all(...params, limit, offset);
    res.json({ logs, total, page, limit, pages: Math.ceil(total / limit) });
  } catch (e) {
    console.error("Admin audit error:", e);
    res.status(500).json({ error: "internal error" });
  }
});

app.get("/api/admin/settings", requireAdmin, (req, res) => {
  try {
    res.json({ settings: getAdminSettings() });
  } catch (e) {
    console.error("Admin settings get error:", e);
    res.status(500).json({ error: "internal error" });
  }
});

app.post("/api/admin/settings", requireAdmin, (req, res) => {
  try {
    const before = getAdminSettings();
    const settings = saveAdminSettings(req.body || {});
    logAdminAction(req.adminId, "update_settings", "settings", null, { before, after: settings }, req);
    res.json({ success: true, settings });
  } catch (e) {
    console.error("Admin settings save error:", e);
    res.status(500).json({ error: "internal error" });
  }
});

/* --- снапшот всей базы --- */
app.get("/api/snapshot", (req, res) => {
  const me = auth(req);
  if (!me) return res.status(401).json({ error: "unauthorized" });
  const sinceTs = Number(req.query.since_ts || 0);
  const isIncremental = sinceTs > 0;

  /* Разовая чистка: если у пользователя несколько «Избранных» (гонка при входе) —
     оставляем самый ранний, остальные удаляем вместе с данными. */
  try {
    const savedChats = db.prepare(
      `SELECT c.id, c.created_at, m.user_id FROM chats c JOIN chat_members m ON m.chat_id=c.id
       WHERE c.type='direct' AND m.user_id=?
       AND (SELECT COUNT(*) FROM chat_members m2 WHERE m2.chat_id=c.id)=1
       ORDER BY c.created_at`
    ).all(me);
    for (const sc of savedChats.slice(1)) {
      for (const t of ["messages", "chat_members", "pinned_messages", "drafts"]) db.prepare(`DELETE FROM ${t} WHERE chat_id=?`).run(sc.id);
      db.prepare("DELETE FROM chats WHERE id=?").run(sc.id);
    }
  } catch { /* игнорируем */ }

  const myChats = "SELECT chat_id FROM chat_members WHERE user_id=?";
  /* Будущие отложенные сообщения видны только отправителю (серверное сокрытие,
     а не только визуальное скрытие в интерфейсе получателя). */
  const notFutureScheduled = "(m.sender_id=? OR m.scheduled_ts IS NULL OR m.scheduled_ts<=?)";
  const myMessages = `SELECT m.id FROM messages m JOIN chat_members cm ON cm.chat_id=m.chat_id WHERE cm.user_id=? AND ${notFutureScheduled}`;
  const myMemberRows = db.prepare(`SELECT * FROM chat_members WHERE chat_id IN (${myChats})`).all(me);
  const friendRows = db.prepare("SELECT * FROM friends WHERE user_id=? OR friend_id=?").all(me, me);
  let storyRows = db.prepare(
    `SELECT * FROM stories s
     WHERE s.user_id=?
        OR (
          (s.privacy='all' OR (s.privacy='friends' AND EXISTS(
             SELECT 1 FROM friends f WHERE f.user_id=s.user_id AND f.friend_id=?
               AND EXISTS(SELECT 1 FROM friends f2 WHERE f2.user_id=? AND f2.friend_id=s.user_id)
          )))
          AND (s.saved=1 OR s.created_at + s.duration_h*3600000 > ?)
        )`
  ).all(me, me, me, now()).filter((s) => s.user_id === me || Number(s.saved) !== 1 || ownerAllowsSavedStories(s.user_id, me));
  const visibleUserIds = new Set([me]);
  for (const m of myMemberRows) visibleUserIds.add(m.user_id);
  for (const f of friendRows) { visibleUserIds.add(f.user_id); visibleUserIds.add(f.friend_id); }
  for (const s of storyRows) visibleUserIds.add(s.user_id);
  const visibleIds = [...visibleUserIds].filter(Boolean);
  const hiddenSeen = hiddenLastSeenSet();
  /* last_seen в snapshot — только для ЛС-партнёров и взаимных друзей (не для
     всех участников групп/каналов); чужим из общих чатов не раскрываем активность. */
  const snapshotHiddenSeen = new Set(hiddenSeen);
  {
    const allowedSeen = new Set([me]);
    for (const id of [...directPartnersOf(me), ...mutualFriendIds(me), ...contactUserIdsOf(me)]) {
      if (id && id !== me && !isBlockedBetween(me, id)) allowedSeen.add(id);
    }
    for (const id of visibleIds) if (id && id !== me && !allowedSeen.has(id)) snapshotHiddenSeen.add(id);
  }
  const receiptOff = readReceiptsOffSet();
  const blockedIds = new Set();
  try {
    for (const r of db.prepare("SELECT blocked_user_id AS id FROM blocked_users WHERE user_id=? UNION SELECT user_id AS id FROM blocked_users WHERE blocked_user_id=?").all(me, me)) {
      blockedIds.add(String(r.id));
    }
  } catch { /* optional table */ }

  /* Приватные переключатели (hideLastSeen/readReceipts) отдаём только собеседникам
     по личным чатам, взаимным друзьям и контактам — как и в полном снапшоте. */
  const peerIds = [...new Set([...directPartnersOf(me), ...mutualFriendIds(me), ...contactUserIdsOf(me)])]
    .filter((id) => id && id !== me);
  const ownSettings = db.prepare("SELECT * FROM settings WHERE user_id=?").get(me);
  const peerSettings = peerIds.length
    ? db.prepare(`SELECT * FROM settings WHERE user_id IN (${peerIds.map(() => "?").join(",")})`).all(...peerIds)
    : [];

  /* Инкрементальный фильтр: только строки, изменённые после sinceTs.
     Для таблиц без updated_at используем created_at. */
  /* Профили ВСЕХ видимых пользователей отдаём и в инкрементальном снапшоте:
     иначе новый участник чата (его users.updated_at не менялся) приходил без профиля. */
  const incUsers = "";
  const incChats = isIncremental ? ` AND COALESCE(c.updated_at,0) > ?` : "";
  const incMembers = "";
  const incMessages = isIncremental ? ` AND MAX(COALESCE(m.created_at,0), COALESCE(m.updated_at,0)) > ?` : "";
  const incReads = isIncremental ? ` AND r.read_at > ?` : "";
  const incReactions = isIncremental ? ` AND r.created_at > ?` : "";
  const incSettings = isIncremental ? ` AND s.updated_at > ?` : "";
  const incPinned = isIncremental ? ` AND p.pinned_at > ?` : "";
  const incDrafts = isIncremental ? ` AND d.updated_at > ?` : "";
  const incVotes = isIncremental ? ` AND v.created_at > ?` : "";
  const incPinnedMsgs = isIncremental ? ` AND pm.pinned_at > ?` : "";
  const incArchived = isIncremental ? ` AND ac.archived_at > ?` : "";
  const incMuted = isIncremental ? ` AND mc.updated_at > ?` : "";
  const incFriends = isIncremental ? ` AND f.updated_at > ?` : "";
  const incStories = isIncremental ? ` AND s.created_at > ?` : "";
  const incStoryViews = isIncremental ? ` AND sv.viewed_at > ?` : "";
  const incDeliveries = isIncremental ? ` AND d.delivered_at > ?` : "";

  const userArgs = [...visibleIds];
  const chatArgs = isIncremental ? [me, me, sinceTs] : [me, me];
  const memberArgs = [me];
  const pinnedMsgArgs = isIncremental ? [me, me, sinceTs] : [me, me];
  const friendsArgs = isIncremental ? [me, me, sinceTs] : [me, me];
  const storiesArgs = isIncremental ? [me, me, now(), me, me, now(), sinceTs] : [me, me, now(), me, me, now()];
  const storyViewsArgs = isIncremental ? [me, me, sinceTs] : [me, me];
  const storyLikesArgs = isIncremental ? [me, me, sinceTs] : [me, me];
  const deliveriesArgs = isIncremental ? [me, sinceTs] : [me];
  const snapNow = now();
  const chatRows = db.prepare(`SELECT c.* FROM chats c JOIN chat_members m ON m.chat_id=c.id WHERE m.user_id=? AND NOT EXISTS (SELECT 1 FROM deleted_chats dc WHERE dc.user_id=? AND dc.chat_id=c.id)${incChats}`)
    .all(...chatArgs);
  let messages;
  let reads;
  let reactions;
  let votes;
  if (isIncremental) {
    messages = db.prepare(
      `SELECT m.* FROM messages m WHERE m.id IN (SELECT id FROM (SELECT id, ROW_NUMBER() OVER (PARTITION BY chat_id ORDER BY created_at DESC, rowid DESC) rn FROM messages WHERE chat_id IN (${myChats}) AND (created_at > ? OR updated_at > ?) AND (sender_id=? OR scheduled_ts IS NULL OR scheduled_ts<=?) AND (thread_post_id IS NULL OR thread_post_id='')) WHERE rn <= 500) AND NOT EXISTS (SELECT 1 FROM message_hides mh WHERE mh.message_id=m.id AND mh.user_id=?) ORDER BY m.created_at ASC, m.rowid ASC`
    ).all(me, sinceTs, sinceTs, me, snapNow, me);
    const msgChildArgs = [me, me, snapNow, sinceTs];
    reads = db.prepare(`SELECT r.* FROM message_reads r WHERE r.message_id IN (${myMessages})${incReads}`)
      .all(...msgChildArgs).filter((r) => r.user_id === me || !receiptOff.has(r.user_id));
    reactions = db.prepare(`SELECT r.* FROM reactions r WHERE r.message_id IN (${myMessages})${incReactions}`)
      .all(...msgChildArgs);
    votes = db.prepare(`SELECT v.* FROM poll_votes v WHERE v.message_id IN (${myMessages})${incVotes}`)
      .all(...msgChildArgs);
  } else {
    /* Полный снапшот: последние 500 сообщений на чат берём индексными запросами
       по каждому чату, не ранжируя всю историю пользователя через ROW_NUMBER(). */
    messages = snapshotQuery.loadFullSnapshotMessages(db, chatRows.map((c) => c.id), me, snapNow, 500);
    const fullIds = messages.map((m) => String(m.id));
    reads = snapshotQuery.loadRowsForMessageIds(db, "message_reads", fullIds)
      .filter((r) => r.user_id === me || !receiptOff.has(r.user_id));
    reactions = snapshotQuery.loadRowsForMessageIds(db, "reactions", fullIds);
    votes = snapshotQuery.loadRowsForMessageIds(db, "poll_votes", fullIds);
  }
  /* Чаты, удалённые пользователем «у меня»: скрыты из списка, пока не придёт новое сообщение. */
  try {
    const hiddenChatIds = new Set(db.prepare("SELECT chat_id FROM deleted_chats WHERE user_id=?").all(me).map((r) => String(r.chat_id)));
    if (hiddenChatIds.size) messages = messages.filter((m) => !hiddenChatIds.has(String(m.chat_id)));
  } catch { /* optional table */ }
  /* Заблокированные не видят чужих сообщений/реакций/прочтений/голосов даже
     после перезагрузки и полного снапшота (не только через WS). */
  messages = messages.filter((m) => !blockedIds.has(String(m.sender_id)));
  const visibleSnapshotMsgIds = new Set(messages.map((m) => String(m.id)));
  reads = reads.filter((r) => visibleSnapshotMsgIds.has(String(r.message_id)) && (String(r.user_id) === String(me) || !blockedIds.has(String(r.user_id))));
  reactions = reactions.filter((r) => visibleSnapshotMsgIds.has(String(r.message_id)) && (String(r.user_id) === String(me) || !blockedIds.has(String(r.user_id))));
  votes = votes.filter((v) => visibleSnapshotMsgIds.has(String(v.message_id)) && (String(v.user_id) === String(me) || !blockedIds.has(String(v.user_id))));
  /* Анонимные опросы: в снапшот другим участникам не отдаём реальные user_id
     (свой голос остаётся узнаваемым, остальные — обезличенные уникальные метки). */
  try {
    const anonPollIds = new Set();
    for (const m of messages) {
      if (!m || String(m.kind) !== "poll") continue;
      if (parseExtraSafe(m.extra).poll?.anonymous) anonPollIds.add(String(m.id));
    }
    if (anonPollIds.size) {
      votes = votes.map((v) => {
        if (!anonPollIds.has(String(v.message_id)) || String(v.user_id) === String(me)) return v;
        const anon = "anon:" + crypto.createHash("sha1").update(`${v.message_id}:${v.user_id}:${v.option_id}`).digest("hex").slice(0, 16);
        return { ...v, user_id: anon };
      });
    }
  } catch { /* noop */ }

  res.json({
    users: db.prepare(`SELECT u.* FROM users u WHERE u.id IN (${visibleIds.map(() => "?").join(",")})${incUsers}`)
      .all(...userArgs).map((u) => publicUser(u, snapshotHiddenSeen, String(u.id) === String(me))),
    chats: chatRows,
    members: db.prepare(`SELECT * FROM chat_members WHERE chat_id IN (${myChats})${incMembers}`)
      .all(...memberArgs),
    messages,
    reads,
    reactions,
    settings: [
      ...(ownSettings ? (isIncremental && ownSettings.updated_at <= sinceTs ? [] : [ownSettings]) : []),
      ...peerSettings.filter((r) => !isIncremental || r.updated_at > sinceTs).map(reducedSettingsRow),
    ],
    pinned: db.prepare("SELECT * FROM pinned_chats WHERE user_id=?").all(me).filter(p => !isIncremental || p.pinned_at > sinceTs),
    drafts: db.prepare("SELECT * FROM drafts WHERE user_id=?").all(me).filter(d => !isIncremental || d.updated_at > sinceTs),
    votes,
    pinnedMessages: db.prepare(
      `SELECT pm.* FROM pinned_messages pm WHERE pm.chat_id IN (${myChats})
         AND EXISTS (SELECT 1 FROM messages mx WHERE mx.id=pm.message_id)
         AND NOT EXISTS (SELECT 1 FROM message_hides mh WHERE mh.message_id=pm.message_id AND mh.user_id=?)${incPinnedMsgs}`
    ).all(...pinnedMsgArgs),
    archived: db.prepare("SELECT * FROM archived_chats WHERE user_id=?").all(me).filter(a => !isIncremental || a.archived_at > sinceTs),
    muted: db.prepare("SELECT * FROM muted_chats WHERE user_id=?").all(me).filter(m => !isIncremental || m.updated_at > sinceTs),
    friends: db.prepare(`SELECT f.* FROM friends f WHERE f.user_id=? OR f.friend_id=?${incFriends}`).all(...friendsArgs),
    stories: db.prepare(
      `SELECT * FROM stories s
       WHERE s.user_id=?
          OR (
            s.chat_id IS NOT NULL
            AND s.chat_id IN (SELECT chat_id FROM chat_members WHERE user_id=?)
            AND (s.saved=1 OR s.created_at + s.duration_h*3600000 > ?)
          )
          OR (
            s.chat_id IS NULL
            AND (
              s.privacy='all' OR (s.privacy='friends' AND EXISTS(
                SELECT 1 FROM friends f WHERE f.user_id=s.user_id AND f.friend_id=?
                  AND EXISTS(SELECT 1 FROM friends f2 WHERE f2.user_id=? AND f2.friend_id=s.user_id)
              ))
            )
            AND (s.saved=1 OR s.created_at + s.duration_h*3600000 > ?)
          )${incStories}`
    ).all(...storiesArgs).filter((s) => {
      const author = String(s.user_id);
      if (author !== String(me) && !s.chat_id && blockedIds.has(author)) return false;
      return author === String(me) || !!s.chat_id || Number(s.saved) !== 1 || ownerAllowsSavedStories(author, me);
    }),
    /* Просмотры и лайки чужих историй отдаём только собственные (для кольца и
       сердечка); полная статистика историй доступна лишь их автору. */
    storyViews: db.prepare(
      `SELECT sv.* FROM story_views sv JOIN stories s ON s.id=sv.story_id
       WHERE (s.user_id=? OR sv.user_id=?)${incStoryViews}`
    ).all(...storyViewsArgs),
    storyLikes: db.prepare(
      `SELECT sl.* FROM story_likes sl JOIN stories s ON s.id=sl.story_id
       WHERE (s.user_id=? OR sl.user_id=?)${isIncremental ? " AND sl.liked_at > ?" : ""}`
    ).all(...storyLikesArgs),
    deliveries: db.prepare(
      `SELECT d.* FROM message_deliveries d JOIN messages m ON m.id=d.message_id WHERE m.sender_id=?${incDeliveries}`
    ).all(...deliveriesArgs),
    /* Свои блокировки: клиент проверяет их локально (db.isBlocked) — без этого
       после перезагрузки баннер «Заблокирован» пропадал, а сообщение получало 403. */
    blocked: db.prepare("SELECT * FROM blocked_users WHERE user_id=?").all(me),
    contactNames: contactAliasesPayload(me),
    commentCounts: (() => {
      try {
        return db.prepare(
          `SELECT m.thread_post_id AS post_id, COUNT(*) AS count FROM messages m
           JOIN chat_members cm ON cm.chat_id=m.chat_id AND cm.user_id=?
           JOIN chats c ON c.id=m.chat_id AND c.type='channel'
           WHERE m.thread_post_id IS NOT NULL
             AND NOT EXISTS (SELECT 1 FROM message_hides mh WHERE mh.message_id=m.id AND mh.user_id=?)
             AND NOT EXISTS (SELECT 1 FROM blocked_users b WHERE (b.user_id=? AND b.blocked_user_id=m.sender_id) OR (b.blocked_user_id=? AND b.user_id=m.sender_id))
           GROUP BY m.thread_post_id ORDER BY MAX(m.created_at) DESC LIMIT 2000`
        ).all(me, me, me, me);
      } catch { return []; }
    })(),
    banned: (() => {
      try {
        return db.prepare(
          `SELECT b.chat_id, b.user_id, b.banned_at, b.reason FROM chat_bans b
           JOIN chat_members cm ON cm.chat_id=b.chat_id AND cm.user_id=? AND cm.role IN ('owner','admin')`
        ).all(me);
      } catch { return []; }
    })(),
    mutes: (() => {
      try {
        return db.prepare(
          `SELECT mo.chat_id, mo.user_id, mo.muted_until FROM chat_mutes mo
           JOIN chat_members cm ON cm.chat_id=mo.chat_id AND cm.user_id=?
           WHERE mo.user_id=? OR cm.role IN ('owner','admin')`
        ).all(me, me);
      } catch { return []; }
    })(),
    ts: now(),
  });
});

/* ---------- история аватаров и закреплённый канал профиля ---------- */
app.get("/api/users/:id/avatars", (req, res) => {
  try {
    const me = auth(req);
    if (!me) return res.status(401).json({ error: "unauthorized" });
    const targetId = String(req.params.id || "");
    const u = db.prepare("SELECT id, avatar, profile_avatars_visibility FROM users WHERE id=?").get(targetId);
    if (!u) return res.status(404).json({ error: "not found" });
    if (targetId !== me && isBlockedBetween(me, targetId)) return res.json({ current: null, visibility: "main", avatars: [] });
    const self = targetId === me;
    const visibility = normalizeAvatarVisibility(u.profile_avatars_visibility);
    if (!self && visibility !== "all") return res.json({ current: u.avatar ?? null, visibility, avatars: [] });
    const rows = db.prepare("SELECT id, avatar, created_at FROM user_avatars WHERE user_id=? ORDER BY created_at DESC LIMIT 12").all(targetId)
      .filter((r) => r.avatar && r.avatar !== u.avatar);
    res.json({ current: u.avatar ?? null, visibility, avatars: rows.map((r) => ({ id: r.id, avatar: r.avatar, created_at: r.created_at })) });
  } catch (e) {
    console.error("[users/avatars]", e?.message || e);
    res.json({ current: null, visibility: "main", avatars: [] });
  }
});
app.get("/api/users/:id/pinned-channel", (req, res) => {
  try {
    const me = auth(req);
    if (!me) return res.status(401).json({ error: "unauthorized" });
    const targetId = String(req.params.id || "");
    const u = db.prepare("SELECT id, pinned_channel_id, pinned_channel_visibility FROM users WHERE id=?").get(targetId);
    if (!u) return res.status(404).json({ error: "not found" });
    const self = targetId === me;
    const visibility = normalizePinnedChannelVisibility(u.pinned_channel_visibility);
    if (!self && isBlockedBetween(me, targetId)) return res.json({ pinnedChannel: null, visibility: "none" });
    if (!u.pinned_channel_id) return res.json({ pinnedChannel: null, visibility });
    if (!self) {
      if (visibility === "none") return res.json({ pinnedChannel: null, visibility });
      if (visibility === "friends") {
        const mutual = db.prepare("SELECT 1 FROM friends f1 JOIN friends f2 ON f2.user_id=f1.friend_id AND f2.friend_id=f1.user_id WHERE f1.user_id=? AND f1.friend_id=?").get(targetId, me);
        if (!mutual) return res.json({ pinnedChannel: null, visibility });
      }
    }
    if (!isOwnPublicChannel(targetId, u.pinned_channel_id)) return res.json({ pinnedChannel: null, visibility });
    const ch = db.prepare("SELECT id, title, description, avatar, privacy, invite_link FROM chats WHERE id=?").get(u.pinned_channel_id);
    if (!ch || ch.privacy !== "public") return res.json({ pinnedChannel: null, visibility });
    const members = Number(db.prepare("SELECT COUNT(*) AS n FROM chat_members WHERE chat_id=?").get(ch.id)?.n || 0);
    res.json({
      pinnedChannel: {
        id: ch.id, title: ch.title || "", description: ch.description || "", avatar: ch.avatar ?? null,
        slug: ch.invite_link || null, privacy: ch.privacy, members,
      },
      visibility,
    });
  } catch (e) {
    console.error("[users/pinned-channel]", e?.message || e);
    res.json({ pinnedChannel: null, visibility: "none" });
  }
});

/* --- одно сообщение (дозапрос больших вложений) --- */
app.get("/api/message/:id", (req, res) => {
  const me = auth(req);
  if (!me) return res.status(401).json({ error: "unauthorized" });
  const m = db.prepare(
    `SELECT m.* FROM messages m JOIN chat_members cm ON cm.chat_id=m.chat_id
     WHERE m.id=? AND cm.user_id=? AND NOT EXISTS (SELECT 1 FROM message_hides mh WHERE mh.message_id=m.id AND mh.user_id=?)
       AND NOT EXISTS (SELECT 1 FROM blocked_users b WHERE (b.user_id=? AND b.blocked_user_id=m.sender_id) OR (b.blocked_user_id=? AND b.user_id=m.sender_id))`
  ).get(req.params.id, me, me, me, me);
  if (!m) return res.status(404).json({ error: "not found" });
  if (String(m.sender_id) !== me && isFutureScheduledRow(m)) return res.status(404).json({ error: "not found" });
  res.json({ message: m });
});

/* Ветвистые ответы: получение всех ответов на сообщение (thread). */
app.get("/api/message/:id/replies", (req, res) => {
  const me = auth(req);
  if (!me) return res.status(401).json({ error: "unauthorized" });
  const limit = Math.max(1, Math.min(Number(req.query.limit) || 50, 200));
  const offset = Math.max(0, Number(req.query.offset) || 0);
  try {
    const replies = db.prepare(
      `SELECT m.* FROM messages m
       JOIN chat_members cm ON cm.chat_id=m.chat_id AND cm.user_id=?
       WHERE m.reply_to=? AND (m.sender_id=? OR m.scheduled_ts IS NULL OR m.scheduled_ts<=?)
         AND NOT EXISTS (SELECT 1 FROM message_hides mh WHERE mh.message_id=m.id AND mh.user_id=?)
         AND NOT EXISTS (SELECT 1 FROM blocked_users b WHERE (b.user_id=? AND b.blocked_user_id=m.sender_id) OR (b.blocked_user_id=? AND b.user_id=m.sender_id))
       ORDER BY m.created_at ASC, m.rowid ASC
       LIMIT ? OFFSET ?`
    ).all(me, req.params.id, me, now(), me, me, me, limit, offset);
    res.json({ replies, limit, offset });
  } catch (e) {
    res.status(500).json({ error: "internal error" });
  }
});

/* Поиск по всей истории чата (не только по локальному окну 500). */
app.get("/api/chats/:id/messages/search", (req, res) => {
  try {
    const me = auth(req);
    if (!me) return res.status(401).json({ error: "unauthorized" });
    const chatId = String(req.params.id || "");
    if (!db.prepare("SELECT 1 FROM chat_members WHERE chat_id=? AND user_id=?").get(chatId, me)) return res.status(403).json({ error: "not a member" });
    const q = searchIndex.normalizeSearchQuery(req.query.q);
    if (!q) return res.json({ messages: [] });
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit) || 50));
    const phrase = searchIndexAvailable ? searchIndex.ftsPhraseFor(q) : null;
    const messages = phrase
      ? db.prepare(
          `SELECT m.* FROM messages m
           JOIN messages_fts ON messages_fts.rowid = m.rowid
           WHERE m.chat_id=? AND m.kind IN ('text','image')
             AND (m.scheduled_ts IS NULL OR m.scheduled_ts<=?)
             AND NOT EXISTS (SELECT 1 FROM message_hides mh WHERE mh.message_id=m.id AND mh.user_id=?)
             AND NOT EXISTS (SELECT 1 FROM blocked_users b WHERE (b.user_id=? AND b.blocked_user_id=m.sender_id) OR (b.blocked_user_id=? AND b.user_id=m.sender_id))
             AND messages_fts MATCH ?
           ORDER BY m.created_at DESC, m.rowid DESC LIMIT ?`
        ).all(chatId, now(), me, me, me, phrase, limit)
      : db.prepare(
          `SELECT * FROM messages WHERE chat_id=? AND kind IN ('text','image')
             AND (scheduled_ts IS NULL OR scheduled_ts<=?)
             AND NOT EXISTS (SELECT 1 FROM message_hides mh WHERE mh.message_id=messages.id AND mh.user_id=?)
             AND NOT EXISTS (SELECT 1 FROM blocked_users b WHERE (b.user_id=? AND b.blocked_user_id=messages.sender_id) OR (b.blocked_user_id=? AND b.user_id=messages.sender_id))
             AND instr(ulower(COALESCE(text,'')), ?) > 0
           ORDER BY created_at DESC, rowid DESC LIMIT ?`
        ).all(chatId, now(), me, me, me, q, limit);
    res.json({ messages });
  } catch (e) {
    console.error("Chat search error:", e);
    res.status(500).json({ error: "internal error" });
  }
});

/* Поиск сообщений по всем моим чатам (для глобального поиска). */
app.get("/api/messages/search", (req, res) => {
  try {
    const me = auth(req);
    if (!me) return res.status(401).json({ error: "unauthorized" });
    const q = searchIndex.normalizeSearchQuery(req.query.q);
    if (!q) return res.json({ messages: [] });
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit) || 50));
    const phrase = searchIndexAvailable ? searchIndex.ftsPhraseFor(q) : null;
    const matchClause = phrase ? "messages_fts MATCH ?" : "instr(ulower(COALESCE(m.text,'')), ?) > 0";
    const matchArg = phrase || q;
    const messages = db.prepare(`
      SELECT m.id, m.chat_id, m.text, m.kind, m.created_at,
        CASE WHEN c.type='direct' THEN COALESCE((
          SELECT u2.name FROM chat_members cm2 JOIN users u2 ON u2.id=cm2.user_id
          WHERE cm2.chat_id=c.id AND cm2.user_id<>? LIMIT 1
        ), 'Избранное') ELSE c.title END AS chat_title,
        c.type AS chat_type
      FROM messages m
      ${phrase ? "JOIN messages_fts ON messages_fts.rowid = m.rowid" : ""}
      JOIN chat_members cm ON cm.chat_id=m.chat_id
      JOIN chats c ON c.id=m.chat_id
      WHERE cm.user_id=? AND m.kind IN ('text','image')
        AND (m.scheduled_ts IS NULL OR m.scheduled_ts<=?)
        AND NOT EXISTS (SELECT 1 FROM message_hides mh WHERE mh.message_id=m.id AND mh.user_id=?)
        AND NOT EXISTS (SELECT 1 FROM blocked_users b WHERE (b.user_id=? AND b.blocked_user_id=m.sender_id) OR (b.blocked_user_id=? AND b.user_id=m.sender_id))
        AND ${matchClause}
      ORDER BY m.created_at DESC, m.rowid DESC LIMIT ?
    `).all(me, me, now(), me, me, me, matchArg, limit);
    res.json({ messages });
  } catch (e) {
    console.error("Global message search error:", e);
    res.status(500).json({ error: "internal error" });
  }
});

/* Полная история чата для экспорта (до 100k сообщений). */
app.get("/api/chats/:id/messages/export", (req, res) => {
  try {
    const me = auth(req);
    if (!me) return res.status(401).json({ error: "unauthorized" });
    const chatId = String(req.params.id || "");
    if (!db.prepare("SELECT 1 FROM chat_members WHERE chat_id=? AND user_id=?").get(chatId, me)) return res.status(403).json({ error: "not a member" });
    /* Без file_data: экспорт текстовый, а инлайн-вложения по 16 МБ × 100k сообщений
       могли положить процесс сериализацией. */
    const messages = db.prepare(
      `SELECT id, chat_id, sender_id, kind, text, file_name, file_mime, file_ref, created_at, reply_to,
              edited, forwarded_from, extra, scheduled_ts, thread_post_id, send_at, ttl, updated_at
         FROM messages WHERE chat_id=? AND (sender_id=? OR scheduled_ts IS NULL OR scheduled_ts<=?)
         AND NOT EXISTS (SELECT 1 FROM message_hides mh WHERE mh.message_id=messages.id AND mh.user_id=?)
         AND NOT EXISTS (SELECT 1 FROM blocked_users b WHERE (b.user_id=? AND b.blocked_user_id=messages.sender_id) OR (b.blocked_user_id=? AND b.user_id=messages.sender_id))
       ORDER BY created_at ASC, rowid ASC LIMIT 100000`
    ).all(chatId, me, now(), me, me, me);
    res.json({ messages, truncated: messages.length >= 100000 });
  } catch (e) {
    console.error("Chat export error:", e);
    res.status(500).json({ error: "internal error" });
  }
});

/* Постраничная история сообщений чата (для записей старше 500 из snapshot). */
app.get("/api/chats/:id/messages", (req, res) => {
  try {
    const me = auth(req);
    if (!me) return res.status(401).json({ error: "unauthorized" });
    const chatId = String(req.params.id || "");
    if (!chatId) return res.status(400).json({ error: "bad chat id" });
    if (!db.prepare("SELECT 1 FROM chat_members WHERE chat_id=? AND user_id=?").get(chatId, me)) {
      return res.status(403).json({ error: "not a member" });
    }
    const limit = Math.min(200, Math.max(1, parseInt(req.query.limit) || 100));
    const beforeTs = Number(req.query.before_ts || 0) || 0;
    const beforeId = String(req.query.before_id || "");
    const t = now();
    const notFuture = "(sender_id=? OR scheduled_ts IS NULL OR scheduled_ts<=?) AND (thread_post_id IS NULL OR thread_post_id='') AND NOT EXISTS (SELECT 1 FROM message_hides mh WHERE mh.message_id=messages.id AND mh.user_id=?) AND NOT EXISTS (SELECT 1 FROM blocked_users b WHERE (b.user_id=? AND b.blocked_user_id=messages.sender_id) OR (b.blocked_user_id=? AND b.user_id=messages.sender_id))";
    let rows;
    if (beforeTs > 0) {
      const br = beforeId ? db.prepare("SELECT rowid FROM messages WHERE id=? AND chat_id=?").get(beforeId, chatId) : null;
      if (br) {
        rows = db.prepare(`SELECT * FROM messages WHERE chat_id=? AND ${notFuture} AND (created_at < ? OR (created_at = ? AND rowid < ?)) ORDER BY created_at DESC, rowid DESC LIMIT ?`)
          .all(chatId, me, t, me, me, me, beforeTs, beforeTs, br.rowid, limit + 1);
      } else {
        rows = db.prepare(`SELECT * FROM messages WHERE chat_id=? AND ${notFuture} AND created_at < ? ORDER BY created_at DESC, rowid DESC LIMIT ?`)
          .all(chatId, me, t, me, me, me, beforeTs, limit + 1);
      }
    } else {
      rows = db.prepare(`SELECT * FROM messages WHERE chat_id=? AND ${notFuture} ORDER BY created_at DESC, rowid DESC LIMIT ?`)
        .all(chatId, me, t, me, me, me, limit + 1);
    }
    const hasMore = rows.length > limit;
    const messages = rows.slice(0, limit).reverse();
    const ids = messages.map((m) => m.id);
    let reactions = [], votes = [], reads = [];
    if (ids.length) {
      const ph = ids.map(() => "?").join(",");
      const blocked = blockedRelationIds(me);
      const visible = (x) => String(x.user_id) === String(me) || !blocked.has(String(x.user_id));
      reactions = db.prepare(`SELECT * FROM reactions WHERE message_id IN (${ph})`).all(...ids).filter(visible);
      votes = db.prepare(`SELECT * FROM poll_votes WHERE message_id IN (${ph})`).all(...ids).filter(visible);
      const receiptOff = readReceiptsOffSet();
      reads = db.prepare(`SELECT * FROM message_reads WHERE message_id IN (${ph})`).all(...ids)
        .filter((r) => visible(r) && (r.user_id === me || !receiptOff.has(r.user_id)));
    }
    res.json({ messages, reactions, votes, reads, hasMore });
  } catch (e) {
    console.error("Chat history error:", e);
    res.status(500).json({ error: "internal error" });
  }
});

/* Комментарии к посту (ветка): сообщения с thread_post_id=postId в том же чате.
   Полный набор как у обычных сообщений: реакции, голоса опросов, прочтения. */
app.get("/api/message/:id/comments", (req, res) => {
  try {
    const me = auth(req);
    if (!me) return res.status(401).json({ error: "unauthorized" });
    const postId = String(req.params.id || "");
    const post = db.prepare(
      `SELECT m.id, m.chat_id FROM messages m JOIN chat_members cm ON cm.chat_id=m.chat_id AND cm.user_id=?
       JOIN chats c ON c.id=m.chat_id
       WHERE m.id=? AND c.type='channel' AND (m.thread_post_id IS NULL OR m.thread_post_id='')`
    ).get(me, postId);
    if (!post) return res.status(404).json({ error: "post not found" });
    const limit = Math.min(500, Math.max(1, parseInt(req.query.limit) || 200));
    const beforeTs = Number(req.query.before_ts || 0) || 0;
    const t = now();
    const baseArgs = [me, t, me, me, me];
    const rows = beforeTs > 0
      ? db.prepare(
          `SELECT * FROM messages WHERE thread_post_id=? AND (sender_id=? OR scheduled_ts IS NULL OR scheduled_ts<=?)
             AND NOT EXISTS (SELECT 1 FROM message_hides mh WHERE mh.message_id=messages.id AND mh.user_id=?)
             AND NOT EXISTS (SELECT 1 FROM blocked_users b WHERE (b.user_id=? AND b.blocked_user_id=messages.sender_id) OR (b.blocked_user_id=? AND b.user_id=messages.sender_id))
             AND created_at < ? ORDER BY created_at DESC, rowid DESC LIMIT ?`
        ).all(postId, ...baseArgs, beforeTs, limit + 1)
      : db.prepare(
          `SELECT * FROM messages WHERE thread_post_id=? AND (sender_id=? OR scheduled_ts IS NULL OR scheduled_ts<=?)
             AND NOT EXISTS (SELECT 1 FROM message_hides mh WHERE mh.message_id=messages.id AND mh.user_id=?)
             AND NOT EXISTS (SELECT 1 FROM blocked_users b WHERE (b.user_id=? AND b.blocked_user_id=messages.sender_id) OR (b.blocked_user_id=? AND b.user_id=messages.sender_id))
             ORDER BY created_at DESC, rowid DESC LIMIT ?`
        ).all(postId, ...baseArgs, limit + 1);
    const hasMore = rows.length > limit;
    const comments = rows.slice(0, limit).reverse();
    const ids = comments.map((m) => m.id);
    let reactions = [], votes = [], reads = [];
    if (ids.length) {
      const ph = ids.map(() => "?").join(",");
      const blocked = blockedRelationIds(me);
      const visible = (x) => String(x.user_id) === String(me) || !blocked.has(String(x.user_id));
      reactions = db.prepare(`SELECT * FROM reactions WHERE message_id IN (${ph})`).all(...ids).filter(visible);
      votes = db.prepare(`SELECT * FROM poll_votes WHERE message_id IN (${ph})`).all(...ids).filter(visible);
      const receiptOff = readReceiptsOffSet();
      reads = db.prepare(`SELECT * FROM message_reads WHERE message_id IN (${ph})`).all(...ids)
        .filter((r) => visible(r) && (r.user_id === me || !receiptOff.has(r.user_id)));
    }
    res.json({ postId, comments, reactions, votes, reads, hasMore });
  } catch (e) {
    console.error("Comments error:", e);
    res.status(500).json({ error: "internal error" });
  }
});

/* Статистика канала/группы — только владельцу/админам. */
app.get("/api/chats/:id/stats", (req, res) => {
  try {
    const me = auth(req);
    if (!me) return res.status(401).json({ error: "unauthorized" });
    const chatId = String(req.params.id || "");
    const role = db.prepare("SELECT role FROM chat_members WHERE chat_id=? AND user_id=?").get(chatId, me)?.role;
    if (role !== "owner" && role !== "admin") return res.status(403).json({ error: "only managers can view stats" });
    const chat = db.prepare("SELECT type, title, created_at FROM chats WHERE id=?").get(chatId);
    if (!chat) return res.status(404).json({ error: "chat not found" });
    const n = (sql, ...args) => Number(db.prepare(sql).get(...args)?.n || 0);
    const t = now();
    res.json({
      stats: {
        type: chat.type, title: chat.title, created_at: Number(chat.created_at) || 0,
        members: n("SELECT COUNT(*) n FROM chat_members WHERE chat_id=?", chatId),
        joined7d: n("SELECT COUNT(*) n FROM chat_members WHERE chat_id=? AND joined_at > ?", chatId, t - 7 * 86400000),
        joined30d: n("SELECT COUNT(*) n FROM chat_members WHERE chat_id=? AND joined_at > ?", chatId, t - 30 * 86400000),
        posts: n("SELECT COUNT(*) n FROM messages WHERE chat_id=? AND (thread_post_id IS NULL OR thread_post_id='')", chatId),
        comments: n("SELECT COUNT(*) n FROM messages WHERE chat_id=? AND thread_post_id IS NOT NULL", chatId),
        reactions: n("SELECT COUNT(*) n FROM reactions r JOIN messages m ON m.id=r.message_id WHERE m.chat_id=?", chatId),
        stories: n("SELECT COUNT(*) n FROM stories WHERE chat_id=? AND created_at + duration_h*3600000 > ?", chatId, t),
        liveNow: n("SELECT COUNT(*) n FROM chat_lives WHERE chat_id=? AND status='live'", chatId),
        livesTotal: n("SELECT COUNT(*) n FROM chat_lives WHERE chat_id=?", chatId),
        banned: n("SELECT COUNT(*) n FROM chat_bans WHERE chat_id=?", chatId),
        muted: n("SELECT COUNT(*) n FROM chat_mutes WHERE chat_id=? AND (muted_until=0 OR muted_until>?)", chatId, t),
      },
    });
  } catch (e) {
    console.error("Stats error:", e);
    res.status(500).json({ error: "internal error" });
  }
});

/* ================= ПРЯМЫЕ ТРАНСЛЯЦИИ В КАНАЛАХ/ГРУППАХ ================= */
const liveViewers = new Map(); // liveId -> Set<userId>
function liveViewerCount(liveId) { return (liveViewers.get(String(liveId)) || new Set()).size; }
function activeLiveOf(chatId) {
  try {
    return db.prepare("SELECT * FROM chat_lives WHERE chat_id=? AND status='live' ORDER BY started_at DESC LIMIT 1").get(chatId) || null;
  } catch { return null; }
}
function broadcastLive(chatId, payload, actorId = "") {
  try {
    const actor = String(actorId || payload?.comment?.user_id || payload?.userId || payload?.live?.host_id || payload?.host_id || "");
    const members = chatMembersOf(chatId).filter((uid) => !actor || String(uid) === actor || !isBlockedBetween(actor, uid));
    broadcastAudience(members, payload);
  } catch { /* noop */ }
}
/** Убирает пользователя из счётчиков зрителей всех эфиров чата (бан/исключение). */
function removeUserFromChatLives(chatId, userId) {
  try {
    for (const live of db.prepare("SELECT id FROM chat_lives WHERE chat_id=?").all(chatId)) {
      const set = liveViewers.get(String(live.id));
      if (!set) continue;
      if (userId === "*") {
        liveViewers.delete(String(live.id));
        broadcastLive(chatId, { t: "live", kind: "viewers", liveId: live.id, chatId, count: 0 }, live.host_id);
        continue;
      }
      if (set.delete(String(userId))) {
        broadcastLive(chatId, { t: "live", kind: "viewers", liveId: live.id, chatId, count: set.size }, live.host_id);
      }
    }
  } catch { /* noop */ }
}
app.get("/api/chats/:id/live", (req, res) => {
  try {
    const me = auth(req);
    if (!me) return res.status(401).json({ error: "unauthorized" });
    const chatId = String(req.params.id || "");
    if (!db.prepare("SELECT 1 FROM chat_members WHERE chat_id=? AND user_id=?").get(chatId, me)) return res.status(403).json({ error: "not a member" });
    const live = activeLiveOf(chatId);
    if (!live || isBlockedBetween(me, live.host_id)) return res.json({ live: null, comments: [], viewers: 0 });
    const blocked = blockedRelationIds(me);
    const comments = db.prepare("SELECT * FROM live_comments WHERE live_id=? ORDER BY created_at DESC LIMIT 100").all(live.id).reverse()
      .filter((c) => String(c.user_id) === String(me) || !blocked.has(String(c.user_id)));
    const host = db.prepare("SELECT id, name, avatar FROM users WHERE id=?").get(live.host_id);
    res.json({ live: { ...live, host_name: host?.name || "", host_avatar: host?.avatar || null }, comments, viewers: liveViewerCount(live.id) });
  } catch (e) { res.status(500).json({ error: "internal error" }); }
});
app.post("/api/chats/:id/live/start", (req, res) => {
  try {
    const me = auth(req);
    if (!me) return res.status(401).json({ error: "unauthorized" });
    const chatId = String(req.params.id || "");
    const role = db.prepare("SELECT role FROM chat_members WHERE chat_id=? AND user_id=?").get(chatId, me)?.role;
    if (role !== "owner" && role !== "admin") return res.status(403).json({ error: "only managers can start live" });
    if (isChatFrozen(chatId)) return res.status(423).json({ error: "Чат заморожен администратором" });
    const title = String((req.body || {}).title || "").trim().slice(0, 120);
    /* Один активный эфир на чат: предыдущий закрываем. */
    for (const old of db.prepare("SELECT id FROM chat_lives WHERE chat_id=? AND status='live'").all(chatId)) {
      db.prepare("UPDATE chat_lives SET status='ended', ended_at=? WHERE id=?").run(now(), old.id);
      liveViewers.delete(String(old.id));
      broadcastLive(chatId, { t: "live", kind: "ended", liveId: old.id, chatId }, me);
    }
    const id = crypto.randomUUID();
    const startedAt = now();
    db.prepare("INSERT INTO chat_lives(id,chat_id,host_id,title,status,started_at,ended_at,peak_viewers) VALUES(?,?,?,?, 'live', ?, 0, 0)")
      .run(id, chatId, me, title, startedAt);
    const host = db.prepare("SELECT id, name, avatar FROM users WHERE id=?").get(me);
    const live = { id, chat_id: chatId, host_id: me, title, status: "live", started_at: startedAt, ended_at: 0, peak_viewers: 0, host_name: host?.name || "", host_avatar: host?.avatar || null };
    broadcastLive(chatId, { t: "live", kind: "started", chatId, live }, me);
    /* Уведомляем всех подписчиков/участников чата о начале эфира (кроме ведущего). */
    try {
      const recipients = db.prepare("SELECT user_id FROM chat_members WHERE chat_id=? AND user_id<>?").all(chatId, me)
        .map((r) => String(r.user_id))
        .filter((uid) => uid && !isBlockedBetween(uid, me)
          && !db.prepare("SELECT 1 FROM muted_chats WHERE user_id=? AND chat_id=?").get(uid, chatId)
          && (() => { const ns = notifSettingsFor(uid); return ns.notifications && notifTypeAllowed(ns.prefs, "live"); })());
      if (recipients.length) {
        const hostName = String(host?.name || "MAXandra");
        const liveTitleRu = title || "Прямой эфир";
        const liveTitleEn = title || "Live stream";
        const preview = `Прямой эфир: ${liveTitleRu}`;
        const previewEn = `Live stream: ${liveTitleEn}`;
        const chat = db.prepare("SELECT title FROM chats WHERE id=?").get(chatId);
        notifyNewMessage(chatId, "live-" + id, recipients, hostName, preview, me, "live", previewEn).catch((err) => console.error("[live notify] error:", err));
        for (const uid of recipients) {
          const en = notifLangFor(uid) === "en";
          createNotification(uid, "live", String(chat?.title || hostName), en ? previewEn : preview, { chatId, liveId: id, senderId: me, senderName: hostName }).catch((err) => console.error("[live notification] error:", err));
        }
        broadcastAudience(recipients, { t: "info", info: { chatId, senderId: me, senderName: hostName, preview, kind: "live", liveId: id }, src: null });
      }
    } catch (e) { console.error("[live notify] error:", e); }
    res.json({ live });
  } catch (e) { res.status(500).json({ error: "internal error" }); }
});
app.post("/api/live/:id/end", (req, res) => {
  try {
    const me = auth(req);
    if (!me) return res.status(401).json({ error: "unauthorized" });
    const live = db.prepare("SELECT * FROM chat_lives WHERE id=?").get(req.params.id);
    if (!live) return res.status(404).json({ error: "live not found" });
    const role = db.prepare("SELECT role FROM chat_members WHERE chat_id=? AND user_id=?").get(live.chat_id, me)?.role;
    if (String(live.host_id) !== me && role !== "owner" && role !== "admin") return res.status(403).json({ error: "forbidden" });
    db.prepare("UPDATE chat_lives SET status='ended', ended_at=?, peak_viewers=MAX(peak_viewers, ?) WHERE id=?").run(now(), liveViewerCount(live.id), live.id);
    liveViewers.delete(String(live.id));
    broadcastLive(live.chat_id, { t: "live", kind: "ended", liveId: live.id, chatId: live.chat_id }, live.host_id);
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: "internal error" }); }
});
app.post("/api/live/:id/join", (req, res) => {
  const me = auth(req);
  if (!me) return res.status(401).json({ error: "unauthorized" });
  const live = db.prepare("SELECT * FROM chat_lives WHERE id=?").get(req.params.id);
  if (!live || live.status !== "live") return res.status(404).json({ error: "live not found" });
  if (!db.prepare("SELECT 1 FROM chat_members WHERE chat_id=? AND user_id=?").get(live.chat_id, me)) return res.status(403).json({ error: "not a member" });
  if (isBlockedBetween(me, live.host_id)) return res.status(403).json({ error: "blocked" });
  const leaving = !!(req.body || {}).leave;
  let set = liveViewers.get(String(live.id));
  if (!set) { set = new Set(); liveViewers.set(String(live.id), set); }
  if (leaving) set.delete(me); else if (String(live.host_id) !== me) set.add(me);
  const count = set.size;
  if (count > Number(live.peak_viewers || 0)) db.prepare("UPDATE chat_lives SET peak_viewers=? WHERE id=?").run(count, live.id);
  broadcastLive(live.chat_id, { t: "live", kind: "viewers", liveId: live.id, chatId: live.chat_id, count }, live.host_id);
  res.json({ ok: true, viewers: count });
});
app.post("/api/live/:id/comment", (req, res) => {
  const me = auth(req);
  if (!me) return res.status(401).json({ error: "unauthorized" });
  const live = db.prepare("SELECT * FROM chat_lives WHERE id=?").get(req.params.id);
  if (!live || live.status !== "live") return res.status(404).json({ error: "live not found" });
  if (!db.prepare("SELECT 1 FROM chat_members WHERE chat_id=? AND user_id=?").get(live.chat_id, me)) return res.status(403).json({ error: "not a member" });
  if (isBlockedBetween(me, live.host_id)) return res.status(403).json({ error: "blocked" });
  if (isChatFrozen(live.chat_id)) return res.status(423).json({ error: "Чат заморожен администратором" });
  if (isChatMuted(live.chat_id, me)) return res.status(403).json({ error: "Вы заглушены в этом чате" });
  const text = String((req.body || {}).text || "").trim().slice(0, 500);
  if (!text) return res.status(400).json({ error: "empty comment" });
  const id = crypto.randomUUID();
  const createdAt = now();
  db.prepare("INSERT INTO live_comments(id,live_id,user_id,text,created_at) VALUES(?,?,?,?,?)").run(id, live.id, me, text, createdAt);
  const u = db.prepare("SELECT name, avatar FROM users WHERE id=?").get(me);
  const comment = { id, live_id: live.id, user_id: me, text, created_at: createdAt, name: u?.name || "", avatar: u?.avatar || null };
  broadcastLive(live.chat_id, { t: "live", kind: "comment", liveId: live.id, chatId: live.chat_id, comment }, me);
  res.json({ comment });
});
app.post("/api/live/:id/react", (req, res) => {
  const me = auth(req);
  if (!me) return res.status(401).json({ error: "unauthorized" });
  const live = db.prepare("SELECT * FROM chat_lives WHERE id=?").get(req.params.id);
  if (!live || live.status !== "live") return res.status(404).json({ error: "live not found" });
  if (!db.prepare("SELECT 1 FROM chat_members WHERE chat_id=? AND user_id=?").get(live.chat_id, me)) return res.status(403).json({ error: "not a member" });
  if (isBlockedBetween(me, live.host_id)) return res.status(403).json({ error: "blocked" });
  if (isChatFrozen(live.chat_id)) return res.status(423).json({ error: "Чат заморожен администратором" });
  if (isChatMuted(live.chat_id, me)) return res.status(403).json({ error: "Вы заглушены в этом чате" });
  const emoji = String((req.body || {}).emoji || "").trim();
  if (!emoji || emoji.length > 32) return res.status(400).json({ error: "bad emoji" });
  const u = db.prepare("SELECT name FROM users WHERE id=?").get(me);
  broadcastLive(live.chat_id, { t: "live", kind: "react", liveId: live.id, chatId: live.chat_id, userId: me, name: u?.name || "", emoji }, me);
  res.json({ ok: true });
});

/* Перевод сообщения. Требует TRANSLATE_API_KEY в окружении.
   Поддерживает Yandex Translate API. Результат кэшируется в extra.translated. */
app.post("/api/message/:id/translate", async (req, res) => {
  const me = auth(req);
  if (!me) return res.status(401).json({ error: "unauthorized" });
  const { target_lang } = req.body || {};
  if (!target_lang) return res.status(400).json({ error: "target_lang требуется" });
  const lang = String(target_lang);
  if (!/^[a-z]{2,5}(-[A-Za-z]{2,4})?$/.test(lang)) return res.status(400).json({ error: "bad target_lang" });
  try {
    const m = db.prepare(
      `SELECT m.* FROM messages m JOIN chat_members cm ON cm.chat_id=m.chat_id
       WHERE m.id=? AND cm.user_id=? AND NOT EXISTS (SELECT 1 FROM message_hides mh WHERE mh.message_id=m.id AND mh.user_id=?)
         AND NOT EXISTS (SELECT 1 FROM blocked_users b WHERE (b.user_id=? AND b.blocked_user_id=m.sender_id) OR (b.blocked_user_id=? AND b.user_id=m.sender_id))`
    ).get(req.params.id, me, me, me, me);
    if (!m) return res.status(404).json({ error: "сообщение не найдено" });
    if (String(m.sender_id) !== me && isFutureScheduledRow(m)) return res.status(404).json({ error: "сообщение не найдено" });
    if (!m.text) return res.status(400).json({ error: "сообщение не содержит текста" });

    const ex = parseExtraSafe(m.extra);
    if (ex.translated && ex.translated[lang]) {
      return res.json({ translated: ex.translated[lang], from_cache: true });
    }

    const TRANSLATE_API_KEY = process.env.TRANSLATE_API_KEY || "";
    const TRANSLATE_API_URL = process.env.TRANSLATE_API_URL || "";
    const TRANSLATE_API_PROVIDER = process.env.TRANSLATE_API_PROVIDER || "yandex";

    let translatedText = "";
    if (TRANSLATE_API_KEY && TRANSLATE_API_URL) {
      if (TRANSLATE_API_PROVIDER === "yandex") {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 8000);
        try {
          const response = await fetch(TRANSLATE_API_URL, {
            method: "POST",
            headers: { "Authorization": `Api-Key ${TRANSLATE_API_KEY}`, "Content-Type": "application/json" },
            body: JSON.stringify({ texts: [m.text], targetLanguageCode: lang }),
            signal: ctrl.signal,
          });
          if (!response.ok) return res.status(502).json({ error: "переводчик недоступен" });
          const data = await response.json();
          if (data.translations && data.translations[0] && data.translations[0].text) {
            translatedText = String(data.translations[0].text);
          }
        } finally { clearTimeout(timer); }
      }
    } else {
      /* Переводчик не настроен — возвращаем исходный текст с пометкой, НЕ кэшируем. */
      return res.json({ translated: `[перевод недоступен] ${m.text}`, from_cache: false });
    }
    /* Ошибку/пустой ответ не кэшируем (раньше пустой перевод оставался навсегда). */
    if (!translatedText) return res.status(502).json({ error: "переводчик вернул пустой ответ" });

    /* Мержим extra заново из БД: между чтением и записью могли прийти delivery/scheduled-поля. */
    const freshEx = parseExtraSafe(db.prepare("SELECT extra FROM messages WHERE id=?").get(m.id)?.extra);
    const newExtra = JSON.stringify({ ...freshEx, translated: { ...freshEx.translated, [lang]: translatedText } });
    db.prepare("UPDATE messages SET extra=? WHERE id=?").run(newExtra, m.id);

    res.json({ translated: translatedText, from_cache: false });
  } catch (e) {
    res.status(500).json({ error: "internal error" });
  }
});

/* забытые недописанные загрузки (*.part / *.meta во временной папке) чистим через 30 минут */
setInterval(() => {
  try {
    const t = now() - 30 * 60 * 1000;
    for (const f of fs.readdirSync(UPLOADS_TMP)) {
      if (!f.endsWith(".part") && !f.endsWith(".meta")) continue;
      const p = path.join(UPLOADS_TMP, f);
      if (fs.statSync(p).mtimeMs < t) {
        fs.unlinkSync(p);
        /* B4: файл удалён таймером — освободить слот параллельной загрузки, если числился */
        const uploadId = f.slice(0, 36);
        if (/^[0-9a-f-]{36}$/.test(uploadId)) releaseActiveUpload(uploadId);
      }
    }
  } catch { /* игнорируем */ }
}, 5 * 60 * 1000);

/* --- кому адресована операция -------------------------------------------
 * Раньше любое изменение уходило всем открытым сокетам: участники чужих
 * чатов получали тексты сообщений, галочки и реакции. Теперь аудитория
 * считается ДО применения операции (для delete/remove нужны ещё существующие
 * строки), а рассылка идёт только этим пользователям. */
function chatMembersOf(chatId) {
  if (!chatId) return [];
  return db.prepare("SELECT user_id FROM chat_members WHERE chat_id=?").all(chatId).map((r) => r.user_id);
}
function chatPartnersOf(userId) {
  if (!userId) return [];
  return db.prepare(
    `SELECT DISTINCT other.user_id FROM chat_members mine
     JOIN chat_members other ON other.chat_id=mine.chat_id
     WHERE mine.user_id=? AND other.user_id<>?`
  ).all(userId, userId).map((r) => r.user_id);
}
function messageChatOf(messageId) {
  if (!messageId) return null;
  const r = db.prepare("SELECT chat_id FROM messages WHERE id=?").get(messageId);
  return r ? r.chat_id : null;
}
function storyOf(storyId) {
  if (!storyId) return null;
  return db.prepare("SELECT user_id, privacy, chat_id FROM stories WHERE id=?").get(storyId) ?? null;
}
function friendsOf(userId) {
  if (!userId) return [];
  /* Только взаимная дружба: односторонняя заявка не должна раскрывать
     friends-only истории (снапшот тоже требует взаимность). */
  return db.prepare(
    "SELECT f.friend_id FROM friends f JOIN friends f2 ON f2.user_id=f.friend_id AND f2.friend_id=f.user_id WHERE f.user_id=?"
  ).all(userId).map((r) => r.friend_id).filter((id) => !isBlockedBetween(userId, id));
}
function audienceFor(op) {
  return realtimeAudience.opAudience(op, {
    chatMembers: chatMembersOf,
    chatPartnersOf,
    directPartnersOf,
    messageChat: messageChatOf,
    story: storyOf,
    friendsOf,
  });
}
function sendToUsers(userIds, msg, except) {
  const ids = userIds instanceof Set ? userIds : new Set(userIds);
  if (!ids.size) return;
  const payload = JSON.stringify(msg);
  /* Идём по карте presence (userId -> сокеты этого инстанса) вместо скана
     всех wss.clients: раньше каждый broadcast обходил всех онлайн-клиентов.
     Сокета нет в карте (офлайн/чужой инстанс) — просто пропускаем. */
  for (const uid of ids) {
    const sockets = localPresence.get(uid);
    if (!sockets) continue;
    for (const c of sockets) {
      if (c === except || c.readyState !== 1) continue;
      c.send(payload);
    }
  }
}
function broadcastAudience(audience, msg, except) {
  if (audience === null) broadcast(msg, except);
  else sendToUsers(audience, msg, except);
}
/** JSON-объект из строки/значения; null, массивы и мусор превращаются в {}. */
function parseJsonObject(raw) {
  try {
    const v = typeof raw === "string" ? JSON.parse(raw || "{}") : raw;
    return v && typeof v === "object" && !Array.isArray(v) ? v : {};
  } catch { return {}; }
}
/** Урезанные настройки: чужим клиентам нужны только приватные переключатели. */
function reducedSettingsRow(row) {
  const prefs = prefsFromRow(row);
  return {
    user_id: row.user_id,
    prefs: JSON.stringify({ hideLastSeen: prefs.hideLastSeen, readReceipts: prefs.readReceipts }),
  };
}
function prefsFromRow(row) {
  if (!row || !row.prefs) return {};
  return parseJsonObject(row.prefs);
}
function readReceiptsEnabledFor(userId) {
  const row = db.prepare("SELECT prefs FROM settings WHERE user_id=?").get(userId);
  return prefsFromRow(row).readReceipts !== false;
}
/* Кэш обоих sets из одного скана settings на 60 с: раньше каждый снапшот и
   presence-рассылка делали полный скан таблицы с JSON-парсингом prefs. */
let prefsSetsCache = null;
function prefsSets() {
  const t = Date.now();
  if (prefsSetsCache && t - prefsSetsCache.at < 60000) return prefsSetsCache;
  const hidden = new Set();
  const receiptsOff = new Set();
  for (const row of db.prepare("SELECT user_id, prefs FROM settings").all()) {
    const p = prefsFromRow(row);
    if (p.hideLastSeen === true) hidden.add(row.user_id);
    if (p.readReceipts === false) receiptsOff.add(row.user_id);
  }
  prefsSetsCache = { at: t, hidden, receiptsOff };
  return prefsSetsCache;
}
function readReceiptsOffSet() { return prefsSets().receiptsOff; }
function hiddenLastSeenSet() { return prefsSets().hidden; }
/** Публичный профиль: скрываем точное время входа, если пользователь просил. */
function publicUser(row, hiddenSeen, self = false) {
  const u = pub(row, self);
  if (hiddenSeen && hiddenSeen.has(u.id)) u.last_seen = 0;
  return u;
}

/* ---------- контактные имена: синхронизация и разрешение по номеру ---------- */
function normalizePhoneKey(value) {
  const raw = String(value || "").trim();
  if (!raw) return "";
  const normalized = normalizePhone(raw);
  const digits = normalized.slice(1);
  return digits.length >= 7 && digits.length <= 16 ? normalized : "";
}
/** Карта user_id → контактное имя для владельца: явные имена + телефонная книга
 *  (имя из контактов применяется, если номер привязан к аккаунту). Сравниваем
 *  по полному каноническому E.164, чтобы разные страны с одинаковым хвостом
 *  (например +7 912… и +1 912…) не путались. */
function buildContactAliases(ownerId) {
  const out = new Map();
  try {
    for (const r of db.prepare("SELECT target_user_id, name, updated_at FROM contact_names WHERE owner_id=?").all(ownerId)) {
      if (r.name && String(r.name).trim()) out.set(String(r.target_user_id), { name: String(r.name).trim(), ts: Number(r.updated_at || 0) });
    }
    const phones = db.prepare("SELECT phone, name, updated_at FROM phone_contacts WHERE owner_id=?").all(ownerId);
    if (phones.length) {
      const byPhone = new Map();
      for (const r of phones) {
        const key = normalizePhoneKey(r.phone);
        if (key && r.name && String(r.name).trim()) byPhone.set(key, { name: String(r.name).trim(), ts: Number(r.updated_at || 0) });
      }
      if (byPhone.size) {
        for (const u of db.prepare("SELECT id, phone FROM users WHERE phone IS NOT NULL AND phone<>''").all()) {
          const key = normalizePhoneKey(u.phone);
          const hit = key ? byPhone.get(key) : null;
          if (!hit) continue;
          const cur = out.get(String(u.id));
          /* Побеждает более свежее имя: обновлённая запись телефонной книги подхватывается,
             а ручное переименование после неё — нет. */
          if (!cur || hit.ts >= cur.ts) out.set(String(u.id), hit);
        }
      }
    }
  } catch { /* таблицы ещё не созданы — пусто */ }
  return out;
}
function contactAliasesPayload(ownerId) {
  return [...buildContactAliases(ownerId).entries()].map(([user_id, v]) => ({ user_id, name: v.name }));
}
function contactAliasOf(ownerId, targetId) {
  if (!ownerId || !targetId) return null;
  const hit = buildContactAliases(ownerId).get(String(targetId));
  return hit ? hit.name : null;
}

/* ---------- мьют/бан участников каналов и групп ---------- */
function isChatBanned(chatId, userId) {
  if (!chatId || !userId) return false;
  try { return !!db.prepare("SELECT 1 FROM chat_bans WHERE chat_id=? AND user_id=?").get(chatId, userId); } catch { return false; }
}
function isChatMuted(chatId, userId) {
  if (!chatId || !userId) return false;
  try {
    const r = db.prepare("SELECT muted_until FROM chat_mutes WHERE chat_id=? AND user_id=?").get(chatId, userId);
    if (!r) return false;
    return Number(r.muted_until || 0) === 0 || Number(r.muted_until) > now();
  } catch { return false; }
}
function isChatFrozen(chatId) {
  if (!chatId) return false;
  try { return !!db.prepare("SELECT 1 FROM chat_flags WHERE chat_id=? AND frozen=1").get(chatId); } catch { return false; }
}

/* Можно ли прикрепить file_ref в своё сообщение: файл принадлежит мне
   или уже расшарен в чате, участником которого я являюсь (пересылка). */
function canAttachFileRef(fileRef, me) {
  if (!/^[0-9a-f-]{36}$/.test(String(fileRef))) return false;
  try {
    const meta = JSON.parse(fs.readFileSync(path.join(UPLOADS_DIR, `${fileRef}.meta`), "utf8"));
    if (meta && meta.owner === me) return true;
  } catch { /* нет метаданных/файла — проверяем расшаренность ниже */ }
  const shared = db.prepare("SELECT 1 FROM messages m JOIN chat_members cm ON cm.chat_id = m.chat_id WHERE cm.user_id = ? AND (m.file_ref = ? OR m.extra LIKE ?) LIMIT 1").get(me, fileRef, `%"file_ref":"${fileRef}"%`);
  return !!shared;
}
/* Для публично индексируемых ассетов (видеоаватар, музыка, обои) принимать можно
   только СВОЙ загруженный файл: иначе участник приватного чата превращал чужое
   вложение в глобально доступный ассет через свой профиль/публичный чат. */
function ownsFileRef(fileRef, me) {
  if (!/^[0-9a-f-]{36}$/.test(String(fileRef))) return false;
  try {
    const meta = JSON.parse(fs.readFileSync(path.join(UPLOADS_DIR, `${fileRef}.meta`), "utf8"));
    return !!(meta && meta.owner === me);
  } catch { return false; }
}

/* --- синхронизация операций --- */
app.post("/api/sync", async (req, res) => {
  const me = auth(req);
  if (!me) return res.status(401).json({ error: "unauthorized" });
  const { op } = req.body || {};
  /* info/уведомления строим только на сервере; src — лишь идентификатор
     клиента для подавления эха, ограничиваем длину и алфавит. */
  const src = typeof (req.body && req.body.src) === "string" && /^[A-Za-z0-9_.:-]{1,64}$/.test(req.body.src)
    ? req.body.src : null;
  if (!op || !op.kind) return res.status(400).json({ error: "bad op" });
  /* Канонизируем все алиасы идентификаторов до любых проверок: авторизация,
     applyOp и audienceFor обязаны видеть одни и те же цели операции. */
  const normErr = normalizeSyncOp(op);
  if (normErr) return res.status(400).json({ error: normErr });
  const opRow = op.row && typeof op.row === "object" ? op.row : op;
  let audience = null;
  let serverInfo = null;
  let serverInfoRecipients = [];
  let outOp = op;
  let outAudience = null;
  let memberNewOwner = null;
  let memberLeaveOutcome = null;
  try {
    /* Замороженный администратором чат не принимает новые сообщения. */
    if (op.kind === "msg.upsert") {
      const flag = db.prepare("SELECT frozen FROM chat_flags WHERE chat_id=?").get(opRow.chat_id);
      if (flag && flag.frozen === 1) {
        return res.status(423).json({ error: "Чат заморожен администратором: отправка сообщений запрещена" });
      }
    }

    /* --- проверка прав и защита от подмены авторства ---------------------
     * Клиент присылает операцию от своего имени, поэтому все «личные»
     * идентификаторы принудительно заменяем на текущего пользователя, а для
     * сообщений проверяем членство в чате. Иначе любой мог бы поставить
     * галочку прочтения другому человеку или записать сообщение в чужой чат. */
    const memberOf = (chatId) => !!chatId && chatMembersOf(chatId).includes(me);
    /* Роль текущего пользователя в чате и проверка «менеджер» (owner/admin).
       Раньше сервер проверял только членство: любой участник мог повышать себя,
       удалять чат и публиковать в каналы. */
    const roleOf = (chatId) => {
      if (!chatId) return null;
      const r = db.prepare("SELECT role FROM chat_members WHERE chat_id=? AND user_id=?").get(chatId, me);
      return r ? String(r.role || "member") : null;
    };
    const isManagerOf = (chatId) => { const r = roleOf(chatId); return r === "owner" || r === "admin"; };
    const chatTypeOf = (chatId) => {
      const r = db.prepare("SELECT type, privacy, invite_link FROM chats WHERE id=?").get(chatId);
      return r || null;
    };
    /* Заблокирован ли собеседник в этом личном чате (в любую сторону). */
    const directBlocked = (chatId) => {
      const c = chatTypeOf(chatId);
      if (!c || c.type !== "direct") return false;
      const other = db.prepare("SELECT user_id FROM chat_members WHERE chat_id=? AND user_id<>?").get(chatId, me);
      return !!other && isBlockedBetween(me, other.user_id);
    };
    const requireMessageAccess = (messageId) => {
      const chatId = messageChatOf(messageId);
      if (!chatId || !memberOf(chatId)) return false;
      return true;
    };
    switch (op.kind) {
      case "delivery.add":
        /* Подтверждения доставки принимаются только по WebSocket от самого
           получателя — иначе можно было бы подделать «доставлено» чужим людям. */
        return res.status(400).json({ error: "delivery acks are accepted via websocket only" });
      case "msg.upsert":
      case "pinmsg.add":
        if (op.kind === "pinmsg.add") {
          if (!memberOf(opRow.chat_id)) return res.status(403).json({ error: "not a member" });
          if (chatTypeOf(opRow.chat_id)?.type !== "direct" && !isManagerOf(opRow.chat_id)) {
            return res.status(403).json({ error: "only managers can pin" });
          }
          if (messageChatOf(opRow.message_id) !== String(opRow.chat_id)) {
            return res.status(400).json({ error: "message is not in this chat" });
          }
          opRow.pinned_by = me;
          op.pinned_by = me;
          break;
        }
        if (!memberOf(opRow.chat_id)) return res.status(403).json({ error: "not a member" });
        if (String(opRow.id || "").length > 128 || String(opRow.chat_id || "").length > 128) return res.status(400).json({ error: "bad id" });
        if (opRow.reply_to != null && (typeof opRow.reply_to !== "string" || opRow.reply_to.length > 128)) return res.status(400).json({ error: "bad reply_to" });
        if (opRow.forwarded_from != null && (typeof opRow.forwarded_from !== "string" || opRow.forwarded_from.length > 255)) return res.status(400).json({ error: "bad forwarded_from" });
        if (opRow.created_at != null) {
          const ct = Number(opRow.created_at), t = now();
          if (!Number.isFinite(ct) || ct <= 0) return res.status(400).json({ error: "bad created_at" });
          opRow.created_at = Math.min(t + 300000, Math.max(t - 30 * 86400000, Math.floor(ct)));
          if (op.row) op.row.created_at = opRow.created_at;
        }
        {
          /* В каналах публиковать посты могут только owner/admin; комментарии
             в ветке под постом могут писать все подписчики, кроме замьюченных. */
          const cht = chatTypeOf(opRow.chat_id);
          const threadPostId = opRow.thread_post_id == null ? "" : String(opRow.thread_post_id);
          if (cht && cht.type === "channel" && !threadPostId && !isManagerOf(opRow.chat_id)) {
            return res.status(403).json({ error: "only channel admins can post" });
          }
          if (threadPostId) {
            /* Комментарии есть только у постов каналов: в группах и личных чатах ветка не нужна. */
            if (!cht || cht.type !== "channel") return res.status(400).json({ error: "comments are only available in channels" });
            const parent = db.prepare("SELECT id, chat_id, thread_post_id FROM messages WHERE id=?").get(threadPostId);
            if (!parent || String(parent.chat_id) !== String(opRow.chat_id)) return res.status(404).json({ error: "post not found" });
            if (parent.thread_post_id) return res.status(400).json({ error: "nested comments are not allowed" });
            op.thread_post_id = threadPostId;
            if (op.row && op.row !== opRow) opRow.thread_post_id = threadPostId;
          }
          if (opRow.thread_post_id !== undefined && opRow.thread_post_id !== null && typeof opRow.thread_post_id !== "string") {
            return res.status(400).json({ error: "bad thread_post_id" });
          }
          if (opRow.thread_post_id != null && String(opRow.thread_post_id).length > 128) return res.status(400).json({ error: "bad thread_post_id" });
          /* Замьюченный участник/подписчик не пишет ни посты, ни комментарии. */
          if (isChatMuted(opRow.chat_id, me)) return res.status(403).json({ error: "Вы заглушены в этом чате и не можете писать" });
          if (isChatBanned(opRow.chat_id, me)) return res.status(403).json({ error: "Вы заблокированы в этом чате" });
          /* Перезапись существующего сообщения разрешена только его автору. */
          const prev = db.prepare("SELECT sender_id, chat_id, extra, scheduled_ts FROM messages WHERE id=?").get(opRow.id);
          if (cht && cht.type === "direct" && directBlocked(opRow.chat_id)) {
            /* Заблокированный пользователь не может писать/менять сообщения в личном чате. */
            return res.status(403).json({ error: "blocked" });
          }
          if (prev) {
            if (String(prev.sender_id) !== me) return res.status(403).json({ error: "not your message" });
            if (String(prev.chat_id) !== String(opRow.chat_id)) return res.status(400).json({ error: "chat mismatch" });
            const prevAt = Number(parseExtraSafe(prev.extra).scheduledAt) || Number(prev.scheduled_ts) || 0;
            if (prevAt > now()) {
              const incomingEx = typeof opRow.extra === "string" ? parseExtraSafe(opRow.extra) : {};
              if (!opRow.extra || Number(incomingEx.scheduledAt) !== prevAt) {
                return res.status(400).json({ error: "cannot change schedule" });
              }
            }
          }
          if (typeof opRow.text === "string" && opRow.text.length > 1000000) {
            return res.status(413).json({ error: "Сообщение слишком длинное" });
          }
          if (opRow.text != null && typeof opRow.text !== "string") return res.status(400).json({ error: "bad text" });
          if (opRow.extra != null && (typeof opRow.extra !== "string" || opRow.extra.length > 100000)) {
            return res.status(413).json({ error: "extra too large" });
          }
          if (typeof opRow.extra === "string" && opRow.extra.trim()) {
            let exParsed;
            try { exParsed = JSON.parse(opRow.extra); } catch { return res.status(400).json({ error: "bad extra" }); }
            if (!exParsed || typeof exParsed !== "object" || Array.isArray(exParsed)) return res.status(400).json({ error: "bad extra" });
          }
          if (opRow.kind != null) {
            if (typeof opRow.kind !== "string" || !["text", "image", "video", "voice", "audio", "file", "poll", "sticker", "album", "gif", "location"].includes(opRow.kind)) {
              return res.status(400).json({ error: "bad kind" });
            }
          }
          if (String(opRow.kind ?? "text") === "album") {
            let aex;
            try { aex = typeof opRow.extra === "string" ? JSON.parse(opRow.extra) : opRow.extra; } catch { aex = null; }
            const media = aex && Array.isArray(aex.media) ? aex.media : null;
            if (!media || media.length < 1 || media.length > 10) return res.status(400).json({ error: "bad album" });
            for (const item of media) {
              if (!item || typeof item !== "object" || Array.isArray(item)) return res.status(400).json({ error: "bad album" });
              if (typeof item.file_ref !== "string" || !/^[0-9a-f-]{36}$/.test(item.file_ref)) return res.status(400).json({ error: "bad album" });
              if (typeof item.mime !== "string" || !/^(image|video)\//.test(item.mime)) return res.status(400).json({ error: "bad album" });
              if (item.name != null && (typeof item.name !== "string" || item.name.length > 255)) return res.status(400).json({ error: "bad album" });
              if (!canAttachFileRef(item.file_ref, me)) return res.status(403).json({ error: "file_ref forbidden" });
            }
          }
          if (String(opRow.kind ?? "text") === "poll") {
            const pollErr = validatePollExtra(opRow.extra);
            if (pollErr) return res.status(400).json({ error: pollErr });
          }
          if (String(opRow.kind ?? "text") === "location") {
            let lex;
            try { lex = JSON.parse(String(opRow.extra || "")); } catch { lex = null; }
            const loc = lex && lex.location;
            if (!loc || !Number.isFinite(Number(loc.lat)) || !Number.isFinite(Number(loc.lng)) ||
                Math.abs(Number(loc.lat)) > 90 || Math.abs(Number(loc.lng)) > 180) {
              return res.status(400).json({ error: "bad location" });
            }
          }
          if (String(opRow.kind ?? "text") === "gif") {
            let gex;
            try { gex = JSON.parse(String(opRow.extra || "")); } catch { gex = null; }
            const gifUrl = String(gex?.gif?.url || "");
            if (!/^https:\/\/(?:media\d*\.tenor\.com|media\d*\.giphy\.com|i\.giphy\.com)\//.test(gifUrl) || gifUrl.length > 1000) {
              return res.status(400).json({ error: "bad gif" });
            }
          }
          if (opRow.file_data != null && (typeof opRow.file_data !== "string" || opRow.file_data.length > 16000000)) {
            return res.status(413).json({ error: "file_data too large" });
          }
          /* Инлайн-вложение — только data:-URL (base64): javascript:/vbscript: в
             file_data выполнялся бы в href карточки файла в нативном WebView. */
          if (typeof opRow.file_data === "string" && opRow.file_data.length > 0 &&
              !isSafeInlineFileData(opRow.file_data)) {
            return res.status(400).json({ error: "bad file_data" });
          }
          if (opRow.file_name != null && (typeof opRow.file_name !== "string" || opRow.file_name.length > 255)) {
            return res.status(400).json({ error: "bad file_name" });
          }
          if (opRow.file_mime != null && (typeof opRow.file_mime !== "string" || opRow.file_mime.length > 128)) {
            return res.status(400).json({ error: "bad file_mime" });
          }
          /* Подсадка чужого file_ref: файл должен принадлежать отправителю или
             уже быть расшарен в чате, участником которого он является. */
          if (opRow.file_ref && !canAttachFileRef(String(opRow.file_ref), me)) {
            return res.status(403).json({ error: "file_ref forbidden" });
          }
          opRow.sender_id = me;
          op.sender_id = me;
        }
        break;
      case "msg.hide": {
        const mid = op.id ?? opRow.id;
        const prev = db.prepare("SELECT chat_id FROM messages WHERE id=?").get(mid);
        if (!prev) return res.status(403).json({ error: "not a member" });
        const mChat = String(prev.chat_id);
        if (!memberOf(mChat)) return res.status(403).json({ error: "not a member" });
        const cht = chatTypeOf(mChat);
        const cnt = Number(db.prepare("SELECT COUNT(*) AS n FROM chat_members WHERE chat_id=?").get(mChat)?.n || 0);
        if (cht && cht.type === "direct" && cnt <= 1) return res.status(403).json({ error: "saved chat" });
        op.user_id = me; opRow.user_id = me;
        op.hidden_at = now(); opRow.hidden_at = op.hidden_at;
        break;
      }
      case "msg.update":
      case "msg.delete": {
        const mid = op.id ?? opRow.id;
        if (op.kind === "msg.update" && opRow.thread_post_id !== undefined) return res.status(400).json({ error: "cannot change thread" });
        const prev = db.prepare("SELECT sender_id, chat_id, kind, extra, scheduled_ts FROM messages WHERE id=?").get(mid);
        if (!prev) return res.status(403).json({ error: "not a member" });
        const mChat = String(prev.chat_id);
        if (!memberOf(mChat)) return res.status(403).json({ error: "not a member" });
        if (op.kind === "msg.update") {
          const flag = db.prepare("SELECT frozen FROM chat_flags WHERE chat_id=?").get(mChat);
          if (flag && flag.frozen === 1) return res.status(423).json({ error: "chat is frozen" });
          if (directBlocked(mChat)) return res.status(403).json({ error: "blocked" });
          if (isChatMuted(mChat, me)) return res.status(403).json({ error: "Вы заглушены в этом чате" });
          const prevAt = Number(parseExtraSafe(prev.extra).scheduledAt) || Number(prev.scheduled_ts) || 0;
          if (prevAt > now() && op.extra != null) {
            const incomingAt = Number(parseExtraSafe(op.extra).scheduledAt);
            if (incomingAt !== prevAt) return res.status(400).json({ error: "cannot change schedule" });
          }
        }
        if (String(prev.sender_id) !== me) {
          const mType = chatTypeOf(mChat)?.type;
          const mRole = roleOf(mChat);
          const canModerate = op.kind === "msg.delete" && (mType === "group" || mType === "channel") && (mRole === "owner" || mRole === "admin" || mRole === "moderator");
          if (!canModerate) return res.status(403).json({ error: "not your message" });
        }
        if (op.kind === "msg.update") {
          /* Редактирование: те же капы и защита file_ref, что и при отправке
             (раньше msg.update принимал мегабайты text/extra без проверок и
             позволял подсадить чужой file_ref). */
          if (op.text != null && (typeof op.text !== "string" || op.text.length > 1000000)) {
            return res.status(413).json({ error: "Сообщение слишком длинное" });
          }
          if (op.fileName != null && (typeof op.fileName !== "string" || op.fileName.length > 255)) return res.status(400).json({ error: "bad fileName" });
          if (op.fileMime != null && (typeof op.fileMime !== "string" || op.fileMime.length > 128)) return res.status(400).json({ error: "bad fileMime" });
          if (op.fileData != null && (typeof op.fileData !== "string" || op.fileData.length > 16000000)) {
            return res.status(413).json({ error: "fileData too large" });
          }
          if (typeof op.fileData === "string" && op.fileData.length > 0 && !isSafeInlineFileData(op.fileData)) {
            return res.status(400).json({ error: "bad fileData" });
          }
          if (op.extra != null && (typeof op.extra !== "string" || op.extra.length > 100000)) {
            return res.status(413).json({ error: "extra too large" });
          }
          if (typeof op.extra === "string" && op.extra.trim()) {
            let exParsed;
            try { exParsed = JSON.parse(op.extra); } catch { return res.status(400).json({ error: "bad extra" }); }
            if (!exParsed || typeof exParsed !== "object" || Array.isArray(exParsed)) return res.status(400).json({ error: "bad extra" });
          }
          if (String(prev.kind) === "poll" && op.extra != null) {
            const pollErr = validatePollExtra(op.extra);
            if (pollErr) return res.status(400).json({ error: pollErr });
          }
          const fr = op.fileRef ?? op.file_ref ?? null;
          if (fr != null) {
            if (typeof fr !== "string" || !canAttachFileRef(fr, me)) return res.status(403).json({ error: "file_ref forbidden" });
            op.fileRef = fr;
          }
        }
        break;
      }
      case "pinmsg.del": {
        const pinChat = String(opRow.chat_id ?? op.chat_id ?? "");
        if (!memberOf(pinChat) || !requireMessageAccess(opRow.message_id ?? op.message_id)) {
          return res.status(403).json({ error: "not a member" });
        }
        if (chatTypeOf(pinChat)?.type !== "direct" && !isManagerOf(pinChat)) {
          return res.status(403).json({ error: "only managers can pin" });
        }
        break;
      }
      case "react.set":
      case "react.del": {
        if (!requireMessageAccess(opRow.message_id)) return res.status(403).json({ error: "not a member" });
        const reactChat = messageChatOf(opRow.message_id);
        if (directBlocked(reactChat)) return res.status(403).json({ error: "blocked" });
        if (isChatFrozen(reactChat)) return res.status(423).json({ error: "chat is frozen" });
        if (isChatMuted(reactChat, me)) return res.status(403).json({ error: "Вы заглушены в этом чате" });
        if (op.kind === "react.set") {
          const emoji = opRow.emoji;
          if (typeof emoji !== "string" || !emoji.trim() || emoji.length > 32) return res.status(400).json({ error: "bad emoji" });
          opRow.emoji = emoji; op.emoji = emoji;
        }
        opRow.user_id = me; op.user_id = me;
        break;
      }
      case "vote.set":
      case "vote.del": {
        if (!requireMessageAccess(opRow.message_id)) return res.status(403).json({ error: "not a member" });
        const voteChat = messageChatOf(opRow.message_id);
        if (directBlocked(voteChat)) return res.status(403).json({ error: "blocked" });
        if (isChatFrozen(voteChat)) return res.status(423).json({ error: "chat is frozen" });
        if (isChatMuted(voteChat, me)) return res.status(403).json({ error: "Вы заглушены в этом чате" });
        const pollMsg = db.prepare("SELECT kind, extra, scheduled_ts FROM messages WHERE id=?").get(opRow.message_id);
        if (!pollMsg || pollMsg.kind !== "poll") return res.status(400).json({ error: "not a poll" });
        if (Number(pollMsg.scheduled_ts || 0) > now()) return res.status(404).json({ error: "message not found" });
        const pollExtra = parseExtraSafe(pollMsg.extra);
        const pollOpts = Array.isArray(pollExtra.poll?.options) ? pollExtra.poll.options : [];
        if (op.kind === "vote.set") {
          const oid = opRow.option_id;
          if (typeof oid !== "string" || !oid || oid.length > 128) return res.status(400).json({ error: "bad option" });
          if (!pollOpts.some((o) => String(o?.id ?? o) === oid)) return res.status(400).json({ error: "bad option" });
          opRow.option_id = oid; op.option_id = oid;
        } else if (opRow.option_id != null && !pollOpts.some((o) => String(o?.id ?? o) === String(opRow.option_id))) {
          return res.status(400).json({ error: "bad option" });
        }
        opRow.user_id = me; op.user_id = me;
        break;
      }
      case "poll.addOption": {
        const mid = String(opRow.message_id ?? op.message_id ?? "");
        if (!mid || !requireMessageAccess(mid)) return res.status(403).json({ error: "not a member" });
        const voteChat = messageChatOf(mid);
        if (directBlocked(voteChat)) return res.status(403).json({ error: "blocked" });
        if (isChatFrozen(voteChat)) return res.status(423).json({ error: "chat is frozen" });
        if (isChatMuted(voteChat, me)) return res.status(403).json({ error: "Вы заглушены в этом чате" });
        const pollMsg = db.prepare("SELECT kind, extra, scheduled_ts FROM messages WHERE id=?").get(mid);
        if (!pollMsg || pollMsg.kind !== "poll") return res.status(400).json({ error: "not a poll" });
        if (Number(pollMsg.scheduled_ts || 0) > now()) return res.status(404).json({ error: "message not found" });
        const pollData = parseExtraSafe(pollMsg.extra).poll;
        if (!pollData || pollData.allowAddOptions === false) return res.status(403).json({ error: "poll options are locked" });
        const opts = Array.isArray(pollData.options) ? pollData.options : [];
        if (opts.length >= 20) return res.status(400).json({ error: "too many options" });
        const oid = String(opRow.option_id ?? op.option_id ?? "");
        const text = String(opRow.text ?? op.text ?? "").trim();
        if (!oid || oid.length > 64 || opts.some((o) => String(o?.id ?? o) === oid)) return res.status(400).json({ error: "bad option" });
        if (!text || text.length > 300) return res.status(400).json({ error: "bad option text" });
        opRow.message_id = mid; op.message_id = mid;
        opRow.option_id = oid; op.option_id = oid;
        opRow.text = text; op.text = text;
        break;
      }
      case "read.add": {
        const rows = Array.isArray(op.rows) ? op.rows : [];
        if (rows.length > 2000) return res.status(413).json({ error: "too many rows" });
        const filtered = rows.filter((r) => {
          if (!r || typeof r.message_id !== "string" || !requireMessageAccess(r.message_id)) return false;
          const rChat = messageChatOf(r.message_id);
          return !(chatTypeOf(rChat)?.type === "direct" && directBlocked(rChat));
        }).slice(0, 1000);
        if (!filtered.length) return res.json({ ok: true, skipped: true });
        op.rows = filtered.map((r) => ({ ...r, user_id: me }));
        break;
      }
      case "pin.set":
      case "pin.del":
      case "archive.set":
      case "archive.del":
      case "mute.set":
      case "mute.del":
      case "draft.set":
      case "draft.del":
        if (!memberOf(opRow.chat_id ?? op.chat_id)) return res.status(403).json({ error: "not a member" });
        if (op.kind === "draft.set") {
          /* applyOp читает поля через g() (row ?? плоские): проверяем оба варианта,
             иначе row:{} + text на верхнем уровне обходил лимит 100 КБ. */
          const dt = opRow.text !== undefined ? opRow.text : op.text;
          if (dt != null && (typeof dt !== "string" || dt.length > 100000)) return res.status(413).json({ error: "draft too large" });
          if (opRow && typeof opRow === "object") opRow.text = dt;
          op.text = dt;
        }
        opRow.user_id = me; op.user_id = me;
        break;
      case "settings.upsert":
        if (opRow.prefs != null && (typeof opRow.prefs !== "string" || opRow.prefs.length > 20000)) {
          return res.status(413).json({ error: "prefs too large" });
        }
        if (typeof opRow.prefs === "string" && opRow.prefs.trim()) {
          let prefsParsed;
          try { prefsParsed = JSON.parse(opRow.prefs); } catch { return res.status(400).json({ error: "bad prefs" }); }
          if (!prefsParsed || typeof prefsParsed !== "object" || Array.isArray(prefsParsed)) return res.status(400).json({ error: "bad prefs" });
        }
        if (opRow.theme != null && (typeof opRow.theme !== "string" || opRow.theme.length > 32)) return res.status(400).json({ error: "bad theme" });
        opRow.user_id = me; op.user_id = me;
        break;
      case "member.add": {
        const cid = opRow.chat_id ?? op.chat_id;
        const targetId = opRow.user_id ?? op.user_id;
        if (!cid || !targetId) return res.status(400).json({ error: "bad member.add" });
        if (chatTypeOf(cid)?.type === "direct") return res.status(403).json({ error: "direct chat membership is fixed" });
        if (targetId === me) {
          /* Само-вступление: только по верной ссылке-приглашению или в публичный
             group/channel. В ЛИЧНЫЙ чат (direct) посторонний вступить не может даже
             по известному chat_id (privacy у direct = 'public' по умолчанию). */
          if (isChatBanned(cid, me)) return res.status(403).json({ error: "Вы заблокированы в этом чате" });
          if (!memberOf(cid)) {
            const cht = chatTypeOf(cid);
            if (!cht) return res.status(404).json({ error: "chat not found" });
            if (cht.type !== "group" && cht.type !== "channel") {
              return res.status(403).json({ error: "invite required" });
            }
            const link = String(op.inviteLink ?? opRow.inviteLink ?? op.invite_link ?? "");
            const linkOk = !!cht.invite_link && !!link && String(cht.invite_link).toLowerCase() === normLink(link).toLowerCase();
            if (!linkOk && cht.privacy !== "public") return res.status(403).json({ error: "invite required" });
            const flag = db.prepare("SELECT frozen FROM chat_flags WHERE chat_id=?").get(cid);
            if (flag && flag.frozen === 1) return res.status(423).json({ error: "chat is frozen" });
            const cnt = db.prepare("SELECT COUNT(*) n FROM chat_members WHERE chat_id=?").get(cid)?.n || 0;
            if (cnt >= 500) return res.status(413).json({ error: "chat is full" });
          }
          opRow.role = "member";
          op.role = "member";
        } else {
          /* Добавление другого человека — только менеджер чата; owner назначить нельзя. */
          if (!isManagerOf(cid)) return res.status(403).json({ error: "only chat managers can add members" });
          if (!db.prepare("SELECT 1 FROM users WHERE id=?").get(targetId)) return res.status(404).json({ error: "user not found" });
          if (isChatBanned(cid, targetId)) return res.status(403).json({ error: "Пользователь заблокирован в этом чате — сначала разблокируйте" });
          const cnt = db.prepare("SELECT COUNT(*) n FROM chat_members WHERE chat_id=?").get(cid)?.n || 0;
          if (cnt >= 500) return res.status(413).json({ error: "chat is full" });
          const want = String(opRow.role ?? op.role ?? "member");
          const safeRole = want === "owner" ? "member" : (want === "admin" && roleOf(cid) === "owner" ? "admin" : (want === "admin" ? "member" : "member"));
          opRow.role = safeRole;
          op.role = safeRole;
        }
        break;
      }
      case "member.role": {
        const cid = opRow.chat_id ?? op.chat_id;
        const targetId = opRow.user_id ?? op.user_id;
        if (!cid || !targetId) return res.status(400).json({ error: "bad member.role" });
        if (chatTypeOf(cid)?.type === "direct") return res.status(403).json({ error: "direct chat membership is fixed" });
        if (roleOf(cid) !== "owner") return res.status(403).json({ error: "only owner can change roles" });
        const newRole = String(opRow.role ?? op.role ?? "");
        if (newRole === "owner") return res.status(403).json({ error: "cannot assign owner role" });
        if (newRole !== "admin" && newRole !== "moderator" && newRole !== "member") return res.status(400).json({ error: "bad role" });
        const targetRole = db.prepare("SELECT role FROM chat_members WHERE chat_id=? AND user_id=?").get(cid, targetId)?.role;
        if (targetRole === "owner") return res.status(403).json({ error: "cannot change owner role" });
        break;
      }
      case "member.tag": {
        const cid = opRow.chat_id ?? op.chat_id;
        const targetId = opRow.user_id ?? op.user_id;
        if (!cid || !targetId) return res.status(400).json({ error: "bad member.tag" });
        if (chatTypeOf(cid)?.type === "direct") return res.status(403).json({ error: "direct chat membership is fixed" });
        if (!isManagerOf(cid)) return res.status(403).json({ error: "only chat managers can change tags" });
        const targetRole = db.prepare("SELECT role FROM chat_members WHERE chat_id=? AND user_id=?").get(cid, targetId)?.role;
        if (!targetRole) return res.status(404).json({ error: "member not found" });
        if (targetRole === "owner" && roleOf(cid) !== "owner") return res.status(403).json({ error: "cannot change owner tag" });
        if (targetRole === "owner") return res.status(403).json({ error: "cannot change owner tag" });
        const tag = String(opRow.tag ?? op.tag ?? "").replace(/[\r\n\t]+/g, " ").trim().slice(0, 24);
        op.tag = tag;
        if (opRow) opRow.tag = tag;
        break;
      }
      case "member.remove": {
        const cid = opRow.chat_id ?? op.chat_id;
        const targetId = opRow.user_id ?? op.user_id;
        if (!cid || !targetId) return res.status(400).json({ error: "bad member.remove" });
        if (chatTypeOf(cid)?.type === "direct") return res.status(403).json({ error: "direct chat membership is fixed" });
        const targetRole = db.prepare("SELECT role FROM chat_members WHERE chat_id=? AND user_id=?").get(cid, targetId)?.role;
        if (targetRole === "owner" && targetId !== me) return res.status(403).json({ error: "cannot remove owner" });
        if (targetId !== me && targetRole === "admin" && roleOf(cid) !== "owner") return res.status(403).json({ error: "only owner can remove admins" });
        if (targetId !== me && !isManagerOf(cid)) return res.status(403).json({ error: "only managers can remove members" });
        break;
      }
      case "chat.meta":
      case "chat.auto_delete":
      case "chat.rename": {
        const cid = opRow.chat_id ?? opRow.id ?? op.id;
        const cht = chatTypeOf(cid);
        if (!cht) return res.status(404).json({ error: "chat not found" });
        if (isManagerOf(cid)) {
          if (op.kind === "chat.meta") {
            /* Видеоаватар и обои чата могут ссылаться только на свой/расшаренный файл
               или пресет — иначе можно было подставить чужой приватный file_ref и
               получить к нему доступ через общие ассеты. */
            const va = op.videoAvatar ?? op.video_avatar ?? opRow.videoAvatar ?? opRow.video_avatar;
            if (va && typeof va === "string" && !va.startsWith("preset:") && !ownsFileRef(va, me)) {
              return res.status(403).json({ error: "file_ref forbidden" });
            }
            const wp = op.wallpaper ?? opRow.wallpaper;
            if (wp && typeof wp === "string" && !wp.startsWith("preset:") && !ownsFileRef(wp, me)) {
              return res.status(403).json({ error: "file_ref forbidden" });
            }
            /* Публичный слаг (/channel/<slug>, /group/<slug>): формат и уникальность
               среди всех каналов и групп (общее пространство ссылок). */
            const raw = op.inviteLink ?? opRow.inviteLink ?? op.invite_link ?? opRow.invite_link;
            if (raw !== undefined && raw !== null && raw !== "") {
              const slug = String(raw).trim().replace(/^\+/, "").toLowerCase();
              if (!/^[a-z0-9_]{4,24}$/.test(slug)) return res.status(400).json({ error: "bad invite link" });
              const clash = db.prepare("SELECT id FROM chats WHERE LOWER(invite_link)=? AND id<>?").get(slug, cid);
              if (clash) return res.status(409).json({ error: "link already taken" });
              op.inviteLink = slug; op.invite_link = slug;
              if (opRow && typeof opRow === "object") { opRow.inviteLink = slug; opRow.invite_link = slug; }
            }
          }
          break;
        }
        /* В личном чате нет owner/admin (оба — member): разрешаем любому
           участнику менять только autoDeleteTimer (таймер для обоих). */
        if (cht.type === "direct" && memberOf(cid) && op.kind !== "chat.rename") {
          if (op.kind === "chat.meta") {
            /* wallpaper и autoDeleteTimer — общие для обоих участников ЛС; остальные поля только у групп/каналов. */
            const metaKeys = ["title", "description", "avatar", "privacy", "inviteLink", "invite_link"];
            const wantsMeta = metaKeys.some((k) => {
              if (op[k] !== undefined || (opRow && opRow[k] !== undefined)) return true;
              return false;
            });
            if (wantsMeta) return res.status(403).json({ error: "only autoDeleteTimer is editable in direct chat" });
            const wp = op.wallpaper ?? opRow.wallpaper;
            if (wp && typeof wp === "string" && !wp.startsWith("preset:") && !ownsFileRef(wp, me)) {
              return res.status(403).json({ error: "file_ref forbidden" });
            }
            const va = op.videoAvatar ?? op.video_avatar ?? opRow.videoAvatar ?? opRow.video_avatar;
            if (va) return res.status(403).json({ error: "only managers can edit video avatar" });
          }
          break;
        }
        return res.status(403).json({ error: "only managers can edit chat" });
      }
      case "chat.delete": {
        const cid = opRow.chat_id ?? opRow.id ?? op.id;
        const cht = chatTypeOf(cid);
        if (!cht) return res.status(404).json({ error: "chat not found" });
        if (!memberOf(cid)) return res.status(403).json({ error: "not a member" });
        /* «Избранное» — системный чат пользователя: удалять его нельзя. */
        const memberCount = Number(db.prepare("SELECT COUNT(*) AS n FROM chat_members WHERE chat_id=?").get(cid)?.n || 0);
        const savedDirect = cht.type === "direct" && memberCount <= 1;
        if (savedDirect) return res.status(403).json({ error: "saved chat cannot be deleted" });
        const scope = String(opRow.scope ?? op.scope ?? "all");
        opRow.scope = scope; op.scope = scope;
        if (scope !== "all" && scope !== "me") return res.status(400).json({ error: "bad scope" });
        if (cht.type === "direct") {
          if (scope === "me") {
            opRow.scope = "me"; op.scope = "me";
            opRow.actor_id = me; op.actor_id = me;
            opRow.user_id = me; op.user_id = me;
          }
          break;
        }
        if (scope === "me") return res.status(403).json({ error: "delete for me is only for direct chats" });
        if (roleOf(cid) !== "owner") return res.status(403).json({ error: "only owner can delete chat" });
        break;
      }
      case "user.upsert": {
        /* Профиль можно менять только свой; чувствительные поля вырезаем
           (иначе можно было бы создать фейкового пользователя с известным паролем). */
        opRow.id = me;
        op.id = me;
        for (const k of ["pass_hash", "salt", "is_admin", "banned_until", "locked_until", "failed_logins", "totp_secret", "totp_enabled", "totp_last_counter", "email_verified", "reset_token", "reset_expires", "verification_token", "verification_expires", "last_seen"]) {
          delete opRow[k];
        }
        {
          const curUser = db.prepare("SELECT last_seen FROM users WHERE id=?").get(me);
          opRow.last_seen = op.last_seen = curUser?.last_seen ?? 0;
        }
        {
          const nameErr = validateProfileFields(opRow, me);
          if (nameErr) return res.status(nameErr.status || 400).json({ error: nameErr.error });
        }
        break;
      }
      case "user.patch": {
        opRow.id = me;
        op.id = me;
        delete opRow.last_seen; delete op.last_seen;
        const err = validateProfileFields(opRow, me);
        if (err) return res.status(err.status || 400).json({ error: err.error });
        break;
      }
      case "friend.add": {
        /* Дружба — только от своего имени; заблокированный не может слать заявки. */
        const fid = String(opRow.friend_id || "");
        if (!fid || fid === me) return res.status(400).json({ error: "bad friend.add" });
        if (!db.prepare("SELECT 1 FROM users WHERE id=?").get(fid)) return res.status(404).json({ error: "user not found" });
        if (isBlockedBetween(me, fid)) return res.status(403).json({ error: "blocked" });
        opRow.user_id = me; op.user_id = me;
        break;
      }
      case "friend.del":
        opRow.user_id = me; op.user_id = me;
        break;
      case "contact.set": {
        const target = String(opRow.user_id ?? op.user_id ?? "");
        if (!target || target === me) return res.status(400).json({ error: "bad contact.set" });
        if (!db.prepare("SELECT 1 FROM users WHERE id=?").get(target)) return res.status(404).json({ error: "user not found" });
        const name = String(opRow.name ?? op.name ?? "").trim();
        if (name.length > 64) return res.status(400).json({ error: "bad contact name" });
        opRow.name = name; op.name = name;
        opRow.owner_id = me; op.owner_id = me;
        if (!opRow.updated_at) { opRow.updated_at = now(); op.updated_at = opRow.updated_at; }
        break;
      }
      case "phonecontact.set": {
        const key = normalizePhoneKey(opRow.phone ?? op.phone);
        if (!key) return res.status(400).json({ error: "bad phone" });
        const name = String(opRow.name ?? op.name ?? "").trim();
        if (name.length > 100) return res.status(400).json({ error: "bad contact name" });
        opRow.phone = key; op.phone = key;
        opRow.name = name; op.name = name;
        opRow.owner_id = me; op.owner_id = me;
        if (!opRow.updated_at) { opRow.updated_at = now(); op.updated_at = opRow.updated_at; }
        break;
      }
      case "phonecontacts.sync": {
        const list = Array.isArray(op.contacts) ? op.contacts : [];
        if (list.length > 2000) return res.status(413).json({ error: "too many contacts" });
        op.contacts = list.filter((c) => c && normalizePhoneKey(c.phone) && String(c.name || "").trim()).slice(0, 2000).map((c) => ({ phone: normalizePhoneKey(c.phone), name: String(c.name).trim().slice(0, 100) }));
        op.owner_id = me;
        break;
      }
      case "story.add": {
        opRow.user_id = me;
        const r = opRow;
        const sid = String(r.id ?? "");
        if (!sid || sid.length > 128) return res.status(400).json({ error: "bad story id" });
        const existingStory = db.prepare("SELECT user_id FROM stories WHERE id=?").get(sid);
        if (existingStory) {
          if (String(existingStory.user_id) !== String(me)) return res.status(409).json({ error: "story id conflict" });
          return res.json({ ok: true, duplicate: true });
        }
        if (typeof r.data !== "string" || !/^data:image\/[a-z0-9.+-]+;base64,/i.test(r.data) || r.data.length > 12000000) {
          return res.status(413).json({ error: "bad story data" });
        }
        if (r.caption != null && (typeof r.caption !== "string" || r.caption.length > 1000)) return res.status(400).json({ error: "bad caption" });
        /* История от лица канала/группы: публиковать может только владелец/админ чата. */
        const storyChatId = r.chat_id ?? op.chat_id ?? null;
        if (storyChatId) {
          const cid = String(storyChatId);
          const ctype = chatTypeOf(cid);
          if (!ctype || ctype.type === "direct") return res.status(400).json({ error: "bad chat_id" });
          if (isChatFrozen(cid)) return res.status(423).json({ error: "Чат заморожен администратором" });
          const mrole = db.prepare("SELECT role FROM chat_members WHERE chat_id=? AND user_id=?").get(cid, me)?.role;
          if (mrole !== "owner" && mrole !== "admin") return res.status(403).json({ error: "only chat managers can post stories" });
          r.chat_id = cid; op.chat_id = cid;
          r.privacy = "chat";
        } else {
          delete r.chat_id; delete op.chat_id;
          if (String(r.privacy ?? "all") === "chat") return res.status(400).json({ error: "bad privacy" });
        }
        if (!["all", "friends", "private", "chat"].includes(String(r.privacy ?? "all"))) return res.status(400).json({ error: "bad privacy" });
        const dur = Number(r.duration_h ?? 24);
        if (!Number.isFinite(dur) || dur < 1 || dur > 168) return res.status(400).json({ error: "bad duration" });
        r.duration_h = Math.round(dur);
        r.saved = r.saved ? 1 : 0;
        if (r.created_at != null) {
          const t = now(), n = Number(r.created_at);
          r.created_at = Number.isFinite(n) && n > 0 ? Math.min(t + 300000, Math.max(t - 30 * 86400000, Math.floor(n))) : t;
        }
        try {
          const cntRow = db.prepare(
            "SELECT COUNT(*) AS n, COALESCE(SUM(LENGTH(data)),0) AS bytes FROM stories WHERE user_id=? AND (saved=1 OR created_at + duration_h*3600000 > ?)"
          ).get(me, now());
          if (Number(cntRow?.n || 0) >= 100 || Number(cntRow?.bytes || 0) + r.data.length > 100 * 1024 * 1024) {
            return res.status(413).json({ error: "Слишком много активных историй" });
          }
        } catch { /* noop */ }
        break;
      }
      case "story.update":
      case "story.del": {
        const sid = opRow.id ?? op.id;
        const st = db.prepare("SELECT user_id, chat_id FROM stories WHERE id=?").get(sid);
        if (!st) return res.status(403).json({ error: "not your story" });
        if (String(st.user_id) !== me) {
          const mrole = st.chat_id ? db.prepare("SELECT role FROM chat_members WHERE chat_id=? AND user_id=?").get(String(st.chat_id), me)?.role : null;
          if (mrole !== "owner" && mrole !== "admin") return res.status(403).json({ error: "not your story" });
        }
        break;
      }
      case "storyview.add": {
        /* Просмотр считаем только для реально видимой истории: своя, публичная
           или «только друзья» при взаимной/двусторонней дружбе. Иначе — накрутка. */
        const sid = opRow.story_id ?? op.story_id;
        const st = db.prepare("SELECT user_id, privacy, chat_id FROM stories WHERE id=?").get(sid);
        if (!st) return res.status(404).json({ error: "story not found" });
        const ownerId = String(st.user_id);
        if (ownerId !== me) {
          if (!st.chat_id && isBlockedBetween(me, ownerId)) return res.status(403).json({ error: "blocked" });
          if (st.chat_id) {
            if (!chatMembersOf(String(st.chat_id)).includes(me)) return res.status(403).json({ error: "story is for chat members" });
          } else {
            const priv = String(st.privacy || "public");
            if (priv === "private") return res.status(403).json({ error: "story is private" });
            if (priv === "friends") {
              /* Только взаимная дружба (раньше хватало односторонней заявки). */
              const fr = db.prepare(
                "SELECT 1 FROM friends WHERE user_id=? AND friend_id=? AND EXISTS(SELECT 1 FROM friends f2 WHERE f2.user_id=? AND f2.friend_id=?) LIMIT 1"
              ).get(ownerId, me, me, ownerId);
              if (!fr) return res.status(403).json({ error: "story is for friends" });
            }
          }
        }
        opRow.user_id = me; op.user_id = me;
        break;
      }
      case "storylike.set": {
        const sid = opRow.story_id;
        const st = db.prepare("SELECT user_id, privacy, chat_id FROM stories WHERE id=?").get(sid);
        if (!st) return res.status(404).json({ error: "story not found" });
        const ownerId = String(st.user_id);
        if (ownerId !== me) {
          if (!st.chat_id && isBlockedBetween(me, ownerId)) return res.status(403).json({ error: "blocked" });
          if (st.chat_id) {
            if (!chatMembersOf(String(st.chat_id)).includes(me)) return res.status(403).json({ error: "story is for chat members" });
          } else {
            const priv = String(st.privacy || "all");
            if (priv === "private") return res.status(403).json({ error: "story is private" });
            if (priv === "friends") {
              const fr = db.prepare(
                "SELECT 1 FROM friends WHERE user_id=? AND friend_id=? AND EXISTS(SELECT 1 FROM friends f2 WHERE f2.user_id=? AND f2.friend_id=?) LIMIT 1"
              ).get(ownerId, me, me, ownerId);
              if (!fr) return res.status(403).json({ error: "story is for friends" });
            }
          }
        }
        opRow.user_id = me; op.user_id = me;
        opRow.liked = Number(opRow.liked) ? 1 : 0; op.liked = opRow.liked;
        opRow.liked_at = now(); op.liked_at = opRow.liked_at;
        break;
      }
      case "chat.mute": {
        const cid = String(opRow.chat_id ?? op.chat_id ?? "");
        const target = String(opRow.user_id ?? op.user_id ?? "");
        const cht = chatTypeOf(cid);
        if (!cht || cht.type === "direct") return res.status(400).json({ error: "bad chat" });
        if (!isManagerOf(cid)) return res.status(403).json({ error: "only managers can mute" });
        const trole = db.prepare("SELECT role FROM chat_members WHERE chat_id=? AND user_id=?").get(cid, target)?.role;
        if (!trole) return res.status(404).json({ error: "member not found" });
        if (trole === "owner" || target === me) return res.status(403).json({ error: "cannot mute owner" });
        if (trole === "admin" && roleOf(cid) !== "owner") return res.status(403).json({ error: "only owner can mute admins" });
        const until = Number(opRow.muted_until ?? op.muted_until ?? 0) || 0;
        if (!Number.isFinite(until) || until < 0) return res.status(400).json({ error: "bad duration" });
        opRow.chat_id = cid; op.chat_id = cid; opRow.user_id = target; op.user_id = target;
        opRow.muted_until = until; op.muted_until = until;
        opRow.muted_by = me; op.muted_by = me; opRow.muted_at = now(); op.muted_at = opRow.muted_at;
        break;
      }
      case "chat.unmute": {
        const cid = String(opRow.chat_id ?? op.chat_id ?? "");
        const target = String(opRow.user_id ?? op.user_id ?? "");
        if (!isManagerOf(cid)) return res.status(403).json({ error: "only managers can unmute" });
        opRow.chat_id = cid; op.chat_id = cid; opRow.user_id = target; op.user_id = target;
        break;
      }
      case "chat.ban": {
        const cid = String(opRow.chat_id ?? op.chat_id ?? "");
        const target = String(opRow.user_id ?? op.user_id ?? "");
        const cht = chatTypeOf(cid);
        if (!cht || cht.type === "direct") return res.status(400).json({ error: "bad chat" });
        if (!isManagerOf(cid)) return res.status(403).json({ error: "only managers can ban" });
        if (target === me) return res.status(400).json({ error: "cannot ban yourself" });
        if (!db.prepare("SELECT 1 FROM users WHERE id=?").get(target)) return res.status(404).json({ error: "user not found" });
        const trole = db.prepare("SELECT role FROM chat_members WHERE chat_id=? AND user_id=?").get(cid, target)?.role;
        if (trole === "owner") return res.status(403).json({ error: "cannot ban owner" });
        if (trole === "admin" && roleOf(cid) !== "owner") return res.status(403).json({ error: "only owner can ban admins" });
        opRow.chat_id = cid; op.chat_id = cid; opRow.user_id = target; op.user_id = target;
        opRow.banned_by = me; op.banned_by = me; opRow.banned_at = now(); op.banned_at = opRow.banned_at;
        if (opRow.reason != null) opRow.reason = String(opRow.reason).slice(0, 200);
        break;
      }
      case "chat.unban": {
        const cid = String(opRow.chat_id ?? op.chat_id ?? "");
        const target = String(opRow.user_id ?? op.user_id ?? "");
        if (!isManagerOf(cid)) return res.status(403).json({ error: "only managers can unban" });
        opRow.chat_id = cid; op.chat_id = cid; opRow.user_id = target; op.user_id = target;
        break;
      }
      case "chat.upsert": {
        const cid = opRow.id;
        if (!cid) return res.status(400).json({ error: "bad chat.upsert" });
        if (String(cid).length > 128) return res.status(400).json({ error: "bad id" });
        if (opRow.title != null && (typeof opRow.title !== "string" || opRow.title.length > 200)) return res.status(400).json({ error: "bad title" });
        if (opRow.description != null && (typeof opRow.description !== "string" || opRow.description.length > 4000)) return res.status(400).json({ error: "bad description" });
        if (opRow.avatar != null && (typeof opRow.avatar !== "string" || opRow.avatar.length > 300000)) return res.status(400).json({ error: "bad avatar" });
        if (opRow.video_avatar != null && (typeof opRow.video_avatar !== "string" || opRow.video_avatar.length > 128 || !/^[A-Za-z0-9:_-]+$/.test(opRow.video_avatar))) return res.status(400).json({ error: "bad video_avatar" });
        if (opRow.wallpaper != null && (typeof opRow.wallpaper !== "string" || opRow.wallpaper.length > 128 || !/^[A-Za-z0-9:_-]+$/.test(opRow.wallpaper))) return res.status(400).json({ error: "bad wallpaper" });
        if (opRow.video_avatar && !opRow.video_avatar.startsWith("preset:") && !ownsFileRef(opRow.video_avatar, me)) return res.status(403).json({ error: "file_ref forbidden" });
        if (opRow.wallpaper && !opRow.wallpaper.startsWith("preset:") && !ownsFileRef(opRow.wallpaper, me)) return res.status(403).json({ error: "file_ref forbidden" });
        if (opRow.privacy != null && !["public", "private"].includes(String(opRow.privacy))) return res.status(400).json({ error: "bad privacy" });
        if (opRow.type != null && !["direct", "group", "channel"].includes(String(opRow.type))) return res.status(400).json({ error: "bad type" });
        if (opRow.invite_link != null && (typeof opRow.invite_link !== "string" || opRow.invite_link.length > 200)) return res.status(400).json({ error: "bad invite_link" });
        if (opRow.invite_link) {
          const slug = String(opRow.invite_link).trim().replace(/^\+/, "").toLowerCase();
          if (!/^[a-z0-9_]{4,24}$/.test(slug)) return res.status(400).json({ error: "bad invite_link" });
          const clash = db.prepare("SELECT id FROM chats WHERE LOWER(invite_link)=? AND id<>?").get(slug, cid);
          if (clash) return res.status(409).json({ error: "link already taken" });
          opRow.invite_link = slug;
          op.invite_link = slug;
        }
        const existing = db.prepare("SELECT id, type, created_by FROM chats WHERE id=?").get(cid);
        const members = Array.isArray(op.members) ? op.members : [];
        if (members.length > 500) return res.status(413).json({ error: "too many members" });
        if (existing) {
          if (existing.type === "direct") return res.status(403).json({ error: "direct chat cannot be modified" });
          if (opRow.type && String(existing.type) !== String(opRow.type)) return res.status(409).json({ error: "chat id already exists" });
          if (!isManagerOf(cid)) return res.status(403).json({ error: "only managers can update chat" });
          const currentMembers = new Set(db.prepare("SELECT user_id FROM chat_members WHERE chat_id=?").all(cid).map((x) => String(x.user_id)));
          const existingMembers = new Set(currentMembers);
          for (const m of members) if (m && String(m.user_id ?? m.id ?? "")) existingMembers.add(String(m.user_id ?? m.id));
          if (existingMembers.size > 500) return res.status(413).json({ error: "too many members" });
          const callerIsOwner = roleOf(cid) === "owner";
          for (const m of members) {
            if (!m) continue;
            const mid = String(m.user_id ?? m.id ?? "");
            if (!mid || !db.prepare("SELECT 1 FROM users WHERE id=?").get(mid)) return res.status(400).json({ error: "unknown member" });
            const isNew = !currentMembers.has(mid);
            if (isNew && isChatBanned(cid, mid)) return res.status(403).json({ error: "Пользователь заблокирован в этом чате — сначала разблокируйте" });
            const role = String(m.role || "member");
            if (isNew) {
              /* Роли выдаёт только владелец; остальных новых участников — member. */
              m.role = role === "member" || (callerIsOwner && (role === "admin" || role === "moderator")) ? role : "member";
            } else if (role === "owner" && (mid !== me || !callerIsOwner)) {
              m.role = "member";
            } else if (role === "admin" && !callerIsOwner) {
              m.role = "member";
            }
          }
        } else {
          const type = String(opRow.type || "direct");
          if (type === "direct") {
            /* Личный чат — строго 1 или 2 уникальных участника, роли member;
               иначе владелец direct-чата мог бы добавить скрытого третьего читателя. */
            if (members.length < 1 || members.length > 2) return res.status(400).json({ error: "direct chat must have 1 or 2 members" });
            const ids = members.map((m) => String((m && (m.user_id ?? m.id)) || ""));
            if (new Set(ids).size !== ids.length || ids.some((id) => !id)) return res.status(400).json({ error: "bad direct members" });
            const otherId = ids.find((id) => id !== me);
            if (otherId && isBlockedBetween(me, otherId)) return res.status(403).json({ error: "blocked" });
          }
          opRow.created_by = me;
          const mine = members.find((m) => m && String(m.user_id ?? m.id) === me);
          if (!mine) return res.status(403).json({ error: "creator must be a member" });
          for (const m of members) {
            if (!m) continue;
            const mid = String(m.user_id ?? m.id ?? "");
            if (!mid || !db.prepare("SELECT 1 FROM users WHERE id=?").get(mid)) return res.status(400).json({ error: "unknown member" });
            if (type === "direct") m.role = "member";
            else if (mid !== me && String(m.role || "") === "owner") m.role = "member";
          }
          if (type !== "direct") mine.role = "owner";
        }
        break;
      }
      default:
        break;
    }

    /* Неизвестный kind отклоняем: раньше такая операция молча применялась
       (no-op) и могла рассылать info-кадры всем клиентам. */
    const KNOWN_OPS = new Set(["user.upsert", "user.patch", "msg.upsert", "msg.delete", "msg.update", "react.set", "react.del", "read.add", "chat.upsert", "chat.rename", "chat.meta", "chat.auto_delete", "member.role", "member.tag", "chat.delete", "member.add", "member.remove", "chat.mute", "chat.unmute", "chat.ban", "chat.unban", "pin.set", "pin.del", "draft.set", "draft.del", "vote.set", "vote.del", "poll.addOption", "pinmsg.add", "pinmsg.del", "archive.set", "archive.del", "mute.set", "mute.del", "friend.add", "friend.del", "contact.set", "phonecontact.set", "phonecontacts.sync", "story.add", "story.update", "story.del", "storyview.add", "storylike.set", "msg.hide", "settings.upsert", "delivery.add"]);
    if (!KNOWN_OPS.has(op.kind)) return res.status(400).json({ error: "unknown op" });

    /* Новое ли сообщение и не отложено ли оно на будущее — считаем ДО applyOp:
       редактирование (msg.upsert по существующему id) не должно повторно слать
       пуши/уведомления, а будущее отложенное не должно утекать получателям. */
    let storedExtraForUpdate = null;
    if (op.kind === "msg.update" && op.extra == null) {
      storedExtraForUpdate = db.prepare("SELECT extra FROM messages WHERE id=?").get(op.id)?.extra ?? null;
    }
    if (op.kind === "msg.upsert" || op.kind === "msg.update") {
      const target = op.kind === "msg.upsert" ? opRow : op;
      /* Пустая строка extra в msg.update раньше обходила проверку расписания
         и сбрасывала scheduled_ts — запрещаем такой сброс. */
      if (op.kind === "msg.update" && op.extra === "") return res.status(400).json({ error: "bad extra" });
      const se = normalizeScheduledExtra(target.extra);
      if (se.error) return res.status(400).json({ error: se.error });
      if (se.changed) target.extra = se.extra;
    }
    const msgUpsertIsNew = op.kind === "msg.upsert" ? !db.prepare("SELECT 1 FROM messages WHERE id=?").get(opRow.id) : false;
    /* Отложенное на будущее не должно утекать получателям и через msg.update
       (автор мог бы прислать текст + extra.scheduledAt будущим в msg.update,
       а без extra сервер обязан учитывать сохранённое расписание). */
    const futureScheduled = (op.kind === "msg.upsert" && isFutureScheduledRow(opRow))
      || (op.kind === "msg.update" && isFutureScheduledRow({ extra: op.extra ?? storedExtraForUpdate }));
    audience = audienceFor(op);
    /* Мьют/бан и истории канала адресуем всей аудитории чата (вычисляем ДО applyOp:
       при бане участник ещё в chat_members и получит событие/ресинк). */
    if (["chat.mute", "chat.unmute", "chat.ban", "chat.unban"].includes(op.kind)) {
      const cid = String(opRow.chat_id ?? op.chat_id ?? "");
      const targetUid = String(opRow.user_id ?? op.user_id ?? "");
      audience = [...new Set([...chatMembersOf(cid), targetUid].filter(Boolean))];
    }
    if ((op.kind === "story.add" || op.kind === "story.update" || op.kind === "story.del")) {
      const st = op.kind === "story.add" ? opRow : (storyOf(opRow.id ?? op.id) || {});
      const ownerId = String(st.user_id ?? opRow.user_id ?? op.user_id ?? me);
      const scid = String(st.chat_id ?? opRow.chat_id ?? op.chat_id ?? "");
      if (scid) {
        audience = [...new Set([...chatMembersOf(scid), me])];
      } else {
        const base = audience === null ? [...localPresence.keys()] : audience;
        audience = [...new Set([ownerId, ...base])].filter((id) => id === ownerId || !isBlockedBetween(ownerId, id));
      }
    }
    /* Отложенное на будущее: рассылаем только отправителю (его устройствам),
       получатели получат сообщение от планировщика в срок. */
    if (futureScheduled) audience = [me];
    /* Отчёты о прочтении — приватность на сервере, а не только в интерфейсе:
       если читатель их отключил, операция уходит лишь на его другие устройства,
       чтобы счётчики непрочитанного синхронизировались. Собеседники не получают
       ни галочку, ни факт прочтения. */
    if (op.kind === "read.add" && !readReceiptsEnabledFor(me)) audience = [me];
    if (op.kind === "msg.hide") audience = [me];
    /* Заблокированные не получают операции (сообщения, прочтения, реакции) через
       WebSocket: иначе они видят историю и отчёты тех, кто их заблокировал. */
    if (Array.isArray(audience)) {
      let opSender = me;
      if (op.kind === "msg.update" || op.kind === "msg.delete") {
        /* Автор — всегда из БД, а не из клиентского row.sender_id: иначе
           подделка sender_id обходила бы фильтр заблокированных. */
        const mid = String(op.id ?? opRow.id ?? "");
        const m = mid ? db.prepare("SELECT sender_id FROM messages WHERE id=?").get(mid) : null;
        opSender = String(m?.sender_id || me);
      } else if (op.kind === "msg.upsert") {
        opSender = me; /* валидация уже перезаписала sender_id на me */
      } else if (op.kind === "react.set" || op.kind === "react.del") {
        opSender = me;
      } else if (op.kind === "read.add") {
        opSender = me;
      }
      audience = audience.filter((uid) => uid === opSender || !isBlockedBetween(opSender, uid));
    }
    /* Контактные имена приватны для владельца — синхронизируем только его устройства. */
    if (op.kind === "contact.set" || op.kind === "phonecontact.set" || op.kind === "phonecontacts.sync") audience = [me];
    let opKindPrevReactionEmoji = null;
    if (op.kind === "react.set") {
      try {
        opKindPrevReactionEmoji = db.prepare("SELECT emoji FROM reactions WHERE message_id=? AND user_id=?").get(g(op, "message_id"), me)?.emoji ?? null;
      } catch { /* noop */ }
    }
    if (op.kind === "chat.delete") removeUserFromChatLives(String(opRow.chat_id ?? op.id ?? ""), "*");
    let friendAddWasNew = false;
    if (op.kind === "friend.add") {
      const fid = String(opRow.friend_id || "");
      friendAddWasNew = !!fid && !db.prepare("SELECT 1 FROM friends WHERE user_id=? AND friend_id=?").get(me, fid);
    }
    memberLeaveOutcome = null;
    if (op.kind === "member.remove") {
      const cid = String(opRow.chat_id ?? op.chat_id ?? "");
      const tid = String(opRow.user_id ?? op.user_id ?? "");
      const cht = chatTypeOf(cid);
      if (cht && (cht.type === "group" || cht.type === "channel")) {
        const tRole = db.prepare("SELECT role FROM chat_members WHERE chat_id=? AND user_id=?").get(cid, tid)?.role;
        if (tRole === "owner") {
          const admin = db.prepare("SELECT user_id FROM chat_members WHERE chat_id=? AND user_id<>? AND role='admin' ORDER BY joined_at ASC LIMIT 1").get(cid, tid);
          memberLeaveOutcome = admin ? { cid, newOwner: String(admin.user_id) } : { cid, deletesChat: true };
        } else {
          const cnt = Number(db.prepare("SELECT COUNT(*) AS n FROM chat_members WHERE chat_id=?").get(cid)?.n || 0);
          if (cnt <= 1) memberLeaveOutcome = { cid, deletesChat: true };
        }
      }
    }
    applyOp(op);
    outOp = op;
    outAudience = audience;
    memberNewOwner = null;
    if (op.kind === "msg.upsert" && msgUpsertIsNew && !futureScheduled) {
      try { db.prepare("DELETE FROM deleted_chats WHERE chat_id=?").run(opRow.chat_id); } catch { /* optional */ }
    }
    if (op.kind === "member.remove" && memberLeaveOutcome) {
      const stillExists = !!db.prepare("SELECT 1 FROM chats WHERE id=?").get(memberLeaveOutcome.cid);
      if (!stillExists) outOp = { kind: "chat.delete", chat_id: memberLeaveOutcome.cid };
      else if (memberLeaveOutcome.newOwner) memberNewOwner = memberLeaveOutcome.newOwner;
    }
    if (op.kind === "chat.delete" && String(op.scope ?? opRow.scope ?? "all") === "me") {
      outAudience = [me];
    }
    if (op.kind === "phonecontacts.sync" || op.kind === "phonecontact.set") {
      notifyRegisteredContactsForOwner(me);
    }
    /* Забаненный пользователь должен потерять чат из локального списка сразу. */
    if (op.kind === "chat.ban") {
      const targetUid = String(opRow.user_id ?? op.user_id ?? "");
      if (targetUid) sendToUsers([targetUid], { t: "resync", src: null });
      removeUserFromChatLives(String(opRow.chat_id ?? op.chat_id ?? ""), targetUid);
    }
    if (op.kind === "member.remove") {
      const targetUid = String(opRow.user_id ?? op.user_id ?? "");
      if (targetUid && targetUid !== me) removeUserFromChatLives(String(opRow.chat_id ?? op.chat_id ?? ""), targetUid);
    }
    /* Контакты для presence могли измениться (новый чат/друг) — кэш контактов сбросить */
    if (op.kind === "member.add" || op.kind === "member.remove" || op.kind === "chat.upsert" || op.kind === "friend.add" || op.kind === "friend.del") {
      presenceContactsCache.clear();
    }
    
    // Если это новое сообщение (не редактирование и не отложенное) — push/in-app уведомления получателям
    if (op.kind === "msg.upsert" && msgUpsertIsNew && !futureScheduled) {
      const dispatched = dispatchNewMessageNotifications(opRow, { includeInfo: false });
      serverInfo = dispatched?.info || null;
      serverInfoRecipients = dispatched?.recipients || [];
    }
    // Реакции — уведомляем только при реальной смене эмодзи, с учётом мьюта/настроек
    else if (op.kind === "react.set") {
      const r = op.row && typeof op.row === "object" ? op.row : op;
      const messageId = r.message_id;
      const emoji = r.emoji;
      const reactorId = r.user_id;
      const msg = db.prepare("SELECT sender_id, chat_id FROM messages WHERE id = ?").get(messageId);
      if (msg && opKindPrevReactionEmoji !== String(emoji) && msg.sender_id !== reactorId) {
        const muted = db.prepare("SELECT 1 FROM muted_chats WHERE user_id=? AND chat_id=?").get(msg.sender_id, msg.chat_id);
        const stRow = db.prepare("SELECT notifications, prefs FROM settings WHERE user_id=?").get(msg.sender_id);
        const reactorPrefs = parseJsonObject(stRow?.prefs);
        if (!muted && !(stRow && stRow.notifications != null && Number(stRow.notifications) === 0) && notifTypeAllowed(reactorPrefs, "reaction") && !isBlockedBetween(msg.sender_id, reactorId)) {
          const reactor = db.prepare("SELECT name FROM users WHERE id = ?").get(reactorId);
          if (reactor) {
            const reactorDisplay = contactAliasOf(msg.sender_id, reactorId) || reactor.name;
            const reactionEn = notifLangFor(msg.sender_id) === "en";
            const reactionBody = reactionEn ? `reacted ${emoji} to your message` : `реагировал ${emoji} на ваше сообщение`;
            createNotification(msg.sender_id, 'reaction', reactorDisplay, reactionBody, {
              chatId: msg.chat_id,
              messageId,
              reactorId,
              emoji
            }).catch(err => {
              console.error('[createNotification] reaction error:', err);
            });
            void pushEventNotification(msg.sender_id, {
              type: "reaction",
              title: reactorDisplay,
              body: reactionBody,
              data: { chatId: msg.chat_id, messageId, reactorId, senderId: reactorId, senderName: reactorDisplay, emoji },
            });
          }
        }
      }
    }
    else if (op.kind === "friend.add" && friendAddWasNew) {
      const fid = String(opRow.friend_id || "");
      try {
        const meRow = db.prepare("SELECT name FROM users WHERE id=?").get(me);
        const myName = String(meRow?.name || "MAXandra");
        const displayName = contactAliasOf(fid, me) || myName;
        const reverseExists = !!db.prepare("SELECT 1 FROM friends WHERE user_id=? AND friend_id=?").get(fid, me);
        const friendEn = notifLangFor(fid) === "en";
        const notifTitle = reverseExists
          ? (friendEn ? "Request accepted" : "Заявка принята")
          : (friendEn ? "New friend request" : "Новая заявка в друзья");
        const notifBody = reverseExists
          ? (friendEn ? `${displayName} accepted your request` : `${displayName} принял(а) вашу заявку`)
          : (friendEn ? `${displayName} wants to add you as a friend` : `${displayName} хочет добавить вас в друзья`);
        void createNotification(fid, "friend", notifTitle, notifBody, { senderId: me, senderName: displayName }).catch((err) => console.error("[createNotification] friend error:", err));
        void pushEventNotification(fid, {
          type: "friend",
          title: notifTitle,
          body: notifBody,
          data: { senderId: me, senderName: displayName, accepted: reverseExists ? "1" : "0" },
        });
      } catch (e) { console.error("[friend notify] error:", e.message); }
    }
  } catch (e) {
    console.error("[sync] apply failed:", op.kind, e.message);
    return res.status(400).json({ error: "bad op" });
  }
  if (op.kind === "settings.upsert") {
    /* Полные настройки (тема, звук, подписки) — только владельцу и его другим
       устройствам. Собеседникам нужны лишь hideLastSeen/readReceipts. */
    const ownerRow = op.row && typeof op.row === "object" ? op.row : op;
    const owner = ownerRow.user_id;
    const freshSettings = db.prepare("SELECT user_id, theme, sound, notifications, glass, calls_seen, prefs FROM settings WHERE user_id=?").get(owner) || ownerRow;
    sendToUsers([owner], { t: "db", src, op: { kind: "settings.upsert", row: freshSettings }, info: null }, req.wsExcept);
    const peers = (audience || []).filter((id) => id !== owner);
    if (peers.length) {
      sendToUsers(peers, {
        t: "db", src,
        op: { kind: "settings.upsert", row: reducedSettingsRow(freshSettings) },
        info: null,
      }, req.wsExcept);
    }
  } else if (op.kind === "user.upsert" || op.kind === "user.patch") {
    /* Профиль в сыром виде — только владельцу; собеседники получают публичную
       проекцию, иначе смена birth_date_display на скрытый/сокращённый не
       убирала уже переданную дату из их кэша и WS-кадра. */
    const ownerId = opRow.id ?? op.id ?? me;
    sendToUsers([ownerId], { t: "db", src, op, info: null }, req.wsExcept);
    const peers = (audience || []).filter((id) => id !== ownerId);
    const fresh = db.prepare("SELECT * FROM users WHERE id=?").get(ownerId);
    if (peers.length && fresh) {
      const p = publicUser(fresh, hiddenLastSeenSet(), false);
      const peerRow = { ...p, birth_date: p.birth_date ?? null };
      if (op.kind === "user.patch") delete peerRow.last_seen;
      /* Точное last_seen, как и в снапшоте, получают лишь ЛС-собеседники и
         взаимные друзья; участникам общих групп оно не раскрывается. */
      const allowedSeen = presenceContactsOf(ownerId);
      const receivers = peers.filter((id) => allowedSeen.has(id));
      const others = peers.filter((id) => !allowedSeen.has(id));
      if (receivers.length) {
        sendToUsers(receivers, { t: "db", src, op: { kind: op.kind, id: ownerId, row: peerRow }, info: null }, req.wsExcept);
      }
      if (others.length) {
        sendToUsers(others, { t: "db", src, op: { kind: op.kind, id: ownerId, row: { ...peerRow, last_seen: 0 } }, info: null }, req.wsExcept);
      }
    }
  } else {
    broadcastAudience(outAudience, { t: "db", src, op: outOp, info: null }, req.wsExcept);
    if (memberNewOwner) {
      broadcastAudience(outAudience, { t: "db", src, op: { kind: "member.role", chat_id: memberLeaveOutcome.cid, user_id: memberNewOwner, role: "owner" }, info: null }, req.wsExcept);
    }
    if (serverInfo && serverInfoRecipients.length) {
      sendToUsers(serverInfoRecipients, { t: "info", info: serverInfo, src }, req.wsExcept);
    }
  }
  if (op.kind === "contact.set" || op.kind === "phonecontact.set" || op.kind === "phonecontacts.sync") {
    /* Единый авторитетный снимок контактных имён для всех устройств владельца отправляем
       ПОСЛЕ исходной операции: иначе сброс явного имени (contact.set с пустым name)
       приходил позже и затирал подставленное имя из телефонной книги. */
    sendToUsers([me], { t: "db", src: null, op: { kind: "contact.sync", rows: contactAliasesPayload(me) }, info: null });
  }
  res.json({ ok: true });
});

/* --- публичные ссылки-приглашения и автоскачивание приложения по ОС --- */
const INVITE_OS_LIST = ["android", "ios", "windows", "macos", "linux"];
let releaseAssetsCache = { at: 0, assets: [] };
async function resolveReleaseAssets() {
  if (Date.now() - releaseAssetsCache.at < 10 * 60 * 1000 && releaseAssetsCache.assets.length) return releaseAssetsCache.assets;
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 5000);
    try {
      const r = await fetch("https://api.github.com/repos/SnipGOAT/maxandra/releases/latest", {
        headers: { "User-Agent": "maxandra-server", Accept: "application/vnd.github+json" }, signal: ctrl.signal,
      });
      if (r.ok) {
        const j = await r.json();
        const assets = (Array.isArray(j.assets) ? j.assets : []).map((a) => ({ name: String(a.name || ""), url: String(a.browser_download_url || "") })).filter((a) => a.name && a.url);
        if (assets.length) releaseAssetsCache = { at: Date.now(), assets };
        return assets;
      }
    } finally { clearTimeout(timer); }
  } catch { /* сеть недоступна — используем статический fallback */ }
  return releaseAssetsCache.assets || [];
}
function releaseAssetForOs(os, assets) {
  const pickFirst = (...regexes) => {
    for (const re of regexes) {
      const hit = assets.find((a) => re.test(a.name));
      if (hit) return hit.url;
    }
    return "";
  };
  let url = "";
  if (os === "android") url = pickFirst(/android.*\.apk$/i);
  else if (os === "ios") url = pickFirst(/ios.*\.ipa$/i);
  else if (os === "windows") url = pickFirst(/x64-setup\.exe$/i, /x64_en-us\.msi$/i);
  else if (os === "macos") url = pickFirst(/universal\.dmg$/i, /\.dmg$/i, /\.app\.tar\.gz$/i);
  else if (os === "linux") url = pickFirst(/amd64\.appimage$/i, /amd64\.deb$/i);
  if (url) return url;
  const v = process.env.APP_VERSION || "1.0.0";
  const fallback = os === "android" ? `maxandra-android-${v}.apk`
    : os === "ios" ? `maxandra-ios-${v}-unsigned.ipa`
    : os === "windows" ? `MAXandra_${v}_x64-setup.exe`
    : os === "macos" ? `MAXandra_${v}_universal.dmg`
    : os === "linux" ? `MAXandra_${v}_amd64.AppImage` : "";
  return fallback ? `https://github.com/SnipGOAT/maxandra/releases/latest/download/${fallback}` : "";
}
function detectOsFromUserAgent(ua) {
  const s = String(ua || "");
  if (/Android/i.test(s)) return "android";
  if (/iPhone|iPad|iPod/i.test(s)) return "ios";
  if (/Windows/i.test(s)) return "windows";
  if (/Mac OS X|Macintosh/i.test(s)) return "macos";
  if (/Linux/i.test(s)) return "linux";
  return "";
}
function publicAppOrigin(req) {
  const envOrigin = String(process.env.APP_URL || "").trim().replace(/\/+$/, "");
  if (envOrigin) return envOrigin;
  const cors = String(process.env.CORS_ORIGIN || "").split(",").map((x) => x.trim()).find((x) => /^https?:\/\//i.test(x) && !/localhost|127\.0\.0\.1/i.test(x));
  if (cors) return cors.replace(/\/+$/, "");
  return `${req.protocol || "https"}://${req.get("host")}`;
}
app.get("/download/:os", async (req, res) => {
  try {
    const os = String(req.params.os || "").toLowerCase();
    if (!INVITE_OS_LIST.includes(os)) return res.status(404).send("Unknown platform");
    const assets = await resolveReleaseAssets();
    const url = releaseAssetForOs(os, assets);
    if (!url) return res.status(404).send("No build for platform");
    res.redirect(302, url);
  } catch { res.status(500).send("download unavailable"); }
});
app.get("/invite/:username", (req, res) => {
  const username = String(req.params.username || "").trim().slice(0, 64);
  const inviter = db.prepare("SELECT name, username FROM users WHERE LOWER(username)=LOWER(?)").get(username);
  const appOrigin = publicAppOrigin(req);
  const webUrl = `${appOrigin}/?ref=${encodeURIComponent(username)}`;
  const inviterName = inviter ? String(inviter.name || username) : username;
  const hintOs = detectOsFromUserAgent(req.get("user-agent"));
  const osLabel = { android: "Android", ios: "iOS", windows: "Windows", macos: "macOS", linux: "Linux" };
  const esc = (v) => escapeHtml(String(v || ""));
  const jsonUser = JSON.stringify(username).replace(/</g, "\\u003c");
  const html = `<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><title>Приглашение в MAXandra</title>
<style>body{margin:0;min-height:100dvh;display:flex;align-items:center;justify-content:center;background:#0d1927;color:#eef5f7;font:16px/1.5 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;padding:20px;box-sizing:border-box}.card{width:100%;max-width:440px;background:rgba(255,255,255,.06);border:1px solid rgba(255,255,255,.14);border-radius:24px;padding:26px 22px;box-shadow:0 18px 50px rgba(0,0,0,.35)}h1{font-size:24px;margin:0 0 6px;line-height:1.2}.sub{color:#b0c0c9;font-size:14px;margin:0 0 18px}.btns{display:grid;gap:10px}a.btn{display:flex;align-items:center;justify-content:center;gap:8px;padding:13px 16px;border-radius:14px;text-decoration:none;font-weight:700;font-size:14.5px;cursor:pointer}a.primary{background:#38d1b9;color:#06231d}a.secondary{background:rgba(255,255,255,.09);color:#eef5f7;border:1px solid rgba(255,255,255,.14)}.note{margin:16px 0 0;color:#8c9da6;font-size:12px;line-height:1.5}.status{margin:0 0 12px;font-size:13px;color:#38d1b9;font-weight:700;min-height:18px}.os-grid{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:10px}.os-grid a{display:block;text-align:center;padding:10px;border-radius:12px;background:rgba(255,255,255,.07);color:#eef5f7;text-decoration:none;font-size:13px;font-weight:700}a.web{color:#38d1b9}</style></head><body><main class="card">
<h1>${esc(inviterName)} приглашает вас в MAXandra</h1>
<p class="sub">Мессенджер с личными и групповыми чатами, каналами, историями и звонками.</p>
<p id="status" class="status">${hintOs ? `Определяем устройство: ${esc(osLabel[hintOs])}…` : "Выберите устройство для скачивания"}</p>
<div class="btns">
<a id="auto-dl" class="btn primary" href="/download/${hintOs || "android"}?ref=${encodeURIComponent(username)}">Скачать приложение для ${hintOs ? esc(osLabel[hintOs]) : "телефона или ПК"}</a>
<a class="btn secondary" href="${esc(webUrl)}">Зарегистрироваться в веб-версии</a>
</div>
<div class="os-grid">
${INVITE_OS_LIST.map((o) => `<a href="/download/${o}?ref=${encodeURIComponent(username)}">${esc(osLabel[o])}</a>`).join("")}
</div>
<p class="note">Ссылка автоматически подберёт версию приложения для вашей ОС и начнёт скачивание. Если установить приложение сейчас нельзя — откройте <a class="web" href="${esc(webUrl)}">веб-версию</a> и зарегистрируйтесь в браузере. Для iOS доступен файл IPA для ручной установки.</p>
</main><script>
(function(){var username=${jsonUser};var serverHint=${JSON.stringify(hintOs)};var os=serverHint;
try{var ua=navigator.userAgent||"";var p=(navigator.userAgentData&&navigator.userAgentData.platform)||navigator.platform||"";if(/Android/i.test(ua))os="android";else if(/iPhone|iPad|iPod/i.test(ua)||(/Mac/i.test(p)&&"maxTouchPoints" in navigator&&navigator.maxTouchPoints>1))os="ios";else if(/Windows/i.test(ua+" "+p))os="windows";else if(/Mac/i.test(ua+" "+p))os="macos";else if(/Linux/i.test(ua+" "+p))os="linux";}catch(e){}
var label={android:"Android",ios:"iOS",windows:"Windows",macos:"macOS",linux:"Linux"};
var st=document.getElementById("status"),dl=document.getElementById("auto-dl");
if(os&&label[os]){var href="/download/"+os+"?ref="+encodeURIComponent(username);dl.href=href;dl.textContent="Скачать приложение для "+label[os];st.textContent="Ваша ОС: "+label[os]+" — скачивание начнётся автоматически…";setTimeout(function(){try{window.location.href=href;}catch(e){}},350);}
})();
</script></body></html>`;
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Content-Security-Policy", "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; base-uri 'none'; form-action 'self'");
  res.send(html);
});

/* --- раздача фронтенда --- */
if (fs.existsSync(path.join(DIST_DIR, "index.html"))) {
  /* /admin* отдаётся как обычный SPA-маршрут (index.html): прямной переход/перезагрузка
     больше не отдают 401 JSON. Доступ к API админки по-прежнему защищён requireAdmin
     на каждом /api/admin/*, а экран админки скрыт клиентской проверкой is_admin===1. */

  app.use(express.static(DIST_DIR, {
    setHeaders(res, filePath) {
      const p = filePath.replace(/\\/g, "/");
      const distNorm = DIST_DIR.replace(/\\/g, "/");
      const base = p.split("/").pop() || "";
      /* Entry в корне dist теперь с хэшем (main-<hash>.js): вечный кеш, как у /assets/*. */
      const isRootEntry = p === `${distNorm}/${base}` && /^main-[^/]+\.js$/.test(base);
      if (p.includes("/assets/") || isRootEntry) {
        /* Хэшированные ассеты Vite: вечный кеш, без ревалидаций на повторных визитах. */
        res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
      } else if (p.endsWith("/index.html")) {
        res.setHeader("Cache-Control", "no-cache");
      } else if (p.includes("/fonts/") || p.includes("/stickers/") || /\.(?:png|ico|svg|webp|jpg|jpeg|mp3|wav)$/i.test(base)) {
        /* Шрифты, стикеры, иконки и звуки — статика без хэша: кешируем на 30 дней. */
        res.setHeader("Cache-Control", "public, max-age=2592000");
      }
    },
  }));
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
/* maxPayload ограничен (раньше 256 МБ — один кадр мог занять сотни мегабайт памяти).
   Легитимные WS-сообщения (sync-ops с file_ref, presence, typing, call SDP) укладываются в 2 МБ. */
const wss = new WebSocketServer({ server, path: "/ws", maxPayload: 2 * 1024 * 1024 });
/* Presence: локальный Map для текущего инстанса + Redis SET для мультиинстансного онлайн.
   Локальный Map нужен для быстрого доступа к сокетам пользователя (disconnectUser).
   Redis SET хранит множество онлайн-пользователей глобально. */
const localPresence = new Map(); /* userId -> Set<ws> */
const presenceLastWrite = new Map(); /* userId -> ms последней записи last_seen по heartbeat (троттлинг 30 с) */
const typingThrottle = new Map(); /* `${userId}\n${chatId}` -> ms последнего кадра typing (троттлинг 800 мс) */
const PRESENCE_TTL = 60; /* sekundy */

async function setUserOnline(userId, ws) {
  if (!localPresence.has(userId)) localPresence.set(userId, new Set());
  localPresence.get(userId).add(ws);
  if (REDIS_ENABLED && redis) {
    try {
      await redis.sadd("online_users", userId);
      await redis.expire("online_users", PRESENCE_TTL);
      /* Публикуем событие для других инстансов (мультиинстансный presence) */
      if (redisSub) {
        try { redisSub.publish("presence_updates", JSON.stringify({ action: "online", userId })); } catch { /* игнорируем */ }
      }
    } catch { /* игнорируем */ }
  }
}

async function setUserOffline(userId, ws) {
  const sockets = localPresence.get(userId);
  if (sockets) {
    sockets.delete(ws);
    if (sockets.size === 0) localPresence.delete(userId);
  }
  if (REDIS_ENABLED && redis) {
    try {
      /* Проверяем, есть ли ещё сокеты у пользователя локально */
      if (!localPresence.has(userId) || localPresence.get(userId).size === 0) {
        await redis.srem("online_users", userId);
        /* Публикуем событие для других инстансов */
        if (redisSub) {
          try { redisSub.publish("presence_updates", JSON.stringify({ action: "offline", userId })); } catch { /* игнорируем */ }
        }
      }
    } catch { /* игнорируем */ }
  }
}

async function getOnlineUsers() {
  if (REDIS_ENABLED && redis) {
    try {
      const online = await redis.smembers("online_users");
      return online;
    } catch { /* fallback на локальный */ }
  }
  return [...localPresence.keys()];
}

function getLocalSockets(userId) {
  return localPresence.get(userId) || new Set();
}

function broadcast(msg, except) {
  const s = JSON.stringify(msg);
  wss.clients.forEach((c) => { if (c !== except && c.readyState === 1) c.send(s); });
}
function friendsTo(userId) {
  if (!userId) return [];
  return db.prepare("SELECT user_id FROM friends WHERE friend_id=?").all(userId).map((r) => r.user_id);
}
/** Собеседники по ЛИЧНЫМ чатам: участники групп и каналов НЕ видят онлайн
 *  друг друга — иначе в группе на сто человек все были бы «в сети». */
function directPartnersOf(userId) {
  if (!userId) return [];
  return db.prepare(
    `SELECT DISTINCT other.user_id FROM chat_members mine
     JOIN chats c ON c.id=mine.chat_id AND c.type='direct'
     JOIN chat_members other ON other.chat_id=mine.chat_id
     WHERE mine.user_id=? AND other.user_id<>?`
  ).all(userId, userId).map((r) => r.user_id);
}
/** Кого пользователь вправе видеть в списке онлайн: собеседники по личным чатам и друзья.
 *  Кэш 60 с на пользователя: sendPresenceAll каждые 15 с раньше делал 3 запроса
 *  на каждого онлайн-получателя. */
/** Пользователи из моих контактов (записная книжка + явные контакты), даже если
 *  мы ещё не в друзьях и личный чат на сервере не создан (ленивый чат). */
function contactUserIdsOf(ownerId) {
  const ids = new Set();
  if (!ownerId) return ids;
  try {
    for (const r of db.prepare("SELECT target_user_id FROM contact_names WHERE owner_id=?").all(ownerId)) {
      if (r?.target_user_id) ids.add(String(r.target_user_id));
    }
    const phones = db.prepare("SELECT phone FROM phone_contacts WHERE owner_id=?").all(ownerId);
    if (phones.length) {
      const keys = new Set(phones.map((r) => normalizePhoneKey(r.phone)).filter(Boolean));
      if (keys.size) {
        for (const u of db.prepare("SELECT id, phone FROM users WHERE phone IS NOT NULL AND phone<>''").all()) {
          const key = normalizePhoneKey(u.phone);
          if (key && keys.has(key)) ids.add(String(u.id));
        }
      }
    }
  } catch { /* optional tables */ }
  ids.delete(String(ownerId));
  return ids;
}
const presenceContactsCache = new Map();
function invalidatePresenceContacts() {
  presenceContactsCache.clear();
  setTimeout(() => { try { void sendPresenceAll().catch(() => undefined); } catch { /* noop */ } }, 80);
}
function presenceContactsOf(userId) {
  const t = Date.now();
  const hit = presenceContactsCache.get(userId);
  if (hit && t - hit.at < 60000) return hit.set;
  const set = new Set([userId]);
  /* Только собеседники по личным чатам, взаимные друзья и мои контакты (телефонная
     книга/контакты — даже без дружбы и до создания личного чата); заблокированные
     (в любую сторону) не видят онлайн-статус друг друга. */
  for (const id of [...directPartnersOf(userId), ...mutualFriendIds(userId), ...contactUserIdsOf(userId)]) {
    if (id && id !== userId && !isBlockedBetween(userId, id)) set.add(id);
  }
  presenceContactsCache.set(userId, { at: t, set });
  return set;
}
async function sendPresenceAll(extraLastSeen = null) {
  /* TTL online_users обновляем на каждом 15-секундном тике: иначе при отсутствии
     новых входов ключ истекал через 60 с и все живые сокеты становились «офлайн». */
  if (REDIS_ENABLED && redis) {
    try { await redis.expire("online_users", PRESENCE_TTL); } catch { /* fallback */ }
  }
  const online = await getOnlineUsers();
  const t = now();
  const lastSeen = {};
  for (const uid of online) lastSeen[uid] = t;
  if (extraLastSeen) Object.assign(lastSeen, extraLastSeen);
  /* Скрывшие время входа (hideLastSeen) не попадают в чужие списки «в сети»
     и их время ухода не утекает через extraLastSeen. */
  const hiddenSeen = hiddenLastSeenSet();

  /* Раньше список всех онлайн уходил каждому. Теперь — только контактам:
     чужие люди не должны видеть, что вы в сети, и тем более когда вы заходили. */
  const payloads = new Map();
  /* Итерируем карту локального presence (userId → сокеты), а не всех wss.clients:
     O(онлайн-пользователи) вместо O(все сокеты) на каждый 15-секундный тик. */
  const recipients = [...localPresence.keys()];
  const onlineSet = new Set(online);
  for (const uid of recipients) {
    if (payloads.has(uid)) continue;
    const contacts = presenceContactsOf(uid);
    const visible = realtimeAudience.presenceForContacts(contacts, onlineSet, lastSeen, hiddenSeen, extraLastSeen);
    payloads.set(uid, JSON.stringify({ t: "presence-all", online: visible.online, lastSeen: visible.lastSeen }));
  }
  for (const uid of recipients) {
    const payload = payloads.get(uid);
    if (!payload) continue;
    for (const c of getLocalSockets(uid)) {
      if (c.readyState === 1) c.send(payload);
    }
  }
}

/** Принудительно закрывает все сокеты пользователя (бан/отзыв сессий). */
function disconnectUser(userId, reason = "session_revoked") {
  const sockets = getLocalSockets(userId);
  if (sockets.size === 0) return 0;
  let closed = 0;
  for (const ws of [...sockets]) {
    try { ws.close(4003, reason); closed++; } catch { /* сокет уже закрыт */ }
  }
  return closed;
}

/** Закрывает сокеты конкретной сессии (jti JWT) — при логауте/отзыве одного устройства. */
function disconnectSession(userId, sid, reason = "session_revoked") {
  if (!sid) return 0;
  const sockets = getLocalSockets(userId);
  let closed = 0;
  for (const ws of [...sockets]) {
    if (ws.sessionSid !== sid) continue;
    try { ws.close(4003, reason); closed++; } catch { /* уже закрыт */ }
  }
  return closed;
}

/** Закрывает все сокеты пользователя КРОМЕ указанной сессии (revoke-others). */
function disconnectOtherSessions(userId, keepSid, reason = "session_revoked") {
  const sockets = getLocalSockets(userId);
  let closed = 0;
  for (const ws of [...sockets]) {
    if (keepSid && ws.sessionSid === keepSid) continue;
    try { ws.close(4003, reason); closed++; } catch { /* уже закрыт */ }
  }
  return closed;
}

wss.on("connection", (ws, req) => {
  const url = new URL(req.url, "http://x");

  /* Живость соединения: браузер отвечает на ping автоматически на уровне
     протокола. Без этого «полуживые» сокеты (спящий телефон, пропавший Wi-Fi)
     оставались в presence и пользователь выглядел онлайн, хотя его уже нет. */
  ws.isAlive = true;
  ws.on("pong", () => { ws.isAlive = true; });
  
  // Безопасная аутентификация: JWT (только из Authorization-заголовка) или
  // короткоживущий WS-токен (из query). Основной JWT в query-string НЕ принимаем.
  let userId = null;
  let sessionSid = "";
  try {
    const hdrToken = (req.headers.authorization || "").replace(/^Bearer\s+/i, "");
    const queryToken = url.searchParams.get("token") || "";
    userId = dbSafe(() => {
      const verifyWsToken = (tok) => {
        const ws = db.prepare(
          "SELECT w.user_id, w.sid, u.banned_until FROM ws_tokens w JOIN users u ON u.id=w.user_id WHERE w.token=? AND w.expires_at > ?"
        ).get(tok, now());
        if (!ws) return null;
        if (Number(ws.banned_until || 0) > now()) return null;
        if (!ws.sid) return null;
        const sess = db.prepare("SELECT 1 FROM sessions WHERE token=? AND user_id=?").get(ws.sid, ws.user_id);
        if (!sess) return null;
        sessionSid = String(ws.sid || "");
        return ws.user_id;
      };
      if (hdrToken) {
        /* JWT: подпись + активная сессия (jti) + не забанен (authenticateToken). */
        const jwtUserId = authenticateToken(hdrToken);
        if (jwtUserId) {
          const p = verifyJWTPayload(hdrToken);
          sessionSid = p && p.jti ? String(p.jti) : "";
          return jwtUserId;
        }
        return verifyWsToken(hdrToken);
      }
      if (queryToken) {
        /* В query-string — только ws-токен (JWT имеет 3 части через точку). */
        if (queryToken.split(".").length === 3) return null;
        return verifyWsToken(queryToken);
      }
      return null;
    }, "auth");
  } catch (e) {
    console.error(`❌ Ошибка аутентификации:`, e.message);
    return ws.close(1013, "auth_error");
  }
  
  if (!userId) return ws.close(1008, "unauthorized");
  /* Нужен адресной рассылке (sendToUsers): без него придётся сканировать
     presence по каждому сообщению. */
  ws.userId = userId;
  ws.sessionSid = sessionSid;
  
  /* Добавляем сокет в локальное presence и Redis SET */
  void setUserOnline(userId, ws);
  
  // Безопасное обновление last_seen
  try {
    dbSafe(() => {
      db.prepare("UPDATE users SET last_seen=? WHERE id=?").run(now(), userId);
    }, "update_last_seen");
  } catch (e) {
    console.error(`⚠️ Не удалось обновить last_seen:`, e.message);
  }
  presenceLastWrite.set(userId, now()); /* heartbeat в первые 30 с повторно в БД не пишем */

  void Promise.resolve(sendPresenceAll()).catch(() => undefined);

  ws.on("message", (raw) => {
    let d;
    try { d = JSON.parse(raw); } catch { return; }
    if (!d || typeof d !== "object" || Array.isArray(d)) return;
    try {
    if (d.t === "presence") {
      /* Троттлинг записи last_seen: не чаще раза в 30 с на пользователя —
         heartbeat приходит каждые ~8 с, а запись в БД одна и та же. */
      const hbAt = now();
      if (hbAt - (presenceLastWrite.get(userId) || 0) >= 30000) {
        presenceLastWrite.set(userId, hbAt);
        try {
          dbSafe(() => {
            db.prepare("UPDATE users SET last_seen=? WHERE id=?").run(now(), userId);
          }, "presence_update");
        } catch (e) {
          console.error(`⚠️ Не удалось обновить presence:`, e.message);
          return;
        }
      }
      /* Рассылку presence-all делает таймер (раз в 15 с) и события
         connect/disconnect. Сердцебиение лишь обновляет last_seen — иначе
         каждый клиент каждые 8 с рассылал бы список ВСЕМ пользователям. */
      return;
    }
    if (d.t === "typing") {
      const chatId = String(d.chatId || "");
      if (!chatId) return;
      /* Серверный троттлинг: не чаще 1 кадра на (user, chat) за 800 мс —
         до запросов участников/имени в БД, лишние кадры отрезаем сразу. */
      const typingKey = `${userId}\n${chatId}`;
      const typingAt = Date.now();
      if (typingAt - (typingThrottle.get(typingKey) || 0) < 800) return;
      typingThrottle.set(typingKey, typingAt);
      if (typingThrottle.size > 10000) {
        let trimmed = 0;
        for (const k of typingThrottle.keys()) {
          typingThrottle.delete(k);
          if (++trimmed >= 5000) break;
        }
      }
      /* «Печатает…» — только участникам этого чата (а не всем подряд):
         и приватность, и меньше лишнего трафика. */
      let recipients = [];
      try {
        recipients = dbSafe(
          () => db.prepare("SELECT user_id FROM chat_members WHERE chat_id=?").all(chatId).map((r) => r.user_id),
          "typing_recipients"
        ) || [];
      } catch (e) {
        console.error(`⚠️ Не удалось определить участников чата для typing:`, e.message);
        return;
      }
      if (!recipients.includes(userId)) return;
      recipients = recipients.filter((uid) => uid === userId || !isBlockedBetween(userId, uid));
      /* Имя берём из БД, а не из сообщения клиента: иначе любой мог бы
         подделать любое имя в индикаторе «печатает…». */
      const typingName = dbSafe(() => {
        const r = db.prepare("SELECT name FROM users WHERE id=?").get(userId);
        return r ? r.name : "";
      }, "typing_name") || "";
      const payload = JSON.stringify({ t: "typing", chatId, userId, name: typingName });
      for (const uid of recipients) {
        const sockets = getLocalSockets(uid);
        for (const c of sockets) {
          if (c !== ws && c.readyState === 1) c.send(payload);
        }
      }
      return;
    }
    /* --- подтверждение доставки ---
       Получатель подтверждает, что сообщения реально дошли до его устройства.
       Отправитель видит две «галочки» ещё до прочтения. Событие уходит только
       авторам сообщений (не всем участникам и тем более не чужим чатам). */
    if (d.t === "delivered") {
      const ids = realtimeAudience.unique(
        (Array.isArray(d.ids) ? d.ids : []).filter((v) => typeof v === "string").slice(0, 500)
      );
      if (!ids.length) return;
      const at = now();
      /* Пакетно в одной транзакции и с кешированными стейтментами:
         раньше до 500×(prepare+SELECT+prepare+INSERT) на один кадр. */
      const runDelivered = db.transaction(() => {
        const bySender = new Map();
        const selStmt = prep(
          `SELECT m.id, m.sender_id FROM messages m
           JOIN chat_members cm ON cm.chat_id=m.chat_id AND cm.user_id=?
           WHERE m.id=?`
        );
        const insStmt = prep("INSERT OR IGNORE INTO message_deliveries(message_id,user_id,delivered_at) VALUES(?,?,?)");
        for (const messageId of ids) {
          const m = selStmt.get(userId, messageId);
          if (!m) continue;
          const ins = insStmt.run(messageId, userId, at);
          if (!ins.changes) continue;
          if (!bySender.has(m.sender_id)) bySender.set(m.sender_id, []);
          bySender.get(m.sender_id).push({ message_id: messageId, user_id: userId, delivered_at: at });
        }
        return bySender;
      });
      const bySender = runDelivered();
      for (const [senderId, rows] of bySender) {
        sendToUsers([senderId], { t: "db", src: null, op: { kind: "delivery.add", rows }, info: null });
      }
      return;
    }
    /* --- прямые трансляции: WebRTC-сигнализация host↔viewer (только участники чата) --- */
    if (d.t === "live") {
      const lChat = String(d.chatId || "");
      if (!/^[A-Za-z0-9_-]{1,128}$/.test(lChat)) return;
      if (!db.prepare("SELECT 1 FROM chat_members WHERE chat_id=? AND user_id=?").get(lChat, userId)) return;
      const nowMs = Date.now();
      wsCallHits.set(userId, (wsCallHits.get(userId) || []).filter((x) => nowMs - x < 60000));
      const lhits = wsCallHits.get(userId);
      if (lhits.length >= 900) return;
      lhits.push(nowMs);
      const lTarget = String(d.to || "");
      if (!lTarget || lTarget === userId) return;
      if (!db.prepare("SELECT 1 FROM chat_members WHERE chat_id=? AND user_id=?").get(lChat, lTarget)) return;
      if (isBlockedBetween(userId, lTarget)) return;
      const lKind = String(d.kind || "signal");
      const lLiveId = String(d.liveId || "");
      if (!lLiveId || !["signal", "join", "leave"].includes(lKind)) return;
      const liveRow = db.prepare("SELECT chat_id, host_id, status FROM chat_lives WHERE id=?").get(lLiveId);
      if (!liveRow || String(liveRow.chat_id) !== lChat || liveRow.status !== "live") return;
      const lHost = String(liveRow.host_id);
      if (lKind === "signal") {
        const hostToViewer = userId === lHost && lTarget !== lHost;
        const viewerToHost = userId !== lHost && lTarget === lHost;
        if (!hostToViewer && !viewerToHost) return;
      } else if (lTarget !== lHost || userId === lHost) {
        return;
      }
      const lPayload = JSON.stringify({ t: "live", from: userId, to: lTarget, chatId: lChat, liveId: lLiveId, kind: lKind, data: d.data ?? null });
      for (const c of getLocalSockets(lTarget)) {
        if (c !== ws && c.readyState === 1) c.send(lPayload);
      }
      return;
    }
    /* --- видеозвонки: WebRTC-сигнализация (offer/answer/ICE) ---
       Сервер просто ретранслирует сообщения между участниками звонка. */
    if (d.t === "call") {
      const target = String(d.to || "");
      const callId = String(d.callId || "");
      const callData = d.data || {};
      const callChatId = String(d.chatId || "");
      if (!target || target === userId) return;
      /* Лимит кадров сигналинга на отправителя + проверка отношений для offer:
         без этого любой мог спамить «звонками» любому онлайн-пользователю.
         Для группового звонка (chatId) достаточно членства обоих в одной группе. */
      const nowMs = Date.now();
      wsCallHits.set(userId, (wsCallHits.get(userId) || []).filter((x) => nowMs - x < 60000));
      const hits = wsCallHits.get(userId);
      if (hits.length >= (callChatId ? 900 : 300)) return;
      hits.push(nowMs);
      if (callChatId) {
        if (!/^[A-Za-z0-9_-]{1,128}$/.test(callChatId)) return;
        try {
          const ok = db.prepare("SELECT COUNT(*) n FROM chat_members WHERE chat_id=? AND user_id IN (?,?)").get(callChatId, userId, target);
          if (!ok || Number(ok.n) < 2 || userId === target) return;
          if (isBlockedBetween(userId, target)) return;
        } catch { return; }
      } else if (!hasCallRelation(userId, target)) return;
      /* шлём только конкретному получателю (не всем).
         Раньше здесь был вызов несуществующей переменной presence — ReferenceError
         клал процесс сервера одним кадром звонка. */
      const payload = JSON.stringify({ t: "call", from: userId, data: callData, callId, ...(callChatId ? { chatId: callChatId } : {}) });
      let delivered = false;
      for (const c of getLocalSockets(target)) {
        if (c === ws) continue;
        if (c.readyState === 1) {
          c.send(payload);
          delivered = true;
        }
      }
      if (delivered) console.log(`✅ [call] Сигнал доставлен пользователю ${target}`);
      if (!delivered) {
        console.warn(`⚠️ [call] Пользователь ${target} не в сети — сигнал не доставлен`);
      }
      return;
    }
    if (d.t === "db-refetch") {
      /* Только участникам чата сообщения (раньше — всем клиентам: утечка msgId + амплификация).
         И отправитель обязан быть участником этого чата, иначе любой триггерит рефетч у чужих. */
      const refChat = d.msgId ? messageChatOf(String(d.msgId)) : null;
      if (refChat && chatMembersOf(refChat).includes(userId)) sendToUsers(chatMembersOf(refChat), { t: "db-refetch", msgId: d.msgId, src: d.src ?? null }, ws);
    }
    } catch (e) {
      /* Кривой/неожиданный кадр не должен ронять процесс — только логируем. */
      console.warn("[ws] message handler error:", e && e.message ? e.message : e);
    }
  });

  let dropped = false;
  const drop = () => {
    if (dropped) return;
    dropped = true;
    try {
      /* Удаляем сокет из локального presence и Redis SET */
      void setUserOffline(userId, ws);
      const sockets = getLocalSockets(userId);
      if (sockets.size === 0) {
        const leftAt = now();
        try { db.prepare("UPDATE users SET last_seen=? WHERE id=?").run(leftAt, userId); } catch { /* noop */ }
        /* Зритель эфира закрыл вкладку без leave — убираем из счётчика и рассылаем новый count. */
        try {
          for (const [lid, set] of [...liveViewers.entries()]) {
            if (!set.delete(userId)) continue;
            const row = db.prepare("SELECT chat_id FROM chat_lives WHERE id=?").get(lid);
            if (row) broadcastLive(row.chat_id, { t: "live", kind: "viewers", liveId: lid, chatId: row.chat_id, count: set.size });
          }
        } catch { /* noop */ }
        void sendPresenceAll({ [userId]: leftAt }).catch(() => undefined);
      }
    } catch { /* noop */ }
  };
  ws.on("close", drop);
  ws.on("error", drop);
});

/* Проверка живости WebSocket-соединений: не ответил на ping — закрываем,
   чтобы presence не держал «призраков» в списке онлайн. */
const wsPingTimer = setInterval(() => {
  for (const ws of wss.clients) {
    if (ws.isAlive === false) {
      try { 
        if (ws.userId) void setUserOffline(ws.userId, ws);
        ws.terminate(); 
      } catch { /* уже закрыт */ }
      continue;
    }
    ws.isAlive = false;
    try { ws.ping(); } catch { /* сокет закрывается */ }
  }
}, 30000);

const presenceTimer = setInterval(() => { void sendPresenceAll(); }, 15000);
const cleanupTimer = setInterval(() => {
  try {
  db.prepare("DELETE FROM sessions WHERE created_at < ?").run(now() - 90 * 86400000);
  db.prepare("DELETE FROM ws_tokens WHERE expires_at < ?").run(now());
  db.prepare("DELETE FROM auto_login_tokens WHERE expires_at < ?").run(now());
  db.prepare(`DELETE FROM story_likes WHERE story_id IN (SELECT id FROM stories WHERE saved=0 AND created_at + duration_h*3600000 <= ?)`).run(now());
  db.prepare(`DELETE FROM story_views WHERE story_id IN (SELECT id FROM stories WHERE saved=0 AND created_at + duration_h*3600000 <= ?)`).run(now());
  db.prepare("DELETE FROM stories WHERE saved=0 AND created_at + duration_h*3600000 <= ?").run(now());
  /* очистка карантина: файлы старше 30 дней */
  try {
    const cutoff = now() - 30 * 86400000;
    for (const f of fs.readdirSync(UPLOADS_QUARANTINE_DIR)) {
      const p = path.join(UPLOADS_QUARANTINE_DIR, f);
      if (fs.statSync(p).mtimeMs < cutoff) fs.unlinkSync(p);
    }
  } catch { /* игнорируем ошибки чтения карантина */ }

  /* ---------- Автоудаление сообщений по таймеру чата (как в Telegram) ---------- */
  /* Для чатов с auto_delete_timer > 0 удаляем доставленные сообщения старше
     таймера (в сек). Будущие отложенные ещё не доставлены — их не трогаем.
     Вместе с сообщениями чистим вложения и связанные реакции/прочтения/голоса. */
  try {
    const timedChats = db.prepare("SELECT id, auto_delete_timer FROM chats WHERE auto_delete_timer > 0").all();
    const nowTs = now();
    for (const ch of timedChats) {
      const cutoff = nowTs - ch.auto_delete_timer * 1000;
      /* Только доставленные: у ожидающих отправки scheduled_ts NOT NULL, даже если
         время отправки уже наступило (планировщик ещё не успел их доставить). */
      const oldMessages = db.prepare(
        "SELECT id, file_ref, extra FROM messages WHERE chat_id=? AND created_at < ? AND scheduled_ts IS NULL"
      ).all(ch.id, cutoff);
      if (!oldMessages.length) continue;
      /* Комментарии под удаляемыми постами удаляем вместе с ними. */
      const parentIds = oldMessages.map((m) => String(m.id));
      const childMessages = [];
      for (let i = 0; i < parentIds.length; i += 400) {
        const chunk = parentIds.slice(i, i + 400);
        try {
          childMessages.push(...db.prepare(`SELECT id, file_ref, extra FROM messages WHERE thread_post_id IN (${chunk.map(() => "?").join(",")})`).all(...chunk));
        } catch { /* noop */ }
      }
      const toDelete = [...oldMessages, ...childMessages];
      const refs = new Set();
      const thumbs = new Set();
      for (const m of toDelete) {
        if (m.file_ref) refs.add(String(m.file_ref));
        const thumbId = String(parseExtraSafe(m.extra).thumbFileId || "");
        if (/^[0-9a-f-]{36}$/.test(thumbId)) thumbs.add(thumbId);
        db.prepare("DELETE FROM message_hides WHERE message_id=?").run(m.id);
        db.prepare("DELETE FROM message_reads WHERE message_id=?").run(m.id);
        db.prepare("DELETE FROM message_deliveries WHERE message_id=?").run(m.id);
        db.prepare("DELETE FROM reactions WHERE message_id=?").run(m.id);
        db.prepare("DELETE FROM poll_votes WHERE message_id=?").run(m.id);
        db.prepare("DELETE FROM pinned_messages WHERE message_id=?").run(m.id);
        try { db.prepare("UPDATE spam_reports SET status='resolved', resolved_at=?, resolution='message_deleted' WHERE status='open' AND (message_id=? OR (target_type='message' AND target_id=?))").run(nowTs, m.id, m.id); } catch { /* optional */ }
      }
      for (let i = 0; i < childMessages.length; i += 400) {
        const chunk = childMessages.slice(i, i + 400).map((m) => String(m.id));
        db.prepare(`DELETE FROM messages WHERE id IN (${chunk.map(() => "?").join(",")})`).run(...chunk);
      }
      db.prepare("DELETE FROM messages WHERE chat_id=? AND created_at < ? AND scheduled_ts IS NULL").run(ch.id, cutoff);
      for (const ref of refs) deleteFileRef(ref);
      for (const thumbId of thumbs) deleteFileRef(thumbId);
      /* Открытые клиенты иначе продолжают показывать удалённые сообщения до перезагрузки. */
      sendToUsers(chatMembersOf(ch.id), { t: "resync", src: null });
    }
  } catch { /* игнорируем ошибки автоудаления */ }
  /* Очистка старых картинок кэша предпросмотра ссылок и осиротевших загрузок. */
  try {
    db.prepare("DELETE FROM link_preview_images WHERE fetched_at < ? AND hash NOT IN (SELECT REPLACE(image_url, '/api/link-preview/image/', '') FROM link_previews WHERE image_url LIKE '/api/link-preview/image/%')").run(now() - 30 * 86400000);
  } catch { /* optional table */ }
  try { sweepOrphanUploads(false); } catch { /* noop */ }
  } catch (e) { console.warn("[cleanup] error:", e && e.message ? e.message : e); }
}, 60000);

/* ================= СЕРВЕРНЫЙ ПЛАНИРОВЩИК ОТЛОЖЕННЫХ СООБЩЕНИЙ ================= */
/* Каждые 30 секунд проверяет все шарды на наличие сообщений, время отправки
   которых наступило (scheduledAt <= now, delivered не установлен),
   рассылает их через WebSocket и помечает как доставленные. */
function parseExtraSafe(extraStr) {
  return parseJsonObject(extraStr || "{}");
}

/** Удаляет отложенное сообщение, которое уже нельзя доставить (бан/мьют/исключение/блок). */
function discardUnsentScheduledMessage(m) {
  try {
    const row = db.prepare("SELECT file_ref, extra FROM messages WHERE id=?").get(m.id);
    for (const t of ["reactions", "message_reads", "message_deliveries", "poll_votes", "message_hides"]) {
      db.prepare(`DELETE FROM ${t} WHERE message_id=?`).run(m.id);
    }
    db.prepare("DELETE FROM pinned_messages WHERE message_id=?").run(m.id);
    db.prepare("DELETE FROM messages WHERE id=?").run(m.id);
    if (row?.file_ref && !db.prepare("SELECT 1 FROM messages WHERE file_ref=? LIMIT 1").get(row.file_ref)) deleteFileRef(row.file_ref);
    const thumbId = String(parseExtraSafe(row?.extra).thumbFileId || "");
    if (/^[0-9a-f-]{36}$/.test(thumbId) && !db.prepare("SELECT 1 FROM messages WHERE extra LIKE ? LIMIT 1").get(`%"thumbFileId":"${thumbId}"%`)) deleteFileRef(thumbId);
  } catch (e) { console.error("[sched discard] error:", e.message); }
}

const scheduledPollerTimer = setInterval(() => {
  try {
    const t = now();
    const dueMessages = [];
    /* Собираем сообщения со всех шардов (включая основную БД) */
    const allDbs = getAllShardDbs();
    for (const sdb of allDbs) {
      let rows;
      try {
        rows = sdb.prepare(
          "SELECT id,chat_id,sender_id,kind,text,file_name,file_mime,file_data,file_ref,created_at,reply_to,edited,forwarded_from,extra,thread_post_id FROM messages WHERE scheduled_ts IS NOT NULL AND scheduled_ts<=?"
        ).all(t);
      } catch {
        /* Фолбэк для шарда без колонки scheduled_ts (непромигрированная БД) */
        rows = sdb.prepare(
          "SELECT id,chat_id,sender_id,kind,text,file_name,file_mime,file_data,file_ref,created_at,reply_to,edited,forwarded_from,extra,thread_post_id FROM messages WHERE extra IS NOT NULL AND extra LIKE '%scheduledAt%'"
        ).all();
      }
      for (const r of rows) {
        const ex = parseExtraSafe(r.extra);
        if (ex.delivered) {
          /* Старые доставленные строки: снимаем scheduled_ts, чтобы не сканировать их вечно. */
          try { sdb.prepare("UPDATE messages SET scheduled_ts=NULL WHERE id=?").run(r.id); } catch { /* нет колонки */ }
          continue;
        }
        if (!ex.scheduledAt || Number(ex.scheduledAt) > t) continue;
        dueMessages.push({ ...r, _shardDb: sdb });
      }
    }
    for (const m of dueMessages) {
      const chatRow = db.prepare("SELECT type FROM chats WHERE id=?").get(m.chat_id);
      const flag = chatRow ? db.prepare("SELECT frozen FROM chat_flags WHERE chat_id=?").get(m.chat_id) : null;
      const senderRow = db.prepare("SELECT name, banned_until FROM users WHERE id=?").get(m.sender_id);
      const member = chatRow ? db.prepare("SELECT role FROM chat_members WHERE chat_id=? AND user_id=?").get(m.chat_id, m.sender_id) : null;
      let blocked = false;
      if (chatRow && chatRow.type === "direct" && member) {
        const other = db.prepare("SELECT user_id FROM chat_members WHERE chat_id=? AND user_id<>?").get(m.chat_id, m.sender_id);
        blocked = !!other && isBlockedBetween(m.sender_id, other.user_id);
      }
      const postId = m.thread_post_id ? String(m.thread_post_id) : "";
      let parentOk = true;
      if (postId) {
        const parent = chatRow ? db.prepare("SELECT id FROM messages WHERE id=? AND chat_id=?").get(postId, m.chat_id) : null;
        parentOk = !!parent;
      }
      const channelPostRestricted = !!chatRow && chatRow.type === "channel" && !postId && !(member && (member.role === "owner" || member.role === "admin"));
      /* Заморозка чата и мьют — временные меры: не удаляем сообщение, ждём следующего тика. */
      const tempDenied = !!chatRow && ((flag && flag.frozen === 1) || isChatMuted(m.chat_id, m.sender_id));
      const denied = !chatRow || !senderRow || Number(senderRow.banned_until || 0) > now()
        || !member || isChatBanned(m.chat_id, m.sender_id)
        || blocked || !parentOk || channelPostRestricted
        || (postId && chatRow && chatRow.type !== "channel");
      if (tempDenied) continue;
      if (denied) {
        discardUnsentScheduledMessage(m);
        try { sendToUsers([m.sender_id], { t: "resync", src: null }); } catch { /* noop */ }
        continue;
      }
      const exOld = parseExtraSafe(m.extra);
      const dueAt = Number(exOld.scheduledAt) || t;
      const nextExtra = JSON.stringify({ ...exOld, delivered: t });
      /* created_at = момент доставки: иначе отложенное сообщение «всплывает»
         в ленте по времени планирования, а не по времени отправки. */
      const nextCreatedAt = dueAt;
      /* Помечаем как доставленные в шарде и снимаем scheduled_ts, чтобы не выбирать повторно. */
      m._shardDb.prepare("UPDATE messages SET extra=?, created_at=?, scheduled_ts=NULL WHERE id=?").run(nextExtra, nextCreatedAt, m.id);
      /* Также помечаем в основной БД если это не основная */
      if (m._shardDb !== db) {
        try { db.prepare("UPDATE messages SET extra=?, created_at=?, scheduled_ts=NULL WHERE id=?").run(nextExtra, nextCreatedAt, m.id); } catch { /* игнорируем */ }
      }
      /* Рассылаем через WebSocket участникам чата */
      const row = {
        id: m.id, chat_id: m.chat_id, sender_id: m.sender_id, kind: m.kind ?? "text",
        text: m.text ?? "", file_name: m.file_name ?? null, file_mime: m.file_mime ?? null,
        file_data: m.file_data ?? null, file_ref: m.file_ref ?? null,
        created_at: nextCreatedAt, reply_to: m.reply_to ?? null,
        edited: m.edited ?? 0, forwarded_from: m.forwarded_from ?? null,
        thread_post_id: postId || null,
        extra: nextExtra
      };
      /* Адресно участникам чата (раньше — всем онлайн-клиентам). */
      const schedOp = { kind: "msg.upsert", row };
      const schedAudience = audienceFor(schedOp);
      broadcastAudience(schedAudience, { t: "db", src: null, op: schedOp, info: null });
      /* Push + in-app уведомления получателям (общий серверный путь). */
      try {
        dispatchNewMessageNotifications(row);
      } catch (e) { console.error("[sched notify] error:", e.message); }
    }
  } catch (e) {
    console.error("⚠️ Ошибка серверного планировщика отложенных сообщений:", e.message);
  }
}, 30000);
console.log("⏰ Серверный планировщик отложенных сообщений запущен (интервал 30с)");

/* ================= ЛЮБИМАЯ МУЗЫКА В ПРОФИЛЕ =================
   Пользователь загружает аудиофайлы в профиль, один трек может быть закреплён.
   Список и воспроизведение доступны любому авторизованному пользователю. */
function musicTrackJson(r) {
  return {
    id: String(r.id), fileRef: String(r.file_ref), title: String(r.title || "Трек"),
    artist: String(r.artist || ""), pinned: Number(r.pinned) === 1, createdAt: Number(r.created_at) || 0,
    position: Number(r.position) || 0,
  };
}

app.get("/api/users/:id/music", (req, res) => {
  const me = auth(req);
  if (!me) return res.status(401).json({ error: "unauthorized" });
  const uid = String(req.params.id || "");
  if (!/^[0-9a-f-]{36}$/.test(uid)) return res.status(400).json({ error: "bad user id" });
  const rows = db.prepare("SELECT * FROM user_music WHERE user_id=? ORDER BY position ASC, created_at ASC").all(uid);
  res.json({ tracks: rows.map(musicTrackJson) });
});

app.get("/api/users/:id/profile-stories", (req, res) => {
  const me = auth(req);
  if (!me) return res.status(401).json({ error: "unauthorized" });
  const uid = String(req.params.id || "");
  if (!/^[0-9a-f-]{36}$/.test(uid)) return res.status(400).json({ error: "bad user id" });
  const target = db.prepare("SELECT * FROM users WHERE id=?").get(uid);
  if (!target) return res.status(404).json({ error: "user not found" });
  const ts = now();
  const audience = ["all", "friends", "none"].includes(String(target.profile_stories_audience || "")) ? String(target.profile_stories_audience) : "all";
  let rows = [];
  if (String(target.id) === String(me)) {
    rows = db.prepare("SELECT * FROM stories WHERE user_id=? AND (chat_id IS NULL OR chat_id='') AND (saved=1 OR created_at + duration_h*3600000 > ?) ORDER BY created_at ASC LIMIT 30").all(me, ts);
  } else if (!isBlockedBetween(me, target.id) && audience !== "none") {
    const mutual = isMutualFriend(me, target.id);
    if (audience !== "friends" || mutual) {
      const showSaved = Number(target.profile_saved_stories ?? 1) !== 0 ? 1 : 0;
      rows = db.prepare(
        `SELECT * FROM stories WHERE user_id=? AND (chat_id IS NULL OR chat_id='') AND (saved=1 OR created_at + duration_h*3600000 > ?)
         AND privacy != 'private' AND (privacy != 'friends' OR ? = 1)
         ORDER BY created_at ASC`
      ).all(target.id, ts, mutual ? 1 : 0)
        .filter((s) => Number(s.saved) !== 1 || showSaved === 1)
        .slice(0, 30);
    }
  }
  res.json({
    stories: rows.map((s) => ({
      id: String(s.id), user_id: String(s.user_id), data: s.data, caption: s.caption ?? null,
      created_at: Number(s.created_at) || 0, duration_h: Number(s.duration_h) || 24,
      privacy: ["all", "friends", "private"].includes(String(s.privacy)) ? String(s.privacy) : "all",
      saved: Number(s.saved) ? 1 : 0,
    })),
  });
});

app.post("/api/music", (req, res) => {
  const me = auth(req);
  if (!me) return res.status(401).json({ error: "unauthorized" });
  const body = req.body || {};
  let fileRef = "";
  let source = null;
  if (body.fromUserTrackId !== undefined && body.fromUserTrackId !== null && body.fromUserTrackId !== "") {
    if (typeof body.fromUserTrackId !== "string") return res.status(400).json({ error: "bad fromUserTrackId" });
    source = db.prepare("SELECT * FROM user_music WHERE id=?").get(body.fromUserTrackId);
    if (!source) return res.status(404).json({ error: "track not found" });
    fileRef = String(source.file_ref || "");
  } else {
    fileRef = String(body.fileRef || "");
    if (!/^[0-9a-f-]{36}$/.test(fileRef)) return res.status(400).json({ error: "bad fileRef" });
  }
  const metaPath = path.join(UPLOADS_DIR, fileRef + ".meta");
  if (!fs.existsSync(metaPath)) return res.status(404).json({ error: "file not found" });
  let meta;
  try { meta = JSON.parse(fs.readFileSync(metaPath, "utf8")); } catch { return res.status(500).json({ error: "bad meta" }); }
  if (!meta.s3 && !fs.existsSync(path.join(UPLOADS_DIR, fileRef))) return res.status(404).json({ error: "file not found" });
  /* Публичный трек профиля может ссылаться только на собственный загруженный
     файл (или копию уже опубликованного чужого трека через fromUserTrackId). */
  if (!source && String(meta.owner || "") !== me) {
    return res.status(403).json({ error: "forbidden" });
  }
  const mime = String(meta.mime || "");
  const name = String(meta.name || "track");
  const ext = name.includes(".") ? name.split(".").pop().toLowerCase() : "";
  const audioExt = ["mp3", "wav", "ogg", "oga", "opus", "m4a", "aac", "flac", "weba", "webm"].includes(ext);
  if (!mime.toLowerCase().startsWith("audio/") && !audioExt) return res.status(400).json({ error: "Можно добавить только аудиофайл" });
  if (body.title !== undefined && body.title !== null && typeof body.title !== "string") return res.status(400).json({ error: "bad title" });
  if (body.artist !== undefined && body.artist !== null && typeof body.artist !== "string") return res.status(400).json({ error: "bad artist" });
  const bodyTitle = typeof body.title === "string" ? body.title.trim() : "";
  const bodyArtist = typeof body.artist === "string" ? body.artist.trim() : "";
  if (bodyTitle.length > 120 || bodyArtist.length > 120) return res.status(400).json({ error: "Слишком длинное название или исполнитель" });
  const pin = !!body.pin;
  const sourceTitle = source ? String(source.title || "").trim() : "";
  const sourceArtist = source ? String(source.artist || "").trim() : "";
  const title = (bodyTitle || sourceTitle || name.replace(/\.[^.]+$/, "").trim() || "Трек").slice(0, 120);
  const artist = (body.artist !== undefined && body.artist !== null ? bodyArtist : sourceArtist).slice(0, 120);

  const existing = db.prepare("SELECT * FROM user_music WHERE user_id=? AND file_ref=? ORDER BY created_at ASC LIMIT 1").get(me, fileRef);
  if (existing) {
    const exTx = db.transaction(() => {
      if (pin) {
        db.prepare("UPDATE user_music SET pinned=0 WHERE user_id=?").run(me);
        db.prepare("UPDATE user_music SET pinned=1 WHERE id=? AND user_id=?").run(existing.id, me);
      }
      const updTitle = bodyTitle || null;
      const updArtist = bodyArtist || null;
      if (updTitle || updArtist) {
        db.prepare("UPDATE user_music SET title=COALESCE(?,title), artist=COALESCE(?,artist) WHERE id=? AND user_id=?")
          .run(updTitle, updArtist, existing.id, me);
      }
    });
    exTx();
    const row = db.prepare("SELECT * FROM user_music WHERE id=?").get(existing.id);
    return res.json({ track: musicTrackJson(row), already: true });
  }

  const cnt = db.prepare("SELECT COUNT(*) AS n FROM user_music WHERE user_id=?").get(me).n;
  if (Number(cnt) >= 50) return res.status(400).json({ error: "В профиле уже максимум 50 треков" });
  const position = Number(db.prepare("SELECT COALESCE(MAX(position),0)+1 AS p FROM user_music WHERE user_id=?").get(me).p) || 1;
  const id = crypto.randomUUID();
  const createdAt = now();
  const insTx = db.transaction(() => {
    if (pin) db.prepare("UPDATE user_music SET pinned=0 WHERE user_id=?").run(me);
    db.prepare("INSERT INTO user_music(id,user_id,file_ref,title,artist,pinned,created_at,position) VALUES(?,?,?,?,?,?,?,?)")
      .run(id, me, fileRef, title, artist, pin ? 1 : 0, createdAt, position);
  });
  insTx();
  const row = db.prepare("SELECT * FROM user_music WHERE id=?").get(id);
  res.json({ track: musicTrackJson(row) });
});

app.post("/api/music/reorder", (req, res) => {
  const me = auth(req);
  if (!me) return res.status(401).json({ error: "unauthorized" });
  const rawIds = (req.body || {}).ids !== undefined ? req.body.ids : (req.body || {}).order;
  if (!Array.isArray(rawIds)) return res.status(400).json({ error: "ids must be array" });
  const mine = db.prepare("SELECT * FROM user_music WHERE user_id=? ORDER BY position ASC, created_at ASC").all(me);
  const byId = new Map(mine.map((r) => [String(r.id), r]));
  const seen = new Set();
  const ordered = [];
  for (const v of rawIds) {
    if (v === null || v === undefined || typeof v === "object") continue;
    const id = String(v);
    if (!byId.has(id) || seen.has(id)) continue;
    seen.add(id);
    ordered.push(byId.get(id));
  }
  for (const r of mine) {
    const id = String(r.id);
    if (seen.has(id)) continue;
    seen.add(id);
    ordered.push(r);
  }
  const upd = db.prepare("UPDATE user_music SET position=? WHERE id=? AND user_id=?");
  db.transaction(() => {
    ordered.forEach((r, idx) => upd.run(idx + 1, String(r.id), me));
  })();
  const fresh = db.prepare("SELECT * FROM user_music WHERE user_id=? ORDER BY position ASC, created_at ASC").all(me);
  res.json({ tracks: fresh.map(musicTrackJson) });
});

app.post("/api/music/:id/pin", (req, res) => {
  const me = auth(req);
  if (!me) return res.status(401).json({ error: "unauthorized" });
  const id = String(req.params.id || "");
  const row = db.prepare("SELECT * FROM user_music WHERE id=? AND user_id=?").get(id, me);
  if (!row) return res.status(404).json({ error: "track not found" });
  const nextPinned = Number(row.pinned) === 1 ? 0 : 1;
  const pinTx = db.transaction(() => {
    db.prepare("UPDATE user_music SET pinned=0 WHERE user_id=?").run(me);
    if (nextPinned) db.prepare("UPDATE user_music SET pinned=1 WHERE id=? AND user_id=?").run(id, me);
  });
  pinTx();
  res.json({ ok: true, pinned: nextPinned === 1 });
});

app.delete("/api/music/:id", (req, res) => {
  const me = auth(req);
  if (!me) return res.status(401).json({ error: "unauthorized" });
  const id = String(req.params.id || "");
  const row = db.prepare("SELECT * FROM user_music WHERE id=? AND user_id=?").get(id, me);
  if (!row) return res.status(404).json({ error: "track not found" });
  db.prepare("DELETE FROM user_music WHERE id=? AND user_id=?").run(id, me);
  const ref = String(row.file_ref || "");
  if (ref && !db.prepare("SELECT 1 FROM messages WHERE file_ref=? LIMIT 1").get(ref)
    && !db.prepare("SELECT 1 FROM user_music WHERE file_ref=? LIMIT 1").get(ref)) {
    try { deleteFileRef(ref); } catch { /* файл уже удалён */ }
  }
  res.json({ ok: true });
});

/* Глобальный обработчик ошибок Express: любая thrown-ошибка в обработчике
   маршрута (включая sync/изменения БД) отвечает generic 500 вместо hangs,
   а некорректное JSON-тело — 400 вместо молчаливого падения. */
app.use((err, req, res, next) => {
  if (err.type === "entity.too.large") return res.status(413).json({ error: "тело запроса слишком велико" });
  if (err.status === 400 && err.body) return res.status(400).json({ error: "некорректный JSON" });
  console.error("Unhandled request error:", err && err.stack ? err.stack.split("\n")[0] : String(err));
  res.status(500).json({ error: "internal error" });
});

migratePlaintextTotpSecrets();
ensureReleaseMonitor();
server.listen(PORT, () => {
  console.log(`✅ MAXandra Server: http://0.0.0.0:${PORT}`);
});

/* ================= GRACEFUL SHUTDOWN ================= */
/** Корректное завершение работы сервера */
let shuttingDown = false;
function gracefulShutdown(signal, exitCode = 0) {
  /* защита от повторного вызова (SIGTERM + uncaughtException и т.п.) */
  if (shuttingDown) return;
  shuttingDown = true;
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
  if (presenceTimer) clearInterval(presenceTimer);
  if (wsPingTimer) clearInterval(wsPingTimer);
  if (cleanupTimer) clearInterval(cleanupTimer);
  if (scheduledPollerTimer) clearInterval(scheduledPollerTimer);
  
  // Даём 1,5 секунды на завершение всех операций (укладываемся в stop-timeout Docker)
  setTimeout(() => {
    console.log(`👋 Сервер полностью остановлен`);
    /* Ненулевой код при аварии: иначе оркестратор считает падение успешным выходом. */
    process.exit(exitCode);
  }, 1500);
}

// Обработка сигналов завершения
process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));

// Обработка необрабатываемых исключений
process.on('uncaughtException', (err) => {
  console.error(`❌ Необрабатываемое исключение:`, err);
  gracefulShutdown('uncaughtException', 1);
});

process.on('unhandledRejection', (reason, promise) => {
  console.error(`❌ Необрабатываемое отклонение промиса:`, reason);
});
