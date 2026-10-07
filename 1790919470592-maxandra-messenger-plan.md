# MAXandra — план реализации кроссплатформенного мессенджера

> **Стек:** Vite + React + TS + Capacitor (фронтенд) | NestJS + TS + SQLite (бэкенд) | Amvera Cloud (деплой) | Firebase Cloud Messaging (push) | Email-сервис для 2FA recovery
>
> **Архитектура деплоя:** один контейнер Amvera. nginx :80 + прокси `/api` и `/ws` на NestJS :3000 через supervisord. docker-compose не поддерживается.

---

## Структура репозитория

```
/
├── frontend/
│   ├── public/
│   │   ├── logo.png
│   │   └── sw.js            # Service Worker для Web Push
│   └── src/
│       ├── assets/
│       ├── components/
│       │   ├── layout/      # AppShell, Navigation
│       │   ├── auth/        # LoginForm, RegisterForm, TwoFactorVerify, TwoFactorSetup, TwoFactorRecovery
│       │   ├── chats/       # ChatsList, ChatItem, ChatPage
│       │   ├── contacts/    # ContactsList, ContactSearch
│       │   ├── profile/     # ProfilePage, ProfileEdit, AvatarUpload
│       │   └── common/      # GlassButton, GlassInput, GlassAvatar, ProtectedRoute
│       ├── pages/
│       │   ├── LoginPage.tsx
│       │   ├── RegisterPage.tsx
│       │   ├── TwoFactorPage.tsx      # /2fa/verify
│       │   ├── TwoFactorSetupPage.tsx # /2fa/setup
│       │   ├── TwoFactorRecoveryPage.tsx # /2fa/recovery
│       │   ├── TwoFactorResetPage.tsx # /2fa/reset (magic-link)
│       │   ├── ChatsPage.tsx          # /chats
│       │   ├── NewChatPage.tsx        # /chats/new
│       │   ├── ChatPage.tsx           # /chats/:id и /chats/dm/:login
│       │   ├── ContactsPage.tsx
│       │   ├── SettingsPage.tsx
│       │   └── ProfilePage.tsx
│       ├── store/
│       │   ├── useAuthStore.ts
│       │   ├── useChatStore.ts
│       │   └── useThemeStore.ts
│       ├── hooks/
│       │   ├── useWebSocket.ts
│       │   └── usePushNotifications.ts  # Web Push + FCM (Capacitor)
│       ├── lib/
│       │   ├── api.ts
│       │   ├── socket.ts
│       │   └── utils.ts        # base64ToUint8Array для VAPID ключа
│       ├── styles/theme.css
│       └── main.tsx
├── backend/
│   ├── src/
│   │   ├── auth/
│   │   │   ├── auth.module.ts
│   │   │   ├── auth.controller.ts
│   │   │   ├── auth.service.ts
│   │   │   ├── strategies/   # local, jwt, two-factor
│   │   │   ├── dto/
│   │   │   └── entities/
│   │   │       └── refresh-token.entity.ts
│   │   ├── users/
│   │   │   ├── users.module.ts
│   │   │   ├── users.controller.ts
│   │   │   ├── users.service.ts
│   │   │   └── entities/
│   │   │       └── user.entity.ts
│   │   ├── chats/
│   │   │   ├── chats.module.ts
│   │   │   ├── chats.controller.ts
│   │   │   ├── chats.service.ts
│   │   │   └── entities/
│   │   │       ├── chat.entity.ts
│   │   │       └── chat-member.entity.ts
│   │   ├── messages/
│   │   │   ├── messages.module.ts
│   │   │   ├── messages.controller.ts
│   │   │   ├── messages.service.ts
│   │   │   └── entities/
│   │   │       └── message.entity.ts
│   │   ├── push/
│   │   │   ├── push.module.ts
│   │   │   ├── push.controller.ts
│   │   │   ├── push.service.ts
│   │   │   └── entities/
│   │   │       ├── fcm-token.entity.ts
│   │   │       ├── vapid-key.entity.ts
│   │   │       └── push-subscription.entity.ts
│   │   ├── media/
│   │   │   ├── media.module.ts
│   │   │   ├── media.controller.ts
│   │   │   └── media.service.ts
│   │   ├── email/           # NEW: email-сервис для 2FA recovery
│   │   │   ├── email.module.ts
│   │   │   ├── email.service.ts
│   │   │   └── email.controller.ts
│   │   ├── common/
│   │   │   ├── decorators/
│   │   │   ├── filters/
│   │   │   ├── guards/
│   │   │   └── interceptors/
│   │   └── main.ts
│   └── test/
├── nginx/default.conf
├── docker-compose.yml
├── amvera.yaml
├── Dockerfile
├── supervisord.conf
├── .gitignore
└── package.json
```

---

## Этап 0 — Инициализация

1. Создать структуру.
2. Frontend: Vite + React + TS + `react-router-dom zustand axios socket.io-client`.
3. Backend: NestJS + `@nestjs/typeorm typeorm sqlite3 @nestjs/jwt @nestjs/passport passport passport-jwt bcrypt class-validator class-transformer @nestjs/throttler @nestjs/websockets @nestjs/platform-socket.io socket.io firebase-admin speakeasy qrcode @nestjs/mailer nodemailer web-push @types/web-push`.
4. ESLint + Prettier, TS strict mode.
5. Логотип: `frontend/public/logo.png`, `frontend/src/assets/logo.svg`.
6. `.gitignore`: `node_modules/`, `dist/`, `backend/dist/`, `data/`, `service-account-key.json`, `*.log`.

---

## Этап 1 — Бэкенд: авторизация и 2FA

### TypeORM + SQLite
```ts
TypeOrmModule.forRoot({
  type: 'sqlite',
  database: process.env.DATABASE_PATH || '/data/maxandra.sqlite',
  entities: [__dirname + '/**/*.entity{.ts,.js}'],
  synchronize: true,
})
```

### Сущности
- `User` — id, login (unique, immutable), phone, email (unique, required for 2FA recovery), passwordHash, nickname, avatarUrl, birthDate, status, isTwoFactorEnabled, twoFactorSecret (encrypted), twoFactorRecoveryCodes (JSON array of hashes), createdAt.
- `Contact` — ownerId, contactId, nickname, createdAt.
- `Chat` — id, type (`private`|`group`|`saved`), createdAt, createdBy, **денормализованные поля:** `lastMessageId`, `lastMessageText` (max 200), `lastMessageAt`, `lastMessageSenderId`.
- `ChatMember` — chatId, userId, role (`admin`|`member`|`owner`), joinedAt, lastReadMessageId.
- `Message` — id, chatId, senderId, text, status (`sent`|`delivered`|`read`), createdAt, updatedAt, deletedAt (null если не удалён).
- `FcmToken` — userId, token, platform, updatedAt.
- `RefreshToken` — id, userId, tokenHash, expiresAt, revokedAt.
- `VapidKey` — id, publicKey, privateKey, createdAt. Автогенерация при старте, если пусто.
- `PushSubscription` — id, userId, endpoint, p256dh, auth, userAgent, createdAt, updatedAt.

### Auth модуль (с 2FA + email recovery)

**Стратегии:**
- `LocalStrategy` — login + пароль.
- `JwtStrategy` — access token.
- `TwoFactorStrategy` — валидация кода после пароля.

**Эндпоинты:**
- `POST /api/auth/register` — создать пользователя.
  - Обязательные: login, email, пароль.
  - Ответ: `{ user, requiresTwoFactorSetup: false }`.
- `POST /api/auth/login` — логин.
  - `isTwoFactorEnabled === true` → `{ requiresTwoFactor: true, tempToken }`.
  - `isTwoFactorEnabled === false` → `{ accessToken, refreshToken }`.
- `POST /api/auth/2fa/setup` — начать включение 2FA.
  - `speakeasy.generateSecret({ name: `MAXandra:${login}` })`.
  - Ответ: `{ secret, otpauthUrl }`.
- `GET /api/auth/2fa/qr?url=...` — PNG QR.
- `POST /api/auth/2fa/enable` — подтвердить код, зашифровать secret, `isTwoFactorEnabled = true`.
- `POST /api/auth/2fa/validate` — валидировать код при логине (с `tempToken`).
  - При успехе: `{ accessToken, refreshToken }`.
- `POST /api/auth/2fa/disable` — отключить 2FA (требует валидный код).
- `POST /api/auth/2fa/recovery` — запрос на сброс 2FA через email.
  - Генерарует magic-link token (JWT, expires 15min).
  - Отправляет email со ссылкой `/2fa/reset?token=...`.
  - Ответ: `{ message: "Если аккаунт с таким email существует, письмо отправлено" }`.
- `POST /api/auth/2fa/reset` — сброс 2FA по magic-link token.
  - Валидирует token, сбрасывает `isTwoFactorEnabled`, удаляет secret.
  - Ответ: `{ message: "2FA отключена" }`.
- `POST /api/auth/refresh` — обновить access.
- `POST /api/auth/logout` — инвалидировать refresh.

**Шифрование:**
- `twoFactorSecret`: AES-256-GCM, ключ `TWO_FACTOR_SECRET_KEY`.
- `twoFactorRecoveryCodes`: хеши (bcrypt) кодов восстановления.

**Email:**
- `@nestjs/mailer` + `nodemailer`.
- Транспорт: SMTP (Amvera Variables) или сервис (SendGrid, Mailgun).
- Шаблоны: 2FA reset email.

**VAPID ключи (Web Push):**
- При старте NestJS: проверить таблицу `vapid_keys`.
- Если пусто → `web-push.generateVAPIDKeys()` → сохранить `publicKey` и `privateKey` в `/data/maxandra.sqlite`.
- Ключи постоянные, выживают перезапуск контейнера благодаря `/data`.
- Перегенерируются только вручную через админ-эндпоинт.

**Пайпы/Guards:**
- `ValidationPipe`, глобальный exception filter.
- CORS.
- `@nestjs/throttler` на auth.

---

## Этап 2 — Бэкенд: чаты, сообщения, WebSocket, FCM

### Chats
- `GET /api/chats` — список чатов пользователя с денормализованными полями:
  - `lastMessageId`, `lastMessageText`, `lastMessageAt`, `lastMessageSenderId`.
  - Обновляются при каждом новом сообщении в чате.
  - Позволяют отсортировать чаты по `lastMessageAt DESC` и показать превью без JOIN.
- `POST /api/chats/private` — создать/найти приватный чат.
- `POST /api/chats/group` — создать групповой чат.
- `GET /api/chats/:id` — детали + участники.
- `POST /api/chats/:id/members` — добавить.
- `DELETE /api/chats/:id/members/:userId` — выйти/удалить.
- `GET /api/chats/saved` — вернуть ID saved-чата пользователя.

### Избранное (Saved chat)
- При создании пользователя: автоматически создаётся `Chat { type: 'saved', createdBy: userId }` + `ChatMember`.
- Бэкенд: `DELETE /api/chats/:id` возвращает `403` если `chat.type === 'saved'`.
- Только владелец видит свой saved-чат.

### Messages
- `GET /api/chats/:id/messages?limit=50&before=<ts>` — пагинация.
- `POST /api/chats/:id/messages` — отправить.
  - После сохранения: если получатель offline (нет активного WebSocket), `MessagesService` вызывает `PushService.sendToUser(recipientId, payload)`.
  - `PushService` ищет все `FcmToken` и `PushSubscription` получателя → отправляет уведомления параллельно через FCM и Web Push.
- `PATCH /api/messages/:id/status` — delivered/read.
- `DELETE /api/messages/:id?mode=me|all` — удалить:
  - `mode=me` — удалить только для текущего пользователя (soft-delete).
  - `mode=all` — удалить для всех участников чата (только для отправителя, в течение 48ч).
- Если `mode` не указан → `me` по умолчанию.

### WebSocket — full objects
Gateway на :3000, JWT auth.
- `message:new` → `{ chatId, message: MessageEntity }` + автоматически отправляет `chat:updated` с обновлёнными `lastMessage*` полями.
- `message:updated` → `{ chatId, message }`.
- `message:deleted` → `{ chatId, messageId, deletedBy, mode: 'me'|'all' }`.
  - `mode=all` → рассылать всем участникам + отправляет `chat:updated` с обновлённым `lastMessage*`.
  - `mode=me` → рассылать только удаляющему пользователю.
- `chat:updated` → `{ chat: ChatEntity }` (включая обновлённые `lastMessage*`).
- `typing:start` → `{ chatId, userId, nickname }`.
- `typing:stop` → `{ chatId, userId }`.

### FCM
- `POST /api/push/token`, `DELETE /api/push/token`.
- Offline-push для Android через FCM.
- `FIREBASE_SERVICE_ACCOUNT` из env.
- При отправке сообщения offline-получателю: проверяются оба канала (FCM tokens + Web Push subscriptions), отправляются уведомления параллельно.

### Web Push (браузер)
- **VAPID ключи:** автогенерация при старте NestJS, если в БД нет записи.
  - `web-push.generateVAPIDKeys()` → сохранить `VapidKey` в SQLite (`/data/maxandra.sqlite`).
  - Ключи постоянные, перегенерируются только вручную через админ-эндпоинт.
- **Эндпоинты:**
  - `GET /api/push/vapid-public-key` — вернуть `publicKey` для фронтенда.
  - `POST /api/push/subscribe` — сохранить подписку браузера (`PushSubscription`).
  - `DELETE /api/push/subscribe` — удалить подписку.
  - `POST /api/push/send` — **внутренний**, вызывается `MessagesService` при отправке сообщения offline-получателю. Не вызывается фронтендом напрямую.
- **Отправка:** `web-push.sendNotification(subscription.endpoint, payload, { vapidDetails, keys })`.
- **Frontend integration:**
  - Service Worker (`public/sw.js`): `push` → `showNotification`, `notificationclick` → `clients.openWindow('/chats/' + data.chatId)`.
  - `usePushNotifications.ts`:
    - `Notification.requestPermission()`.
    - `GET /api/push/vapid-public-key` → `base64ToUint8Array(publicKey)`.
    - `pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: uint8ArrayKey })`.
    - `POST /api/push/subscribe` с `{ endpoint, p256dh, auth }`.
    - При logout: `DELETE /api/push/subscribe`.
- **Nginx:** `location = /sw.js` с `application/javascript` и `no-cache`.

---

## Этап 3 — Фронтенд: дизайн-система и layout

### Liquid glass theme
```css
:root {
  --glass-bg: rgba(255,255,255,0.15);
  --glass-border: rgba(255,255,255,0.3);
  --glass-blur: blur(20px) saturate(180%);
  --glass-shadow: 0 8px 32px rgba(0,0,0,0.1);
}
.glass-panel {
  backdrop-filter: var(--glass-blur);
  background: var(--glass-bg);
  border: 1px solid var(--glass-border);
  border-radius: 20px;
  box-shadow: var(--glass-shadow);
}
@media (prefers-reduced-transparency: reduce) {
  .glass-panel { backdrop-filter: none; background: rgba(255,255,255,0.9); }
}
```

### Компоненты
- `AppShell` — layout с навигацией.
- `ProtectedRoute` — обёртка для защищённых роутов (редирект на `/login` если не авторизован).
- `GlassPanel`, `GlassButton`, `GlassInput`, `GlassAvatar`.

### Роутинг (React Router v6)
```
/login
/register
/2fa/verify
/2fa/setup
/2fa/recovery       ← запрос email для сброса 2FA
/2fa/reset          ← сброс 2FA по magic-link token (GET с ?token=)
/chats              ← список чатов
/chats/new          ← поиск пользователя для нового ЛС
/chats/saved        ← избранное (авто-редирект на ID)
/chats/dm/:login    ← ЛС по логину (создаёт или открывает чат)
/chats/:id          ← чат по UUID (общий fallback)
/contacts
/settings
/profile
```

**Важно — порядок роутов имеет значение:**
React Router v6匹配 в порядке объявления. Более специфичные роуты должны идти перед общими:
1. `/chats` — точное совпадение для списка
2. `/chats/saved` — точное совпадение
3. `/chats/new` — точное совпадение
4. `/chats/dm/:login` — паттерн с префиксом `dm`
5. `/chats/:id` — общий fallback для любого chat UUID

**ProtectedRoute:** все роуты кроме `/login`, `/register`, `/2fa/verify`, `/2fa/setup`, `/2fa/recovery`, `/2fa/reset` защищены авторизацией.

### Capacitor
- `@capacitor/core @capacitor/cli @capacitor/android @capacitor/push-notifications @capacitor/preferences`.
- `npx cap init MAXandra com.maxandra.app`, `npx cap add android`.

### Web Push (браузер)
- **Service Worker:** `frontend/public/sw.js`
  - Слушает событие `push` → показывает уведомление через `self.registration.showNotification()`.
  - Слушает `notificationclick` → открывает/focus окно с `/chats`.
  - Регистрируется в `main.tsx`: `navigator.serviceWorker.register('/sw.js')`.
- **Hook:** `usePushNotifications.ts`
  - Запрашивает разрешение: `Notification.requestPermission()`.
  - Получает `pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: publicKey })`.
  - Отправляет подписку на бэкенд: `POST /api/push/subscribe`.
  - При новом сообщении offline → бэкенд отправляет push через `web-push`.
- **Nginx:** должен корректно отдавать `sw.js` с MIME `application/javascript` и корректными cache-control.

---

## Этап 4 — Фронтенд: авторизация, 2FA, API

### Стор (Zustand)
- `useAuthStore` — user, accessToken, refreshToken, tempToken (для 2FA), isAuthenticated, isTwoFactorEnabled.
- `useChatStore` — chats, activeChatId, messages, typingUsers.
- `useThemeStore` — theme.

### API-клиент (`lib/api.ts`)
- axios baseURL = `import.meta.env.VITE_API_URL`.
- Request interceptor: `Authorization: Bearer <accessToken>`.
- Response interceptor: 401 → refresh → retry → logout.

### Экраны авторизации

**RegisterPage (`/register`):**
- Форма: login (3-20 символов, буквы/цифры/_), email, пароль (min 8), подтверждение.
- Валидация: Zod.
- После успешной регистрации: экран `TwoFactorSetupOffer`.
  - "Включить 2FA" → `/2fa/setup`.
  - "Пропустить" → автоматический вход (`POST /api/auth/login`) → `/chats`.

**TwoFactorSetupPage (`/2fa/setup`):**
- `POST /api/auth/2fa/setup` → `{ secret, otpauthUrl }`.
- `GET /api/auth/2fa/qr?url=...` → QR-код.
- Инструкция + форма 6-значного кода.
- `POST /api/auth/2fa/enable { code }` → при успехе: вход → `/chats`.
- При ошибке: показать сообщение.

**LoginPage (`/login`):**
- Форма: login, пароль.
- `POST /api/auth/login`:
  - `requiresTwoFactor: true` → сохранить `tempToken` (срок 5min) → `/2fa/verify`.
  - `requiresTwoFactor: false` → сохранить токены → `/chats`.

**TwoFactorVerifyPage (`/2fa/verify`):**
- Форма 6-значного кода.
- Кнопка "Забыли код?" → `/2fa/recovery`.
- `POST /api/auth/2fa/validate { code, tempToken }`:
  - При успехе: токены → `/chats`.
  - При ошибке: показать сообщение.
  - Если `tempToken` истёк: редирект на `/login`.

**TwoFactorRecoveryPage (`/2fa/recovery`):**
- Форма: email.
- `POST /api/auth/2fa/recovery { email }`:
  - При успехе: "Если аккаунт существует, письмо отправлено".
  - Письмо содержит magic-link: `/2fa/reset?token=<jwt>`.
- Редирект на `/login` с сообщением "Проверьте почту".

**TwoFactorResetPage (`/2fa/reset`):**
- Читает `token` из query params (`?token=...`).
- `POST /api/auth/2fa/reset { token }`:
  - Валидирует token (JWT, expires 15min).
  - Сбрасывает 2FA для пользователя.
  - Ответ: `{ message: "2FA отключена" }`.
- Редирект на `/login` с сообщением "2FA отключена. Теперь вы можете войти без кода".

**Logout:** `POST /api/auth/logout` → очистить стор → `/login`.

**tempToken:**
- JWT со сроком 5 минут.
- Содержит `userId`.
- Используется только для `POST /api/auth/2fa/validate`.

### Токены
- Web: `localStorage`.
- Нативный: `@capacitor/preferences`.

---

## Этап 5 — Фронтенд: чаты, избранное, ЛС по логину

### Навигация (AppShell)
Панель навигации (4 кнопки):
- **Чаты** (`/chats`) — иконка чатов.
- **Контакты** (`/contacts`) — иконка контактов.
- **Настройки** (`/settings`) — иконка шестерёнки.
- **Профиль** (`/profile`) — аватар текущего пользователя.

Активная кнопка подсвечивается. На мобильных: bottom nav bar. На десктопе: боковая панель.

### ChatsPage (`/chats`)
- `GET /api/chats` → загрузить все чаты пользователя сразу.
  - Ответ включает денормализованные поля: `lastMessageText`, `lastMessageAt`, `lastMessageSenderId`.
  - Чаты сортируются по `lastMessageAt DESC`.
- Отображать: аватар, название/ник, последнее сообщение (`lastMessageText`), время (`lastMessageAt`).
- Фильтры: все, личные, группы, избранное.
- Кнопка "Новый чат" → `/chats/new`.
- Нажатие на чат → `/chats/:id`.

### NewChatPage (`/chats/new`)
- Поиск пользователя по login/никнейму: `GET /api/users/search?q=`.
- Список результатов → нажатие → `POST /api/chats/private { login }` → редирект на `/chats/${chatId}`.
- Если пользователь не найден: "Пользователь не найден".

### ChatPage (`/chats/:id`)
- `GET /api/chats/:id/messages?limit=50&before=<ts>` → история.
- Пагинация вверх (infinite scroll).
- `POST /api/chats/:id/messages` → отправка.
- Статусы: ✓ (sent), ✓✓ (delivered, серый), ✓✓ (read, синий).
- Удаление сообщения: контекстное меню или долгое нажатие:
  - "Удалить для меня" → `DELETE /api/messages/:id?mode=me`.
  - "Удалить для всех" → `DELETE /api/messages/:id?mode=all` (только для своих сообщений, в течение 48ч).
- Автоскролл к новому.
- WebSocket: полные объекты → upsert. `message:deleted` → удалить из UI.
- Push (Android): `POST /api/push/token`.

### ЛС по логину (`/chats/dm/:login`)
- `POST /api/chats/private { login }` → создать/найти чат → получить `chatId`.
- Если пользователь не найден: "Пользователь не найден".
- Редирект на `/chats/${chatId}`.
- Используется при нажатии на контакт в `/contacts` или из внешних ссылок.

### Избранное (`/chats/saved`)
- `GET /api/chats/saved` → получить `savedChatId`.
- Редирект на `/chats/${savedChatId}`.
- Saved-чат: тип `saved`, нельзя удалить (бэкенд 403).
- Иконка закладки для добавления сообщения в избранное.

---

## Этап 6 — Контакты и профиль

### ContactsPage (`/contacts`)
- `GET /api/users/search?q=` — поиск по login/никнейму.
- `POST /api/contacts` — добавить.
- `GET /api/contacts` — список.
- `DELETE /api/contacts/:id` — удалить.
- Нажатие на контакт → `/chats/dm/:login`.

### ProfilePage (`/profile`)
- `GET /api/users/me` — данные.
- Отображать: аватар, login (неизменяемый), nickname, birthDate, status.
- Редактирование через `PATCH /api/users/me`:
  - `nickname` — 2-50 символов.
  - `birthDate` — ISO date (YYYY-MM-DD).
  - `status` — текст, макс 100 символов.
  - `avatarUrl` — загрузка через `POST /api/media/upload` → URL → обновить поле.
- Смена пароля: `PATCH /api/users/me/password { currentPassword, newPassword }`.

**Валидация:**
- login: immutable после регистрации, unique, 3-20 chars, `[a-zA-Z0-9_]+`.
- email: required, unique, валидный формат.
- nickname: 2-50 chars.
- birthDate: ISO date, не в будущем.
- status: max 100 chars.

### SettingsPage (`/settings`)
- **Профиль** → `/profile`.
- **Безопасность:**
  - Включить 2FA → `/2fa/setup`.
  - Отключить 2FA → запрос кода → `POST /api/auth/2fa/disable`.
- **Уведомления** → настройки push.
- **Тема** → светлая/тёмная/система.

---

## Этап 7 — Медиа и доп. функции

1. **Медиа:** `POST /api/media/upload` → `/data/media/`. Миниатюры (sharp).
2. **Редактирование/удаление:** `PATCH /api/messages/:id` (в течение 48ч, только свои). `DELETE /api/messages/:id?mode=me|all` (sender chooses).
3. **Поиск:** SQLite FTS5.
4. **Онлайн:** WebSocket heartbeat 30с.
5. **Read receipts:** `POST /api/chats/:id/read`.

---

## Этап 8 — Dockerfile, nginx, supervisord, Amvera

### Dockerfile
```dockerfile
# ---- builder ----
FROM node:20-alpine AS builder
WORKDIR /app
COPY package*.json ./
COPY backend/package*.json backend/
COPY frontend/package*.json frontend/
RUN npm ci
COPY . .
RUN cd frontend && npm run build
RUN cd backend && npm run build

# ---- runtime ----
FROM nginx:alpine
RUN apk add --no-cache nodejs npm supervisor
COPY --from=builder /app/backend/dist /app/backend/dist
COPY --from=builder /app/backend/package*.json /app/backend/
COPY --from=builder /app/frontend/dist /usr/share/nginx/html
COPY nginx/default.conf /etc/nginx/conf.d/default.conf
COPY supervisord.conf /etc/supervisord.conf
WORKDIR /app/backend
RUN npm ci --only=production
EXPOSE 80
CMD ["/usr/bin/supervisord", "-c", "/etc/supervisord.conf"]
```

### supervisord.conf
```ini
[supervisord]
nodaemon=true
logfile=/var/log/supervisord.log
pidfile=/var/run/supervisord.pid

[program:nginx]
command=nginx -g "daemon off;"
autostart=true
autorestart=true
stdout_logfile=/dev/stdout
stdout_logfile_maxbytes=0
stderr_logfile=/dev/stderr
stderr_logfile_maxbytes=0

[program:backend]
command=node dist/main
directory=/app/backend
autostart=true
autorestart=true
stdout_logfile=/dev/stdout
stdout_logfile_maxbytes=0
stderr_logfile=/dev/stderr
stderr_logfile_maxbytes=0
environment=DATABASE_PATH="/data/maxandra.sqlite",FIREBASE_SERVICE_ACCOUNT="%(ENV_FIREBASE_SERVICE_ACCOUNT)s",JWT_SECRET="%(ENV_JWT_SECRET)s",TWO_FACTOR_SECRET_KEY="%(ENV_TWO_FACTOR_SECRET_KEY)s",NODE_ENV="production",MAIL_HOST="%(ENV_MAIL_HOST)s",MAIL_PORT="%(ENV_MAIL_PORT)s",MAIL_USER="%(ENV_MAIL_USER)s",MAIL_PASS="%(ENV_MAIL_PASS)s",MAIL_FROM="%(ENV_MAIL_FROM)s"
```

### nginx/default.conf
```nginx
server {
  listen 80;
  server_name _;
  root /usr/share/nginx/html;
  index index.html;

  location / {
    try_files $uri $uri/ /index.html;
  }

  # Service Worker — должен обслуживаться напрямую, без SPA fallback
  location = /sw.js {
    root /usr/share/nginx/html;
    add_header Content-Type application/javascript always;
    add_header Cache-Control no-cache always;
  }

  location /api/ {
    proxy_pass http://localhost:3000/api/;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
  }

  location /ws/ {
    proxy_pass http://localhost:3000/;
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
  }
}
```

### amvera.yaml
```yaml
meta:
  environment: docker

build:
  dockerfile: Dockerfile

run:
  containerPort: 80
  persistenceMount: /data
```

### Переменные Amvera
| Имя | Значение | Обязательно |
|-----|----------|-------------|
| `JWT_SECRET` | 32+ символов | да |
| `FIREBASE_SERVICE_ACCOUNT` | JSON строка | да |
| `TWO_FACTOR_SECRET_KEY` | 32+ символов (AES) | да |
| `MAIL_HOST` | SMTP хост | да |
| `MAIL_PORT` | SMTP порт | да |
| `MAIL_USER` | SMTP пользователь | да |
| `MAIL_PASS` | SMTP пароль | да |
| `MAIL_FROM` | email отправителя | да |
| `DATABASE_PATH` | `/data/maxandra.sqlite` | нет |

---

## Этап 9 — Сборка APK и деплой

### APK
```bash
cd frontend && npm run build
npx cap sync android
cd android && ./gradlew assembleDebug
```

### Деплой
- Залить репозиторий в Amvera.
- Задать переменные.
- `git push`.

---

## Порядок работ

1. Инициализация (Этап 0).
2. NestJS + TypeORM + Auth + 2FA + Email (Этап 1).
3. Chats + Messages + WebSocket + FCM + Saved (Этап 2).
4. Vite + React + theme + layout (Этап 3).
5. Авторизация фронтенд + 2FA страницы (Этап 4).
6. Чаты + избранное + ЛС по логину (Этап 5).
7. Контакты + профиль + настройки (Этап 6).
8. Медиа + доп. функции (Этап 7).
9. Dockerfile + supervisord + nginx + amvera.yaml (Этап 8).
10. APK + финальное тестирование (Этап 9).
