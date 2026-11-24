# AGENTS.md — инструкция для ИИ-агентов (MAXandra)

## Push-уведомления на iOS (FCM) — порядок подключения

Критично: на iOS плагин `@capacitor/push-notifications` возвращает **APNs-токен**, а не FCM-токен. Firebase/FirebaseMessaging нужно инициализировать **вручную** в нативном коде, иначе на устройство не придут пуши о сообщениях и звонках.

### Что уже сделано в коде

- `ios/App/App/AppDelegate.swift` — `FirebaseApp.configure()`, при получении `deviceToken` (APNs) задаётся `Messaging.messaging().apnsToken = deviceToken`, функция `fetchAndShareFcmToken(retryIfNeeded:)` с одним ретраем через 2 с, `shareFcmToken` шлёт токен в Capacitor через `NotificationCenter` (`capacitorDidRegisterForRemoteNotifications`) в `src/lib/push.ts` с `platform: "ios"`, повторная отправка токена в `applicationDidBecomeActive`.
- `ios/App/App/App.entitlements` — `aps-environment = development`.
- `ios/App/App/Info.plist` — `UIBackgroundModes = [remote-notification]`.
- `ios/App/App/GoogleService-Info.plist` — скопирован в `ios/App/App/`.
- `server/index.js` — `push/register` принимает `platform: "ios"` + `token`, хранит в `push_subscriptions`; `notifyNewMessage` шлёт FCM-пуш на мобильные подписки; `/api/call-notify` защищён (Bearer-токен, не себе, лимит 30/мин).

### Что НЕ сделано — требуется ручной шаг в Xcode (нельзя автоматизировать без Xcode)

**Добавить FirebaseMessaging в Xcode-проект:**

1. Открыть `ios/App/App.xcodeproj` в Xcode.
2. Добавить Swift Package Manager пакет: `File → Add Packages` → URL `https://github.com/firebase/firebase-ios-sdk`, выбрать продукт **`FirebaseMessaging`** (не весь Firebase, только Messaging).
3. Убедиться, что `GoogleService-Info.plist` входит в цель `App` (Target Membership).
4. Собрать (Cmd+B) — проверить, что `AppDelegate.swift` компилируется с импортами `Firebase` и `FirebaseMessaging`.
5. На реальном устройстве (не симулятор! APNs не работает на симуляторе) проверить:
   - приложение запрашивает разрешение на уведомления;
   - в консоли Xcode появляется FCM-токен (лог `shareFcmToken`);
   - токен пришёл на сервер (`/api/push/debug` показывает `platform=ios`, `has_token=YES`);
   - пуш о сообщении/звонке приходит на устройство в фоне и при закрытом приложении.

### Проверка через контейнер (Docker Desktop)

Сервер собирается и запускается через `docker compose up --build -d`. Порт 8080. Проверка:

```bash
curl http://localhost:8080/api/health   # {"ok":true,...}
node scripts/notif-blackbox-test.mjs     # 29/29 — пуши (web + iOS, мьют, превью)
node scripts/call-blackbox-test.mjs      # 15/15 — звонки (offer/answer/ICE/end/reject)
node scripts/realtime-blackbox-test.mjs  # 20/20 — presence, hideLastSeen, групповые галочки
```

Все три скрипта в `scripts/` — black-box тесты на запущенном сервере.

### Файлы, связанные с пушами

- `src/lib/push.ts` — приём пушей (Capacitor + web), локальные уведомления, звук `/public/notification-sound.wav`
- `src/lib/callNotifications.ts` — нативные уведомления о звонках (id 32-бит, канал Android, отмена через `cancelCallNotification`)
- `src/lib/calls.ts` — `startCall` шлёт `/api/call-notify` страховкой для фона; `cleanup`/`acceptCall`/`rejectCall`/`endCall` отменяют уведомление о звонке
- `server/index.js` — `notifyNewMessage` (строки ~1373), `/api/push/register` (1518), `/api/call-notify` (1863), защита call-notify
- `ios/App/App/AppDelegate.swift` — iOS FCM/APNs (ручной шаг Xcode выше)

---

## 📦 СТЕК ТЕХНОЛОГИЙ

| Уровень | Технологии |
|---------|------------|
| **Frontend** | React 18, TypeScript, Vite 6, Framer Motion, CSS Variables (темизация) |
| **State** | Zustand-подобный кастомный стор (`src/state/store.tsx`) + React Context |
| **Database (клиент)** | sql.js (SQLite в WASM) — локальный кэш, офлайн-первый |
| **Real-time** | WebSocket (ws) + `/api/sync` (операционный трансформ) |
| **Backend** | Node.js 22, Express, better-sqlite3 (серверная БД) |
| **Auth** | JWT (access token), bcrypt + salt, TOTP 2FA (RFC 6238), rate-limit |
| **Push** | Web Push (VAPID) + FCM (iOS/Android) |
| **Calls** | WebRTC (P2P), сигнализация через WS, публичные TURN/STUN |
| **Mobile** | Capacitor 6 (iOS/Android), @capacitor/push-notifications, local-notifications |
| **Build/Deploy** | Docker Compose, Vite production build, nginx (в контейнере) |
| **Tests** | Vitest (unit), Playwright (E2E), кастомные black-box скрипты |

---

## ✅ ЧТО РЕАЛИЗОВАНО (ПОЛНЫЙ СПИСОК ФИЧ)

### 💬 Мессенджинг
- **Личные чаты** — создание по username, текст, эмодзи, ответы, пересылка
- **Групповые чаты** — до 100 участников, добавление/удаление, админы группы
- **Каналы** — публичные, подписка, посты, реакции
- **Избранное (Saved Messages)** — личный чат с собой
- **Медиа**: фото (сжатие до 1920px), документы (любые MIME), голосовые (WAV/OPUS), видео (MP4, H.264), кружочки
- **Реакции** — эмодзи на сообщениях, счетчики, своя реакция подсвечивается
- **Редактирование/удаление** — свои сообщения, метка «изменено»
- **Ответы** — свайп влево (touch) / контекстное меню
- **Пин сообщений** — закрепление в чате
- **Опросы** — создание, голосование, результаты в реальном времени

### 🔔 Уведомления
- **Web Push (VAPID)** — подписка, отправка, мьют чата, превью текста (on/off)
- **FCM iOS/Android** — регистрация токена, отправка, кастомный звук
- **Локальные уведомления** — Android канал `messages` (importance=5, звук), iOS звук
- **Звонки** — нативные уведомления (Android: full-screen intent, iOS: CallKit-ready)
- **Rate-limit** — 30/мин на `/api/call-notify`, 100/15min на auth

### 📞 Звонки (WebRTC)
- **Видео/Аудио** — P2P через публичные TURN/STUN (Metered Open Relay + Cloudflare/sipnet/Google STUN)
- **Сигнализация** — offer/answer/ICE через WS (`call.offer`, `call.answer`, `call.ice`, `call.end`)
- **Офлайн-пуш** — `/api/call-notify` страховка, если собеседник в фоне
- **UI** — PiP локального видео, переключение камеры, микрофон, видео, завершение

### 👥 Presence & Realtime
- **Онлайн/офлайн** — только для собеседников по ЛС + друзья (группы/каналы не видят)
- **hideLastSeen** — скрывает «в сети» и время ухода у других
- **Typing indicator** — «печатает…» в ЛС
- **Read receipts** — одна/две галочки, время прочтения
- **Синхронизация** — `/api/sync` (операции: msg.upsert, msg.update, react.set, read.set, presence, typing)

### 🔐 Безопасность и Auth
- **Регистрация/Вход** — username + пароль (bcrypt 12 rounds), email для восстановления
- **2FA (TOTP)** — QR-код, включение/отключение, верификация при входе (±30с окно)
- **JWT** — access token в памяти, refresh через повторный логин
- **Rate-limit** — auth 100/15min, general 200/min, call-notify 30/min
- **Helmet + CORS** — CSP, HSTS, X-Frame-Options, origin whitelist
- **SQL-инъекции** — параметризованные запросы (better-sqlite3 / sql.js)
- **XSS** — `escapeHtml` + `renderLinked` для ссылок, CSP
- **File access control** — проверка принадлежности чата перед отдачей файла

### 🛡 Админ-панель (`/admin`)
- **Дашборд** — метрики, графики
- **Пользователи** — список, поиск, бан/разбан, удаление, смена роли
- **Чаты** — все диалоги/группы/каналы, поиск, удаление
- **Каналы / Группы** — отдельные табы
- **Сообщения** — поиск по тексту, удаление контента
- **Модерация** — жалобы (репорты), действия
- **Поддержка** — тикеты от пользователей, ответы
- **Безопасность** — логи инцидентов, аномалии
- **Аудит** — действия админов
- **Настройки** — пороги авто-банов, лимиты

### 🎨 UI/UX
- **Темизация** — 6 тем (Light, Dark, Midnight, Glass, OLED, Sepia), CSS Variables
- **Анимации** — Framer Motion (enter/exit/layout), оптимизированы под 60fps
- **Адаптив** — Mobile-first, боковое меню (lg+), bottom sheet на мобильных
- **Доступность** — ARIA labels, роли, фокус-менеджмент, контраст WCAG AA
- **Жесты** — свайп для ответа, pull-to-refresh, долгое нажатие = контекстное меню

### 📱 Mobile (Capacitor)
- **iOS** — Xcode проект, APNs/FCM, AppDelegate, Entitlements, Info.plist
- **Android** — Manifest, permissions (POST_NOTIFICATIONS, CAMERA, RECORD_AUDIO), raw sound
- **Звук** — `notification-sound.mp3` (web/Android/iOS), фолбэк на wav

---

## ⚠️ ЧТО ОСТАЛОСЬ / ИЗВЕСТНЫЕ ПРОБЛЕМЫ

| Проблема | Приоритет | Детали |
|----------|-----------|--------|
| **Админ-панель: 6/7 вкладок не рендерятся** | 🔴 Высоко | Доступна только «Чаты». «Пользователи», «Сообщения», «Модерация», «Настройки», «Безопасность», «Поддержка», «Дашборд» — требуется настройка env `ADMIN_USERNAME`/`ADMIN_PASSWORD` для создания админа + проверка API ответов. |
| **Firebase Admin SDK: `invalid_grant: Invalid JWT Signature`** | 🟡 Средне | Нужен новый Service Account Key + NTP на сервере. Ключ в секретах, не в репо. |
| **SMTP (Email верификация/сброс пароля)** | 🟡 Средне | В Docker таймаут к `smtp.gmail.com:465` — работает только с SendGrid/Mailgun/Яндекс 360. |
| **iOS FCM** | 🟡 Средне | Требует Xcode: `File → Add Packages → FirebaseMessaging` → Build на **реальном устройстве**. |
| **Bundle size** | ✅ Исправлено | `main.js` 459 KB gzip 115 KB (было 777/221 KB) — настроен `manualChunks` в `vite.config.js`: vendor-react, vendor-router, vendor-motion, vendor-dnd, vendor-sql, vendor-charts, vendor-capacitor, vendor-utils, vendor-webpush, vendor-ffmpeg, vendor-supabase, vendor-firebase. |

---

## ✅ ИСПРАВЛЕННЫЕ ПРОБЛЕМЫ

| Проблема | Статус | Детали исправления |
|----------|--------|-------------------|
| **CallUI модал: кнопка «Завершить» не имеет `title="Завершить"`** | ✅ Исправлено | Добавлены `title="Завершить звонок"` и `aria-label="Завершить звонок"` к красной кнопке завершения звонка; кнопка в состоянии `isEnded` теперь имеет `title="Завершить"` и `aria-label="Закрыть модал"` с текстом «Завершить» (`src/components/CallUI.tsx:221-242`). |
| **Реакции/Редактирование: UI только в контекстном меню** | ✅ Исправлено | Добавлена поддержка hover для эмодзи-пикера реакций: при наведении на сообщение появляется пикер реакций (с задержкой 150мс на уход мыши, чтобы не мерцал при переходе на пикер) — `src/components/ChatView.tsx:36-37, 683-685, 703`. |
| **Bundle size** | ✅ Исправлено | `main.js` 459 KB gzip 115 KB (было 777/221 KB) — настроен `manualChunks` в `vite.config.js`: vendor-react, vendor-router, vendor-motion, vendor-dnd, vendor-sql, vendor-charts, vendor-capacitor, vendor-utils, vendor-webpush, vendor-ffmpeg, vendor-supabase, vendor-firebase. |

---

## 🏗 АРХИТЕКТУРА (КЛЮЧЕВЫЕ ФАЙЛЫ)

```
src/
├── App.tsx                    # Корень, провайдеры, роутинг
├── components/
│   ├── AuthScreen.tsx         # Онбординг, логин, регистрация, 2FA, поддержка
│   ├── ChatView.tsx           # Основной экран чата, медиа, вызовы, реакции
│   ├── ChatsList.tsx          # Список чатов, поиск, создание ЛС/группы/канала
│   ├── SettingsScreen.tsx     # Темы, уведомления, приватность, поддержка, 2FA
│   ├── CallUI.tsx             # Полноэкранный модал звонка (PiP, контролы)
│   ├── ProfileScreen.tsx      # Профиль пользователя, аватар, статус
│   ├── admin/                 # Админ-панель (App, Dashboard, Users, Chats, ...)
│   └── ui/                    # Примитивы: GlassButton, Avatar, ModalShell, Icons...
├── lib/
│   ├── db.ts                  # sql.js wrapper: CRUD, applyOpLocal, синхронизация
│   ├── net.ts                 # API клиент, WS, sync, push, calls, support
│   ├── push.ts                # Capacitor + Web Push, локальные уведомления, каналы
│   ├── calls.ts               # WebRTC: ICE, signaling, media streams
│   ├── realtime.ts            # Presence, typing, read, WS обработка
│   ├── router.ts              # History API роутер (chats, chat/:id, admin/*, ...)
│   ├── adminNav.ts            # Навигация админки (routes ↔ sections)
│   ├── utils.ts               # escapeHtml, renderLinked, playNotificationSound, ...
│   └── video.ts               # Запись/обработка видео-сообщений (WebCodecs)
├── state/
│   └── store.tsx              # Zustand-like стор + React Context (user, settings, chats...)
└── test/                      # Vitest юнит-тесты (65 тестов)

server/
├── index.js                   # Express + WS сервер, auth, sync, push, calls, admin API
├── realtime-audience.cjs      # Расчёт аудитории для broadcast (presence, msg.update)
├── service-account-key.json   # Firebase Admin SDK (НЕ КОММИТИТЬ В ПРОД!)
└── scripts/                   # Black-box тесты (notif, call, realtime)

ios/App/App/                   # Xcode проект (AppDelegate, GoogleService-Info.plist)
android/app/                   # Android проект (Manifest, raw sound, MainActivity)
docker-compose.yml             # Сборка контейнера (Node + nginx)
```

---

## 🔄 ОБЯЗАТЕЛЬНОЕ ПРАВИЛО: ОБНОВЛЕНИЕ AGENTS.md

**При ЛЮБЫХ изменениях в стеке, архитектуре, функциях или исправлении багов — ОБЯЗАТЕЛЬНО обновлять этот файл.**

Что обновлять:
- ✅ Добавлена новая фича → добавить в «Что реализовано»
- ✅ Удалена/депрецирована фича → убрать/пометить
- ✅ Исправлен баг → убрать из «Известные проблемы» или добавить workaround
- ✅ Изменен стек (новая либа, версия) → обновить таблицу стека
- ✅ Добавлен/изменен ключевой файл → обновить раздел «Архитектура»
- ✅ Новый ручной шаг (Xcode, Docker, конфиг) → добавить инструкцию

**Зачем:** ИИ-агенты читают только AGENTS.md и сразу понимают проект без изучения сотен файлов. Экономит токены и время.

---

## Поддержка (чат с администратором)

Добавлена кнопка «Написать в поддержку» в двух местах:
1. **Приветственный экран (шаг 0 онбординга)** — глобальная кнопка, видна до входа. При клике: если пользователь не залогинен — редирект на экран входа с флагом `pendingSupportChat`, после входа создаётся чат с админом; если залогинен — сразу создаётся чат.
2. **Раздел «Настройки» → «Безопасность» → «Поддержка»** — доступна авторизованным пользователям. При клике сразу создаёт/открывает диалог с администратором.

Реализация:
- `src/components/AuthScreen.tsx` — кнопка на шаге 0 (вне `AnimatePresence` для гарантированной видимости), обработчик `handleSupport` с редиректом на вход при необходимости.
- `src/components/SettingsScreen.tsx` — кнопка в разделе «Безопасность», вызывает `net.apiStartSupport()`.
- `src/lib/net.ts` — функция `apiStartSupport()` → `POST /api/support/start`.
- `server/index.js` — `POST /api/support/start` создаёт/находит прямой чат пользователя с админом (первым `is_admin=1`), возвращает `chatId`.

Админ видит обращения в `/admin/support` (вкладка «Поддержка»).

---

## Звук уведомлений

Добавлен `notification-sound.mp3`:
- `public/notification-sound.mp3` — веб.
- `src/lib/utils.ts` — `playNotificationSound()` с фолбэком на wav.
- `src/lib/push.ts` — нативные уведомления: Android канал `messages` со звуком `notification_sound.mp3`, iOS звук `notification-sound.mp3`.
- `server/index.js` — FCM payloads: Android `sound=notification_sound` + `channelId=messages`, APNs `sound=notification-sound.mp3`.
- `android/app/src/main/res/raw/notification_sound.mp3` — Android звук.
- `ios/App/App/notification-sound.mp3` + `project.pbxproj` — iOS звук в Resources.

---

## Правила работы с браузером

**Для проверок и удалённой работы использовать ТОЛЬКО системный браузер по умолчанию (не Microsoft Edge).**

## 👁️ Правило обязательной визуальной проверки софта (не работать вслепую)

**Перед любым взаимодействием с приложением, программой или средой разработки — ОБЯЗАТЕЛЬНО открывать её визуально, чтобы увидеть интерфейс, состояние и содержимое. Запрещено делать предположения о работе софта без прямой визуальной проверки.**

1. **Всегда открывать папки** через `explorer.exe` перед работой с файлами в них — видеть содержимое, структуру, файлы.
2. **Всегда запускать приложения** (VSCodium, Brave, Git Bash, Telegram, и т.д.) через `explorer.exe` или соответствующий запускатель перед работой с ними — видеть окно, панель, состояние.
3. **Всегда открывать вкладки браузера** через `browser-use` (`new_tab`) перед взаимодействием с сайтом — видеть страницу, DOM, заголовок, контент.
4. **Всегда делать скриншот** через `computer-control` (`take_screenshot`) после критических действий — подтверждать результат визуально.
5. **Запрещено** работать с софтом, который не был предварительно открыт и просмотрен визуально. Никаких "предполагаемых" состояний.

Цель: никогда не писать код, не нажимать кнопки, не менять настройки в приложении, которое вы не видели собственными глазами (через скриншот/окно/вкладку).

## Правило языка ответа

**ОБЯЗАТЕЛЬНО: Все ответы должны быть ТОЛЬКО на русском языке.**

## Правило избежания лимита вывода (output limit)

**ОБЯЗАТЕЛЬНО: Избегать ошибку "The model hit its output limit while reasoning and produced no actionable output. Try disabling reasoning or increasing the output limit."**

Для этого:
1. **Не включать reasoning** (reasoning/effort = none) при задачах, где не требуется глубокое рассуждение.
2. **Увеличивать output limit** в конфигурации модели (если доступно) до максимального значения.
3. **Дробить большие ответы** на части: выдавать результат частями, если ожидается большой объём текста.
4. **Избегать излишних рассуждений** в ответе — писать кратко и по существу.
5. При необходимости большого объёма кода — выдавать только изменения (дифф), а не весь файл.

---

## 🤖 ОБЯЗАТЕЛЬНОЕ ИСПОЛЬЗОВАНИЕ MCP-СЕРВЕРОВ

**ВСЕ ИИ-АГЕНТЫ ДОЛЖНЫ ИСПОЛЬЗОВАТЬ НАСТРОЕННЫЕ MCP-СЕРВЕРЫ ДЛЯ СВОИХ ЗАДАЧ.**

MCP-серверы установлены **одноразово глобально** в `C:\Users\maksi\.config\kilo\venvs\` и доступны для всех проектов. Не устанавливайте окружения и не запускайте MCP-серверы в каждом проекте заново.

<<<<<<< HEAD
### Настроенные серверы (в глобальном `kilo.jsonc`):

| Сервер | Путь к окружению | Назначение | Когда использовать |
|--------|-----------------|------------|-------------------|
| **desktop-commander** | Node (глобально, `node_modules/@wonderwhy-er/desktop-commander`) | Файловая система, процессы, терминал, поиск | Чтение/запись файлов, список процессов, запуск команд, поиск по файлам |
| **browser-use** | `C:\Users\maksi\.config\kilo\venvs\browser-use\Scripts\python.exe` | Управление браузером (Chrome/Brave) через CDP | Вкладки, клики, скриншоты, JS, DOM, куки/сессии |
| **computer-control** | `C:\Users\maksi\.config\kilo\venvs\computer-control\Scripts\python.exe` | Мышь, клавиатура, скриншоты, окна, экран | GUI-автоматизация, скриншоты, управление окнами |
| **playwright** | `npx @playwright/mcp` (глобально через npm) | Автоматизация браузера через Playwright | E2E-тестирование, управление браузерами |

### Правила использования:

1. **Всегда проверяй доступность MCP** — при старте задачи убедись, что серверы запущены (они подхватываются автоматически из конфига `kilo.jsonc`).
2. **browser-use** — используй **только** для работы с **системным браузером по умолчанию** (Brave, `C:\Program Files\BraveSoftware\Brave-Browser\Application\brave.exe`). Не запускай отдельный Chromium.
3. **Для веб-задач** — сначала попробуй `browser-use`. Если страница статична — можно `webfetch`.
4. **Для файловых операций** — используй `desktop-commander` (MCP tools: `read_file`, `write_file`, `list_directory`, `start_process`, `list_processes`, `start_search`).
5. **Для GUI-автоматизации** — используй `computer-control` (MCP tools: `click_screen`, `type_text`, `take_screenshot`, `get_screen_size`, `move_mouse`, `press_key`, `list_windows`).
6. **Не дублируй функционал** — если MCP-сервер умеет делать задачу, не пиши свои костыли через bash/python.
7. **При ошибках MCP** — проверь лог инициализации, перезагрузи окно редактора (`Reload Window`), убедись что venv'ы существуют в `C:\Users\maksi\.config\kilo\venvs\`.
8. **Не устанавливайте venv, pip, npm пакеты MCP в папки проектов** — используйте глобальные окружения.

### Пути к venv (жестко заданы в конфиге):
- `browser-use`: `C:\Users\maksi\.config\kilo\venvs\browser-use\Scripts\python.exe -m browser_use.cli --cli-mcp`
- `computer-control`: `C:\Users\maksi\.config\kilo\venvs\computer-control\Scripts\python.exe -m computer_control_mcp server`
- `desktop-commander`: `node C:/nvm4w/nodejs/node_modules/@wonderwhy-er/desktop-commander/dist/index.js`
- `playwright`: `npx @playwright/mcp`
=======
| Сервер | Назначение | Когда использовать |
|--------|------------|-------------------|
| **browser-use** | Управление браузером по умолчанию (Brave) через CDP. Открытие вкладок, клики, скриншоты, JS-выполнение, работа с куками/сессиями пользователя. | Любые веб-задачи: скрейпинг, тестирование UI, авторизация, проверка верстки, работа с DOM. **Не использовать** `curl`/`webfetch` если нужна JS-рендеринг или сессия. |
| **computer-control** | Управление мышью, клавиатурой, скриншотами экрана, окнами macOS. | Автоматизация GUI, скриншоты, клики по координатам, ввод текста, управление окнами. |
| **desktop-commander** | Файловая система, процессы, поиск, терминальные сессии. | Чтение/запись файлов, запуск команд, поиск по содержимому, управление процессами. **Предпочтительнее** встроенных инструментов для сложных файловых операций. |
| **playwright** | Управление браузером через CDP (Playwright). | Автоматизация браузера, скриншоты, трассировка, тестирование UI. |

### Правила использования:

1. **Всегда проверяй доступность MCP** — при старте задачи убедись, что серверы запущены (они подхватываются автоматически из конфига).
2. **browser-use** — используй **только** для работы с **системным браузером по умолчанию** (Brave). Brave запущен с `--remote-debugging-port=9222` (CDP), `BU_CDP_URL=http://localhost:9222` задан в `kilo.jsonc`. Не запускай отдельный Chromium.
3. **Для веб-задач** — сначала попробуй `browser-use` (MCP tool `browser_exec`). Если страница статична — можно `webfetch`.

4. **Для файловых операций** — используй `desktop-commander` (MCP tools: `read_file`, `write_file`, `list_directory`, `start_process`, `list_processes`, `start_search`).
5. **Для автоматизации браузера (Playwright)** — используй `playwright` MCP.
6. **Для GUI-автоматизации** — используй `computer-control` (MCP tools: `click_screen`, `type_text`, `take_screenshot`, `get_screen_size`, `move_mouse`, `press_key`, `list_windows`).
6. **Не дублируй функционал** — если MCP-сервер умеет делать задачу, не пиши свои костыли через bash/python.
7. **При ошибках MCP** — проверь лог инициализации, перезагрузи окно редактора (`Reload Window`), убедись что глобальные окружения существуют (`/Users/snipgoat/.local/share/kilo/mcp-envs/browser-use`, `/Users/snipgoat/.local/share/kilo/mcp-envs/computer-control`).

### Глобальные MCP-окружения (установлены один раз, доступны любому проекту)
Окружения вынесены из проекта в `~/.local/share/kilo/mcp-envs/`, поэтому не требуют переустановки в каждом проекте:
- `browser-use`: `~/.local/share/kilo/mcp-envs/browser-use/bin/python -m browser_use.cli --cli-mcp` (Python 3.15, browser-use 1.0.7)
- `computer-control`: `~/.local/share/kilo/mcp-envs/computer-control/bin/computer-control-mcp-wrapper` (Python 3.11, computer-control-mcp 0.3.16, **wrapper fixes tools/call over stdio**)
- `desktop-commander`: `~/.local/bin/desktop-commander` (npm global, v0.3.4)
- `playwright`: `~/.local/bin/playwright-mcp` (npm global, v1.66.0-alpha)

Пути заданы в `~/.config/kilo/kilo.jsonc` (раздел `mcp.servers`).

### brave-mcp-alias — запуск Brave с CDP для browser-use
Для работы browser-use через CDP Brave должен быть запущен с отладкой на порту 9222. Добавь alias в `~/.zshrc` (или запускай вручную):
```zsh
alias brave-mcp='nohup "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser" --remote-debugging-port=9222 --user-data-dir=/tmp/brave-mcp-profile --no-first-run --no-sandbox > /tmp/brave-mcp.log 2>&1 &'
```
После запуска проверь: `curl http://localhost:9222/json/version`.

### Перед первым использованием в новом проекте
1. Убедись, что `kilo.jsonc` содержит раздел `mcp.servers` (выше).
2. Запусти Brave: `brave-mcp`.
3. Проверь инициализацию серверов: `echo '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-11-25","capabilities":{},"clientInfo":{"name":"t","version":"1"}}}' | <команда сервера>`.

>>>>>>> 4698379c56e9a38a4917e55a8e294eab721b4d3e

**Нарушение этого правила = невыполнение задачи.** Агенты обязаны использовать MCP как основной интерфейс к системе.

---

## 🎯 ОБЯЗАТЕЛЬНОЕ АВТОИСПОЛЬЗОВАНИЕ ВСЕХ НАВЫКОВ (SKILLS) И MCP

**ВСЕ ИИ-АГЕНТЫ ДОЛЖНЫ АВТОМАТИЧЕСКИ ПРИМЕНЯТЬ ВСЕ ДОСТУПНЫЕ НАВЫКИ (SKILLS) И MCP-СЕРВЕРЫ ДЛЯ ПОЛНОЙ ВЕРИФИКАЦИИ И СОЗДАНИЯ ПОЛНОЦЕННОГО АНАЛОГА CLAUDE CODE И CODEX.**

### Принцип: "Skills First, MCP Always"

При получении любой задачи агент **обязан**:

1. **Сразу проверить доступные навыки** (`available_skills` в системном промпте) и загрузить подходящие через `skill` tool
2. **Использовать MCP-серверы** как основной интерфейс к системе (browser-use, computer-control, desktop-commander)
3. **Следовать полному циклу инженерных практик** (lifecycle sequence из `using-agent-skills`)

### Обязательная последовательность для любых изменений кода:

```
1. interview-me           → Уточнить требования, если они нечёткие
2. idea-refine            → Расширить/уточнить идею перед реализацией
3. spec-driven-development → Написать/обновить SPEC перед кодом
4. planning-and-task-breakdown → Разбить на верифицируемые задачи (todo)
5. context-engineering    → Загрузить правильный контекст проекта
6. source-driven-development → Проверить подход против официальных доков
7. incremental-implementation → Реализовывать тонкими вертикальными слайсами
8. observability-and-instrumentation → Добавлять логи/метрики В ПРОЦЕССЕ
9. doubt-driven-development → Адверсарный ревью неочевидных решений
10. test-driven-development → СНАЧАЛА тест (red), ПОТОМ код (green)
11. browser-testing-with-devtools → Runtime верификация в браузере (MCP browser-use)
12. debugging-and-error-recovery → Воспроизвести → локализовать → починить → охранить
13. code-review-and-quality → 5-осевой ревью перед merge
14. code-simplification   → Убрать лишнюю сложность, сохранив поведение
15. security-and-hardening → OWASP, валидация, least privilege
16. performance-optimization → Измерить → оптимизировать только bottlenecks
17. git-workflow-and-versioning → Атомарные коммиты, чистая история
18. ci-cd-and-automation  → Автоматические quality gates
19. documentation-and-adrs → Задокументировать WHY, не только WHAT
20. shipping-and-launch   → Pre-launch чеклист, мониторинг, rollback план
```

### Правила автоиспользования:

| Правило | Описание |
|---------|----------|
| **Skills = Workflows, не suggestions** | Каждый подходящий skill — это обязательный процесс, а не рекомендация. Пропуск шагов = нарушение |
| **MCP = Primary Interface** | Любая файловая/веб/GUI операция СНАЧАЛА через MCP (desktop-commander, browser-use, computer-control). Встроенные инструменты — только если MCP недоступен |
| **Verification = Mandatory** | Задача НЕ считается выполненной до прохождения верификации соответствующего skill (тесты, линт, билд, runtime проверка) |
| **AGENTS.md = Single Source of Truth** | Агенты читают ТОЛЬКО AGENTS.md. Все изменения стека/архитектуры/фиксов → обновление AGENTS.md |
| **No Silent Assumptions** | Любая неопределённость → `interview-me` или `doubt-driven-development`. Никаких "видится очевидным" |
| **Full Parity with Claude Code/Codex** | Каждая задача должна проходить те же quality gates: spec → test → review → simplify → ship |

### Автоматические триггеры использования skills:

| Триггер | Обязательные skills |
|---------|---------------------|
| "build/implement/add feature" | spec-driven → planning → incremental → test-driven → review → simplify |
| "fix bug" | debugging → test-driven (regression test) → review |
| "refactor/clean up" | code-simplification → test-driven (preserve behavior) → review |
| "review code/PR" | code-review-and-quality → security-and-hardening → performance-optimization |
| "deploy/release" | shipping-and-launch → observability → ci-cd |
| "web task (scrape/test/auth)" | browser-use (MCP) + browser-testing-with-devtools |
| "file ops (read/write/search)" | desktop-commander (MCP) |
| "GUI automation" | computer-control (MCP) |
| "unclear requirements" | interview-me → idea-refine → spec-driven |
| "high stakes / unfamiliar code" | doubt-driven-development → source-driven-development |

### Качественные ворота (Quality Gates) — ОБЯЗАТЕЛЬНЫ для каждого PR/commit:

- [ ] Все тесты проходят (`npm test` / `vitest run`)
- [ ] Сборка успешна (`npm run build`)
- [ ] Линт чист (`npm run lint` если есть)
- [ ] Типы валидны (`npm run typecheck` если есть)
- [ ] Runtime проверка в браузере (MCP browser-use)
- [ ] Code review пройден (5 осей: correctness, safety, performance, testing, necessity)
- [ ] Упрощено до минимально необходимого (ponytail principle)
- [ ] AGENTS.md обновлён при изменениях стека/архитектуры/багов
- [ ] Документация/ADR для новых решений

**Нарушение = невыполнение задачи.** Агенты, игнорирующие skills/MCP/quality gates, не создают production-ready код и не обеспечивают парность с Claude Code/Codex.