/* Утилиты MAXandra */
import { getLanguage, translate } from "./i18n";

import { translate as __t } from "./i18n";

export function uid(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return "id-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 10);
}
export function b64encode(bytes: Uint8Array): string {
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) bin += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + chunk)));
  return btoa(bin);
}
export function b64decode(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export { normalizePhoneNumber, parsePhoneNumber, formatPhoneInput, formatPhoneForCountry, findPhoneCountry, PHONE_COUNTRIES } from "./phone";
/** Ключ сравнения телефонов по последним 10 цифрам (8 и +7 — один номер). */
export function phoneTailKey(phone: string): string {
  const d = String(phone || "").replace(/\D/g, "");
  if (d.length < 7) return "";
  return d.length >= 10 ? d.slice(-10) : d;
}

/* ---------- время ---------- */
export function uiLocale(): string { return getLanguage() === "en" ? "en-US" : "ru-RU"; }
const TIME_FMT: Record<string, Intl.DateTimeFormat> = {
  ru: new Intl.DateTimeFormat("ru-RU", { hour: "2-digit", minute: "2-digit" }),
  en: new Intl.DateTimeFormat("en-US", { hour: "2-digit", minute: "2-digit", hour12: false }),
};
const DAY_FMT: Record<string, Intl.DateTimeFormat> = {
  ru: new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "long" }),
  en: new Intl.DateTimeFormat("en-US", { day: "numeric", month: "long" }),
};
const DATE_FMT: Record<string, Intl.DateTimeFormat> = {
  ru: new Intl.DateTimeFormat("ru-RU", { day: "2-digit", month: "2-digit", year: "2-digit" }),
  en: new Intl.DateTimeFormat("en-US", { day: "2-digit", month: "2-digit", year: "2-digit" }),
};
export function formatTime(ts: number): string { return TIME_FMT[getLanguage()].format(new Date(ts)); }
function isSameDay(a: Date, b: Date) {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}
export function formatDayLabel(ts: number): string {
  const d = new Date(ts); const now = new Date(); const yest = new Date(now.getTime() - 86400000);
  if (isSameDay(d, now)) return translate("Сегодня");
  if (isSameDay(d, yest)) return translate("Вчера");
  return DAY_FMT[getLanguage()].format(d);
}
/** «был(а) в 12:30» для сегодня и «был(а) Вчера в 12:30» для остальных дней. */
export function formatLastSeen(ts: number): string {
  const sameDay = new Date(ts).toDateString() === new Date().toDateString();
  return sameDay ? `${translate("в")} ${formatTime(ts)}` : `${formatDayLabel(ts)} ${translate("в")} ${formatTime(ts)}`;
}
export function formatListTime(ts: number): string {
  const d = new Date(ts); const now = new Date();
  if (isSameDay(d, now)) return TIME_FMT[getLanguage()].format(d);
  const yest = new Date(now.getTime() - 86400000);
  if (isSameDay(d, yest)) return translate("Вчера");
  return DATE_FMT[getLanguage()].format(d);
}
export function formatDuration(sec: number): string {
  if (sec < 60) return `0:${String(sec).padStart(2, "0")}`;
  const m = Math.floor(sec / 60); const s = sec % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}
export function plural(n: number, one: string, few: string, many: string): string {
  const m10 = n % 10; const m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
  return many;
}
/** Точный размер (в байтах) содержимого data URL после декодирования base64. */
export function dataUrlBytes(dataUrl: string): number {
  const comma = dataUrl.indexOf(",");
  if (comma < 0) return 0;
  const b64 = dataUrl.slice(comma + 1).replace(/\s+/g, "");
  let n = Math.floor((b64.length * 3) / 4);
  if (b64.endsWith("==")) n -= 2;
  else if (b64.endsWith("=")) n -= 1;
  return Math.max(0, n);
}
export function formatBytes(n: number): string {
  if (n < 1024) return __t("{0} Б", { 0: n });
  if (n < 1024 * 1024) return __t("{0} КБ", { 0: (n / 1024).toFixed(1) });
  if (n < 1024 * 1024 * 1024) return __t("{0} МБ", { 0: (n / 1024 / 1024).toFixed(1) });
  return __t("{0} ГБ", { 0: (n / 1024 / 1024 / 1024).toFixed(2) });
}

/* ---------- аватары ---------- */
export function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/);
  const a = parts[0]?.[0] ?? "?";
  const b = parts.length > 1 ? parts[parts.length - 1][0] : "";
  return (a + b).toUpperCase();
}
const AVATAR_GRADIENTS: Array<[string, string]> = [
  ["#2dd4a8", "#1583c8"], ["#4fb8f0", "#7c5cf0"], ["#f0719a", "#f0a35c"], ["#f0c25c", "#e0685c"],
  ["#5ce0d8", "#4a7cf0"], ["#c07cf0", "#f07ca8"], ["#7ce08a", "#2db8a0"], ["#f08a5c", "#d85c90"],
];
export function gradientFor(seed: string): [string, string] {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  return AVATAR_GRADIENTS[h % AVATAR_GRADIENTS.length];
}

/* ---------- изображения / файлы ---------- */
export function fileToDataURL(file: File | Blob, onProgress?: (p: number) => void): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(new Error(__t("Не удалось прочитать файл")));
    if (onProgress) r.onprogress = (e) => { if (e.lengthComputable) onProgress(Math.round((e.loaded / e.total) * 100)); };
    r.readAsDataURL(file);
  });
}
export function compressImage(file: File, maxSide = 1920, quality = 0.85): Promise<string> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
      const w = Math.max(1, Math.round(img.width * scale));
      const h = Math.max(1, Math.round(img.height * scale));
      const canvas = document.createElement("canvas");
      canvas.width = w; canvas.height = h;
      const ctx = canvas.getContext("2d");
      if (!ctx) return reject(new Error(__t("Canvas недоступен")));
      ctx.drawImage(img, 0, 0, w, h);
      resolve(canvas.toDataURL("image/jpeg", quality));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error(__t("Не удалось обработать изображение"))); };
    img.src = url;
  });
}

/** Сжатие уже готового data URL (например, после редактора фото) для миниатюр/отправки. */
export function compressDataUrl(dataUrl: string, maxSide = 480, quality = 0.7): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      try {
        const scale = Math.min(1, maxSide / Math.max(img.width || 1, img.height || 1));
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement("canvas");
        canvas.width = w; canvas.height = h;
        const ctx = canvas.getContext("2d");
        if (!ctx) return reject(new Error(__t("Canvas недоступен")));
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL("image/jpeg", quality));
      } catch (e) { reject(e); }
    };
    img.onerror = () => reject(new Error(__t("Не удалось обработать изображение")));
    img.src = dataUrl;
  });
}

/* ---------- звук ---------- */
let audioCtx: AudioContext | null = null;
let notificationAudio: HTMLAudioElement | null = null;

/* Политики автозагрузки браузеров блокируют звук без жеста пользователя.
   При первом pointerdown/keydown «разблокируем» аудио (тихий play+pause и
   resume AudioContext) — после этого звуки уведомлений смогут играть сами. */
let audioUnlockArmed = false;
function ensureAudioCtx(): AudioContext | null {
  try {
    audioCtx = audioCtx ?? new (window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext)();
    if (audioCtx.state === "suspended") void audioCtx.resume();
    return audioCtx;
  } catch { return null; }
}
function playSynthDing(): void {
  try {
    const ctx = ensureAudioCtx();
    if (!ctx) return;
    const t = ctx.currentTime;
    /* Громче и заметнее: две ноты с более высокой амплитудой. */
    [880, 1174.66, 1567.98].forEach((freq, i) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = "sine";
      o.frequency.value = freq;
      g.gain.setValueAtTime(0.0001, t + i * 0.11);
      g.gain.exponentialRampToValueAtTime(0.26, t + i * 0.11 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + i * 0.11 + 0.34);
      o.connect(g).connect(ctx.destination);
      o.start(t + i * 0.11);
      o.stop(t + i * 0.11 + 0.38);
    });
  } catch { /* без звука */ }
}
function unlockAudio(): void {
  try {
    if (!notificationAudio) {
      notificationAudio = new Audio('/notification-sound.mp3');
      notificationAudio.preload = 'auto';
    }
    const a = notificationAudio;
    a.volume = 0;
    const p = a.play();
    if (p) void p.then(() => { a.pause(); a.currentTime = 0; a.volume = 1; }).catch(() => { a.volume = 1; });
    else a.volume = 1;
  } catch { /* без звука */ }
  ensureAudioCtx();
}
function armAudioUnlockOnFirstGesture(): void {
  if (audioUnlockArmed || typeof window === "undefined") return;
  audioUnlockArmed = true;
  window.addEventListener("pointerdown", unlockAudio, { once: true });
  window.addEventListener("keydown", unlockAudio, { once: true });
  window.addEventListener("touchstart", unlockAudio, { once: true, passive: true });
}
/** Звук уведомления из public/notification-sound.mp3 (wav и синтез как запасные варианты). */
export function playNotificationSound(): void {
  armAudioUnlockOnFirstGesture();
  let synthUsed = false;
  const synthOnce = () => { if (!synthUsed) { synthUsed = true; playSynthDing(); } };
  const fallbackWav = () => {
    try {
      const wav = new Audio('/notification-sound.wav');
      wav.volume = 1;
      const p = wav.play();
      if (p) void p.catch(synthOnce);
      else synthOnce();
    } catch { synthOnce(); }
  };
  try {
    if (!notificationAudio) {
      notificationAudio = new Audio('/notification-sound.mp3');
      notificationAudio.preload = 'auto';
    }
    const audio = notificationAudio;
    audio.volume = 1;
    audio.currentTime = 0;
    const p = audio.play();
    if (p) void p.catch(fallbackWav);
    else fallbackWav();
  } catch { fallbackWav(); }
}

/** Короткий нисходящий звук удаления сообщения (синтез WebAudio — без внешних файлов). */
export function playDeleteSound(): void {
  armAudioUnlockOnFirstGesture();
  try {
    const ctx = ensureAudioCtx();
    if (!ctx) return;
    const t = ctx.currentTime;
    [[520, 0, 0.09], [340, 0.09, 0.13]].forEach(([freq, offset, dur]) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = "triangle";
      o.frequency.setValueAtTime(freq, t + offset);
      o.frequency.exponentialRampToValueAtTime(Math.max(80, freq * 0.55), t + offset + dur);
      g.gain.setValueAtTime(0.0001, t + offset);
      g.gain.exponentialRampToValueAtTime(0.18, t + offset + 0.015);
      g.gain.exponentialRampToValueAtTime(0.0001, t + offset + dur);
      o.connect(g).connect(ctx.destination);
      o.start(t + offset);
      o.stop(t + offset + dur + 0.02);
    });
  } catch { /* без звука */ }
}

/* ---------- санитизация отображаемого имени ---------- */
/* Защита от XSS через имя/фамилию: имя используется в UI, уведомлениях и
   письмах, поэтому мы полностью экранируем HTML-спецсимволы, удаляем
   обработчики событий on*, javascript:/data:/vbscript: протоколы,
   остатки тегов и кавычек (вырыв из HTML-атрибута). */
const HTML_ESCAPE: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#x27;",
  "/": "&#x2F;",
};
export function escapeHtml(value: unknown): string {
  return String(value ?? "").replace(/[&<>"'/]/g, (ch) => HTML_ESCAPE[ch] || ch);
}
export function sanitizeDisplayName(value: unknown): string {
  let s = String(value ?? "");
  /* 1. Удаляем любые остаточные теги (включая сломанные без закрывающего >) */
  s = s.replace(/<[^>]*>?/g, "");
  /* 2. Удаляем обработчики событий on* в любом регистре */
  s = s.replace(/\bon[a-zA-Z]+\s*=/gi, "");
  /* 3. Удаляем опасные протоколы */
  s = s.replace(/\b(javascript|data|vbscript|file)\s*:/gi, "");
  /* React экранирует текст при рендере — храним исходные символы (& ' <),
     иначе имена вида O'Brien отображались как O&#x27;Brien. */
  return s.replace(/[\u0000-\u001f\u007f]/g, "").trim();
}

/** Учитывает настройку «Вибрация» там, где нет доступа к стору (длинные нажатия):
    значение читается из кэша настроек, который db.saveSettings пишет при каждой
    смене. Нет кэша (до входа) — вибрация разрешена по умолчанию. */
export function isVibrationEnabled(): boolean {
  try {
    const raw = localStorage.getItem("maxandra.settings.cache");
    if (raw) {
      const v = (JSON.parse(raw) as { prefs?: { vibration?: boolean } })?.prefs?.vibration;
      if (typeof v === "boolean") return v;
    }
  } catch { /* игнорируем */ }
  return true;
}

/* Пользовательские звуки интерфейса (переключатели, свайп, отправка, входящее в чате).
   Уважают настройку «Звук уведомлений» из кэша настроек. */
export function isSoundEnabledInCache(): boolean {
  try {
    const raw = localStorage.getItem("maxandra.settings.cache");
    if (raw) {
      const s = JSON.parse(raw) as { sound?: boolean };
      if (s.sound === false) return false;
    }
  } catch { /* noop */ }
  return true;
}
function tone(ctx: AudioContext, freq: number, at: number, dur: number, gain: number, type: OscillatorType = "sine") {
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, at);
  g.gain.setValueAtTime(0.0001, at);
  g.gain.exponentialRampToValueAtTime(gain, at + 0.012);
  g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  o.connect(g).connect(ctx.destination);
  o.start(at);
  o.stop(at + dur + 0.02);
}
export type UiSound = "toggle" | "swipe" | "send" | "receive" | "open";
export function playUiSound(kind: UiSound): void {
  armAudioUnlockOnFirstGesture();
  if (!isSoundEnabledInCache()) return;
  try {
    const ctx = ensureAudioCtx();
    if (!ctx) return;
    const t = ctx.currentTime;
    if (kind === "toggle") {
      tone(ctx, 760, t, 0.055, 0.11, "triangle");
      tone(ctx, 1040, t + 0.03, 0.07, 0.09, "triangle");
    } else if (kind === "swipe") {
      const o = ctx.createOscillator(); const g = ctx.createGain();
      o.type = "sine"; o.frequency.setValueAtTime(520, t); o.frequency.exponentialRampToValueAtTime(880, t + 0.1);
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.08, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.12);
      o.connect(g).connect(ctx.destination); o.start(t); o.stop(t + 0.14);
    } else if (kind === "send") {
      tone(ctx, 620, t, 0.06, 0.07, "sine");
      tone(ctx, 880, t + 0.055, 0.09, 0.08, "sine");
    } else if (kind === "receive") {
      tone(ctx, 784, t, 0.11, 0.16, "sine");
      tone(ctx, 1046.5, t + 0.1, 0.14, 0.14, "sine");
    } else if (kind === "open") {
      tone(ctx, 520, t, 0.05, 0.05, "sine");
    }
  } catch { /* без звука */ }
}

/* Мелодия звонка (входящий/исходящий вызов) — зацикленный синтез WebAudio,
   чтобы не зависеть от внешнего аудиофайла. */
let ringTimer: number | null = null;
let ringPlaying = false;
function ringPattern(): void {
  try {
    const ctx = ensureAudioCtx();
    if (!ctx) return;
    const t = ctx.currentTime;
    const notes = [659.25, 783.99, 987.77, 783.99, 659.25, 523.25];
    notes.forEach((f, i) => {
      tone(ctx, f, t + i * 0.16, 0.2, 0.24, "triangle");
      tone(ctx, f / 2, t + i * 0.16, 0.2, 0.12, "sine");
    });
  } catch { /* без звука */ }
}
export function startRingtone(): void {
  armAudioUnlockOnFirstGesture();
  if (ringPlaying) return;
  ringPlaying = true;
  ringPattern();
  ringTimer = window.setInterval(() => { if (ringPlaying) ringPattern(); }, 1400);
}
export function stopRingtone(): void {
  ringPlaying = false;
  if (ringTimer !== null) { window.clearInterval(ringTimer); ringTimer = null; }
}

export function playPing(kind: "msg" | "call" | "receive" = "msg") {
  armAudioUnlockOnFirstGesture();
  if (kind === "msg") {
    playNotificationSound();
    return;
  }
  if (kind === "receive") {
    playUiSound("receive");
    return;
  }
  startRingtone();
}
