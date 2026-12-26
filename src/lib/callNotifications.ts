/**
 * Уведомления о видеозвонках.
 * 
 * Работает в двух режимах:
 * 1. Веб (в браузере): Web Notifications API
 * 2. Нативное приложение (Tauri): Local Notifications через Tauri плагины
 */

import { 
  initLocalNotifications, 
  showCallNotification as tauriShowCallNotification, 
  cancelCallNotification as tauriCancelCallNotification,
  initCallNotifications as tauriInitCallNotifications,
  showLocalNotification as tauriShowLocalNotification,
  cancelNotification as tauriCancelNotification,
  playNotificationSound,
  navigateToChat
} from "./tauri-adapter";
import { isVibrationEnabled } from "./utils";

/* ================= WEB NOTIFICATIONS ================= */
let webNotifPermission: NotificationPermission | null = null;

/** Запросить разрешение на web-уведомления. */
export async function requestCallNotificationPermission(): Promise<boolean> {
  if (!("Notification" in window)) return false;
  try {
    if (webNotifPermission) return webNotifPermission === "granted";
    webNotifPermission = await Notification.requestPermission();
    return webNotifPermission === "granted";
  } catch { return false; }
}

/** Показать web-уведомление о звонке. */
export function showWebCallNotification(title: string, body: string): void {
  if (!("Notification" in window)) return;
  if (webNotifPermission !== "granted") return;
  try {
    const n = new Notification(title, {
      body,
      icon: "/favicon.ico",
      badge: "/favicon.ico",
      tag: "call-notification",
      requireInteraction: true,
      silent: false,
    });
    /* Клик по уведомлению фокусирует окно приложения (раньше текст обещал
       «Нажмите, чтобы принять», но обработчика не было). */
    n.onclick = () => { try { window.focus(); n.close(); } catch { /* noop */ } };
  } catch { /* игнорируем */ }
}

/* ================= TAURI LOCAL NOTIFICATIONS ================= */
let tauriNotifsReady = false;

/* LocalNotifications принимает id только как 32-битное целое: Date.now() (13 цифр)
   приводит к "id must be a 32-bit integer" и уведомление не показывается вовсе.
   Id детерминированный по callId — чтобы то же уведомление можно было отменить. */
const callNotifIds = new Map<string, number>();
let callNotifIdSeq = 1;
function callNotifId(callId: string): number {
  const known = callNotifIds.get(callId);
  if (known !== undefined) return known;
  let id = 0;
  for (let i = 0; i < callId.length; i++) id = (id * 31 + callId.charCodeAt(i)) | 0;
  id = id & 0x7fffffff;
  if (id === 0) id = callNotifIdSeq++;
  callNotifIds.set(callId, id);
  return id;
}

/** Инициализация Tauri Local Notifications (только для нативных приложений). */
export async function initCapacitorNotifications(): Promise<void> {
  if (typeof window === "undefined") return;

  try {
    // Local notifications: Tauri (desktop) или Capacitor (Android/iOS).
    let capacitor = false;
    try {
      const cap = (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
      capacitor = !!(cap && typeof cap.isNativePlatform === "function" && cap.isNativePlatform());
    } catch { capacitor = false; }
    tauriNotifsReady = capacitor || ("__TAURI__" in window) || ("__TAURI_INTERNALS__" in window);
  } catch {
    tauriNotifsReady = false;
  }
}

/** Показать local notification о звонке (для нативных приложений). */
export async function showNativeCallNotification(
  fromName: string,
  callId: string,
  fromUserId: string
): Promise<void> {
  if (!tauriNotifsReady) return;

  try {
    await tauriShowCallNotification(fromName, callId, fromUserId, isVibrationEnabled());
  } catch (e) {
    console.warn("[notifications] Не удалось показать native notification:", e);
  }
}

/** Убрать уведомление о звонке: принят, отклонён или завершён. */
export async function cancelCallNotification(callId: string): Promise<void> {
  try {
    await tauriCancelCallNotification(callId);
  } catch (e) {
    console.warn("[notifications] Не удалось отменить уведомление о звонке:", e);
  }
}

/* ================= ОБРАБОТКА ВХОДЯЩИХ ЗВОНКОВ ================= */
let lastCallNotifTime = 0;
const CALL_NOTIF_COOLDOWN = 5000; // 5 секунд между уведомлениями

/** Показать уведомление о входящем звонке. */
export async function showCallNotification(
  fromName: string,
  callId: string,
  fromUserId: string
): Promise<void> {
  const now = Date.now();
  if (now - lastCallNotifTime < CALL_NOTIF_COOLDOWN) return;
  lastCallNotifTime = now;
  
  /* На десктопе Tauri native-уведомление и Web Notification показывали два
     одинаковых уведомления на один звонок; в Capacitor Web Notification недоступен.
     Поэтому на обеих нативных платформах используем локальные уведомления. */
  const isTauri = typeof window !== "undefined" && (("__TAURI__" in window) || ("__TAURI_INTERNALS__" in window));
  let isCapacitor = false;
  try {
    const cap = (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
    isCapacitor = !!(cap && typeof cap.isNativePlatform === "function" && cap.isNativePlatform());
  } catch { isCapacitor = false; }
  if (isTauri || isCapacitor) {
    await showNativeCallNotification(fromName, callId, fromUserId);
  } else {
    showWebCallNotification(
      "📹 Входящий видеозвонок",
      `От ${fromName}. Нажмите, чтобы принять.`
    );
  }
}

/* ================= ИНИЦИАЛИЗАЦИЯ ================= */
export async function initCallNotifications(): Promise<void> {
  // Инициализация Tauri Local Notifications
  await initCapacitorNotifications();
  await tauriInitCallNotifications();
  
  // Запрос разрешения на web-уведомления (если уже было ранее)
  if ("Notification" in window && Notification.permission === "granted") {
    webNotifPermission = "granted";
  }
}

// Re-export Tauri functions for direct use
export { 
  initLocalNotifications,
  showLocalNotification as tauriShowLocalNotification,
  cancelNotification as tauriCancelNotification,
  playNotificationSound,
  navigateToChat
} from "./tauri-adapter";