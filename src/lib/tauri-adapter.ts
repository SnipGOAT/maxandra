/**
 * Tauri Adapter for MAXandra
 * Replaces Capacitor APIs with Tauri v2 equivalents.
 */

import { invoke } from '@tauri-apps/api/core';
import { getCurrentUser, getSettings } from "./db";
import { isRealtimeOpen } from "./net";

import { isAppInForeground } from "./nativeAppState";
import { translate as __t } from "./i18n";

// ============================================================================
// Types
// ============================================================================

export interface PushSubscriptionInfo {
  endpoint?: string;
  keys?: { p256dh: string; auth: string };
  platform: 'web' | 'android' | 'ios' | 'mobile';
  token?: string;
}

export interface PushNotificationPayload {
  title: string; body: string; chatId?: string; messageId?: string;
  senderId?: string; senderName?: string; icon?: string; badge?: string;
  tag?: string; requireInteraction?: boolean; silent?: boolean;
}

// ============================================================================
// Platform detection
// ============================================================================

let platformCache: 'web' | 'android' | 'ios' | 'mobile' | null = null;

/* ---------- Capacitor (нативные оболочки Android/iOS) ---------- */
function capacitorGlobal(): any { return typeof window !== "undefined" ? (window as any).Capacitor : undefined; }
export function isCapacitorPlatform(): boolean {
  const c = capacitorGlobal();
  try { return !!(c && typeof c.isNativePlatform === "function" && c.isNativePlatform()); } catch { return false; }
}
function capacitorPlatform(): 'android' | 'ios' | null {
  const c = capacitorGlobal();
  try { const p = c?.getPlatform?.(); return p === "android" || p === "ios" ? p : null; } catch { return null; }
}
/* Capacitor-плагины — Proxy, отвечающий на любой доступ к свойству, включая `.then`.
   Возврат такого Proxy прямо из async-функции Promise воспринимает как thenable
   и вызывает plugin.then() → «not implemented on android». Оборачиваем в объект. */
async function loadCapacitorPush(): Promise<any> {
  const m: any = await import("@capacitor/push-notifications");
  return { plugin: m.PushNotifications };
}
async function loadCapacitorLocal(): Promise<any> {
  const m: any = await import("@capacitor/local-notifications");
  return { plugin: m.LocalNotifications };
}

export async function getPlatform(): Promise<'web' | 'android' | 'ios' | 'mobile'> {
  if (platformCache) return platformCache;
  if (isCapacitorPlatform()) { platformCache = capacitorPlatform() ?? "mobile"; return platformCache; }
  try {
    if (await invoke<boolean>('is_mobile')) platformCache = (await invoke<string>('get_platform')) as 'android' | 'ios' | 'mobile';
    else platformCache = 'web';
  } catch {
    const ua = navigator.userAgent || '';
    if (/Android/i.test(ua)) platformCache = 'android';
    else if (/iPhone|iPad|iPod/i.test(ua)) platformCache = 'ios';
    else platformCache = 'web';
  }
  return platformCache!;
}

export function isNativePlatform(): boolean { return typeof window !== 'undefined' && '__TAURI__' in window; }
export function isMobilePlatform(): boolean { return isNativePlatform(); }

function getPlatformSync(): 'android' | 'ios' | 'web' {
  const ua = navigator.userAgent || '';
  if (/Android/i.test(ua)) return 'android';
  if (/iPhone|iPad|iPod/i.test(ua)) return 'ios';
  return 'web';
}

// ============================================================================
// Push state variables (shared between Web Push and Tauri Push)
// ============================================================================

let webPushSubscription: PushSubscription | null = null;
let vapidPublicKey: string | null = null;
let pushToken: string | null = null;
let isPushInitialized = false;
let initializedForUserId: string | null = null;

// ============================================================================
// Push (web и Capacitor)
// ============================================================================

export async function initWebPush(): Promise<void> {
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) throw new Error('Web Push not supported');
  if (location.protocol !== 'https:' && location.hostname !== 'localhost' && location.hostname !== '127.0.0.1')
    throw new Error('Web Push requires HTTPS');
  const reg = await navigator.serviceWorker.register('/sw-push.js', { scope: '/' });
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') throw new Error('Notification permission denied');
  const { publicKey } = await (await fetch(getApiBase() + '/api/push/vapid-key')).json();
  if (!publicKey) throw new Error('VAPID public key not available');
  vapidPublicKey = publicKey;
  webPushSubscription = await navigator.serviceWorker.ready.then(r =>
    r.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(publicKey) as BufferSource })
  );
  const info = getPushSubscriptionInfo(); if (info) await sendPushTokenToServer(info, 'web');
}

export async function unregisterWebPush(): Promise<void> { if (webPushSubscription) { await webPushSubscription.unsubscribe(); webPushSubscription = null; } }
function urlBase64ToUint8Array(s: string): Uint8Array { const p = '='.repeat((4 - s.length % 4) % 4); const b = (s + p).replace(/-/g,'+').replace(/_/g,'/'); const raw = atob(b); const out = new Uint8Array(raw.length); for (let i=0;i<raw.length;++i) out[i]=raw.charCodeAt(i); return out; }

/* Capacitor Push (Android FCM / iOS APNs): запрашиваем разрешение, регистрируемся,
   токен отправляем на сервер. В переднем плане системное уведомление НЕ показываем
   (сообщение уже придёт по WebSocket) — только когда приложение в фоне. */
let capacitorPushListenersBound = false;
/* Хендлы нативных слушателей Capacitor: при повторном входе их нужно снимать,
   иначе каждый init добавляет ещё один набор и уведомления дублируются. */
let capacitorPushHandles: Array<{ remove?: () => Promise<void> }> = [];
let capacitorPushInitInFlight: Promise<boolean> | null = null;
let capacitorPushRetryTimer: number | null = null;
let capacitorPushRetryCount = 0;
let launchNotificationConsumed = false;
function scheduleCapacitorPushRetry(userId?: string) {
  if (typeof window === "undefined" || capacitorPushRetryCount >= 4) return;
  capacitorPushRetryCount++;
  if (capacitorPushRetryTimer !== null) window.clearTimeout(capacitorPushRetryTimer);
  capacitorPushRetryTimer = window.setTimeout(() => {
    capacitorPushRetryTimer = null;
    void initPushNotifications(userId).catch(() => undefined);
  }, 2000 * capacitorPushRetryCount);
}
export async function initCapacitorPush(): Promise<boolean> {
  if (capacitorPushInitInFlight) return capacitorPushInitInFlight;
  capacitorPushInitInFlight = (async () => {
    try {
      const { plugin: PushNotifications } = await loadCapacitorPush();
    if (!capacitorPushListenersBound) {
      const hs: Array<{ remove?: () => Promise<void> }> = [];
      hs.push(await PushNotifications.addListener("registration", (token: any) => {
        pushToken = token.value;
        const plat = capacitorPlatform() || getPlatformSync();
        void sendPushTokenToServer({ platform: plat, token: token.value }, plat)
          .catch((e) => console.error("[Capacitor Push] token register failed:", e));
      }));
      hs.push(await PushNotifications.addListener("registrationError", (e: any) => {
        console.error("[Capacitor Push] registration error:", e);
      }));
      hs.push(await PushNotifications.addListener("pushNotificationReceived", (n: any) => {
        /* В фоне показываем всегда; на переднем плане — только если WebSocket
           реалтайма не открыт (иначе сообщение уже показал in-app обработчик).
           Проверка через нативное состояние приложения: в Android WebView
           document.hidden может оставаться false в свёрнутом окне. */
        if (isAppInForeground() && isRealtimeOpen()) return;
        /* Настройки читаем из локальной БД (свежие после снапшота/другого устройства),
           а не из кэша, который писался только при ручном сохранении в настройках. */
        let soundOn = true, notifOn = true, vibration = true;
        try {
          const uid = getCurrentUser();
          const s = uid ? getSettings(uid) : null;
          if (s) {
            soundOn = s.sound !== false;
            notifOn = s.notifications !== false;
            vibration = s.prefs.vibration !== false;
          }
        } catch { /* настройки не прочитаны — как включено */ }
        if (!notifOn) return;
        void showLocalNotification({
          title: n.title || "MAXandra",
          body: n.body || __t("Новое сообщение"),
          channel_id: soundOn ? "messages" : "silent",
          sound: soundOn ? "notification_sound" : undefined,
          vibration,
          extra: n.data,
        });
      }));
      hs.push(await PushNotifications.addListener("pushNotificationActionPerformed", (a: any) => {
        handleNotificationActionData(a?.notification?.data);
      }));
      capacitorPushHandles = hs;
      capacitorPushListenersBound = true;
    }

      let perm = await PushNotifications.checkPermissions();
      if (perm.receive === "prompt") perm = await PushNotifications.requestPermissions();
      const ready = perm.receive === "granted";
      if (ready) await PushNotifications.register();
      else console.warn("[Capacitor Push] permission not granted:", perm.receive);
      /* На Android холодный старт по уведомлению не обрабатывается плагинами
         Capacitor (только onNewIntent) — забираем данные стартового intent. */
      if (capacitorPlatform() === "android" && !launchNotificationConsumed) {
        try {
          const { registerPlugin } = await import("@capacitor/core");
          const LaunchNotification = registerPlugin<{ consume: () => Promise<Record<string, string>> }>("LaunchNotification");
          const data = await LaunchNotification.consume();
          launchNotificationConsumed = true;
          if (data && Object.keys(data).length) {
            window.setTimeout(() => handleNotificationActionData(data), 200);
          }
        } catch (e) { console.warn("[Capacitor Push] launch notification check failed:", e); }
      }
      return ready;
    } catch (e) {
      console.error("[Capacitor Push] Init error:", e);
      return false;
    }
  })().finally(() => { capacitorPushInitInFlight = null; });
  return capacitorPushInitInFlight;
}

// ============================================================================
// Unified Push API
// ============================================================================

export async function initPushNotifications(userId?: string): Promise<PushSubscriptionInfo | null> {
  if (isPushInitialized && userId && initializedForUserId === userId) return getPushSubscriptionInfo();
  if (userId && initializedForUserId && initializedForUserId !== userId) { isPushInitialized = false; webPushSubscription = null; pushToken = null; }
  if (isPushInitialized) return getPushSubscriptionInfo();
  try {
    const platform = await getPlatform(); const isNative = isNativePlatform();
    let ready = true;
    if (isCapacitorPlatform()) ready = await initCapacitorPush();
    else if ('serviceWorker' in navigator && 'PushManager' in window) await initWebPush();
    else return null;
    if (!ready) {
      if (isCapacitorPlatform()) scheduleCapacitorPushRetry(userId);
      return null;
    }
    if (capacitorPushRetryTimer !== null) { window.clearTimeout(capacitorPushRetryTimer); capacitorPushRetryTimer = null; }
    capacitorPushRetryCount = 0;
    isPushInitialized = true; initializedForUserId = userId ?? null;
    return getPushSubscriptionInfo();
  } catch (e) { console.error('[Push] Init error:', e); return null; }
}

export function getPushSubscriptionInfo(): PushSubscriptionInfo | null {
  const platform = getPlatformSync(); const isNative = isNativePlatform();
  if (isCapacitorPlatform() && pushToken) return { platform: (capacitorPlatform() || platform) as 'android'|'ios', token: pushToken! };
  if (isNative && pushToken) return { platform: platform as 'android'|'ios', token: pushToken! };
  if (webPushSubscription) { const k = webPushSubscription.toJSON().keys as any; return { platform: 'web', endpoint: webPushSubscription.endpoint, keys: { p256dh: k?.p256dh || '', auth: k?.auth || '' } }; }
  return null;
}

/* Токен берём из localStorage ИЛИ sessionStorage: при «Запомнить меня»=выкл
   net хранит JWT только в sessionStorage (раньше push-регистрация молча не шла). */
function readAuthToken(): string | null {
  try { return localStorage.getItem('maxandra.token') || sessionStorage.getItem('maxandra.token'); } catch { return null; }
}

export async function sendPushTokenToServer(tokenOrSub: string | PushSubscriptionInfo, platform: string): Promise<void> {
  const authToken = readAuthToken(); if (!authToken) return;
  let payload: any;
  if (typeof tokenOrSub === 'string') payload = { token: tokenOrSub, platform };
  else if ('token' in tokenOrSub && tokenOrSub.token) payload = { token: tokenOrSub.token, platform: tokenOrSub.platform || platform };
  else payload = { endpoint: (tokenOrSub as any).endpoint, keys: (tokenOrSub as any).keys, platform: 'web' };
  let apiBase = getApiBase() || window.location.origin;
  const csrf = await fetchCsrf(apiBase);
  const res = await fetch(apiBase + '/api/push/register', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${authToken}`, ...(csrf ? { 'X-CSRF-Token': csrf } : {}) }, body: JSON.stringify(payload) });
  if (!res.ok) throw new Error(`Server ${res.status}: ${await res.text()}`);
}

export async function unsubscribeFromPush(): Promise<void> {
  /* Значения захватываем синхронно: вызывающий код (logout) сразу после этого
     может сбросить состояние через resetPushInitialization(). */
  const sub = webPushSubscription;
  const endpoint = sub?.endpoint ?? null;
  const token = pushToken;
  const apiBase = getApiBase() || window.location.origin;
  const authToken = readAuthToken();

  /* Серверная отписка (и для веба, и для мобильных) — пока авторизация ещё жива. */
  if (authToken && (endpoint || token)) {
    try {
      const csrf = await fetchCsrf(apiBase);
      const body: Record<string, string> = token ? { token } : { endpoint: endpoint as string };
      await fetch(apiBase + '/api/push/unregister', {
        method: 'POST', credentials: 'include',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${authToken}`, ...(csrf ? { 'X-CSRF-Token': csrf } : {}) },
        body: JSON.stringify(body),
      });
    } catch { /* мёртвая подписка вычистится сервером при отправке (404/410) */ }
  }
  if (sub) { try { await sub.unsubscribe(); } catch { /* браузерная отписка не критична */ } webPushSubscription = null; }
  pushToken = null;
  isPushInitialized = false; initializedForUserId = null;
}

export function isPushSupported(): boolean { return isCapacitorPlatform() || ('serviceWorker' in navigator && 'PushManager' in window); }

/** CSRF-токен для прямых POST-запросов (сервер требует cookie + заголовок X-CSRF-Token). */
async function fetchCsrf(apiBase: string): Promise<string> {
  try {
    const r = await fetch(apiBase + '/api/csrf-token', { method: 'GET', credentials: 'include' });
    if (r.ok) { const b = await r.json(); return (b && b.csrfToken) || ''; }
  } catch { /* без токена сервер ответит 403 */ }
  return '';
}

function getApiBase(): string {
  try { const rt = localStorage.getItem('maxandra.api'); if (rt) return rt.replace(/\/$/, ''); } catch {}
  const env = (import.meta as any).env?.VITE_API_URL; if (env) return env.replace(/\/$/, '');
  try { const o = window.location.origin; if (o && o !== 'null') return o; } catch {}
  return '';
}

// ============================================================================
// Reset Push Initialization
// ============================================================================

export function resetPushInitialization(): void {
  isPushInitialized = false;
  initializedForUserId = null;
  webPushSubscription = null;
  pushToken = null;
  platformCache = null;
  capacitorPushListenersBound = false; // повторный вход в сессии должен переподписать push-события
  for (const h of capacitorPushHandles) { try { void h.remove?.().catch(() => {}); } catch { /* noop */ } }
  capacitorPushHandles = [];
  if (capacitorPushRetryTimer !== null && typeof window !== "undefined") {
    window.clearTimeout(capacitorPushRetryTimer);
    capacitorPushRetryTimer = null;
  }
  capacitorPushRetryCount = 0;
}

// ============================================================================
// Local Notifications
// ============================================================================

let localNotifsInitialized = false;
let localNotifActionBound = false;
let localNotifInitInFlight: Promise<void> | null = null;

export async function initLocalNotifications(): Promise<void> {
  if (localNotifsInitialized) return;
  if (localNotifInitInFlight) return localNotifInitInFlight;
  localNotifInitInFlight = (async () => {
    if (isCapacitorPlatform()) {
      try {
        const { plugin: LocalNotifications } = await loadCapacitorLocal();
        const perm = await LocalNotifications.checkPermissions();
        /* Android: POST_NOTIFICATIONS запрашивает MainActivity/ PushNotifications при входе;
           запрос отсюда совпадал с запросом разрешений камеры/микрофона в onCreate и терялся
           («Can request only one set of permissions at a time»). На iOS запрашиваем как раньше. */
        if (perm.display === "prompt" && capacitorPlatform() !== "android") {
          await LocalNotifications.requestPermissions();
        }
        if (capacitorPlatform() === "android") {
          /* createChannel есть только на Android: на iOS он reject-ит и раньше
             ломал всю инициализацию (listener и флаг initialized). */
          try {
            await LocalNotifications.createChannel({ id: "messages", name: __t("Сообщения"), description: __t("Уведомления о новых сообщениях"), importance: 5, sound: "notification_sound", vibration: true });
            await LocalNotifications.createChannel({ id: "messages_no_vib", name: __t("Сообщения без вибрации"), description: __t("Уведомления о новых сообщениях без вибрации"), importance: 5, sound: "notification_sound", vibration: false });
            await LocalNotifications.createChannel({ id: "calls_v2", name: __t("Звонки"), description: __t("Входящие звонки"), importance: 5, sound: "notification_sound", vibration: true });
            await LocalNotifications.createChannel({ id: "calls_v2_no_vib", name: __t("Звонки без вибрации"), description: __t("Входящие звонки без вибрации"), importance: 5, sound: "notification_sound", vibration: false });
            await LocalNotifications.createChannel({ id: "silent", name: __t("Без звука"), description: __t("Тихие уведомления"), importance: 3, vibration: false });
          } catch (e) { console.warn('[Local Notifications] Channel setup failed:', e); }
        }
        if (!localNotifActionBound) {
          localNotifActionBound = true;
          void LocalNotifications.addListener("localNotificationActionPerformed", (a: any) => {
            handleNotificationActionData(a?.notification?.extra || {});
          });
        }
        localNotifsInitialized = true;
      } catch (e) { console.error('[Local Notifications] Capacitor init error:', e); }
      return;
    }
    localNotifsInitialized = true;
  })().finally(() => { localNotifInitInFlight = null; });
  return localNotifInitInFlight;
}

function androidChannelFor(channelId: string | undefined, vibration = true): string {
  const id = channelId || "messages";
  if (id === "silent") return "silent";
  const noVib = vibration === false;
  if (id === "calls" || id === "calls_v2") return noVib ? "calls_v2_no_vib" : "calls_v2";
  if (id === "messages") return noVib ? "messages_no_vib" : "messages";
  return id;
}

export async function showLocalNotification(data: { title: string; body: string; notification_id?: number; channel_id?: string; sound?: string; extra?: any; ongoing?: boolean; auto_cancel?: boolean; vibration?: boolean }): Promise<number> {
  if (!localNotifsInitialized) await initLocalNotifications();
  if (isCapacitorPlatform()) {
    const { plugin: LocalNotifications } = await loadCapacitorLocal();
    const id = data.notification_id ?? (Math.floor(Math.random() * 2000000000) + 1);
    const channelId = capacitorPlatform() === "android" ? androidChannelFor(data.channel_id, data.vibration) : data.channel_id;
    /* На iOS файл звука называется с дефисом, на Android — ресурс raw/notification_sound. */
    const sound = data.sound === "notification_sound" && capacitorPlatform() === "ios" ? "notification-sound.mp3" : data.sound;
    await LocalNotifications.schedule({ notifications: [{ id, title: data.title, body: data.body, channelId, sound, extra: data.extra ?? undefined, ongoing: !!data.ongoing }] });
    return id;
  }
  /* Tauri v2 передаёт аргументы Rust-команд в camelCase (notificationId). */
  return await invoke('show_local_notification', { title: data.title, body: data.body, notificationId: data.notification_id }) as number;
}

export async function cancelNotification(id: number): Promise<void> {
  if (isCapacitorPlatform()) {
    try { if (!localNotifsInitialized) await initLocalNotifications(); const { plugin: LocalNotifications } = await loadCapacitorLocal(); await LocalNotifications.cancel({ notifications: [{ id }] }); } catch { /* noop */ }
    return;
  }
  await invoke('cancel_notification', { notificationId: id });
}

/** Нативный фон окна Tauri: WebView2 на Windows не меняет document.hidden/hasFocus при сворачивании. */
export async function isTauriWindowInBackground(): Promise<boolean | null> {
  try {
    const win = (window as unknown as {
      __TAURI__?: { window?: { getCurrentWindow?: () => { isMinimized?: () => Promise<boolean>; isFocused?: () => Promise<boolean> } } };
    }).__TAURI__?.window?.getCurrentWindow?.();
    if (!win?.isMinimized || !win?.isFocused) return null;
    const [minimized, focused] = await Promise.all([win.isMinimized(), win.isFocused()]);
    return !!minimized || focused === false;
  } catch { return null; }
}

export async function cancelCallNotification(callId: string): Promise<void> {
  let id = 0; for (let i=0;i<callId.length;i++) id = (id*31 + callId.charCodeAt(i))|0; id = id & 0x7fffffff; if (id===0) id = 1;
  const nid = callNotifId(callId);
  if (isCapacitorPlatform()) {
    try { const { plugin: LocalNotifications } = await loadCapacitorLocal(); await LocalNotifications.cancel({ notifications: [{ id: nid }] }); } catch (e) { console.warn('[Notifications] Capacitor cancel failed:', e); }
    return;
  }
  try { await invoke('cancel_notification', { notificationId: nid }); } catch (e) { console.warn('[Notifications] Cancel failed:', e); }
}

// ============================================================================
// Sound
// ============================================================================

let audioContext: AudioContext | null = null;
let notificationSoundBuffer: AudioBuffer | null = null;

export async function loadNotificationSound(): Promise<void> {
  if (notificationSoundBuffer) return;
  try { audioContext = new (window.AudioContext || (window as any).webkitAudioContext)(); const r = await fetch('/notification-sound.mp3'); const ab = await r.arrayBuffer(); notificationSoundBuffer = await audioContext!.decodeAudioData(ab); } catch (e) { console.warn('Failed to load notification sound:', e); }
}

export function playNotificationSound(): void {
  if (!audioContext || !notificationSoundBuffer) return;
  try { const s = audioContext!.createBufferSource(); s.buffer = notificationSoundBuffer!; s.connect(audioContext!.destination); s.start(0); } catch (e) { console.warn('Failed to play sound:', e); }
}
loadNotificationSound().catch(() => {});

// ============================================================================
// Navigation
// ============================================================================

export function navigateToChat(chatId: string, messageId?: string): void {
  /* Единый канал навигации из пушей (Capacitor-тап, локальные уведомления):
     App ловит событие и вызывает openChat. Старый hash-трюк не работал с history-роутером. */
  window.dispatchEvent(new CustomEvent("maxandra:navigate-chat", { detail: { chatId, messageId } }));
}

/* Тап по push/локальному уведомлению: звонок открывает экран вызова, а не только чат. */
function handleNotificationActionData(raw: any): void {
  const data = raw && typeof raw === "object" ? raw : {};
  const chatId = data.chatId ? String(data.chatId) : "";
  const messageId = data.messageId ? String(data.messageId) : "";
  if (data.type === "call") {
    window.dispatchEvent(new CustomEvent("maxandra:call-action", {
      detail: {
        callId: data.callId ? String(data.callId) : "",
        fromUserId: data.fromUserId ? String(data.fromUserId) : "",
        group: !!data.group,
        chatId,
      },
    }));
  }
  if (data.type === "app-update" || data.type === "update") {
    /* Тап по уведомлению об обновлении: запоминаем версию на случай, если AppUpdatePrompt
       ещё не смонтирован (холодный старт), и открываем диалог/загрузку. */
    try { localStorage.setItem("maxandra.pendingUpdateVersion", data.version ? String(data.version) : "1"); } catch { /* noop */ }
    window.dispatchEvent(new CustomEvent("maxandra:update-open", { detail: { version: data.version ? String(data.version) : "" } }));
    return;
  }
  if (data.type === "friend") {
    window.dispatchEvent(new CustomEvent("maxandra:navigate-friends"));
  }
  if (!chatId && (data.type === "contact" || data.userId || data.username)) {
    window.dispatchEvent(new CustomEvent("maxandra:navigate-user", { detail: { userId: data.userId ? String(data.userId) : "", username: data.username ? String(data.username) : "" } }));
    return;
  }
  if (chatId) navigateToChat(chatId, messageId || undefined);
}

// ============================================================================
// Call Notifications
// ============================================================================

const callNotifIds = new Map<string, number>();
function callNotifId(callId: string): number {
  const known = callNotifIds.get(callId); if (known !== undefined) return known;
  let id = 0; for (let i=0;i<callId.length;i++) id = (id*31 + callId.charCodeAt(i))|0;
  id = id & 0x7fffffff; if (id===0) id = (Date.now() & 0x7fffffff) || 1;
  callNotifIds.set(callId, id); return id;
}

export async function initCallNotifications(): Promise<void> { await initLocalNotifications(); }

export async function showCallNotification(fromName: string, callId: string, fromUserId: string, vibration = true): Promise<void> {
  if (isCapacitorPlatform()) {
    try {
      if (!localNotifsInitialized) await initLocalNotifications();
      const { plugin: LocalNotifications } = await loadCapacitorLocal();
      const sound = capacitorPlatform() === "ios" ? "default" : "notification_sound";
      const channelId = capacitorPlatform() === "android" ? androidChannelFor("calls", vibration) : "calls_v2";
      await LocalNotifications.schedule({ notifications: [{ id: callNotifId(callId), title: __t("📹 Входящий видеозвонок"), body: __t("От {0}. Нажмите, чтобы принять.", { 0: fromName }), channelId, sound, ongoing: true, autoCancel: false, extra: { callId, fromUserId, type: "call" } }] });
    } catch (e) { console.warn("[Call Notifications] Capacitor show failed:", e); }
    return;
  }
  const inTauri = ("__TAURI__" in window) || ("__TAURI_INTERNALS__" in window);
  if (!inTauri && "Notification" in window && Notification.permission === "granted") {
    new Notification(__t("📹 Входящий видеозвонок"), { body: __t("От {0}. Нажмите, чтобы принять.", { 0: fromName }), icon: "/favicon.ico", badge: "/favicon.ico", tag: "call-notification", requireInteraction: true });
  }
  if (!inTauri) return;
  try {
    await invoke('show_local_notification', { title: __t("📹 Входящий видеозвонок"), body: __t("От {0}", { 0: fromName }), notificationId: callNotifId(callId) });
  } catch { /* не Tauri-окружение — web Notification уже показан */ }
}

// ============================================================================
// Exported types
// ============================================================================

export interface PushSubscriptionInfo { endpoint?: string; keys?: { p256dh: string; auth: string }; platform: 'web' | 'android' | 'ios' | 'mobile'; token?: string; }
export interface PushNotificationPayload { title: string; body: string; chatId?: string; messageId?: string; senderId?: string; senderName?: string; icon?: string; badge?: string; tag?: string; requireInteraction?: boolean; silent?: boolean; }
export interface WebPushSubscription { endpoint: string; keys: { p256dh: string; auth: string }; }