/**
 * Service Worker для Push-уведомлений MAXandra.
 * Обрабатывает входящие push-сообщения и показывает системные уведомления.
 * 
 * ВАЖНО: Этот файл должен быть размещён в корне сайта (/sw-push.js)
 * и доступен только по HTTPS (кроме localhost).
 */

const PUSH_DB_KEY = 'maxandra.push.v1';

// Установка Service Worker
self.addEventListener('install', (event) => {
  console.log('[MAXandra SW] Install event', self.registration?.scope);
  // Пропускаем ожидание и активируем сразу
  self.skipWaiting();
});

// Активация Service Worker
self.addEventListener('activate', (event) => {
  console.log('[MAXandra SW] Activate event', self.registration?.scope);
  // Захватываем все клиентские страницы сразу
  event.waitUntil(self.clients.claim());
});

// Обработка push-событий
self.addEventListener('push', (event) => {
  console.log('[MAXandra SW] Push event received');
  
  let data = {};
  try {
    if (event.data) {
      data = event.data.json() || {};
      console.log('[MAXandra SW] Push data:', JSON.stringify(data));
    } else {
      console.log('[MAXandra SW] Push received without data');
      data = { title: 'MAXandra', body: 'Новое сообщение' };
    }
  } catch (error) {
    console.error('[MAXandra SW] Error parsing push data:', error);
    data = { title: 'MAXandra', body: 'Новое сообщение' };
  }

  const { 
    title = 'MAXandra', 
    body, 
    chatId, 
    messageId, 
    senderId, 
    senderName,
    type = '',
    /* PNG-иконки: SVG Chrome в уведомлениях не показывает. */
    icon = '/android-chrome-192x192.png',
    badge = '/favicon-32x32.png',
    /* Сворачиваем уведомления одного чата в одно. */
    tag = chatId ? `chat-${chatId}` : messageId ? `msg-${messageId}` : 'maxandra',
    requireInteraction = false,
    silent = false,
    vibrate = [200, 100, 200]
  } = data;

  // Формируем опции уведомления
  const isEn = data.lang === 'en';
  const options = {
    body: body || (isEn ? 'You have a new message' : 'У вас новое сообщение'),
    icon,
    badge,
    tag,
    renotify: true,
    requireInteraction,
    silent,
    vibrate,
    timestamp: Date.now(),
    data: {
      chatId,
      messageId,
      senderId,
      senderName,
      userId: data.userId,
      username: data.username,
      type,
      /* Роутер мессенджера понимает путь /chat/:id (query ?chat= раньше игнорировался,
         и клик открывал список чатов вместо нужного диалога). */
      url: type === 'friend'
        ? '/friends'
        : type === 'contact'
          ? `/user/${encodeURIComponent(data.username || data.userId || '')}`
          : (chatId ? `/chat/${chatId}${messageId ? `?highlight=${encodeURIComponent(messageId)}` : ''}` : '/'),
      timestamp: Date.now()
    }
  };

  // Показываем уведомление
  event.waitUntil(
    self.registration.showNotification(title, options)
      .then(() => {
        console.log('[MAXandra SW] Notification shown:', title, body);
      })
      .catch((err) => {
        console.error('[MAXandra SW] Error showing notification:', err);
      })
  );
});

// Обработка клика по уведомлению
self.addEventListener('notificationclick', (event) => {
  console.log('[MAXandra SW] Notification click', event);
  event.notification.close();

  const { url, chatId, userId, username } = event.notification.data || {};
  const targetUrl = url || '/';

  if (event.action === 'dismiss') {
    return;
  }

  event.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      // Ищем уже открытое окно с нашим приложением
      for (const client of clientList) {
        if (client.url.includes(self.location.origin) && 'focus' in client) {
          // Если есть чат или переход во вкладку — навигируем внутри приложения
          if (chatId && 'postMessage' in client) {
            client.postMessage({ type: 'NAVIGATE_TO_CHAT', chatId, messageId: event.notification.data?.messageId });
          } else if (event.notification.data?.type === 'friend' && 'postMessage' in client) {
            client.postMessage({ type: 'NAVIGATE_TO_FRIENDS' });
          } else if ((userId || username) && 'postMessage' in client) {
            client.postMessage({ type: 'NAVIGATE_TO_USER', userId, username });
          }
          return client.focus();
        }
      }
      // Если нет открытых окон, открываем новое
      if (clients.openWindow) {
        return clients.openWindow(targetUrl);
      }
    })
  );
});

// Обработка сообщений от основного приложения
self.addEventListener('message', (event) => {
  console.log('[MAXandra SW] Message from client', event.data);
  
  if (event.data?.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
  
  if (event.data?.type === 'GET_REGISTRATION') {
    // Отправляем информацию о регистрации обратно клиенту
    event.ports[0]?.postMessage({
      registration: self.registration ? true : false
    });
  }
});
