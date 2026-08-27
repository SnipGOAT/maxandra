/**
 * Уведомления о видеозвонках.
 * 
 * Работает в двух режимах:
 * 1. Веб (в браузере): Web Notifications API
 * 2. Нативное приложение: Capacitor Local Notifications
 */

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
    new Notification(title, {
      body,
      icon: "/favicon.ico",
      badge: "/favicon.ico",
      tag: "call-notification",
      requireInteraction: true,
      silent: false,
    });
  } catch { /* игнорируем */ }
}

/* ================= CAPACITOR LOCAL NOTIFICATIONS ================= */
let capacitorNotifsReady = false;

/** Инициализация Capacitor Local Notifications (только для нативных приложений). */
export async function initCapacitorNotifications(): Promise<void> {
  if (typeof window === "undefined") return;
  
  try {
    const { Capacitor } = await import("@capacitor/core");
    if (!Capacitor.isNativePlatform()) return;
    
    const { LocalNotifications } = await import("@capacitor/local-notifications");
    
    // Запросить разрешение
    const perm = await LocalNotifications.requestPermissions();
    if ((perm as any).receive === "granted") {
      capacitorNotifsReady = true;
    }
  } catch {
    capacitorNotifsReady = false;
  }
}

/** Показать local notification о звонке (для нативных приложений). */
export async function showNativeCallNotification(
  title: string,
  body: string,
  callId: string,
  fromUserId: string
): Promise<void> {
  if (!capacitorNotifsReady) return;
  
  try {
    const { LocalNotifications } = await import("@capacitor/local-notifications");
    await LocalNotifications.schedule({
      notifications: [
        {
          title,
          body,
          id: Date.now(),
          schedule: { at: new Date() },
          extra: { callId, fromUserId, type: "call" },
          sound: "default",
        },
      ],
    });
  } catch (e) {
    console.warn("[notifications] Не удалось показать native notification:", e);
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
  
  // Web-уведомление
  showWebCallNotification(
    "📹 Входящий видеозвонок",
    `От ${fromName}. Нажмите, чтобы принять.`
  );
  
  // Native notification
  await showNativeCallNotification(
    "📹 Входящий видеозвонок",
    `От ${fromName}`,
    callId,
    fromUserId
  );
}

/* ================= ИНИЦИАЛИЗАЦИЯ ================= */
export async function initCallNotifications(): Promise<void> {
  // Инициализация Capacitor (для нативных приложений)
  await initCapacitorNotifications();
  
  // Запрос разрешения на web-уведомления (если уже было ранее)
  if ("Notification" in window && Notification.permission === "granted") {
    webNotifPermission = "granted";
  }
}
