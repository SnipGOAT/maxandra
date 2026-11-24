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
/** Канал уведомлений о звонках: IMPORTANCE_HIGH даёт всплывающее окно на Android. */
const CALL_CHANNEL_ID = "calls";
let capacitorNotifsReady = false;

/* LocalNotifications принимает id только как 32-битное целое: Date.now() (13 цифр)
   приводит к «id must be a 32-bit integer» и уведомление не показывается вовсе.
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

/** Инициализация Capacitor Local Notifications (только для нативных приложений). */
export async function initCapacitorNotifications(): Promise<void> {
  if (typeof window === "undefined") return;

  try {
    const { Capacitor } = await import("@capacitor/core");
    if (!Capacitor.isNativePlatform()) return;

    const { LocalNotifications } = await import("@capacitor/local-notifications");

    if (Capacitor.getPlatform() === "android") {
      try {
        await LocalNotifications.createChannel({
          id: CALL_CHANNEL_ID,
          name: "Звонки",
          description: "Входящие звонки",
          importance: 5,
          visibility: 1,
          vibration: true,
        });
      } catch (e) {
        console.warn("[notifications] Не удалось создать канал звонков:", e);
      }
    }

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
          id: callNotifId(callId),
          title,
          body,
          schedule: { at: new Date() },
          extra: { callId, fromUserId, type: "call" },
          sound: "default",
          channelId: CALL_CHANNEL_ID,
          ongoing: true,
          autoCancel: false,
        },
      ],
    });
  } catch (e) {
    console.warn("[notifications] Не удалось показать native notification:", e);
  }
}

/** Убрать уведомление о звонке: принят, отклонён или завершён. */
export async function cancelCallNotification(callId: string): Promise<void> {
  const id = callNotifIds.get(callId);
  callNotifIds.delete(callId);
  if (id === undefined || !capacitorNotifsReady) return;
  try {
    const { LocalNotifications } = await import("@capacitor/local-notifications");
    await LocalNotifications.cancel({ notifications: [{ id }] });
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
