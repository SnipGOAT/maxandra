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

export async function getPlatform(): Promise<'web' | 'android' | 'ios' | 'mobile'> {
  if (platformCache) return platformCache;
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

async function handlePushMessage(m: any) {
  await showLocalNotification({ title: m.title || 'MAXandra', body: m.body || 'Новое сообщение', channel_id: 'messages', sound: 'notification_sound.mp3', extra: m.data });
  playNotificationSound();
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
    if (isNative && (platform === 'android' || platform === 'ios')) await initTauriPush();
    else if ('serviceWorker' in navigator && 'PushManager' in window) await initWebPush();
    else return null;
    isPushInitialized = true; initializedForUserId = userId ?? null;
    return getPushSubscriptionInfo();
  } catch (e) { console.error('[Push] Init error:', e); return null; }
}

export function getPushSubscriptionInfo(): PushSubscriptionInfo | null {
  const platform = getPlatformSync(); const isNative = isNativePlatform();
  if (isNative && pushToken) return { platform: platform as 'android'|'ios', token: pushToken! };
  if (webPushSubscription) { const k = webPushSubscription.toJSON().keys as any; return { platform: 'web', endpoint: webPushSubscription.endpoint, keys: { p256dh: k?.p256dh || '', auth: k?.auth || '' } }; }
  return null;
}

export async function sendPushTokenToServer(tokenOrSub: string | PushSubscriptionInfo, platform: string): Promise<void> {
  const authToken = localStorage.getItem('maxandra.token'); if (!authToken) return;
  let payload: any;
  if (typeof tokenOrSub === 'string') payload = { token: tokenOrSub, platform };
  else if ('token' in tokenOrSub && tokenOrSub.token) payload = { token: tokenOrSub.token, platform: tokenOrSub.platform || platform };
  else payload = { endpoint: (tokenOrSub as any).endpoint, keys: (tokenOrSub as any).keys, platform: 'web' };
  let apiBase = getApiBase() || window.location.origin;
  const res = await fetch(apiBase + '/api/push/register', { method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${localStorage.getItem('maxandra.token')}` }, body: JSON.stringify(payload) });
  if (!res.ok) throw new Error(`Server ${res.status}: ${await res.text()}`);
}

export async function unsubscribeFromPush(): Promise<void> {
  if (webPushSubscription) { await webPushSubscription.unsubscribe(); webPushSubscription = null; }
  if (pushToken) { const at = localStorage.getItem('maxandra.token'); if (at) await fetch((getApiBase() || window.location.origin) + '/api/push/unregister', { method: 'POST', headers: { 'Authorization': `Bearer ${localStorage.getItem('maxandra.token')}` } }); pushToken = null; }
  isPushInitialized = false; initializedForUserId = null;
}

export function isPushSupported(): boolean { const p = getPlatformSync(); const n = isNativePlatform(); return ('serviceWorker' in navigator && 'PushManager' in window) || (n && (p === 'android' || p === 'ios')); }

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
}

// ============================================================================
// Local Notifications
// ============================================================================

let localNotifsInitialized = false;

export async function initLocalNotifications(): Promise<void> {
  if (localNotifsInitialized) return;
  try {
    await invoke('check_permissions'); await invoke('request_permissions');
    await invoke('create_notification_channel', { channel_id: 'messages', name: 'Сообщения', description: 'Уведомления о новых сообщениях', importance: 5, sound: 'notification_sound.mp3' });
    await invoke('create_notification_channel', { channel_id: 'calls', name: 'Звонки', description: 'Входящие звонки', importance: 5, sound: 'default' });
    localNotifsInitialized = true;
  } catch (e) { console.error('[Local Notifications] Init error:', e); }
}

export async function showLocalNotification(data: { title: string; body: string; notification_id?: number; channel_id?: string; sound?: string; extra?: any; ongoing?: boolean; auto_cancel?: boolean }): Promise<number> {
  if (!localNotifsInitialized) await initLocalNotifications();
  return await invoke('show_local_notification', { title: data.title, body: data.body, notification_id: data.notification_id, channel_id: data.channel_id || 'messages', sound: data.sound, extra: data.extra, ongoing: data.ongoing, auto_cancel: data.auto_cancel }) as number;
}

export async function cancelNotification(id: number): Promise<void> { await invoke('cancel_notification', { notification_id: id }); }

export async function cancelCallNotification(callId: string): Promise<void> {
  let id = 0; for (let i=0;i<callId.length;i++) id = (id*31 + callId.charCodeAt(i))|0; id = id & 0x7fffffff; if (id===0) return;
  try { await invoke('cancel_notification', { notification_id: id }); } catch (e) { console.warn('[Notifications] Cancel failed:', e); }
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

export function navigateToChat(chatId: string): void { window.postMessage({ type: 'NAVIGATE_TO_CHAT', chatId }, '*'); window.location.hash = `chat=${chatId}`; }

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
  if ("Notification" in window && Notification.permission === "granted") {
    new Notification("📹 Входящий видеозвонок", { body: `От ${fromName}. Нажмите, чтобы принять.`, icon: "/favicon.ico", badge: "/favicon.ico", tag: "call-notification", requireInteraction: true });
  }
  await invoke('show_local_notification', { title: "📹 Входящий видеозвонок", body: `От ${fromName}`, notification_id: callNotifId(callId), channel_id: 'calls', sound: 'default', extra: { callId, fromUserId, type: 'call' }, ongoing: true, auto_cancel: false });
}

// ============================================================================
// Exported types
// ============================================================================

export interface PushSubscriptionInfo { endpoint?: string; keys?: { p256dh: string; auth: string }; platform: 'web' | 'android' | 'ios' | 'mobile'; token?: string; }
export interface PushNotificationPayload { title: string; body: string; chatId?: string; messageId?: string; senderId?: string; senderName?: string; icon?: string; badge?: string; tag?: string; requireInteraction?: boolean; silent?: boolean; }
export interface WebPushSubscription { endpoint: string; keys: { p256dh: string; auth: string }; }