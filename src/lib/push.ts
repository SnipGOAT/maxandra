/**
 * Push-уведомления MAXandra — клиентская часть.
 * 
 * Поддержка:
 * - Web Push API для браузера (desktop/web)
 * - Tauri Push Notifications для мобильных приложений (iOS/Android)
 * - Web Push для Tauri desktop приложений
 */

import { 
  initPushNotifications as tauriInitPush,
  unsubscribeFromPush as tauriUnsubscribe,
  resetPushInitialization as tauriResetInit,
  getPushSubscriptionInfo as tauriGetSubInfo,
  isPushSupported as tauriIsSupported,
  initCallNotifications,
  showCallNotification,
  cancelCallNotification,
  initLocalNotifications,
  showLocalNotification,
  cancelNotification,
  playNotificationSound,
  navigateToChat
} from "./tauri-adapter";

// Re-export types
export interface PushSubscriptionInfo {
  endpoint?: string;
  keys?: {
    p256dh: string;
    auth: string;
  };
  platform: 'web' | 'android' | 'ios' | 'mobile';
  token?: string;
}

export interface PushNotificationPayload {
  title: string;
  body: string;
  chatId?: string;
  messageId?: string;
  senderId?: string;
  senderName?: string;
  icon?: string;
  badge?: string;
  tag?: string;
  requireInteraction?: boolean;
  silent?: boolean;
}

/**
 * Синхронно сбрасывает флаг инициализации push.
 * Вызывается при выходе из аккаунта, чтобы новый пользователь
 * мог заново зарегистрировать свою push-подписку.
 */
export function resetPushInitialization(): void {
  pushInitInFlight = null;
  tauriResetInit();
}

/* Один запрос инициализации на пользователя: App и store вызывают init одновременно
   (эффект после boot + login/register), иначе два requestPermissions/register
   конкурируют за системный диалог и регистрируют токен дважды. */
let pushInitInFlight: { userId?: string; promise: Promise<PushSubscriptionInfo | null> } | null = null;

/**
 * Инициализация push-уведомлений.
 * Определяет платформу и подключает соответствующий механизм.
 * Если уже инициализировано для этого же пользователя — возвращает существующую подписку.
 */
export async function initPushNotifications(userId?: string): Promise<PushSubscriptionInfo | null> {
  if (pushInitInFlight && pushInitInFlight.userId === userId) return pushInitInFlight.promise;
  const promise = (async () => {
    try {
      // Инициализируем локальные уведомления для звонков
      await initLocalNotifications();
      // Инициализируем push уведомления
      return await tauriInitPush(userId);
    } catch (error) {
      console.error('[MAXandra Push] Initialization error:', error);
      return null;
    }
  })();
  pushInitInFlight = { userId, promise };
  try {
    return await promise;
  } finally {
    if (pushInitInFlight?.promise === promise) pushInitInFlight = null;
  }
}

/**
 * Получение информации о подписке для отправки на сервер.
 */
export function getPushSubscriptionInfo(): PushSubscriptionInfo | null {
  return tauriGetSubInfo();
}

/**
 * Отписка от push-уведомлений.
 */
export async function unsubscribeFromPush(): Promise<void> {
  await tauriUnsubscribe();
}

/**
 * Проверка поддержки push-уведомлений.
 */
export function isPushSupported(): boolean {
  return tauriIsSupported();
}

// Re-export call notifications
export { 
  initCallNotifications,
  showCallNotification,
  cancelCallNotification,
  initLocalNotifications,
  showLocalNotification,
  cancelNotification,
  playNotificationSound,
  navigateToChat
};