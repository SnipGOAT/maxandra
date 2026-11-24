/**
 * Push-уведомления MAXandra — клиентская часть.
 * Поддержка Web Push API для браузера и Capacitor Push Notifications для мобильных приложений.
 */

import { Capacitor } from '@capacitor/core';
import { PushNotifications, ActionPerformed, Token } from '@capacitor/push-notifications';
import { LocalNotifications } from '@capacitor/local-notifications';
import { getApiBase } from './net';
import { playNotificationSound } from './utils';

// Типы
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

let webPushSubscription: PushSubscription | null = null;
let pushToken: string | null = null;
let isInitialized = false;
let initializedForUserId: string | null = null;

/**
 * Синхронно сбрасывает флаг инициализации push.
 * Вызывается при выходе из аккаунта, чтобы новый пользователь
 * мог заново зарегистрировать свою push-подписку.
 * Без этого isInitialized остаётся true (т.к. unsubscribeFromPush
 * вызывается асинхронно через dynamic import), и initPushNotifications()
 * пропускает регистрацию для нового пользователя.
 */
export function resetPushInitialization(): void {
  isInitialized = false;
  initializedForUserId = null;
  webPushSubscription = null;
  pushToken = null;
}

/**
 * Инициализация push-уведомлений.
 * Определяет платформу и подключает соответствующий механизм.
 * Если уже инициализировано для этого же пользователя — возвращает существующую подписку.
 */
export async function initPushNotifications(userId?: string): Promise<PushSubscriptionInfo | null> {
  // Если уже инициализировано для этого же пользователя — возвращаем существующую подписку
  if (isInitialized && userId && initializedForUserId === userId) {
    return getPushSubscriptionInfo();
  }
  // Если пользователь сменился — сбрасываем состояние
  if (userId && initializedForUserId && initializedForUserId !== userId) {
    isInitialized = false;
    webPushSubscription = null;
    pushToken = null;
  }
  if (isInitialized) {
    return getPushSubscriptionInfo();
  }

  try {
    // === Диагностика платформы ===
    const ua = navigator.userAgent || '';
    const isNativePlatform = Capacitor.isNativePlatform();
    const platform = Capacitor.getPlatform();
    
    // Проверка по User-Agent: Capacitor WebView на Android содержит "wv)" или "Mobile" + "Android"
    // Это нужно потому что Capacitor может быть не полностью инициализирован при первом вызове
    const isAndroidWebView = /Android/i.test(ua) && (/wv\)/i.test(ua) || /Mobile/i.test(ua));
    const isIosWebView = /iPhone|iPad|iPod/i.test(ua);
    
    console.log('[MAXandra Push] === Platform diagnostics ===');
    console.log('[MAXandra Push]   navigator.userAgent:', ua);
    console.log('[MAXandra Push]   Capacitor.getPlatform():', platform);
    console.log('[MAXandra Push]   Capacitor.isNativePlatform():', isNativePlatform);
    console.log('[MAXandra Push]   isAndroidWebView (UA):', isAndroidWebView);
    console.log('[MAXandra Push]   isIosWebView (UA):', isIosWebView);

    // isNativePlatform() — самый надёжный способ. getPlatform() как fallback.
    // Если Capacitor не инициализирован, определяем по User-Agent.
    let isCapacitorNative = isNativePlatform || platform === 'android' || platform === 'ios';
    if (!isCapacitorNative && isAndroidWebView) {
      isCapacitorNative = true;
      console.log('[MAXandra Push]   ⚠️ Capacitor not initialized, detected Android WebView via UA');
    }
    if (!isCapacitorNative && isIosWebView) {
      isCapacitorNative = true;
      console.log('[MAXandra Push]   ⚠️ Capacitor not initialized, detected iOS WebView via UA');
    }

    if (isCapacitorNative) {
      console.log('[MAXandra Push] ✅ Native mobile app detected, using Capacitor Push');
      await initCapacitorPush();
    } else if ('serviceWorker' in navigator && 'PushManager' in window) {
      console.log('[MAXandra Push] ✅ Web browser detected, using Web Push API');
      await initWebPush();
    } else {
      console.warn('[MAXandra Push] ❌ Push notifications not supported on this platform');
      return null;
    }

    isInitialized = true;
    initializedForUserId = userId ?? null;
    return getPushSubscriptionInfo();
  } catch (error) {
    console.error('[MAXandra Push] ❌ Initialization error:', error);
    return null;
  }
}

/**
 * Инициализация Web Push для браузера.
 */
async function initWebPush(): Promise<void> {
  if (!('serviceWorker' in navigator)) {
    console.error('[MAXandra Push] Service Worker not supported');
    throw new Error('Service Worker not supported');
  }

  // Проверяем HTTPS
  if (location.protocol !== 'https:' && location.hostname !== 'localhost' && location.hostname !== '127.0.0.1') {
    console.error('[MAXandra Push] Web Push requires HTTPS. Current protocol:', location.protocol);
    throw new Error('Web Push requires HTTPS');
  }

  console.log('[MAXandra Push] Registering Service Worker...');
  
  // Регистрируем Service Worker для push-уведомлений
  const registration = await navigator.serviceWorker.register('/sw-push.js', {
    scope: '/'
  }).then((reg) => {
    console.log('[MAXandra Push] Service Worker registered successfully:', reg.scope);
    return reg;
  }).catch((err) => {
    console.error('[MAXandra Push] Service Worker registration FAILED:', err);
    throw err;
  });

  console.log('[MAXandra Push] Service Worker state:', registration.active?.state || registration.installing?.state || 'unknown');
  console.log('[MAXandra Push] Full registration:', JSON.stringify({
    scope: registration.scope,
    active: !!registration.active,
    installing: !!registration.installing,
    waiting: !!registration.waiting,
    updateViaCache: registration.updateViaCache
  }, null, 2));

  // Ждём активации Service Worker, если он ещё не активен
  if (!registration.active) {
    console.log('[MAXandra Push] Waiting for Service Worker to activate...');
    await new Promise<void>((resolve) => {
      if (registration.installing) {
        registration.installing.addEventListener('statechange', () => {
          console.log('[MAXandra Push] SW state change:', registration.installing?.state);
          if (registration.active) {
            console.log('[MAXandra Push] Service Worker activated');
            resolve();
          }
        });
      } else if (registration.waiting) {
        console.log('[MAXandra Push] Service Worker is waiting, sending SKIP_WAITING');
        registration.waiting.postMessage({ type: 'SKIP_WAITING' });
        // Ждём немного и проверяем снова
        setTimeout(() => {
          if (registration.active) {
            console.log('[MAXandra Push] Service Worker activated after SKIP_WAITING');
            resolve();
          } else {
            console.warn('[MAXandra Push] Service Worker still not active, continuing anyway');
            resolve();
          }
        }, 1000);
      } else {
        console.warn('[MAXandra Push] No installing or waiting SW, continuing with registration');
        resolve();
      }
    });
  }

  // Запрашиваем разрешение на уведомления
  console.log('[MAXandra Push] Requesting notification permission...');
  const permission = await Notification.requestPermission();
  console.log('[MAXandra Push] Notification permission:', permission);

  if (permission !== 'granted') {
    console.warn('[MAXandra Push] Notification permission denied:', permission);
    throw new Error('Notification permission denied');
  }

  // Получаем VAPID public key с сервера
  try {
    console.log('[MAXandra Push] Fetching VAPID public key from server...');
    const response = await fetch(getApiBase() + '/api/push/vapid-key');
    
    if (!response.ok) {
      throw new Error(`Server responded with ${response.status}: ${response.statusText}`);
    }
    
    const data = await response.json();
    const vapidPublicKey = data.publicKey;
    
    console.log('[MAXandra Push] VAPID public key received:', vapidPublicKey ? vapidPublicKey.slice(0, 20) + '...' : 'NONE');
    
    if (!vapidPublicKey) {
      console.error('[MAXandra Push] VAPID_PUBLIC_KEY not available from server');
      throw new Error('VAPID public key not available');
    }

    // Подписываемся на push-уведомления
    console.log('[MAXandra Push] Subscribing to push notifications...');
    webPushSubscription = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(vapidPublicKey) as BufferSource
    });

    console.log('[MAXandra Push] ✅ Subscribed to push:', webPushSubscription.endpoint);
    console.log('[MAXandra Push] Full subscription object:', JSON.stringify(webPushSubscription.toJSON(), null, 2));
    
    // Отправляем подписку на сервер
    const subscriptionInfo = getPushSubscriptionInfo();
    if (subscriptionInfo) {
      console.log('[MAXandra Push] Sending subscription to server...', subscriptionInfo);
      await sendPushTokenToServer(subscriptionInfo, 'web');
      console.log('[MAXandra Push] ✅ Subscription registered on server');
    } else {
      console.error('[MAXandra Push] ❌ Failed to get subscription info');
    }
  } catch (error) {
    console.error('[MAXandra Push] ❌ Subscription error:', error);
    throw error;
  }
}

/**
 * Инициализация Capacitor Push для мобильных приложений.
 */
async function initCapacitorPush(): Promise<void> {
  try {
    const platform = Capacitor.getPlatform();
    console.log('[MAXandra Push] initCapacitorPush() start. Capacitor.getPlatform() =', platform);

    // Запрашиваем разрешение на уведомления
    const permissionStatus = await PushNotifications.requestPermissions();
    console.log('[MAXandra Push] Permission result:', permissionStatus);
    
    if (permissionStatus.receive !== 'granted') {
      console.warn('[MAXandra Push] Push notification permission not granted');
      return;
    }

    /* ВАЖНО: слушатели регистрируются ДО PushNotifications.register() —
       иначе событие 'registration' может сработать раньше, чем установлен
       слушатель, и FCM-токен будет потерян (race condition). */

    // Слушаем получение токена
    PushNotifications.addListener('registration', (token: Token) => {
      console.log('[MAXandra Push] ✅ Registration token received (Capacitor):', token.value);
      pushToken = token.value;
      resolveTokenReady(); // retry-логика: токен получен
      
      // Определяем платформу через Capacitor API
      const plat = Capacitor.getPlatform() as 'android' | 'ios';
      console.log('[MAXandra Push] Platform:', plat);
      
      // Отправляем токен на сервер для сохранения
      const subscriptionInfo = {
        platform: plat,
        token: token.value
      };
      
      console.log('[MAXandra Push] Sending FCM token to server...', subscriptionInfo);
      sendPushTokenToServer(subscriptionInfo, plat).then(() => {
        console.log('[MAXandra Push] ✅ FCM token registered on server');
      }).catch(err => {
        console.error('[MAXandra Push] ❌ Failed to send FCM token to server:', err);
        // Пробуем ещё раз через 5 секунд
        setTimeout(() => {
          console.log('[MAXandra Push] Retrying send FCM token to server...');
          sendPushTokenToServer(subscriptionInfo, plat).catch((e) =>
            console.error('[MAXandra Push] ❌ Retry failed:', e)
          );
        }, 5000);
      });
    });

    // Ошибка регистрации
    PushNotifications.addListener('registrationError', (error: any) => {
      console.error('[MAXandra Push] ❌ Registration error (Capacitor):', error);
      rejectTokenReady(error);
    });

    // Получение уведомления в приложении (когда приложение активно)
    PushNotifications.addListener('pushNotificationReceived', (notification: any) => {
      console.log('[MAXandra Push] 📬 Notification received (Capacitor):', JSON.stringify(notification, null, 2));
      
      // Показываем локальное системное уведомление, чтобы пользователь видел его
      // даже когда приложение открыто или свёрнуто (на Android FCM не показывает
      // системные уведомления, когда приложение в foreground).
      showLocalNotification(notification);
      
      // Воспроизводим звук, если включён
      if (notification.sound !== false) {
        playNotificationSound();
      }
    });

    // Клик по уведомлению (когда приложение было в фоне или закрыто)
    PushNotifications.addListener('pushNotificationActionPerformed', (action: ActionPerformed) => {
      console.log('[MAXandra Push] 👆 Notification action performed:', JSON.stringify(action, null, 2));

      const { notification } = action;
      const data = notification.data as any;

      /* Уведомление о звонке не привязано к чату: приложение уже открыто
         CallUI и показывает входящий звонок сам. */
      if (data?.type === 'call') return;

      if (data?.chatId) {
        console.log('[MAXandra Push] Navigating to chat:', data.chatId);
        // Навигируем к чату
        navigateToChat(data.chatId);
      }
    });

    // Уведомление доставлено (для аналитики)
    PushNotifications.addListener('pushNotificationReceived' as any, (info: any) => {
      if (info?.delivered) console.log('[MAXandra Push] 📬 Notification delivered:', info);
    });

    // Регистрируем плагин Push Notifications (после установки всех слушателей)
    console.log('[MAXandra Push] Calling PushNotifications.register()...');
    await ensureMessageChannel();
    await PushNotifications.register();
    console.log('[MAXandra Push] Registration initiated');

    // Ждём токен с ретраями: если за 15 секунд токен не пришёл — повторяем register() (до 3 попыток)
    let attempts = 0;
    const MAX_ATTEMPTS = 3;
    while (!pushToken && attempts < MAX_ATTEMPTS) {
      attempts++;
      console.log(`[MAXandra Push] ⏳ Waiting for FCM token (attempt ${attempts}/${MAX_ATTEMPTS})...`);
      const gotToken = await waitForToken(15000);
      if (!gotToken) {
        if (attempts < MAX_ATTEMPTS) {
          console.warn(`[MAXandra Push] No token in 15s, retrying register() (attempt ${attempts + 1})...`);
          await PushNotifications.register();
        } else {
          console.error(`[MAXandra Push] ❌ FCM token not received after ${MAX_ATTEMPTS} attempts. Check google-services.json and Firebase config.`);
        }
      }
    }

    // Проверяем статус разрешений
    const status = await PushNotifications.checkPermissions();
    console.log('[MAXandra Push] Permission status:', status);

    if ((status as any).display === 'denied' || (status as any).receive === 'denied') {
      console.warn('[MAXandra Push] Push notifications permission denied');
    }

  } catch (error) {
    console.error('[MAXandra Push] Capacitor initialization error:', error);
    throw error;
  }
}

/* --- retry-механизм ожидания FCM-токена --- */
let tokenReadyResolve: (() => void) | null = null;
let tokenReadyReject: ((e: unknown) => void) | null = null;

function resolveTokenReady(): void {
  if (tokenReadyResolve) { const r = tokenReadyResolve; tokenReadyResolve = null; tokenReadyReject = null; r(); }
}
function rejectTokenReady(e: unknown): void {
  if (tokenReadyReject) { const r = tokenReadyReject; tokenReadyResolve = null; tokenReadyReject = null; r(e); }
}
/** Ждёт события registration/registrationError до timeoutMs. Возвращает true, если токен получен. */
function waitForToken(timeoutMs: number): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    const timer = window.setTimeout(() => { tokenReadyResolve = null; tokenReadyReject = null; resolve(false); }, timeoutMs);
    tokenReadyResolve = () => { window.clearTimeout(timer); resolve(true); };
    tokenReadyReject = () => { window.clearTimeout(timer); resolve(false); };
  });
}

/**
 * Получение информации о подписке для отправки на сервер.
 */
export function getPushSubscriptionInfo(): PushSubscriptionInfo | null {
  const platform = Capacitor.getPlatform();
  const isMobile = platform === 'android' || platform === 'ios';

  if (isMobile && pushToken) {
    return {
      platform: platform as 'android' | 'ios',
      token: pushToken
    };
  }

  if (webPushSubscription) {
    const keys = webPushSubscription.toJSON().keys as any;
    return {
      platform: 'web',
      endpoint: webPushSubscription.endpoint,
      keys: {
        p256dh: keys?.p256dh || '',
        auth: keys?.auth || ''
      }
    };
  }

  return null;
}

/**
 * Отправка токена/подписки на сервер.
 */
export async function sendPushTokenToServer(tokenOrSubscription: string | PushSubscriptionInfo, platform: string): Promise<void> {
  try {
    let payload: any;
    
    if (typeof tokenOrSubscription === 'string') {
      // Простая строка токена (для мобильных)
      payload = { 
        token: tokenOrSubscription, 
        platform: platform 
      };
    } else if ('token' in tokenOrSubscription && tokenOrSubscription.token) {
      // Мобильная подписка с токеном
      payload = { 
        token: tokenOrSubscription.token, 
        platform: tokenOrSubscription.platform || platform 
      };
    } else {
      // Web подписка с endpoint и ключами
      payload = {
        endpoint: (tokenOrSubscription as any).endpoint,
        keys: (tokenOrSubscription as any).keys,
        platform: 'web'
      };
    }

    console.log('[MAXandra Push] Sending push registration to server:', payload);

    // Получаем токен авторизации - проверяем несколько мест
    let authToken = localStorage.getItem('maxandra.token');
    
    // Если не нашли в maxandra.token, пробуем другие варианты
    if (!authToken) {
      authToken = sessionStorage.getItem('maxandra.token');
    }
    
    if (!authToken) {
      authToken = localStorage.getItem('auth_token');
    }
    
    if (!authToken) {
      authToken = (window as any).capacitorAuthToken || null;
    }
    
    if (!authToken) {
      console.warn('[MAXandra Push] No auth token found in any storage, cannot register push');
      return;
    }

    console.log('[MAXandra Push] Using auth token for push registration');

    // Fallback: если getApiBase() пустой, используем текущий origin
    let apiBase = getApiBase();
    if (!apiBase) {
      try {
        apiBase = window.location.origin;
        console.log('[MAXandra Push] ⚠️ getApiBase() returned empty, using window.location.origin:', apiBase);
      } catch {
        console.error('[MAXandra Push] ❌ Cannot determine API base URL');
        return;
      }
    }

    const response = await fetch(apiBase + '/api/push/register', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${authToken}`
      },
      body: JSON.stringify(payload)
    });

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`Server responded with ${response.status}: ${errorText}`);
    }

    const result = await response.json();
    console.log('[MAXandra Push] Token registered on server successfully:', result);
  } catch (error) {
    console.error('[MAXandra Push] Failed to register token:', error);
  }
}

/**
 * Отписка от push-уведомлений.
 */
export async function unsubscribeFromPush(): Promise<void> {
  try {
    if (webPushSubscription) {
      await webPushSubscription.unsubscribe();
      webPushSubscription = null;
      console.log('[MAXandra Push] Unsubscribed from Web Push');
    }

    if (pushToken) {
      // Отправляем запрос на сервер для удаления токена
      const authToken = localStorage.getItem('maxandra.token');
      if (authToken) {
        let unsubBase = getApiBase();
        if (!unsubBase) {
          try { unsubBase = window.location.origin; } catch {}
        }
        await fetch(unsubBase + '/api/push/unregister', {
          method: 'POST',
          headers: {
            'Authorization': `Bearer ${authToken}`
          }
        });
      }
      pushToken = null;
      console.log('[MAXandra Push] Unregistered mobile push token');
    }

    isInitialized = false;
    initializedForUserId = null;
  } catch (error) {
    console.error('[MAXandra Push] Unsubscribe error:', error);
  }
}

/**
 * Проверка поддержки push-уведомлений.
 */
export function isPushSupported(): boolean {
  const platform = Capacitor.getPlatform();
  const isCapacitor = platform === 'android' || platform === 'ios';
  const isWeb = 'serviceWorker' in navigator && 'PushManager' in window;
  
  return isWeb || isCapacitor;
}

/**
 * Вспомогательная функция: конвертация base64 в Uint8Array для VAPID ключа.
 */
function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = '='.repeat((4 - base64String.length % 4) % 4);
  const base64 = (base64String + padding)
    .replace(/-/g, '+')
    .replace(/_/g, '/');

  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);

  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

/**
 * Показывает локальное системное уведомление при получении push в foreground.
 * На Android FCM не показывает системные уведомления, когда приложение активно —
 * поэтому создаём локальное уведомление через @capacitor/local-notifications.
 */
let localNotifId = 1;
let localActionListenerAttached = false;

/* Канал уведомлений о сообщениях: свой звук из res/raw (Android 8+).
   На iOS имя файла передаётся в самом уведомлении. */
const MESSAGE_CHANNEL_ID = 'messages';
const ANDROID_SOUND = 'notification_sound.mp3';
const IOS_SOUND = 'notification-sound.mp3';

async function ensureMessageChannel(): Promise<void> {
  if (Capacitor.getPlatform() !== 'android') return;
  try {
    await LocalNotifications.createChannel({
      id: MESSAGE_CHANNEL_ID,
      name: 'Сообщения',
      description: 'Уведомления о новых сообщениях',
      importance: 5,
      visibility: 1,
      vibration: true,
      sound: ANDROID_SOUND,
    });
  } catch (e) {
    console.warn('[MAXandra Push] Не удалось создать канал сообщений:', e);
  }
}

/* Слушатель клика по локальному уведомлению регистрируем один раз: раньше он
   добавлялся на каждое уведомление, и один тап открывал столько чатов,
   сколько уведомлений было показано. */
function attachLocalActionListener(): void {
  if (localActionListenerAttached) return;
  localActionListenerAttached = true;
  try {
    LocalNotifications.addListener('localNotificationActionPerformed', (action) => {
      const extra = action.notification?.extra;
      if (extra?.type === 'call') return;
      if (extra?.chatId) navigateToChat(extra.chatId);
    });
  } catch (e) {
    localActionListenerAttached = false;
    console.warn('[MAXandra Push] Local action listener failed:', e);
  }
}

async function showLocalNotification(notification: any): Promise<void> {
  try {
    const title = notification.title || notification.data?.title || 'MAXandra';
    const body = notification.body || notification.data?.body || 'Новое сообщение';
    const data = notification.data || {};
    const id = localNotifId++ & 0x7fffffff;

    attachLocalActionListener();
    await ensureMessageChannel();

    const isAndroid = Capacitor.getPlatform() === 'android';
    await LocalNotifications.schedule({
      notifications: [{
        id,
        title: String(title),
        body: String(body),
        sound: isAndroid ? ANDROID_SOUND : IOS_SOUND,
        ...(isAndroid ? { channelId: MESSAGE_CHANNEL_ID } : {}),
        extra: { chatId: String(data.chatId ?? ''), messageId: String(data.messageId ?? ''), type: String(data.type ?? '') },
      }],
    });
  } catch (e) {
    console.warn('[MAXandra Push] Local notification failed:', e);
  }
}

/**
 * Навигация к чату (вызывается из нативного кода или Service Worker).
 */
function navigateToChat(chatId: string): void {
  // Постим сообщение в приложение для навигации
  window.postMessage({ type: 'NAVIGATE_TO_CHAT', chatId }, '*');
  
  // Для PWA также можем использовать URL hash
  window.location.hash = `chat=${chatId}`;
}

// Слушаем сообщения от Service Worker
if (typeof window !== 'undefined') {
  navigator.serviceWorker?.addEventListener?.('message', (event) => {
    console.log('[MAXandra Push] Message from SW:', event.data);
    
    if (event.data?.type === 'NAVIGATE_TO_CHAT' && event.data?.chatId) {
      navigateToChat(event.data.chatId);
    }
  });
}
