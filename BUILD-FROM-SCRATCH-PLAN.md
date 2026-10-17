# MAXandra — Максимально подробный план создания мессенджера с нуля (для ИИ-агента)

> **Назначение документа:** это исчерпывающая инструкция («plan-by-prompt») для автономного ИИ-агента, который должен **с нуля** реализовать полноценный кроссплатформенный мессенджер MAXandra. Документ объединяет все критерии из `1790919470592-maxandra-messenger-plan.md` (базовая архитектура) и `1792147552149-maxandra-features-audit-plan.md` (фичи, звонки, 2FA-recovery, анимированные эмодзи, папки, настройки), а также содержит обязательное правило использования готового Figma-дизайна.
>
> **Стек (зафиксирован, не менять):**
> - Фронтенд: **Vite + React 19 + TypeScript (strict) + react-router-dom v6 + Zustand + axios + socket.io-client + Capacitor (Android)**
> - Бэкенд: **NestJS + TypeScript + TypeORM + SQLite** (+ `@nestjs/websockets`/socket.io, `firebase-admin`, `web-push`, `speakeasy`, `@nestjs/mailer`/nodemailer, `@nestjs/schedule`)
> - Деплой: **один Docker-контейнер на Amvera Cloud** (nginx :80 + NestJS :3000 через supervisord). docker-compose в проде НЕ использовать (Amvera его не поддерживает).
> - Push: **FCM (Android) + Web Push (браузер, VAPID)**
> - Email: SMTP для 2FA recovery (magic-link)

---

## ⛔ ПРАВИЛО №0 — ДИЗАЙН ИЗ FIGMA (ОБЯЗАТЕЛЬНОЕ, ПРИОРИТЕТ ВЫШЕ ВСЕГО ОСТАЛЬНОГО)

**Перед началом работы над фронтендом ИИ-агент ОБЯЗАН проверить корень репозитория и подпапки проекта на наличие папки с готовым дизайном из Figma.**

1. **Признаки наличия Figma-дизайна** (проверять по именам и содержимому):
   - Папки с названиями, содержащими: `figma`, `design`, `дизайн`, `ui`, `макеты`, `mockups`, `экспорт`, `assets/design`, `логотипы`, `иконки` и т.п.
   - Внутри — экспортированные артефакты Figma: PNG/SVG/JPG экранов и состояний, иконки, логотипы, шрифты, JSON/Tokens-файлы (`tokens.json`, `variables.json`), спецификации (отступы, цвета, радиусы, размеры шрифтов).
2. **Если такая папка найдена — ИИ-агент ОБЯЗАН использовать ТОЛЬКО этот дизайн для фронтенда проекта:**
   - Запрещено изобретать собственные визуальные решения, цветовые палитры, компоненты, иконки, отступы, скругления, типографику, отличные от Figma-макетов.
   - Каждый экран фронтенда (login, register, 2FA, список чатов, чат, контакты, профиль, настройки, папки, звонки, сессии, help и т.д.) должен визуально соответствовать соответствующему макету из Figma 1:1 (допустимы только адаптивные расширения под мобильные/десктопные breakpoints, если макеты их не покрывают).
   - Все графические ресурсы (логотипы, иконки, иллюстрации, фоны) брать из Figma-экспорта; копировать в `frontend/src/assets/` и `frontend/public/` с сохранением имен.
   - Дизайн-токены (цвета, шрифты, радиусы, тени, отступы) извлечь из макетов/JSON и записать в CSS-переменные `frontend/src/styles/theme.css` — далее использовать **только** переменные, без «захардкоженных» значений в компонентах.
   - Если в Figma задан Liquid Glass / конкретные значения blur, прозрачности, градиентов — применять именно эти значения; ползунок «жидкости» масштабирует базовые значения из Figma, но не противоречит им.
   - При конфликте между текстом этого плана (примеры CSS, классы `glass-panel` и т.п.) и Figma-дизайном — **всегда выигрывает Figma**. Примеры кода в этом плане считать шаблоном структуры, а не источником визуальных значений.
3. **Порядок действий агента при наличии Figma-папки:**
   1. Составить инвентаризацию: список всех макетов/ассетов → таблица «экран приложения ↔ файл макета».
   2. Ни один экран не должен остаться без макета-источника; если макета на экран нет — реализовать его в стиле уже имеющихся Figma-макетов (те же токены, компоненты, сетка).
   3. После реализации каждого экрана — самопроверка соответствия макету (цвета/отступы/типографика/иконки).
4. **Если Figma-папка НЕ найдена** — использовать встроенную дизайн-систему Liquid Glass из раздела «Этап 3» этого плана.
5. Логотипы/иконки приложения (иконка APK, favicon, аватар по умолчанию) также брать из Figma-экспорта при его наличии.

---

## 0. Общие принципы и критерии приёмки (для ИИ-агента)

### 0.1 Принципы работы
- Реализовывать этапы строго по порядку (0→9), каждый этап — рабочий, компилируемый, запускаемый код.
- Никаких заглушек `TODO` в функциональных местах; каждая функция из списка ниже обязана быть реализована полностью (бэкенд + фронт + WebSocket + push где требуется).
- TS strict mode везде; ESLint + Prettier; никаких `any` без комментария-обоснования.
- Все пользовательские строки — через i18n (`dict.ts`, ru + en), включая новые фичи.
- Каждое изменение проверять сборкой: `npm run build` (frontend), `npm run build` (backend), `tsc --noEmit`.

### 0.2 Сквозные критерии приёмки проекта (Definition of Done)
- [ ] Регистрация → вход → чат → отправка сообщения другому пользователю работает end-to-end в двух браузерах.
- [ ] 2FA: включение по QR, вход с кодом, recovery по email magic-link, отключение — работают.
- [ ] Сообщения: текст/фото/видео/голосовые/файлы; редактирование; удаление для себя/для всех; статусы ✓/✓✓; реплаи; пересылка; реакции; закреп; поиск; самоликвидация; отложенная отправка.
- [ ] Чаты: личные, групповые, избранное (saved), папки (системные + пользовательские с цветом), архив, редактирование группы, экспорт истории.
- [ ] Звонки: аудио/видео 1:1 через WebRTC (STUN Google), входящая модалка глобально, групповые звонки (mesh до 8), история звонков, DND.
- [ ] Приватность: last seen, фото, телефон, кто может писать/добавлять в группы; блокировка пользователей.
- [ ] Настройки: темы (dark/light/violet/mint/amber/system + кастомный акцент), ползунок жидкости 0–100%, язык ru/en, размер шрифта, автозагрузка медиа (always/wifi/never), сохранение в галерею, звук уведомлений, фон чата, пин-код/биометрия, сессии.
- [ ] Push: Web Push (VAPID, sw.js) + FCM для Android; offline-получатель получает уведомление, клик открывает нужный чат.
- [ ] Онлайн-статусы и типинг работают через WebSocket.
- [ ] Деплой: образ собирается в Docker, на Amvera приложение доступно по :80, `/api` и `/ws` проксируются, данные выживают перезапуск (том `/data`).
- [ ] APK собирается Capacitor-командой и устанавливается на Android.
- [ ] Фронтенд соответствует Figma-дизайну (если он есть в репозитории) — см. Правило №0.

---

## Структура репозитория (с нуля)

```
/
├── frontend/
│   ├── public/
│   │   ├── logo.png
│   │   └── sw.js                 # Service Worker для Web Push
│   ├── src/
│   │   ├── assets/               # ассеты (из Figma-экспорта, если есть)
│   │   ├── components/
│   │   │   ├── layout/           # AppShell, Navigation (bottom nav / sidebar)
│   │   │   ├── auth/             # LoginForm, RegisterForm, TwoFactorVerify, TwoFactorSetup, TwoFactorRecovery
│   │   │   ├── chats/            # ChatsList, ChatItem, FoldersBar, ArchivedChats
│   │   │   ├── chat/             # MessageBubble, Composer, EmojiPicker, EmojiText, ReplyPreview, PinnedBar, TypingIndicator
│   │   │   ├── call/             # CallButton, IncomingCallModal, ActiveCall, CallsHistoryPage
│   │   │   ├── contacts/         # ContactsList, ContactSearch
│   │   │   ├── profile/          # ProfilePage, ProfileEdit, AvatarUpload
│   │   │   └── common/           # GlassPanel, GlassButton, GlassInput, GlassAvatar, ProtectedRoute, Modal, ContextMenu
│   │   ├── pages/                # LoginPage, RegisterPage, TwoFactorPage, TwoFactorSetupPage,
│   │   │                         # TwoFactorRecoveryPage, TwoFactorResetPage, ChatsPage, NewChatPage,
│   │   │                         # ChatPage, ContactsPage, SettingsPage, ProfilePage, SessionsPage,
│   │   │                         # HelpPage, CallsPage
│   │   ├── store/                # useAuthStore, useChatStore, useThemeStore, useSettingsStore, useCallsStore
│   │   ├── hooks/                # useWebSocket, usePushNotifications, useCall
│   │   ├── lib/                  # api.ts, socket.ts, utils.ts, media.ts, themes.ts, dict.ts (i18n)
│   │   ├── styles/theme.css
│   │   └── main.tsx
│   └── capacitor.config.ts
├── backend/
│   ├── src/
│   │   ├── auth/                 # module, controller, service, strategies (local/jwt/two-factor), dto, entities
│   │   ├── users/                # module, controller, service, entities/user.entity.ts
│   │   ├── contacts/             # (или внутри users) контакты + блокировки
│   │   ├── chats/                # module, controller, service, folders.controller.ts, entities (chat, chat-member, folder)
│   │   ├── messages/             # module, controller, service, entities (message, reaction), поиск FTS5
│   │   ├── calls/                # module, service, entities/call-record.entity.ts
│   │   ├── emoji/                # module, controller, service, entities/animated-emoji.entity.ts
│   │   ├── push/                 # module, controller, service, entities (fcm-token, vapid-key, push-subscription)
│   │   ├── media/                # module, controller, service (upload, thumbnails via sharp)
│   │   ├── email/                # module, service, controller (SMTP, шаблоны)
│   │   ├── common/               # decorators, filters, guards, interceptors
│   │   ├── ws/                   # WsGateway (socket.io), JWT-auth
│   │   └── main.ts
│   └── test/
├── nginx/default.conf
├── amvera.yaml
├── Dockerfile
├── supervisord.conf
├── .gitignore
└── package.json
```

---

## ЭТАП 0 — Инициализация

1. Создать структуру каталогов выше.
2. Frontend: `npm create vite@latest frontend -- --template react-ts`; зависимости: `react-router-dom zustand axios socket.io-client zod framer-motion lottie-react @capacitor/core @capacitor/cli @capacitor/android @capacitor/push-notifications @capacitor/preferences`.
3. Backend: `nest new backend`; зависимости: `@nestjs/typeorm typeorm sqlite3 @nestjs/jwt @nestjs/passport passport passport-local passport-jwt bcrypt class-validator class-transformer @nestjs/throttler @nestjs/websockets @nestjs/platform-socket.io socket.io firebase-admin speakeasy qrcode web-push @types/web-push @nestjs/mailer nodemailer @nestjs/schedule sharp uuid`.
4. ESLint + Prettier, `tsconfig.json` strict во всех пакетах.
5. Проверить наличие Figma-дизайна (Правило №0). Скопировать ассеты в `frontend/public/` и `frontend/src/assets/`.
6. `.gitignore`: `node_modules/`, `dist/`, `backend/dist/`, `data/`, `service-account-key.json`, `*.log`, `.env`.
7. env-файлы: `frontend/.env.example` (`VITE_API_URL`), `backend/.env.example` (все переменные из Этапа 8).

---

## ЭТАП 1 — Бэкенд: база, авторизация, 2FA + email recovery

### 1.1 TypeORM + SQLite (критически важно для Amvera)
```ts
TypeOrmModule.forRoot({
  type: 'sqlite',
  database: process.env.DATABASE_PATH || '/data/maxandra.sqlite',
  entities: [__dirname + '/**/*.entity{.ts,.js}'],
  synchronize: true,
})
```
- При подключении выполнить PRAGMA: `journal_mode=WAL`, `busy_timeout=5000` (иначе SQLITE_BUSY при конкурентных записи).
- База обязательно в `/data` (постоянный том) — иначе потеря данных при перезапуске контейнера.

### 1.2 Сущности БД (полный список; все поля обязательны к реализации)
- **User**: id (uuid), login (unique, immutable, 3–20 `[a-zA-Z0-9_]`), phone (nullable), email (unique, required — нужен для 2FA recovery), passwordHash, nickname (2–50), avatarUrl, birthDate (ISO date), status (≤100 симв.), isTwoFactorEnabled, twoFactorSecret (AES-256-GCM encrypted), twoFactorRecoveryCodes (JSON массив bcrypt-хешей), privacyLastSeen / privacyPhoto / privacyPhone / privacyMessage / privacyGroups (enum: everybody/contacts/nobody), список блокировок — через отдельную таблицу Block (blockerId, blockedId), createdAt.
- **Contact**: ownerId, contactId, nickname, createdAt.
- **Chat**: id, type (`private`|`group`|`saved`), title, avatarUrl, description, createdBy, **денормализованные поля**: lastMessageId, lastMessageText (≤200), lastMessageAt, lastMessageSenderId; isArchivedForAll? (нет — архив per-user в ChatMember); autoDeleteTimer (null|24h|7d|30d); pinnedMessageId (nullable); createdAt.
- **ChatMember**: chatId, userId, role (`owner`|`admin`|`member`), joinedAt, lastReadMessageId, isPinned(закреп чата у пользователя), isArchived (per-user архив), folderId (nullable).
- **Folder**: id, userId, name, color, order, isSystem (true для All/Personal/Groups/Archive).
- **Message**: id, chatId, senderId, text (лимит 4000), type (`text`|`photo`|`video`|`voice`|`file`), mediaJson (url, thumbUrl, size, duration, name), status (`sent`|`delivered`|`read`), replyToMessageId (nullable), forwardedFromUserId + forwardedFromChatId (nullable), editedAt, deletedAt (soft), deletedFor (JSON map userId→true для mode=me), expiresAt (nullable — самоликвидация), scheduledAt (nullable — отложенная), seq (monotonic within chat для пагинации), createdAt.
- **MessageReaction**: messageId, userId, emoji (unique composite messageId+userId+emoji).
- **FcmToken**: userId, token, platform, updatedAt.
- **RefreshToken**: id, userId, tokenHash (sha256), userAgent, ip, expiresAt, revokedAt — для экрана сессий.
- **VapidKey**: id, publicKey, privateKey, createdAt (автогенерация при старте).
- **PushSubscription**: id, userId, endpoint, p256dh, auth, userAgent, createdAt, updatedAt.
- **CallRecord**: id, chatId, callerId, calleeIds (JSON), type (`audio`|`video`), status (`missed`|`declined`|`ended`|`busy`), startedAt, endedAt, durationSec.
- **AnimatedEmoji**: id, shortcode, unicodeFallback, jsonUrl, previewUrl, category, isAnimated, createdAt.

### 1.3 Auth модуль (стратегии + эндпоинты)
Стратегии: `LocalStrategy` (login+password), `JwtStrategy` (access), `TwoFactorStrategy` (валидация кода после пароля).

| Эндпоинт | Поведение |
|---|---|
| `POST /api/auth/register` | Обязательны login, email, пароль (min 8). Ответ `{ user, requiresTwoFactorSetup: false }`. Авто-создание saved-чата (см. 2.2). |
| `POST /api/auth/login` | Если `isTwoFactorEnabled` → `{ requiresTwoFactor: true, tempToken }` (JWT 5 мин, содержит userId). Иначе → `{ accessToken, refreshToken }`. |
| `POST /api/auth/2fa/setup` | `speakeasy.generateSecret({ name: 'MAXandra:<login>' })` → `{ secret, otpauthUrl }`. |
| `GET /api/auth/2fa/qr?url=...` | PNG QR (`qrcode.toBuffer`). |
| `POST /api/auth/2fa/enable { code }` | Проверить код → зашифровать secret (AES-256-GCM, ключ `TWO_FACTOR_SECRET_KEY`), сгенерировать 8 recovery-кодов (bcrypt-хеши), `isTwoFactorEnabled=true`. |
| `POST /api/auth/2fa/validate { code, tempToken }` | Валидный код → `{ accessToken, refreshToken }`. Допускается recovery-код. |
| `POST /api/auth/2fa/disable { code }` | Требует валидный текущий код. |
| `POST /api/auth/2fa/recovery { email }` | Генерирует magic-link JWT (15 мин), шлёт письмо со ссылкой `<origin>/2fa/reset?token=...`. Ответ всегда `{ message: "Если аккаунт с таким email существует, письмо отправлено" }` (не раскрывать существование аккаунта). |
| `POST /api/auth/2fa/reset { token }` | Валидация token → `isTwoFactorEnabled=false`, удалить secret и коды. |
| `POST /api/auth/refresh` | Ротация refresh: старый хеш отзываётся, выдаётся пара новых. |
| `POST /api/auth/logout` | Отзыв конкретной refresh-сессии. |
| `GET /api/auth/sessions` | Список активных сессий (userAgent, ip, createdAt, current). |
| `DELETE /api/auth/sessions/:id` | Отзыв сессии. |

Общие требования: глобальный `ValidationPipe`, exception filter (единый формат ошибок), CORS, `@nestjs/throttler` на все auth-эндпоинты (защита от брутфорса, напр. 10 запросов/мин на IP+login), bcrypt cost ≥ 10.

### 1.4 Email (`email/`)
- `@nestjs/mailer` + `nodemailer`, SMTP из env (`MAIL_HOST/PORT/USER/PASS/FROM`).
- Шаблон: письмо сброса 2FA (тема, тело со ссылкой, срок действия 15 мин).

---

## ЭТАП 2 — Бэкенд: чаты, сообщения, WebSocket, push, медиа, фоновые задачи

### 2.1 Chats API
- `GET /api/chats` — чаты пользователя с денормализованными `lastMessage*`, сортировка `lastMessageAt DESC`, без JOIN на messages; фильтр `?folder=`; исключает archived (кроме `?archived=1`).
- `POST /api/chats/private { login }` — найти существующий или создать приватный чат (идемпотентно).
- `POST /api/chats/group { title, memberLogins[], avatarUrl?, description? }`.
- `GET /api/chats/:id` — детали + участники (с учётом privacy-настроек: скрытый телефон/фото для не-контактов проверяется **на бэкенде**).
- `PATCH /api/chats/:id` — (admin/owner) title, avatarUrl, description, autoDeleteTimer.
- `POST /api/chats/:id/members`, `DELETE /api/chats/:id/members/:userId` (выйти/удалить; owner не может выйти, пока не передаст или не удалит чат).
- `POST /api/chats/:id/pin` / `DELETE /api/chats/:id/pin` — закреп сообщения в чате.
- `POST /api/chats/:id/archive` / `unarchive` — per-user архив.
- `GET /api/chats/saved` — ID saved-чата пользователя.
- `DELETE /api/chats/:id` — 403, если `type==='saved'`.
- `GET /api/chats/:id/export?format=json|txt` — полная история (метаданные + сообщения).
- Папки: `GET/POST/PATCH/DELETE /api/folders`, `POST /api/chats/:id/move { folderId }` (системные папки All/Personal/Groups/Archive неизменяемы, кроме порядка).

### 2.2 Избранное (Saved)
- При регистрации автоматически создаётся `Chat{type:'saved', createdBy:userId}` + `ChatMember(role:'owner')`. Видит только владелец. Удалить нельзя (403).

### 2.3 Messages API
- `GET /api/chats/:id/messages?limit=50&before=<seq|ts>` — пагинация истории (исключить сообщения с `deletedFor[me]`, `expiresAt < now`, `scheduledAt > now`).
- `POST /api/chats/:id/messages { text, type, mediaJson, replyToMessageId?, scheduledAt?, ttlSeconds? }` — лимит текста 4000; запрет отправляющим заблокированным получателям; при `ttlSeconds` проставляется `expiresAt`.
  - После сохранения: обновить денормализованные поля чата → разослать `chat:updated`; если получатель offline (нет активного WS-сокета) → `PushService.sendToUser(recipientId, payload)` — параллельно по всем FcmToken И PushSubscription.
- `POST /api/chats/:id/messages/{msgId}/forward { toChatIds[] }` — пересылка (сохраняется оригинальный автор, плашка «Переслано»).
- `PATCH /api/messages/:id { text }` — только свои, в течение 48 ч, `editedAt`.
- `DELETE /api/messages/:id?mode=me|all` — `me` (по умолчанию): soft-delete только для текущего; `all`: только отправитель, ≤48 ч, удаляется у всех.
- `PATCH /api/messages/:id/status` — delivered/read (batch: `ids[]`).
- `POST /api/chats/:id/read { lastReadMessageId }` — read receipts.
- `PUT /api/messages/:id/reaction { emoji }` / `DELETE` — реакции (toggle).
- `GET /api/chats/:id/messages/search?q=` — SQLite **FTS5** (`messages_fts`, синхронизация триггерами или в сервисе).
- `POST /api/messages/:id/schedule` / `GET /api/messages/scheduled` / `DELETE /api/messages/scheduled/:id` — планировщик.

### 2.4 WebSocket Gateway (socket.io, путь `/ws`, namespace по умолчанию, JWT-auth handshake)
События (сервер→клиент — **полные объекты**, чтобы клиент делал upsert без ре-фетча):
- `message:new` → `{ chatId, message }` + сервер автоматически шлёт `chat:updated`.
- `message:updated` → `{ chatId, message }` (edit, reaction summary, pin state).
- `message:deleted` → `{ chatId, messageId, deletedBy, mode }`; `mode=all` — всем участникам + `chat:updated`; `mode=me` — только самому пользователю.
- `chat:updated` → `{ chat }` (с актуальными `lastMessage*`).
- `typing:start` → `{ chatId, userId, nickname }`; `typing:stop` → `{ chatId, userId }`.
- `presence:update` → `{ userId, online, lastSeenAt }` (heartbeat 30 с; комнаты: `user:<id>`, `chat:<id>`).
- Реакции: `message:reaction` → `{ chatId, messageId, userId, emoji, count }`.
- Закреп: `chat:pin` → `{ chatId, messageId|null }`.
- Звонки (сигнализация): `call:incoming` (offer), `call:accept` (answer), `call:ice` (candidate), `call:end`, `call:reject`, `call:busy`, `call:noanswer`; групповые: `call:group:*` (join/leave/track events).
- Join/leave комнат при открытии/закрытии чата.

### 2.5 Push
**FCM (Android):** `POST /api/push/token { token, platform }`, `DELETE /api/push/token`. `FIREBASE_SERVICE_ACCOUNT` из env (JSON-строка). Offline-получателю — data-message с `{ chatId, ... }`.

**Web Push (браузер):**
- VAPID: при старте проверить таблицу `vapid_keys`; пусто → `web-push.generateVAPIDKeys()` → сохранить в SQLite. Ключи постоянные (выживают перезапуск благодаря `/data`), перегенерация только вручную через админ-эндпоинт.
- `GET /api/push/vapid-public-key`; `POST /api/push/subscribe { endpoint, p256dh, auth }`; `DELETE /api/push/subscribe { endpoint }`; `POST /api/push/send` — **внутренний**, вызывается только `MessagesService`, фронтендом напрямую НЕ используется.
- Отправка: `webpush.sendNotification(subscription, payload, { vapidDetails: { subject, publicKey, privateKey } })`; при 404/410 — удалять подписку из БД.

### 2.6 Media
- `POST /api/media/upload` (multipart, лимит размера ~50 МБ) → файлы в `/data/media/<yyyy-mm>/<uuid>.<ext>`; отдача через `GET /media/...` (nginx alias или static). Миниатюры изображений — `sharp`. Голосовые — webm/opus с длительностью.
- Разрешённые типы: изображения, видео, аудио, произвольные файлы.

### 2.7 Фоновые задачи (`@nestjs/schedule`)
- Каждые 5–10 с: выборка `Message` c `expiresAt <= now` → soft-delete для всех + `message:deleted (mode=all)` + `chat:updated`.
- Каждые 10 с: `scheduledAt <= now` → фактическая отправка (как обычное сообщение + push если offline).
- Каждый час: авто-удаление по `autoDeleteTimer` чата.
- Каждую минуту: cleanup истёкших refresh-токенов и push-подписок.

### 2.8 Users / Contacts / Block
- `GET /api/users/me`, `PATCH /api/users/me` (nickname, birthDate, status, avatarUrl, phone, privacy*).
- `PATCH /api/users/me/password { currentPassword, newPassword }`.
- `GET /api/users/search?q=` — по login/никнейму (без выдачи чувствительных данных; учитывать privacy).
- `POST /api/contacts { login }`, `GET /api/contacts`, `DELETE /api/contacts/:id`.
- `POST /api/users/:id/block`, `DELETE /api/users/:id/unblock`, `GET /api/blocks` — блок: запрет писать/звонить/видеть статус.

### 2.9 Emoji API
- `GET /api/emoji` — список паков; `GET /api/emoji/:shortcode`; админ-загрузка паков (Lottie JSON в `/data/emoji/`, метаданные в `animated_emoji`). Каталог `/data/emoji/` создавать при старте.

---

## ЭТАП 3 — Фронтенд: дизайн-система и layout

> **Напоминание: Правила №0.** Если в репозитории есть Figma-дизайн — все визуальные значения (цвета, blur, радиусы, типографика, иконки, фоны) берутся ОТТУДА. Ниже — fallback-спецификация Liquid Glass, применяемая только при отсутствии Figma-макетов.

### 3.1 Liquid Glass тема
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

Динамическая жидкость (ползунок настроек 0–100%):
- Контейнер приложения: `style={{ '--glass-fluidity': fluidity }}` (0..1 из `useThemeStore`).
- Формула:
```css
.mac-glass-panel {
  --blur-val: calc(var(--glass-fluidity) * 24px);
  --opacity-val: calc(var(--glass-fluidity) * 0.15);
  --border-val: calc(var(--glass-fluidity) * 0.1);
  backdrop-filter: blur(var(--blur-val));
  background: rgba(255,255,255, var(--opacity-val));
  border: 1px solid rgba(255,255,255, var(--border-val));
  box-shadow: 0 8px 32px 0 rgba(0,0,0, calc(var(--glass-fluidity) * 0.08));
}
```
- Обязателен контрастный динамичный фон (градиенты/цветные пятна `framer-motion`), иначе стекло не читается.
- `will-change: backdrop-filter` на стеклянных слоях; при изменении ползунка интерфейс не должен лагать.
- Текст на стекле — с обеспечением контраста (подложка/blend).
- Slider: контролируемый `<input type="range" min="0" max="1" step="0.01">`, стилизация в духе macOS (тонкий трек, круглый thumb).

### 3.2 Темы
`themes.ts`: dark / light / violet / mint / amber / system + кастомный акцентный цвет и цвет фона (color picker в настройках). Хранение в `useThemeStore` (persist). Тема применяется через CSS-переменные на `:root`/корне app.

### 3.3 Компоненты базы
`AppShell` (layout + навигация), `ProtectedRoute`, `GlassPanel`, `GlassButton`, `GlassInput`, `GlassAvatar`, `Modal`, `ContextMenu` (long-press на мобильных / правый клик на десктопе), `Toast`.

### 3.4 Роутинг (React Router v6) — порядок объявления ВАЖЕН
```
/login
/register
/2fa/verify
/2fa/setup
/2fa/recovery
/2fa/reset          ← GET ?token=..., POST сброс
/chats              ← список чатов (точное совпадение первым)
/chats/saved        ← редирект на ID saved-чата
/chats/new
/chats/dm/:login    ← создать/открыть ЛС по логину
/chats/:id          ← общий fallback (UUID) — объявлять ПОСЛЕДНИМ из /chats/*
/contacts
/calls
/sessions
/help
/settings
/profile
```
Защищены все, кроме `/login`, `/register`, `/2fa/verify`, `/2fa/reset`. `/2fa/setup` и `/2fa/recovery` — по контексту (setup требует temp/зарегистрированного состояния).

### 3.5 Capacitor
`npx cap init MAXandra com.maxandra.app`, `npx cap add android`; плагины: push-notifications, preferences. Иконка/splash — из Figma-ассетов (при наличии) или `logo.png`.

### 3.6 Service Worker (`public/sw.js`)
- `push` → `self.registration.showNotification(title, { body, data: { chatId }, icon })`.
- `notificationclick` → focus/open окно `/chats/<chatId>`.
- Регистрация в `main.tsx`: `navigator.serviceWorker.register('/sw.js')`.
- Nginx обязан отдавать `/sw.js` с MIME `application/javascript` и `Cache-Control: no-cache` (см. Этап 8).

---

## ЭТАП 4 — Фронтенд: авторизация, 2FA, API-клиент

### 4.1 Сторы (Zustand, persist)
- `useAuthStore`: user, accessToken, refreshToken, tempToken, isAuthenticated, isTwoFactorEnabled.
- `useChatStore`: chats, activeChatId, messagesByChat, typingUsers, onlineUsers, folders.
- `useThemeStore`: theme, fluidity, customAccent.
- `useSettingsStore`: notifications sound, mediaAutoload (always/wifi/never), saveToGallery, language (ru/en), fontSize (small/medium/large), chatWallpaper, dnd, appLock (pin).
- `useCallsStore`: callState (idle/outgoing/inactive/incoming), peers, history.

### 4.2 API-клиент (`lib/api.ts`)
- axios, baseURL = `import.meta.env.VITE_API_URL` (в dev — пустой, прокси Vite на `/api`).
- Request interceptor: `Authorization: Bearer <accessToken>`.
- Response interceptor: 401 → попытка `POST /api/auth/refresh` (с очередью single-flight) → повтор запроса; при неудаче — logout → `/login`.

### 4.3 Экраны (полные требования)
- **RegisterPage**: login (3–20, `[a-zA-Z0-9_]`), email, password ≥8, подтверждение; валидация Zod; после успеха — экран-предложение `TwoFactorSetupOffer`: «Включить 2FA» → `/2fa/setup`, «Пропустить» → авто-login → `/chats`.
- **TwoFactorSetupPage**: `POST 2fa/setup` → показать QR (`GET 2fa/qr?url=`) + секрет для ручного ввода + инструкция; поле 6-значного кода → `POST 2fa/enable`; успех → показ recovery-кодов (один раз, кнопка копирования) → вход → `/chats`.
- **LoginPage**: login+пароль; `requiresTwoFactor` → сохранить tempToken → `/2fa/verify`; иначе токены → `/chats`.
- **TwoFactorVerifyPage**: 6-значный код (или recovery-код) + `tempToken`; истечение tempToken → редирект `/login` с сообщением; ссылка «Потерял телефон?» → `/2fa/recovery`.
- **TwoFactorRecoveryPage**: email → `POST 2fa/recovery`; всегда нейтральное сообщение «Проверьте почту»; редирект `/login`.
- **TwoFactorResetPage**: читает `?token=` → `POST 2fa/reset` → сообщение «2FA отключена» → `/login`.
- **Logout**: `POST /api/auth/logout` → очистить сторы → `DELETE /api/push/subscribe` → `/login`.
- Хранение токенов: Web — `localStorage`; натив — `@capacitor/preferences` (обёртка `lib/tokenStorage.ts` с платформенной веткой).

---

## ЭТАП 5 — Фронтенд: чаты и сообщения

### 5.1 Навигация (AppShell)
4 кнопки: Чаты `/chats`, Контакты `/contacts`, Настройки `/settings`, Профиль `/profile` (аватар юзера). Активная подсвечена. Мобильные — bottom bar; десктоп — sidebar (двухколоночный layout: список чатов + область чата).

### 5.2 ChatsPage
- `GET /api/chats` сразу все; сортировка по `lastMessageAt DESC`; показ: аватар, имя/ник, превью `lastMessageText`, время, счётчик непрочитанных, галочки последнего сообщения.
- FoldersBar: системные (Все, Личные, Группы, Избранное, Архив) + пользовательские (цвет, переименование, удаление, drag-order). Долгое нажатие / контекстное меню папки → редактирование (UI обязательно — его отсутствие было известным дефектом).
- Архив: секция/вкладка; новые сообщения в архиве не поднимают чат (настройка).
- Кнопка «Новый чат» → `/chats/new`.

### 5.3 NewChatPage
Поиск `GET /api/users/search?q=`; тап → `POST /api/chats/private { login }` → редирект `/chats/<id>`; нет результата — «Пользователь не найден».

### 5.4 ChatPage (`/chats/:id`)
- История: `GET messages?limit=50&before=` + infinite scroll вверх; автоскролл вниз при своём сообщении и если пользователь у низа.
- Композер: текст (лимит 4000, счётчик), attachment-меню (фото/видео/файл/голосовое — запись через MediaRecorder → upload → send type=voice с duration), эмодзи-пикер (сетка по категориям, поиск, анимированное превью Lottie, вставка `:shortcode:` или unicode).
- Рендер текста: `EmojiText` парсит `:shortcode:` → `EmojiBubble` (lottie-react, loop; Intersection Observer — пауза оффскрин; лимит одновременных анимаций 30; фолбэк unicode).
- Пузырь сообщения: автор, текст/медиа, время, статусы ✓ sent / ✓✓ delivered (серые) / ✓✓ read (синие); для группы — имя отправителя и аватар.
- Контекстное меню сообщения: Ответить (ReplyPreview в композере), Цитировать, Переслать (модал выбора чатов), Реакции (быстрые 👍❤️😂🔥 + полный пикер), Закрепить (admin/своё), Копировать, Удалить для меня / для всех (своё ≤48ч), Самоликвидация (5с/1м/1ч/24ч — иконка ⏳ + обратный отсчёт в UI), Редактировать (≤48ч).
- Шапка чата: аватар, имя, онлайн/last seen (с учётом privacy), типинг «печатает…», pinned-сообщение (баннер, тап → скролл к нему), кнопки аудио/видеозвонка (CallButton), поиск по сообщениям (FTS endpoint, подсветка), меню (Инфо/Настройки чата: wallpaper, auto-delete, members, edit group, export).
- Saved-чат: иконка закладки на каждом сообщении → «Сохранить в Избранное» (копия в saved-чат).
- WebSocket: обработчики `message:new/updated/deleted`, `chat:updated`, `typing:*`, `presence:update`, `message:reaction`, `chat:pin` — upsert полных объектов в стор; optimistic send (pending-статус → заменить по `message:new` своего клиента).

### 5.5 Прочее
- `/chats/dm/:login` — открыть/создать ЛС, редирект на реальный id.
- `/chats/saved` — `GET /api/chats/saved` → редирект.
- Отложенные сообщения: список «Запланированные» (модал/секция), отмена.

---

## ЭТАП 6 — Фронтенд: контакты, профиль, настройки, сессии, помощь

### 6.1 ContactsPage
Поиск + добавление `POST /api/contacts`; список контактов (аватар, ник, статус, онлайн-точка); удаление; тап → `/chats/dm/:login`; карточка контакта: «Заблокировать», «Добавить в избранные сообщения».

### 6.2 ProfilePage
`GET /api/users/me`; просмотр и редактирование: avatar (`POST /api/media/upload` → `PATCH /api/users/me`), nickname (2–50), birthDate (ISO, не в будущем), status (≤100). login — неизменяемый (отображать с замком). Смена пароля (текущий + новый, min 8).

### 6.3 SettingsPage (все секции обязательны)
- Профиль → `/profile`.
- Безопасность: 2FA вкл/выкл (выкл — запрос кода), смена пароля, **Сессии → `/sessions`** (список активных: устройство/IP/дата, «текущая», отзыв любой; страница обязательна — её отсутствие был известным дефектом), отзыв всех.
- Приватность: last seen / фото / телефон / кто может писать / кто может добавлять в группы (everybody/contacts/nobody).
- Блокировка пользователей (список, разблокировка).
- Уведомления: permission-запрос, звук вкл/выбор мелодии, preview.
- Оформление: тема (6 вариантов + system), кастомный акцент/фон, **ползунок жидкости 0–100%**, размер шрифта (small/medium/large), язык ru/en, фон чата (обои: предустановленные + загрузка).
- Данные и медиа: автозагрузка (always/wifi/never), сохранение в галерею, экспорт чата.
- Звонки: режим «Не беспокоить» (переключатель + расписание ночь/работа).
- Приложение: пин-код/биометрия (LockScreen-модалка при старте; биометрия — Capacitor при нативной сборке), Помощь/обратная связь → `/help` (FAQ + форма письма на support — страница обязательна).

### 6.4 CallsPage (`/calls`) — история звонков
Список `CallRecord`: входящие/исходящие/пропущенные/завершённые, тип аудио/видео, дата, длительность; тап → перезвон.

---

## ЭТАП 7 — Фронтенд: звонки (WebRTC) — корректная реализация

### 7.1 `useCall.ts` + сигнализация через общий WebSocket
- Инициатор: `getUserMedia({audio, video?})` → **добавить локальные треки в RTCPeerConnection ДО `createOffer`** → `call:incoming` с offer.
- Принимающий: показывать `IncomingCallModal` глобально (портал в AppShell при `call.state==='incoming'`, независимо от текущего экрана); при принятии: `setRemote(offer)`, `getUserMedia`, **добавить локальные треки перед `createAnswer`** (известный дефект прошлых версий — без этого удалённая сторона не видит принимающего), отправить answer.
- ICE: взаимная trickle-пересылка `call:ice`.
- Таймеры: `noAnswer` 30 с — **обязательно очищать при переходе в `active`, reject, end** (известная утечка таймера).
- `ActiveCall`: микрофон вкл/выкл, камера вкл/выкл, перевести в аудио, завершить; таймер длительности; `srcObject` типизировать через `HTMLVideoElement.srcObject = stream as MediaStream | null` (без `as any`).
- Завершение: `call:end` → обе стороны рвут PC, пишут `CallRecord` (`POST /api/calls/record`), у недоступной/отклонившей — `missed`/`declined` + push-уведомление о пропущенном.
- Busy: если занят — авто-ответ `call:busy`.
- Групповые звонки: mesh (до 8 участников), события `call:group:join/leave/track`, индикатор активного динамика (WebAudio volume estimation).
- DND: если включён — входящие авто-отклоняются (`call:busy`), запись `missed`.
- STUN: `{ urls: 'stun:stun.l.google.com:19302' }` (публичный, бесплатно). TURN — опционально через env.

---

## ЭТАП 8 — Инфраструктура: Docker, nginx, supervisord, Amvera

### Dockerfile (multi-stage)
```dockerfile
FROM node:20-alpine AS builder
WORKDIR /app
COPY package*.json ./
COPY backend/package*.json backend/
COPY frontend/package*.json frontend/
RUN npm ci
COPY . .
RUN cd frontend && npm run build
RUN cd backend && npm run build

FROM nginx:alpine
RUN apk add --no-cache nodejs npm supervisor
COPY --from=builder /app/backend/dist /app/backend/dist
COPY --from=builder /app/backend/package*.json /app/backend/
COPY --from=builder /app/frontend/dist /usr/share/nginx/html
COPY nginx/default.conf /etc/nginx/conf.d/default.conf
COPY supervisord.conf /etc/supervisord.conf
WORKDIR /app/backend
RUN npm ci --omit=dev
EXPOSE 80
CMD ["/usr/bin/supervisord", "-c", "/etc/supervisord.conf"]
```

### supervisord.conf
`[supervisord] nodaemon=true`; `[program:nginx] command=nginx -g "daemon off;"`; `[program:backend] command=node dist/main, directory=/app/backend, autorestart=true`; проброс env через `%(ENV_...)s`: DATABASE_PATH=/data/maxandra.sqlite, JWT_SECRET, FIREBASE_SERVICE_ACCOUNT, TWO_FACTOR_SECRET_KEY, MAIL_*; логи в stdout/stderr без ротации файлов.

### nginx/default.conf
- `root /usr/share/nginx/html; try_files $uri $uri/ /index.html;`
- `location = /sw.js` → `Content-Type: application/javascript`, `Cache-Control: no-cache` (без SPA-fallback).
- `location /api/` → proxy `http://localhost:3000/api/` + заголовки Host/X-Real-IP/X-Forwarded-For.
- `location /ws/` → proxy :3000 + `proxy_http_version 1.1`, Upgrade/Connection headers (WebSocket!).
- `location /media/` → alias `/data/media/` (или прокси на бэкенд), `client_max_body_size 60m` для upload.

### amvera.yaml
```yaml
meta: { environment: docker }
build: { dockerfile: Dockerfile }
run: { containerPort: 80, persistenceMount: /data }
```

### Переменные окружения (Amvera Variables)
| Имя | Назначение | Обязательно |
|---|---|---|
| `JWT_SECRET` | подпись access/refresh/temp (≥32 симв.) | да |
| `TWO_FACTOR_SECRET_KEY` | AES-256-GCM для 2FA secret (≥32 симв.) | да |
| `FIREBASE_SERVICE_ACCOUNT` | JSON FCM-сертификата одной строкой | да |
| `MAIL_HOST/PORT/USER/PASS/FROM` | SMTP для recovery-писем | да |
| `DATABASE_PATH` | `/data/maxandra.sqlite` | нет (дефолт) |
| `PUBLIC_ORIGIN` | базовый URL для magic-link | да |

---

## ЭТАП 9 — Сборка APK, деплой, финальное тестирование

1. `cd frontend && npm run build && npx cap sync android && cd android && ./gradlew assembleDebug`.
2. Amvera: залить репозиторий, задать переменные, `git push` → автосборка образа.
3. Smoke-тесты (обязательный чеклист): регистрация 2-x пользователей, обмен сообщениями в двух вкладках, статусы прочтения, типинг, offline-push (закрыть вкладку → написать → пришло браузерное уведомление → клик открывает чат), загрузка фото/голосового, звонок 1:1 (две вкладки: видно и слышно обе стороны), 2FA full-cycle, восстановление по email, создание группы + закреп + выход, папки, экспорт, FTS-поиск, реакция, реплай, forward, самоликвидация (5с), отложенное сообщение (+1 мин), перезапуск контейнера → данные целы, VAPID-ключи целы.

---

## Порядок работ (итого)

0. Проверка наличия Figma-дизайна → инвентаризация ассетов и макетов (Правило №0).
1. Этап 0 — инициализация.
2. Этап 1 — БД + Auth + 2FA + Email.
3. Этап 2 — Chats/Messages/WS/Push/Media/Folders/Emoji/Calls-backend.
4. Этап 3 — дизайн-система (по Figma!) + layout + роутинг.
5. Этап 4 — фронт Auth/2FA/API-клиент.
6. Этап 5 — чаты и сообщения (весь UX).
7. Этап 6 — контакты/профиль/настройки/сессии/помощь/звонки-история.
8. Этап 7 — WebRTC звонки.
9. Этап 8 — Docker/nginx/supervisord/Amvera.
10. Этап 9 — APK + smoke-тесты + деплой.

**Главное правило:** при наличии подпапки с готовым дизайном из Figma в репозитории — ИИ-агент обязан использовать **только** этот дизайн для фронтенда; любые визуальные примеры данного плана в этом случае считаются структурными шаблонами, уступающими Figma-макетам.
