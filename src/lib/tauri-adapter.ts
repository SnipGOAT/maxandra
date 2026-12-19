/**
 * Tauri Adapter for MAXandra
 * Replaces Capacitor APIs with Tauri v2 equivalents.
 */

import { invoke } from '@tauri-apps/api/core';
import { listen, Event } from '@tauri-apps/api/event';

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

function getPlatformSync(): 'android' | 'ios' {
  const ua = navigator.userAgent || '';
  if (/Android/i.test(ua)) return 'android';
  if (/iPhone|iPad|iPod/i.test(ua)) return 'ios';
  return 'android';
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
// Web Push (desktop/web)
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

// ============================================================================
// Tauri Push (mobile)
// ============================================================================

export async function initTauriPush(): Promise<void> {
  if (isPushInitialized) return;
  try {
    await listen('push-token', (e: Event<string>) => { pushToken = e.payload; sendPushTokenToServer({ platform: getPlatformSync(), token: e.payload }, getPlatformSync()); });
    await listen('push-message', (e: Event<any>) => handlePushMessage(e.payload));
    await invoke('check_permissions'); await invoke('request_permissions');
    isPushInitialized = true;
  } catch (e) { console.error('[Tauri Push] Init error:', e); }
}

/* Настройки звука/уведомлений из кэша (db.saveSettings пишет его при каждой смене):
   легаси-путь Tauri-push раньше играл звук и показывал уведомление безусловно. */
function cachedSettingsFlags(): { sound: boolean; notifications: boolean } {
  try {
    const raw = localStorage.getItem("maxandra.settings.cache");
    if (raw) {
      const c = JSON.parse(raw) as { sound?: boolean | number; notifications?: boolean | number };
      return {
        sound: c.sound === undefined ? true : Boolean(c.sound),
        notifications: c.notifications === undefined ? true : Boolean(c.notifications),
      };
    }
  } catch { /* игнорируем */ }
  return { sound: true, notifications: true };
}

async function handlePushMessage(m: any) {
  const flags = cachedSettingsFlags();
  if (!flags.notifications) return;
  await showLocalNotification({ title: m.title || 'MAXandra', body: m.body || 'Новое сообщение', channel_id: 'messages', sound: 'notification_sound.mp3', extra: m.data });
  if (flags.sound) playNotificationSound();
}

/* Capacitor Push (Android FCM / iOS APNs): запрашиваем разрешение, регистрируемся,
   токен отправляем на сервер. В переднем плане системное уведомление НЕ показываем
   (сообщение уже придёт по WebSocket) — только когда приложение в фоне. */
let capacitorPushListenersBound = false;
/* Хендлы нативных слушателей Capacitor: при повторном входе их нужно снимать,
   иначе каждый init добавляет ещё один набор и уведомления дублируются. */
let capacitorPushHandles: Array<{ remove?: () => Promise<void> }> = [];
export async function initCapacitorPush(): Promise<boolean> {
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
        if (document.hidden) {
          void showLocalNotification({
            title: n.title || "MAXandra",
            body: n.body || "Новое сообщение",
            channel_id: "messages",
            sound: "notification_sound",
            extra: n.data,
          });
        }
      }));
      hs.push(await PushNotifications.addListener("pushNotificationActionPerformed", (a: any) => {
        const chatId = a?.notification?.data?.chatId;
        if (chatId) navigateToChat(String(chatId));
      }));
      capacitorPushHandles = hs;
      capacitorPushListenersBound = true;
    }

    let perm = await PushNotifications.checkPermissions();
    if (perm.receive === "prompt") perm = await PushNotifications.requestPermissions();
    if (perm.receive === "granted") { await PushNotifications.register(); return true; }
    console.warn("[Capacitor Push] permission not granted:", perm.receive);
    return false;
  } catch (e) {
    console.error("[Capacitor Push] Init error:", e);
    return false;
  }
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
    else if (isNative && (platform === 'android' || platform === 'ios')) await initTauriPush();
    else if ('serviceWorker' in navigator && 'PushManager' in window) await initWebPush();
    else return null;
    if (!ready) return null;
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

export function isPushSupported(): boolean { const p = getPlatformSync(); const n = isNativePlatform(); return isCapacitorPlatform() || ('serviceWorker' in navigator && 'PushManager' in window) || (n && (p === 'android' || p === 'ios')); }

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
}

// ============================================================================
// Local Notifications
// ============================================================================

let localNotifsInitialized = false;

export async function initLocalNotifications(): Promise<void> {
  if (localNotifsInitialized) return;
  if (isCapacitorPlatform()) {
    try {
      const { plugin: LocalNotifications } = await loadCapacitorLocal();
      let perm = await LocalNotifications.checkPermissions();
      if (perm.display === "prompt") perm = await LocalNotifications.requestPermissions();
      await LocalNotifications.createChannel({ id: "messages", name: "Сообщения", description: "Уведомления о новых сообщениях", importance: 5, sound: "notification_sound", vibration: true });
      await LocalNotifications.createChannel({ id: "calls", name: "Звонки", description: "Входящие звонки", importance: 5, sound: "default", vibration: true, bypassDnd: true });
      localNotifsInitialized = true;
    } catch (e) { console.error('[Local Notifications] Capacitor init error:', e); }
    return;
  }
  try {
    await invoke('check_permissions'); await invoke('request_permissions');
    await invoke('create_notification_channel', { channel_id: 'messages', name: 'Сообщения', description: 'Уведомления о новых сообщениях', importance: 5, sound: 'notification_sound.mp3' });
    await invoke('create_notification_channel', { channel_id: 'calls', name: 'Звонки', description: 'Входящие звонки', importance: 5, sound: 'default' });
    localNotifsInitialized = true;
  } catch (e) { console.error('[Local Notifications] Init error:', e); }
}

export async function showLocalNotification(data: { title: string; body: string; notification_id?: number; channel_id?: string; sound?: string; extra?: any; ongoing?: boolean; auto_cancel?: boolean }): Promise<number> {
  if (!localNotifsInitialized) await initLocalNotifications();
  if (isCapacitorPlatform()) {
    const { plugin: LocalNotifications } = await loadCapacitorLocal();
    const id = data.notification_id ?? (Math.floor(Math.random() * 2000000000) + 1);
    await LocalNotifications.schedule({ notifications: [{ id, title: data.title, body: data.body, channelId: data.channel_id || "messages", sound: data.sound, extra: data.extra ?? undefined, ongoing: !!data.ongoing }] });
    return id;
  }
  return await invoke('show_local_notification', { title: data.title, body: data.body, notification_id: data.notification_id, channel_id: data.channel_id || 'messages', sound: data.sound, extra: data.extra, ongoing: data.ongoing, auto_cancel: data.auto_cancel }) as number;
}

export async function cancelNotification(id: number): Promise<void> {
  if (isCapacitorPlatform()) {
    try { const { plugin: LocalNotifications } = await loadCapacitorLocal(); await LocalNotifications.cancel({ notifications: [{ id }] }); } catch { /* noop */ }
    return;
  }
  await invoke('cancel_notification', { notification_id: id });
}

export async function cancelCallNotification(callId: string): Promise<void> {
  let id = 0; for (let i=0;i<callId.length;i++) id = (id*31 + callId.charCodeAt(i))|0; id = id & 0x7fffffff; if (id===0) id = 1;
  const nid = callNotifId(callId);
  if (isCapacitorPlatform()) {
    try { const { plugin: LocalNotifications } = await loadCapacitorLocal(); await LocalNotifications.cancel({ notifications: [{ id: nid }] }); } catch (e) { console.warn('[Notifications] Capacitor cancel failed:', e); }
    return;
  }
  try { await invoke('cancel_notification', { notification_id: nid }); } catch (e) { console.warn('[Notifications] Cancel failed:', e); }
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

export function navigateToChat(chatId: string): void {
  /* Единый канал навигации из пушей (Capacitor-тап, локальные уведомления):
     App ловит событие и вызывает openChat. Старый hash-трюк не работал с history-роутером. */
  window.dispatchEvent(new CustomEvent("maxandra:navigate-chat", { detail: { chatId } }));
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

export async function initCallNotifications(): Promise<void> { await initLocalNotifications(); if ("Notification" in window && Notification.permission === "granted") {} }

export async function showCallNotification(fromName: string, callId: string, fromUserId: string): Promise<void> {
  if (isCapacitorPlatform()) {
    try {
      if (!localNotifsInitialized) await initLocalNotifications();
      const { plugin: LocalNotifications } = await loadCapacitorLocal();
      await LocalNotifications.schedule({ notifications: [{ id: callNotifId(callId), title: "📹 Входящий видеозвонок", body: `От ${fromName}. Нажмите, чтобы принять.`, channelId: "calls", sound: "default", ongoing: true, autoCancel: false, extra: { callId, fromUserId, type: "call" } }] });
    } catch (e) { console.warn("[Call Notifications] Capacitor show failed:", e); }
    return;
  }
  const inTauri = ("__TAURI__" in window) || ("__TAURI_INTERNALS__" in window);
  if (!inTauri && "Notification" in window && Notification.permission === "granted") {
    new Notification("📹 Входящий видеозвонок", { body: `От ${fromName}. Нажмите, чтобы принять.`, icon: "/favicon.ico", badge: "/favicon.ico", tag: "call-notification", requireInteraction: true });
  }
  if (!inTauri) return;
  try {
    await invoke('show_local_notification', { title: "📹 Входящий видеозвонок", body: `От ${fromName}`, notification_id: callNotifId(callId), channel_id: 'calls', sound: 'default', extra: { callId, fromUserId, type: 'call' }, ongoing: true, auto_cancel: false });
  } catch { /* не Tauri-окружение — web Notification уже показан */ }
}

// ============================================================================
// Exported types
// ============================================================================

export interface PushSubscriptionInfo { endpoint?: string; keys?: { p256dh: string; auth: string }; platform: 'web' | 'android' | 'ios' | 'mobile'; token?: string; }
export interface PushNotificationPayload { title: string; body: string; chatId?: string; messageId?: string; senderId?: string; senderName?: string; icon?: string; badge?: string; tag?: string; requireInteraction?: boolean; silent?: boolean; }
export interface WebPushSubscription { endpoint: string; keys: { p256dh: string; auth: string }; }