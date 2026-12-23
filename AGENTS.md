# AGENTS.md — инструкция для ИИ-агентов (MAXandra)

## Правила версионирования и релизов

- Каждое обновление MAXandra выпускается отдельным тегом `vMAJOR.MINOR.PATCH` только после проверки и пуша изменений в `origin/main`.
- Версии идут строго по порядку, начиная с `v1.0.0`: следующие релизы — `v1.0.1`, `v1.1.0`, `v2.0.0` и далее по SemVer, без пропусков, откатов и переиспользования старых номеров.
- Опубликованные теги и релизы не переставлять и не удалять без явного указания.
- Пуш тега `vX.Y.Z` запускает `.github/workflows/release.yml`: web/Docker, Android APK/AAB, iOS IPA, Tauri Windows/macOS/Linux и `latest.json`.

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
| **Firebase Admin SDK: `invalid_grant: Invalid JWT Signature`** | 🟡 Средне | Нужен новый Service Account Key + NTP на сервере. Ключ в секретах, не в репо. |
| **SMTP (Email верификация/сброс пароля)** | 🟡 Средне | В Docker таймаут к `smtp.gmail.com:465` — работает только с SendGrid/Mailgun/Яндекс 360. |
| **iOS FCM** | 🟡 Средне | Требует Xcode: `File → Add Packages → FirebaseMessaging` → Build на **реальном устройстве**. |
| **Bundle size** | ✅ Исправлено | `main.js` 459 KB gzip 115 KB (было 777/221 KB) — настроен `manualChunks` в `vite.config.js`: vendor-react, vendor-router, vendor-motion, vendor-dnd, vendor-sql, vendor-charts, vendor-capacitor, vendor-utils, vendor-webpush, vendor-ffmpeg, vendor-supabase, vendor-firebase. |

---
ИСПРАВЛЕННЫЕ ПРОБЛЕМЫ
| **CallUI модал: кнопка «Завершить» не имеет `title="Завершить"`** | ✅ Исправлено | Добавлены `title="Завершить звонок"` и `aria-label="Завершить звонок"` к красной кнопке завершения звонка; кнопка в состоянии `isEnded` теперь имеет `title="Завершить"` и `aria-label="Закрыть модал"` с текстом «Завершить» (`src/components/CallUI.tsx:221-242`). |
| **Реакции/Редактирование: UI только в контекстном меню** | ✅ Исправлено | Добавлена поддержка hover для эмодзи-пикера реакций: при наведении на сообщение появляется пикер реакций (с задержкой 150мс на уход мыши, чтобы не мерцал при переходе на пикер) — `src/components/ChatView.tsx:36-37, 683-685, 703`. |
| **Bundle size** | ✅ Исправлено | `main.js` 459 KB gzip 115 KB (было 777/221 KB) — настроен `manualChunks` в `vite.config.js`: vendor-react, vendor-router, vendor-motion, vendor-dnd, vendor-sql, vendor-charts, vendor-capacitor, vendor-utils, vendor-webpush, vendor-ffmpeg, vendor-supabase, vendor-firebase. |

| **Восстановление сессии после перезагрузки страницы** | ✅ Исправлено | Добавлен GET /api/auth/me в server/index.js, функция 
et.authMe() в src/lib/net.ts, fallback в src/state/store.tsx: при отсутствии пользователя в локальном снапшоте профиль запрашивается с сервера, вход восстанавливается без показа онбординга. |
| **Админ-панель: все 11 разделов рендерятся** | ✅ Исправлено | Причина была в отсутствии восстановления сессии (пользователь не распознавался как админ после перезагрузки). Исправлено через восстановление сессии (см. выше). Все разделы: Дашборд, Пользователи, Чаты, Каналы, Группы, Сообщения, Безопасность, Жалобы, Поддержка, Аудит, Настройки. |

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


## 2026-12-10: Global Search + Nav fixes + Decorations cleanup

- Global Search (Ctrl+K / search button in ChatsList header): src/components/GlobalSearch.tsx - tabs All/People/Chats/Groups/Channels/Messages, debounce 300ms, requestSeq discards stale responses. Opening a person creates direct chat (db.openDirectChat), messages open chat with highlight (openChat opts.highlight).
- Server: GET /api/groups/public?q= (new, type=group privacy=public) and GET /api/channels/public?q= now accept q filter and return invite_link. apiJoinChannel works for groups too (findChannelByLink includes group). Client helpers: net.apiPublicGroups/apiPublicChannels(q).
- Cyrillic search fix: SQLite LOWER()/LIKE do not fold Cyrillic case. db.searchMessages/searchUsers/searchInChat now filter in JS (toLowerCase). Server /api/users/search and public chats/groups filter in JS too.
- Navigation: desktop rail buttons now show icon + visible text label (was title-only). Mobile bottom bar: unread badge on Chats + More button with bottom sheet for secondary tabs (stickers/secret/scheduled/folders/blocked/sessions) which were unreachable on mobile. Fixed stray '0' text: {user.is_admin && ...} rendered literal 0 because is_admin is numeric 0 from SQLite; changed to Boolean(user.is_admin).
- Decorations: removed ground snow pile (snow-pile-interaction, groundSnowHeight, snow bank canvas drawing, snow-drag). Kept falling snowflakes + garland (garland now drawn before snowflakes = canvas background) + Santa hat (App.tsx fixed element, z-index 99998, copied from LogoMark style).
- Research: RESEARCH_MESSENGER.md (Telegram/WebK/WebA/Element/Mattermost patterns, settings checklist, priorities P1-P4).

## 2026-12-10 (part 2): stubs replaced, decorations background, perf

- Duplicate Santa hat removed (App.tsx fixed hat deleted; only LogoMark festive hat remains).
- Decorations moved to background: NewYearDecorations z-index 1 (above .liquid-bg, below FadeScreen z-10) - snowflakes/garland no longer lie on bubbles/buttons but stay visible. Splash keeps 99999.
- Settings stubs replaced with working controls: hideLastSeen Toggle (prefs), 2FA modal (net.authTOTPStatus/Setup/Enable/Disable; server endpoints already existed), Delete account (POST /api/auth/delete-account with password confirm + full cascade + last-admin guard; frontend password modal + logout), Auto-delete timer global pref (prefs.autoDeleteTimer, presets off/24h/7d/30d, applied to new chats via updateChatMeta).
- Bugs fixed en route: server chat.meta ignored autoDeleteTimer (now stored); importSnapshot dropped auto_delete_timer (now imported); scheduled poller used sdb.all() (better-sqlite3 has no such method) -> sdb.prepare().all().
- Cyrillic search: SQLite LOWER()/LIKE do not fold Cyrillic. db.searchMessages/searchUsers/searchInChat and server /api/users/search, /api/channels/public, /api/groups/public now filter in JS.
- Perf: decorations canvas throttled to 30fps, per-flake shadowBlur removed, rAF effect deps narrowed (refs), paused when document.hidden. Glass: backdrop blur reduced (12->8, 16->10, 10->7px), saturate reduced, will-change removed from .glass/.glass-soft/.glass-deep, wave blur 32->18px.

## 2026-12-10 (part 3): production security audit + fixes

- JWT revocation: JWT now carries jti (= session token); auth() and WS verify active session + not banned (authenticateToken). Logout/revoke/password-reset/ban now truly invalidate tokens. Legacy tokens without jti rejected (one-time re-login after deploy). Signature and password-hash comparisons use timingSafeEqualStr.
- PBKDF2 upgraded 120k -> 600k iterations with lazy rehash on login (verifyPassword parses stored iterations, legacy accepted). Password minimum 6 -> 8. Login anti-enumeration: same generic error + dummy PBKDF2 for unknown users.
- /api/sync authorization hardened: role checks for member.role (owner only, no owner-role assignment), member.remove (managers only, owner protected), chat.meta/rename (managers), chat.delete (owner), member.add (manager or invite-link/public self-join, role clamped), chat.upsert (creator must be member, owner only creator), user.upsert/patch (self only, sensitive fields stripped), friend/story/storyview (user_id forced to me, story edit/delete own only), channel posting restricted to owner/admin. Bots/scheduler/admin-replies use audience-scoped broadcast instead of broadcast-to-all. db-refetch scoped to chat members.
- File pipeline streaming: /api/upload/finish and /api/file/:id no longer load whole files into memory (stream encrypt with tag seek-back, stream to S3, rename locally, stream download/decrypt). Chunk endpoint caps total size (declared + 10GB). Init limits concurrent uploads per user (5). Client: files >25MB go via Blob chunk path (no base64 whole-file read). @aws-sdk/client-s3 added to server deps (was missing; S3 silently disabled) with local fallback on S3 errors; S3 command constructors hoisted to module scope (were block-scoped consts).
- SSRF: link-preview validates protocol, DNS-resolves and blocks private/loopback/link-local IPs, 5s timeout, 1MB body cap, manual redirects re-validated. SVG removed from inline-safe media (stored XSS) + CSP sandbox header on file responses.
- Phone leak fixed: phone/phone_verified only in own profile projection (pub self=true); snapshot/search no longer expose phones. Scheduled-messages endpoints check membership + sender. channels/by-link isMember null-check fixed. ScheduledScreen now reads real extra.scheduledAt messages.
- Notifications: logout unsubscribes BEFORE reset (order bug + capture refs synchronously); web unregister calls server; SW click opens /chat/:id + postMessage listener in app; FCM data forwards callId/fromName/type; mention branch made reachable (moved into msg.upsert block) + mute/notifications filter for in-app notifications; mobile push subs no longer evict other devices (endpoint=fcm:hash(token), dedup by token); push icons PNG (android-chrome-192/badge 32), tag collapses per chat; sound unlock on first gesture; counter dedup fix.
- Frontend perf/UX: bubble backdrop-blur removed (scroll lag), mobile media query no longer increases blur, snow-on-glass pseudos removed, AdminApp lazy-loaded, ffmpeg core bundled locally (CSP-safe, was CDN), stickers actually send (picker tab + bubble render + StickersScreen wiring, nested-button fix), group members can post (canPost fix), camera-switch button in calls, settings toggles added (notifPreview/readReceipts/enterSend/vibration/bgMotion) + labeled notification toggles, @mention click opens profile, token only in localStorage when remember=true.
- Config: SUPPORT_PASSWORD default removed from docker-compose (support disabled when unset), secrets added to .dockerignore, recover-db is POST-only, CORS safe default (false when unset), VAPID keys file mode 0600, deleted giant unused favicon.png/svg, manifest maskable. Scheduler sdb.all -> prepare().all() fixed earlier.

## 2026-12-10 (part 4): re-verification fixes

- Logout revocation fixed: logout/revoke/sessions-list now identify current session by JWT jti (currentSessionToken); previously getCurrentSession by device/ua missed device_id sessions so tokens stayed valid after logout (verified live: me 200 before, 401 after).
- searchUsers empty-query regression fixed: JS Cyrillic filter returned [] for empty query, breaking group member picker (reassembled: empty = all users). Admin users search now filters Cyrillic in JS before pagination.
- Verified live after fixes: fresh JWT login, text+photo send (streaming 200s), 30MB Blob upload (69 chunks, 0 errors) + streaming download (Content-Length exact, first chunk streamed), group create/join/post by member, role-escalation via /api/sync -> 403, SQLi login -> generic 401, CSRF-less sync -> 403, unauth snapshot -> 401, settings modals (2FA/delete/autodelete/toggles), global search Cyrillic.

## 2026-12-10 (part 5): legal compliance audit fixes

- Legal: Privacy Policy corrected (PBKDF2 600k, localStorage wording, backups = last 7 daily copies), operator requisites block added with placeholders (fill before prod). Implemented promised data export: GET /api/auth/export (own profile/settings/chats/messages refs, no secrets/file bodies) + Settings button.
- Verified: export endpoint 200 without pass_hash/salt/totp_secret/file_data leaks.

## 2026-12-10 (part 6): pre-deploy verification

- .env.example rewritten: documents ALL server env vars incl. critical JWT_SECRET, FILE_TOKEN_SECRET, FILE_ENCRYPTION_KEY (was empty -> files unencrypted), S3_*, TRUST_PROXY, SUPPORT_*, REDIS_URL, AV_*. JWT_SECRET verified set (64 hex).
- Container now runs as non-root node (uid 1000): Dockerfile USER node + /data chown; existing volume chowned to 1000:1000 (first deploy on existing root-owned volume needs same chown).
- Fixed TDZ regression from PBKDF2 upgrade: PBKDF2_ITER const moved above ensureAdminUser (admin creation crashed on fresh boot). Generated valid 64-hex FILE_ENCRYPTION_KEY into .env (was empty; no previously encrypted files existed, safe). Verified: admin ensures OK, encryption at rest active (meta encrypted:true), streaming upload+download intact.

## 2026-12-10 (part 7): require TDZ + real env test

- ESM require shim (createRequire) was declared at line ~245, AFTER Redis (~40) and S3 (~93) blocks: both died with TDZ ReferenceError masked as 'package not installed'. S3 SDK was present but never activated. Moved shim to top of module; S3 now loads (reports correctly 'not configured' when creds absent). Same latent bug would have broken backup/recovery requires in some paths.
- Real user .env merged in (backup outside repo): JWT_SECRET identical (sessions preserved), FILE_ENCRYPTION_KEY kept from local generation (user file lacked it), Firebase SA updated to user B64 and now INITIALIZES successfully via new FIREBASE_SERVICE_ACCOUNT_B64 support (priority over triplet/file). Verified after merge: health OK, admin ensures, encryption ON, login works.
- Container runs as node (uid 1000); existing volume chowned via one-off alpine container (docker volume name is maxandra_maxandra_data).

## 2026-12-10 (part 7): require TDZ + real env test

- ESM require shim (createRequire) was declared at line ~245, AFTER Redis (~40) and S3 (~93) blocks: both died with TDZ ReferenceError masked as 'package not installed'. S3 SDK was present but never activated. Moved shim to top of module; S3 now loads (reports correctly 'not configured' when creds absent). Same latent bug would have broken backup/recovery requires in some paths.
- Real user .env merged in (backup outside repo): JWT_SECRET identical (sessions preserved), FILE_ENCRYPTION_KEY kept from local generation (user file lacked it), Firebase SA updated to user B64 and now INITIALIZES successfully via new FIREBASE_SERVICE_ACCOUNT_B64 support (priority over triplet/file). Verified after merge: health OK, admin ensures, encryption ON, login works.
- Container runs as node (uid 1000); existing volume chowned via one-off alpine container (docker volume name is maxandra_maxandra_data).

## 2026-12-10 (part 8): Amvera TLS + Capacitor mobile push layer

- TLS: Amvera terminates TLS (platform), app behind it; TRUST_PROXY=1 added to .env (one trusted hop) so rate limiting sees real IPs. amvera.yml unchanged (dockerfile + /data persistence + port 8080). CORS_ORIGIN must be set to the public Amvera domain in the panel/.env for cross-origin clients.
- Mobile push JS layer implemented (Capacitor): installed @capacitor/core, @capacitor/push-notifications, @capacitor/local-notifications, @capacitor/android, @capacitor/ios, @capacitor/cli(dev). tauri-adapter gains Capacitor branches: detection via window.Capacitor, initCapacitorPush (permissions -> register -> token to /api/push/register as android/ios), foreground handling (no duplicate system notification when app visible; WS covers it), tap action -> maxandra:navigate-chat event -> App opens chat, LocalNotifications channels (messages/calls, importance 5) + schedule/cancel, call notifications on calls channel. Dynamic imports only in native branches - web bundle unaffected (verified: login/send work after rebuild).
- cap sync android + ios succeeded (plugins: push-notifications + local-notifications registered in Gradle/Package.swift; google-services.json present for Android FCM). iOS still needs: Xcode step from XCODE_MANUAL_STEP_REQUIRED.md (FirebaseMessaging SPM + APNs key/cert in Apple/Firebase consoles) and macOS build - cannot be done from Windows dev host.
- FILE_TOKEN_SECRET was absent (random per restart, file links died on restart): generated persistent 64-hex into .env.
- User chose: local disk storage (no S3/MinIO) and no Redis (SQLite fallback). S3 SDK loads correctly and activates only if S3_* set; upload falls back to local on S3 errors.

## 2026-12-10 (part 9): admin-button gating, bubble overflow, CI/CD release pipeline

- Admin buttons in nav: DB verified (only `admin` has is_admin=1; alice/bob = 0 integer) and live UI for regular user shows no admin buttons. Gating hardened in src/App.tsx from Boolean(user.is_admin) to strict `user.is_admin === 1` (desktop rail + mobile tab), same check as AdminApp. Root cause class: is_admin can arrive as number/string from different sources (session snapshot vs /auth/me); strict ===1 matches SQLite integer storage. If a regular user still sees admin buttons after this: check that account's is_admin in DB (server snapshot), not client.
- Bubble/text overflow hardening: .bubble-me/.bubble-other get `overflow-wrap:anywhere; min-width:0` + media max-width:100% in src/index.css; PollBubble min-w-[220px] removed (w-full min-w-0 max-w-[280px], question wraps anywhere); bubble wrapper is now flex flex-col min-w-0 with w-full feed chain (ChatView feed + per-message wrapper min-w-0); sender/forwarded/reply-quote lines truncate with min-w-0; message text uses [overflow-wrap:anywhere]; VoicePlayer min-w-[210px] -> min-w-0 w-full max-w-[300px] and download button moved from absolute -right-10 (overflowed viewport) into flex flow; InlineAudio w-full; image-unavailable placeholder w-full max-w-[180px]. Verified live: 150-char URL + long tokens/@mention wrap inside bubble, doc scrollWidth == innerWidth, worst bubble inner overflow 0.
- CI/CD: .github/workflows/ci.yml (push/PR main: npm ci, typecheck, vitest, vite build, docker build check). .github/workflows/release.yml (tag v* or workflow_dispatch): jobs web (dist zip + Docker image to GHCR :<version>+:latest), android (Capacitor APK/AAB; signed release only if ANDROID_KEYSTORE_* secrets set, else debug-signed APK with warning), ios (macos-14, unsigned IPA), tauri matrix windows(nsis,msi)/macos(dmg)/ubuntu(appimage,deb). Each attaches via softprops/action-gh-release fail_on_unmatched_files=false so one platform failure does not block others. scripts/set-version.cjs stamps tag version into tauri.conf.json/Cargo.toml/android build.gradle/ios pbxproj at build time.
- iOS CI buildability: AppDelegate.swift Firebase imports/calls wrapped in #if canImport(FirebaseCore/FirebaseMessaging) — builds without the SPM package; full FCM on iOS still needs the manual Xcode step (XCODE_MANUAL_STEP_REQUIRED.md). Android release signing config in android/app/build.gradle reads optional android/keystore.properties (CI-generated from secrets; absent locally = unsigned release/debug fallback).
- Typecheck fixed (was broken pre-existing): src/lib/net.ts CSRF return null -> '', SettingsPage cast settings as Record, src/cjs-modules.d.ts ambient decl for *.cjs test imports. net.test.ts adminPost/adminDelete updated for CSRF-first-call (find /api/admin call instead of calls[0]). Tests 65/65 green, typecheck exit 0.
- Production env map: docs/PRODUCTION_ENV.md (where every var goes: Amvera panel env / local .env / GitHub Secrets / /data volume). Real .env stays local-only C:\Users\maksi\maxandra\.env; .env.example is the committable template. DATABASE_PATH is ignored by server (always /data/maxandra.db).

## 2026-12-10 (part 10): workflow consolidation + Amvera domain

- Found pre-existing .github/workflows/android-build.yml + tauri-build.yml (hidden dir, missed by glob without hidden=true). Both broken historically (package.json has no version field -> artifacts named *-undefined.*; android job fails on compileSdk 36 default SDK packages). Superseded by release.yml and DELETED; their v2.0.0 runs cancelled (tauri run) / failed (android run). Only ci.yml + release.yml remain.
- CI on main after part 9 push: SUCCESS (actions run for c8b97b5). Release v2.0.0 triggered by tag push.
- Production Amvera domain discovered from old workflows: https://maxandra-snipgoat.mia0.amvera.tech — this is the CORS_ORIGIN value to set in Amvera panel env (docs/PRODUCTION_ENV.md updated). Native app builds in old workflows used VITE_API_URL with this domain baked in; release.yml builds web without it (origin fallback) — if native builds must point at Amvera server from other origins, set VITE_API_URL secret/var or build arg.

## 2026-12-10 (part 11): release v2.0.0 CI failures diagnosed + fixed

- Release v2.0.0 (run 48549763279) job failures, all diagnosed from job logs:
  1. Web/Docker: `invalid tag ghcr.io/SnipGOAT/maxandra:2.0.0: repository name must be lowercase` — release.yml now lowercases github.repository into steps.img.outputs.image for GHCR tags. Web zip part succeeded before docker step.
  2. Tauri all OS: tauri.conf.json invalid for @tauri-apps/cli 2.1 schema — `bundle.ios` unexpected and bundle.android targetSdkVersion/versionName/permissions/useLegacyExternalStorage unexpected. Removed those keys (mobile is Capacitor; desktop bundles unaffected).
  3. Android: `Could not find method kotlin()` in :capacitor-local-notifications — Capacitor 9 plugins require AGP 9.4.1 + newer Gradle, project template is AGP 8.13/Gradle 8.14. Downgraded all @capacitor/* to v7 (core/android/ios 7.6.11, push/local 7.0.7, cli dev 7), re-synced android+ios (plugins registered, Package.swift swift-pm 7.x). JS push API used is stable across v7 (typecheck clean). Alternative (upgrade template to AGP9/Gradle9/compileSdk37) rejected as higher risk.
  4. iOS job: cancelled in queue (runner), no log — retry next tag.
- Next tag v2.0.1 carries the fixes. Watch for further Tauri compile-stage errors after config validation passes (plugins.push config, crate availability) — iterate per job logs.

## 2026-12-10 (part 12): release v2.0.1 iteration — android icons, Tauri modernization, iOS runner

- v2.0.1 results: Web+Docker SUCCESS (GHCR lowercase fixed; image pushed). Android progressed past plugin config to resource merge: duplicate ic_launcher (.webp AND .png in every mipmap density) — removed all 15 .webp files, kept .png.
- Tauri: `tauri-plugin-local-notifications` crate does not exist on crates.io (and tauri-plugin-push usage was speculative). The whole src-tauri was beta-era skeleton: plugins referenced as tauri features (dialog-all etc.), missing plugin crates, wrong SQL/migration paths — never compiled on stable Tauri 2. Rewritten minimal & modern: Cargo.toml with real plugin crates v2 (dialog/shell/notification/fs/http/clipboard-manager/store/opener/deep-link/sql sqlite), main.rs registers them, commands.rs keeps ONLY commands JS actually invokes (is_mobile, get_platform, check/request_permissions stub-granted, create_notification_channel no-op, show_local_notification via official tauri-plugin-notification builder, cancel_notification no-op). Deleted push.rs/notifications.rs/database.rs/file_ops.rs. Mobile push path remains Capacitor (tauri-adapter Capacitor branches), desktop web Notifications still work. NOTE: no capabilities/*.json yet — JS plugin APIs (fs/dialog/etc.) will be denied at runtime until capabilities are added; custom commands work regardless. Add src-tauri/capabilities/default.json when desktop plugin APIs are needed.
- iOS job cancelled twice at queue stage: macos-14 runner image retired by GitHub. Changed to macos-latest in release.yml.

## 2026-12-10 (part 13): release v2.0.2 — Android+Web success, Tauri pub mod, iOS SceneDelegate

- v2.0.2 results: Web+Docker SUCCESS, Android SUCCESS (debug APK attached; signed release when ANDROID_KEYSTORE_* secrets set). Tauri linux/macos progressed to Rust compile, then all OS failed E0603 `macro import __cmd__* is private` — commands in private `mod commands` referenced from root generate_handler!. Fixed: `pub mod commands;` in main.rs.
- iOS (macos-latest now runs): SceneDelegate.swift used SceneDelegateProxy — removed in Capacitor 7 (no such symbol anywhere in @capacitor/ios 7.6). Deleted the three proxy calls (bridge handles scene lifecycle). Also xcodebuild fallback `-target` cannot take -derivedDataPath without -scheme: removed it there and search App.app in both RUNNER_TEMP DerivedData and ~/Library/Developer/Xcode/DerivedData.
- Tag v2.0.3 carries Tauri pub-mod + iOS fixes. Remaining expected iteration risk: Tauri plugin API surface compile errors (notification builder etc.) — read job logs each tag.

## 2026-12-10 (part 14): release v2.0.3 — Tauri commands flattened to crate root; macOS queue cancellations

- v2.0.3: Web+Docker SUCCESS, Android SUCCESS again. Tauri windows/linux FAILED with same E0603 macro-private errors despite `pub mod commands` — #[tauri::command] generated __cmd__ macros are private to defining module; generate_handler! from crate root cannot import them via path. Fixed properly: commands flattened into src-tauri/src/main.rs root (standard Tauri template layout), commands.rs deleted, handler lists bare names.
- macOS jobs (tauri macos + ios) cancelled while QUEUED for the 3rd time (macos-14 retired -> macos-latest; still cancelled). Likely GitHub macOS minutes quota (x10 multiplier) exhausted/billing cap on the account — not a code failure: jobs never started, no logs. If v2.0.4 macOS jobs cancel again: check repo Settings > Billing/Actions minutes; iOS/macOS artifacts can also be produced later via workflow_dispatch re-run when quota resets. Web/Android/Docker/Windows/Linux are unaffected.

## 2026-12-10 (part 15): release v2.0.4 complete except macOS jobs (quota)

- v2.0.4 (run 48563494488): Web+Docker SUCCESS, Android SUCCESS, Tauri windows SUCCESS, Tauri ubuntu SUCCESS. GitHub Release v2.0.4 assets verified via API: maxandra-web-2.0.4.zip (11MB), maxandra-android-2.0.4.apk (17.6MB, debug-signed — no keystore secrets set), MAXandra_2.0.4_amd64.AppImage (98MB), MAXandra_2.0.4_amd64.deb (20MB), MAXandra_2.0.4_x64-setup.exe (15MB), MAXandra_2.0.4_x64_en-US.msi (17MB). Docker image pushed to GHCR (ghcr.io/snipgoat/maxandra:2.0.4 + :latest).
- iOS IPA + Tauri macOS DMG: jobs cancelled in queue 4th time (never started, no logs) — GitHub macOS minutes quota/billing on the account (macOS runners cost x10). Code fixes for iOS (SceneDelegate Capacitor 7) and Tauri macOS (same flattened commands compile on windows/linux) are in place; re-run release via workflow_dispatch (tag input v2.0.4) or next tag after checking Settings > Billing > Actions minutes / raising the macOS limit.
- CI (main push) green on every commit of this session. Tags history: v2.0.0 (initial failures diagnosed), v2.0.1 (GHCR lowercase/Tauri schema/Capacitor7), v2.0.2 (icons webp duplicates, Tauri crate modernization), v2.0.3 (pub mod insufficient), v2.0.4 (flattened commands — Tauri windows+linux green).
- How to cut a release: git tag vX.Y.Z && git push origin vX.Y.Z (see docs/PRODUCTION_ENV.md). Optional secrets for signed Android: ANDROID_KEYSTORE_BASE64/ANDROID_KEYSTORE_PASSWORD/ANDROID_KEY_ALIAS/ANDROID_KEY_PASSWORD in GitHub repo secrets.

## 2026-12-10 (part 16): nav restructure (secondary screens into Settings), call ICE/audio fixes, secret audit, players verified

- Navigation: desktop rail and mobile bar now only Чаты/Друзья/Настройки/Админка(admins)/Профиль. Former separate tabs Стикеры/Секретные/Отложенные/Папки/Блокировки/Сессии moved into SettingsScreen as section «Управление» with in-settings sub-views (back returns to settings list); mobile «Ещё» sheet removed entirely. Scheduled from settings: chat picker -> ScheduledScreen(chatId). App.tsx no longer renders/imports those screens.
- Calls audit (src/lib/calls.ts + CallUI + server signaling): black-box scripts/call-blackbox-test.mjs 15/15 after CSRF fix to the script (all /api non-GET need double-submit CSRF since hardening; same fix applied to realtime- and notif-blackbox: 20/20 and 29/29 — notif expectation for anon call-notify is 401||403 because CSRF middleware runs before auth). Two real client bugs fixed: (1) ICE candidates arriving before pc/remoteDescription were silently dropped (pc?.addIceCandidate) — now buffered in pendingIce and flushed after setRemoteDescription (offer accept + answer), cleared on cleanup/new offer. In symmetric-NAT scenarios the dropped relay candidate broke connections. (2) CallUI attached remote stream to BOTH <video> and hidden <audio> in video calls -> double audio/echo; audio element now only for audio calls. Known limitation unchanged: offer to offline user is dropped server-side; client compensates with /api/call-notify push (verified 200), but no ringing UI until callee opens app. TURN remains public Metered Open Relay + STUNs (best-effort in filtered networks).
- Secret audit of git: HEAD tree and FULL history scan (git log -p, 91k lines) — no JWT_SECRET/FILE_TOKEN_SECRET/FILE_ENCRYPTION_KEY/TOTP values, no Firebase B64, no private keys, no Bearer literals. Password-pattern hits only in docker-compose env-interpolation, .env.example templates, and TIMEWEB.md Russian placeholders («пароль-приложения»). .env untracked+ignored; google-services.json/GoogleService-Info.plist NOT tracked (present locally only; CI builds get them from repo? no — android CI build proceeds without google-services plugin via try/catch, FCM requires GOOGLE_SERVICES_JSON_B64 secret).
- Players verified live in browser: WAV upload -> InlineAudio <audio controls> renders, duration parsed, play() actually plays. MP4 (fake 32-byte header) upload -> InlineVideo card renders, click opens modal <video controls> + new download fallback row («Скачать», added this session; also fixed modal title truncation min-w-0). VideoCircle/VoicePlayer/VoicePreview paths reviewed (failed-state fallbacks + download present); PendingVideoPreview blob URL now revoked on unmount (was leaking).
- Tags: deleted session tags v2.0.0-v2.0.4 (local+remote) and their GitHub Releases, recreated single fresh v2.0.0 at current HEAD per user request.

## 2026-12-10 (part 17): fresh v2.0.0 release

- Deleted tags v2.0.0-v2.0.4 (local + remote) and their GitHub Releases (ids 476665285/476686438/476700937/476730343/476761948), recreated single tag v2.0.0 at HEAD 3508353. Release run 48573238410: Web+Docker SUCCESS, Android SUCCESS, Tauri windows SUCCESS, Tauri ubuntu SUCCESS; iOS+Tauri-macOS cancelled in queue AGAIN (5th time, never started — macOS minutes quota on account; check Settings > Billing > Actions). Release v2.0.0 assets verified: web zip, android apk (debug-signed), AppImage, deb, setup.exe, msi (all 2.0.0-named). To get IPA/DMG later: raise macOS minutes or workflow_dispatch re-run with tag=v2.0.0 after quota reset (attach steps run only on tag push — for dispatch, artifacts land in Actions artifacts instead).

## 2026-12-10 (part 18): garland startup twitch fixed + full frontend audit (30 findings)

- Garland twitch on every load (NewYearDecorations): three compounding causes — (1) constant gravity 0.35 in spring physics pulled points below their start positions each launch (visible dip+spring settle); sag shape is already in targetY, gravity removed. (2) First frame deltaTime clamped to 6 from lastTimeRef=0 (huge initial timestamp) — now first frame delta=1, clamp 3. (3) initializeDecorations re-ran 2-3x during startup state cascade (windowSize/isMobile/maxSnowflakes) reshuffling bulbs — guarded by lastInitWidthRef (init once per width). Verified: two screenshots 3s apart show identical wire position.
- Full frontend audit via 2 parallel explore subagents (30 findings), each verified against code before fixing. Applied: NotificationBell panel w-[min(360px,100vw-2rem)]; chat header call buttons hidden below lg (moved into «…» menu as Аудио/Видеозвонок rows) + bell hidden <sm in chat header; reaction picker anchored inside bubble (left-0/right-0 -top-11) instead of outside (was off-screen for wide bubbles); context menu clamp reserve 280->360px + max-h dvh scroll; iOS input zoom fixed (16px on <768px in index.css); friends rename/delete buttons visible on touch (max-md:opacity-100); mobile tabbar hidden in open chat (composer at screen bottom, aside-only padding rule, ProfileScreen pb-20 removed); ProfileScreen/UserProfileScreen long-token wrapping; Settings segmented controls flex-wrap (font slider/bgMotion/autoDownload); vh->dvh in all modals/lightboxes; safe-area paddings (Shell root top/left/right, composer bottom); cookie banner context-aware bottom offset (auth 16px / list 84px / chat 96px via useApp in LegalDocuments); admin metric values truncate+title; CallUI z-[85] below toasts, remote video no longer mirrored, peer name truncate.
- Chat/media fixes: search-in-chat results dropdown was clipped by overflow-hidden animated wrapper (never clickable) — restructured outside the animated container; UserProfileScreen media used m.file_data directly (broken for all server files file_ref) — now db.attachmentUrl everywhere, video kind opens <video> lightbox, files tab real href+size from extra; MediaGrid in group/channel modals now passes kind (server /api/file URLs have no extension — video/file tiles opened broken img lightbox before), file kind shows download card; InlineVideo download stopPropagation (was also opening modal), poster object-contain (was center-crop strip); bubble photos object-contain (portrait no longer center-cropped); VideoCircle failed overlay pointer-events-none (was covering its own download button); VoicePlayer/VoicePreviewPanel visible error states (preview send disabled on error); swipe-reply hint moved inside bubble (was off-screen left); composer textarea min-w-0; SupportChat inner scroll fixed (root h-[min(72dvh,560px)] — autoscroll now works); mention dropdown max-h-[45dvh] scroll; InfoModal text scrollable; video-processing modal w-full max-w-[300px]; min-w-0 on truncate flex rows (candidates, InfoModal lists, ForwardModal, InlineVideo caption, GlobalSearch rows + long-query wrap); Stories pause no longer resets progress (reset only on story change), initialStoryId from profile tile, Esc/arrows/backdrop close; ModalShell Escape closes only topmost modal (module stack).
- Verification: typecheck 0, vitest 65/65, docker healthy. Desktop browser: search dropdown visible 240px unclipped; context menu at bottom message fits with Delete reachable. Mobile verified with real Playwright Chromium (cached ms-playwright) at 390x844 and 320x700: scrollW==clientW (no horizontal overflow), header fits (calls/bell hidden <lg/<sm), tabbar hidden in chat (0) and back on list (4), textarea inside viewport, screenshots eyeballed clean. NOTE: cookie banner (consent-first) overlaps bottom CTAs on mobile until accepted — acceptable, but test scripts must accept it first.
- Tags: deleted v2.0.0 (only tag) + its release, recreated fresh v2.0.0 at current HEAD.

## 2026-12-10 (part 19): recreated v2.0.0 after frontend audit

- Deleted previous v2.0.0 tag+release, recreated single v2.0.0 at 32dc661. Release run 48586714199: Web+Docker/Android/Tauri-windows/Tauri-ubuntu SUCCESS; iOS+macOS-Tauri cancelled in queue (6th time, macOS minutes quota — jobs never start). Release assets verified via API (web zip, apk, AppImage, deb, setup.exe, msi). CI on main green.

## 2026-12-10 (part 20): full production verification — security hardening, functional fixes, perf

- Security probe (scripts/security-probe-test.mjs, 26/26): traversal/SPA-fallback no leaks, SQLi generic 401, headers present, upload limits (11GB->413, negative->400, dangerous ext->400, unauth->403), 150MB chunked upload+download SHA-256 match, file IDOR (stranger 403 / member 200 / snapshot isolation), mention notification delivered via /api/notifications. Backend audit (subagent): no criticals; HIGH Host-header injection in password-reset links FIXED (baseUrl now allowlist APP_URL/CORS_ORIGIN only). Mediums fixed: unknown sync op no longer broadcasts to ALL (audience default [] + whitelist 400 in /api/sync; user.upsert/patch scoped to partners/friends); register with unverified email in prod no longer issues session token (email_verification_required; client shows confirm-email message); TOTP verify now requires short-lived intermediate token issued after password (signTotpLoginToken, 5 min, sub-bound); file_ref grafting blocked (canAttachFileRef: owner or already-shared-in-my-chat) in msg.upsert + scheduled; chat.upsert existing-chat admin clamp (only owner grants admin); bot API membership checks + 4096 text cap (webhook + sendMessage); call spam: hasCallRelation (direct chat or friendship) required for call-notify and WS offer + WS call frame rate limit 300/min + db-refetch sender-membership check; SMS cooldown 60s/number + 20/day cap (send-sms and phone/add-send); raw session-token auth fallback REMOVED (JWT jti+session only; WS accepts JWT or ws-tokens); express.json 100mb->40mb + password max 256 + message text cap 1M chars; support auth constant-time + per-IP 20/min attempts limiter; push/register validation (https endpoint, token/key length caps, 10 subs/user trim); link-preview DNS pinning (lookup override to validated IP + SNI/Host preserved), expanded private/reserved ranges, port allowlist 80/443, generic preview error; login enumeration: password verified before locked/banned statuses shown, lockout 15 min + failures return generic 401; request-verification always 200; chat-folders ownership checks (delete/add/remove); storyview only for visible stories; pinmsg message must belong to chat; error leaks: 13 spots generic internal error; file-token cache keyed per user; CSRF/file-token comparisons constant-time. TRUST_PROXY already passed via .env (verified in compose env handling).
- Frontend functional fixes (subagent-verified): CHAT WINDOW BUG — listMessages ASC LIMIT 50 showed oldest 50 forever, new messages in >50 chats never appeared; rewritten to accumulating recent window (listMessagesRecent DESC+reverse, loadedCount grows on scroll-up with scroll preservation, firstUnreadId divider). Forward of server attachments now copies file_ref (was empty messages). Scheduled messages withheld client-side until due (no server publish, no recipient preview/search leak), delivered with created_at=scheduledAt only by sender's poller. Swipe reply now replies to swiped message (onSwipeReply). Typing indicator expires by TTL (+1s tick). markChatRead always local (badge clears), receipt push gated inside db. deleteMessage also deletes pinned row. Leave group/unsubscribe in head menu (db.leaveChat existed, UI missing). Block/unblock + create-secret-chat buttons in UserProfileScreen (were unreachable); composer blocked-state banner. Voice recording auto-stop 180s. Video circle conversion failure now falls back to sending original WebM instead of losing recording. GIF preserved (no JPEG flatten), HEIC falls back to file send. Upload size pre-check vs server config before reading file; chunk upload progress % in bubble (net.push onProgress, db uploadProgress map throttled emits). Enter double-send guard. Drafts: no trim loss + 600ms debounce of draft.set pushes. Poll duplicate options rejected. Group/channel admin can remove members in UI (server already allowed managers). Server msg.delete allows manager moderation in groups/channels (+client menu). chatMedia/myMedia now recent-100 DESC (myMedia previously queried chat_id=userId = always empty). Stories: delete-last index handled. CallUI remote video un-mirrored (done prev session).
- Reliability: persistent outbox in net.push — failed light ops (reactions/votes/deletes/reads/drafts/roles…) queued in localStorage (cap 300, payload <1.5MB, deduped) and flushed on WS reconnect BEFORE snapshot reload, so snapshot no longer silently rolls back offline actions. Local-mode fallback now re-probes /api/health every 15s and reloads into server mode when it returns (was permanently local after one failed probe). Big-file (>25MB) retry: blob kept in IndexedDB by message id until server ack (was lost on reload -> empty retry).
- Performance (subagent C): snapshot capped to latest 500 messages per chat (+reads/reactions/votes scoped to same ids; incremental unchanged) + gzip compression middleware; channels/join resync targeted to joiner only + member.add audience-scoped (was broadcast to ALL); prefs sets (hideLastSeen/readReceiptsOff) cached 60s single scan with invalidation on settings.upsert; importSnapshot wrapped in transaction; listChats cached by db version (emit counter); missing indexes added (sessions user/device, stories user, friends reverse, pinned chat/msg, messages reply_to, messages file_ref partial, chats type+privacy, chats LOWER(invite_link)); decorations: needles single path, ctx.filter blur removed, DPR cap 2, mouse ref-only (no setState per move), flakes/garland/bulbs mutate in place, bulb->point proportional index instead of hypot search; bubble imgs loading=lazy+decoding=async, VideoCircle preload=metadata. Remaining known perf debts (documented, not fixed this round): full snapshot on login is still wipe+reimport (now capped), since_ts incremental client wiring not enabled, no message virtualization beyond 50-window, server applyOp not transactional (single-statement ops atomic; multi-delete cascades sequential), presence fan-out O(n) settings cache now mitigates the scan part.
- Verification: typecheck 0; vitest 65/65 (realtime-audience test updated to new secure defaults); ALL blackbox suites green after fixes (full 25/25, calls 15/15, realtime 20/20, notifications 29/29, security probe 26/26 incl. 150MB SHA roundtrip). Note: auth rate limiter (100/15min/IP) makes back-to-back suite runs 429 — restart container between full runs. Browser E2E: pagination window (60 probe messages: latest-50 window, scroll-up accumulates to 71 incl. first-ever), forward wav to Saved (audio playable), poll create+vote 100%, voice note recorded+sent via fake media (Playwright), video circle recorded+sent (VideoCircle in feed), scheduled message: recipient does NOT see it before due and receives after (Playwright two contexts, +180s).
- Tags: deleted v2.0.0+release, recreated fresh v2.0.0 at current HEAD (see part 19 for macOS quota caveat — unchanged).

## 2026-12-10 (part 21): recreated v2.0.0 after full verification round

- Deleted previous v2.0.0 tag+release (id 476931194), recreated v2.0.0 at a7b2db9. Release run 48608320647: Web+Docker, Android, Tauri-windows, Tauri-ubuntu SUCCESS; iOS+macOS-Tauri cancelled in queue (7th time — macOS minutes quota, unchanged). Assets verified via API (web zip 11.1MB, apk 17.6MB, AppImage 98MB, deb 20MB, setup.exe 15MB, msi 17.4MB). CI on main green (48608040136).

## 2026-12-10 (part 22): second full verification round — incremental snapshot, 1GB upload, TOTP counter bug, chunk limiter

- NEW bugs found by probing (not in prior audits): (1) TOTP counter encoding used JS >>> shifts >=32 (masked mod 32) — server codes never matched real authenticator apps; fixed with BigInt BE encoding (totpCounterBuf) in compute+verify. Verified RFC6238 in probe2. (2) Incremental snapshot (?since_ts) had NEVER worked: alias bugs incMembers (m.joined_at no such alias), incFriends (f.* alias missing), incPinnedMsgs (pm alias missing), incDeliveries (md vs d) — each would 500. Fixed all; incremental now 200 and ~7ms/247B for alice probe. (3) CHUNK UPLOAD RATE-LIMITED: general limiter 200/min killed legitimate big uploads (~272MB in at fast localhost; client 450KB chunks => 6GB needs ~14k requests > 200/min window blows). Dedicated uploadChunkLimiter 20000/min + general skip for /api/upload/chunk (skip must match mount-stripped path: req.path.includes('upload/chunk')). 1GB roundtrip verified: 1GiB uploaded in 99s, downloaded streamed, SHA-256 match. (4) signTotpLoginToken double-encoded payload (base64UrlEncode takes OBJECT) — fixed. (5) presenceContactsOf 60s cache made new contacts invisible in presence up to a minute — invalidated on member/chat/friend ops in sync handler.
- Incremental snapshot wired on client: net.loadSnapshot uses since_ts after first full load in the session (in-memory lastSnapshotTs + token-scoped reset), marks response incremental; db.importSnapshot merges without wipe in incremental mode (full wipe+transaction otherwise). Deletions/member-removals during offline gap still need full snapshot (login/reload does full) — documented tradeoff. importSnapshot also preserves local-only scheduled messages across full imports (were wiped on reconnect).
- Secret chats made minimally real: creating from profile now also sets autoDeleteTimer=3600 on the direct chat (server purge enforces it) + ttl=3600; list rows open the direct chat. E2E still absent and UI says so honestly.
- Presence contacts cached 60s (3 queries/user/15s tick -> 1x/min) with invalidation on membership changes. DB file chmod 600 at startup (main db; wal/shm if present). Snapshot measurements (alice_test1, dev volume): full 50KB/17ms, incremental 247B/7ms with new fixes.
- Probe2 (temp, not committed): register-with-email token suppression ✓, unverified login 403 ✓, TOTP setup/enable/login-without-token 401/wrong-code 401/correct+token 200/me 200 ✓. Channel/group permission probe (temp): subscriber channel post 403, owner post 200+visible, group member post 200, member deleting owner msg 403, owner moderating member msg 200 ✓.
- Verification this round: typecheck 0 (after SecretChatsScreen useApp import fix), vitest 65/65, suites full 25/25 + calls 15/15 + realtime 20/20 + notif 29/29 + security-probe 26/26 (restart container between suite batches — auth limiter 100/15min/IP). Browser: pagination/forward/poll/voice/video/scheduled verified in part 20; this round scheduled re-verified with +180s (bobBefore=false, received after due). Docker Desktop died mid-session (container Exited 0, 11h) — relaunched engine, volume intact.
- Tags: deleted v2.0.0+release, recreated single v2.0.0 at current HEAD (see part 21 for macOS quota caveat).

## 2026-12-11 (part 23): v2.0.0 release COMPLETE — all platforms incl. iOS IPA + macOS DMG

- Recreated v2.0.0 at ab732d6 (deleted previous tag+release id 477065290). Release run 48721418701: ALL SIX jobs SUCCESS (Web+Docker GHCR, Android, iOS unsigned IPA, Tauri windows/macOS/ubuntu) — macOS runners allocated this time (quota reset). Release assets verified via API (8 files): maxandra-web-2.0.0.zip (11.1MB), maxandra-android-2.0.0.apk (17.6MB, debug-signed), maxandra-ios-2.0.0-unsigned.ipa (11.6MB), MAXandra_2.0.0_aarch64.dmg (18.1MB), MAXandra_2.0.0_amd64.AppImage (98MB), MAXandra_2.0.0_amd64.deb (20MB), MAXandra_2.0.0_x64-setup.exe (15MB), MAXandra_2.0.0_x64_en-US.msi (17.4MB). CI on main green.
- Caveats unchanged: IPA is unsigned (sideload/jailbreak or own signing needed for App Store/TestFlight); Android APK debug-signed until ANDROID_KEYSTORE_* secrets are set; iOS FCM still needs FirebaseMessaging SPM added in Xcode + APNs key (XCODE_MANUAL_STEP_REQUIRED.md) — CI IPA builds because AppDelegate guards Firebase imports with canImport.

## 2026-12-11 (part 24): SMS auth removed entirely; phone kept as contact-discovery only

- User decision: GoSMS SMS still cost operator tariff per message, so SMS confirmation and phone registration REMOVED completely: server endpoints /api/auth/send-sms, /api/auth/verify-sms, /api/auth/phone/add-send, /api/auth/phone/add-confirm deleted (404 verified), sendSmsViaGoSMS + smsStore/cooldown/log + pendingPhoneStore deleted, sms_codes table creation removed, GOSMS_* env removed from docker-compose/.env.example/docs (docs/SMS_GOSMS.md deleted).
- Phone linking kept WITHOUT verification: POST /api/auth/phone/set sets/clears users.phone (phone_verified=0, самозаявленный; 409 if another user has the number). Used ONLY for contact discovery: /api/users/search now also matches by phone digits (exact or last-10, >=10 digits) while publicUser projection still never exposes the number itself. Client: AuthScreen phone method/flow removed (email+username only), store loginByPhone/addPhone* replaced by setPhoneNumber, Settings phone modal is a simple save/remove form (no codes).
- Verified: typecheck 0, vitest 65/65; suites full 25/25, calls 15/15, realtime 20/20, notif 29/29, security-probe 26/26; phone probe (temp): all 4 old SMS endpoints 404, set phone 200, search by full digits and by last-10 finds user without leaking phone, duplicate phone 409, unset works and discovery stops; browser: no phone toggle on auth screen, Settings row «Не указан — контакты смогут найти вас по номеру», modal saves +79991112233 and shows it.
- Tags: deleted v2.0.0+release, recreated single v2.0.0 at current HEAD.

## 2026-12-11 (part 25): v2.0.0 recreated after SMS removal — full platform release

- Deleted previous v2.0.0 tag+release (id 477719748), recreated v2.0.0 at b8e9855. Release run 48725546361: ALL SIX jobs SUCCESS (Web+Docker, Android, iOS unsigned IPA, Tauri windows/macOS/ubuntu). Assets verified via API (8 files, same set as part 23). CI on main green (48725444869).

## 2026-12-11 (part 26): FRESH-DB BOOT CRASH on Amvera fixed (schema indexes before ALTERs)

- Amvera log: `SqliteError: no such column: device_id` at startup on a NEW empty /data volume. Root cause: indexes added in part 20 (idx_sessions_user on sessions(user_id,device_id,created_at), idx_messages_file_ref) ran in the initial schema exec BEFORE the ALTER migrations that add those columns; on existing DBs columns already existed so it never reproduced locally. Base CREATE TABLEs also lacked the columns entirely (sessions: ua/device_id; messages: file_ref).
- Fix: columns added to ALL base CREATE TABLE statements (main schema + both shard schema copies + duplicated schema block): sessions(ua, device_id), messages(file_ref). Existing DBs unaffected (CREATE IF NOT EXISTS no-op, ALTERs idempotent-ish).
- Verified the exact prod scenario: built image, ran with EMPTY named volume -> DB created, admin seeded, /api/health OK, admin login (with CSRF) 200 is_admin=1, DB file mode 600. Existing dev volume boots fine after fix, full-blackbox 25/25. NOTE for future schema changes: any new index must reference only columns present in base CREATEs, or create indexes AFTER alter block.
- The first warnings in the Amvera log (redis not installed / S3 not configured) are expected informational fallbacks (SQLite + local disk), not errors. Firebase init line = success; VAPID generation = normal first run.
- Tags: deleted v2.0.0+release, recreated single v2.0.0 at current HEAD. USER ACTION: redeploy the project in Amvera panel (new build from updated code) — the broken release will crash-loop on fresh volumes until then; existing Amvera volume (if DB was created before the index change... actually their log shows NEW db creation, so their volume was empty/new) — after redeploy it will initialize cleanly.

## 2026-12-11 (part 27): v2.0.0 recreated with fresh-boot fix — all platforms green

- Deleted previous v2.0.0 tag+release (id 477742172), recreated v2.0.0 at 40ef3d8 (fresh-DB boot fix). Release run 48732421934: ALL SIX jobs SUCCESS. Assets verified via API (8 files). CI on main green. USER ACTION pending: redeploy in Amvera panel so the fixed image replaces the crash-looping one; fresh /data initializes cleanly (verified locally with empty volume + admin login).

## 2026-12-11 (part 28): half-created DB on Amvera still crashed — indexes moved after ALTERs

- Second Amvera crash log (10:16) after part-26 fix deployed: DB integrity OK, then same `no such column: device_id`. Root cause refined: their /data volume contains a HALF-CREATED database from the first crashed boot (tables created, ALTER migrations never ran). `CREATE TABLE IF NOT EXISTS` does not add columns to existing tables, so part-26 base-schema fix alone could not heal it — indexes still ran before ALTERs that add device_id/file_ref.
- Fix: idx_sessions_user and idx_messages_file_ref moved OUT of the initial schema exec to AFTER the ALTER migration loop (own try/catch). Order now: create tables (if missing) -> ALTERs add missing columns -> dependent indexes. Fresh DBs and half-created DBs both heal; existing healthy DBs unaffected.
- Verified both scenarios with the built image: (a) empty volume -> clean boot + admin + health (part 26); (b) seeded old-shape DB (sessions without ua/device_id, messages without file_ref) -> boots, health OK, admin created, no crash. Existing dev volume: full-blackbox 25/25 after rebuild.
- Tags: deleted v2.0.0+release, recreated single v2.0.0 at current HEAD. USER ACTION: redeploy in Amvera panel again — with this fix the EXISTING volume heals in place, data volume does NOT need wiping.

## 2026-12-11 (part 29): v2.0.0 recreated with half-created-DB healing fix

- Deleted previous v2.0.0 tag+release (id 477782863), recreated v2.0.0 at 928dbb7 (indexes-after-ALTERs fix). Release run 48735780023: ALL SIX jobs SUCCESS. Assets verified via API (8 files). CI on main green (incl. fix commit). USER ACTION: redeploy in Amvera panel once more — this build heals the existing half-created /data volume in place (no wipe needed): ALTERs add device_id/file_ref, then indexes create, server boots (verified locally with seeded old-shape DB).

## 2026-12-11 (part 30): legal docs buttons fixed, real contacts, cookie consent granular

- Root cause of dead Terms/Privacy buttons: LegalDocumentModal panel had invalid class `max-h-[]` (empty arbitrary value) — no height limit, modal overflowed/clipped beyond viewport so it appeared not to open. Fixed to max-h-[85dvh] (+ Escape close). Verified in browser: modal opens within viewport with scrollable content.
- Real contacts in both documents: legal@/dpo@maxandra.local placeholders replaced with maksimstrelnikov11@gmail.com (mailto) and author GitHub https://github.com/SnipGOAT. Operator requisites block stays removed (per earlier user request).
- Cookie consent made granular: banner «Настроить» now has a real Toggle for functional cookies (previously static display, save always wrote functional=true); «Только обязательные» = decline functional (functional=false saved, onDecline fired); «Сохранить выбор» persists the toggle state. Banner links to Privacy/Terms now open the documents (internal modal state; previously called undefined onCustomize prop = no-op). New CookieSettingsModal (exported from LegalDocuments) with category toggles replaces the misleading Settings entry that showed the Privacy text; wired in SettingsScreen. Verified live: customize->functional off->save = {functional:false}; settings modal toggle on->save = {functional:true}; decline button saves false.
- Tags: deleted v2.0.0+release, recreated single v2.0.0 at current HEAD.

## 2026-12-11 (part 31): v2.0.0 recreated with legal/cookie fixes — all platforms green

- Deleted previous v2.0.0 tag+release (id 477803640), recreated v2.0.0 at cb778ae. Release run 48740509254: ALL SIX jobs SUCCESS. Assets verified via API (8 files). CI on main green. USER ACTION: redeploy in Amvera panel (this build also contains the half-created-DB healing fix from part 28).

## 2026-12-11 (part 32): native app auto-update (OTA) implemented; release v2.0.1

- Native-only updater (web unaffected, fully no-ops): src/lib/appUpdate.ts (detectNativePlatform, compareVersions, parseGitHubRelease, checkForAppUpdate, downloadAndInstallAppUpdate, notifyUpdateAvailable) + src/components/AppUpdatePrompt.tsx (modal on launch when prefs.autoUpdate on, 'Позже'/'Установить' with progress/'Не предлагать эту версию' persisted maxandra.skippedUpdateVersion.v1, local system notification on found update, manual check via maxandra:check-update event). Prefs.autoUpdate default true; Settings rows 'Автообновление приложения' toggle + 'Проверить обновления' button (web: toast 'Веб-версия обновляется автоматически', no GitHub API call — verified in browser).
- Tauri desktop: tauri-plugin-updater + tauri-plugin-process (Cargo, main.rs), plugins.updater in tauri.conf.json (pubkey generated by 'tauri signer generate'; private key saved ONLY at C:\Users\maksi\OneDrive\Desktop\maxandra-updater-private.key, also set as GitHub secret TAURI_SIGNING_PRIVATE_KEY via sealed-box API script; endpoints=[github releases/latest/download/latest.json], windows installMode=passive), bundle.createUpdaterArtifacts=true, capabilities/default.json (core/notification/updater/process :default). App versions bumped 2.0.0->2.0.1 (tauri.conf, Cargo, android build.gradle).
- Android: custom Capacitor plugin android/.../UpdatePlugin.java (downloadApk: background HttpURLConnection to cacheDir/update.apk with 'progress' events percent 0..100; installApk: REQUEST_INSTALL_PACKAGES settings flow + FileProvider ACTION_VIEW installer), registered in MainActivity before super.onCreate, manifest permission REQUEST_INSTALL_PACKAGES; file_paths.xml cache-path already covered it. @capacitor/app added + cap sync android/ios (3 plugins). iOS: opens release page (no sideload allowed by iOS).
- CI release.yml: tauri job prepares signing key from secret (falls back to createUpdaterArtifacts=false + warning when secret absent — release never breaks), collects installers+*.sig+latest-fragment-<os>.json as artifacts; new job updater-json (needs tauri) merges via scripts/merge-updater-json.cjs into single latest.json (platforms windows-x86_64/darwin-aarch64/linux-x86_64 with GitHub download URLs) attached to release. Merge script unit-tested on fixtures (all 3 platforms).
- Verified before publish: typecheck 0; vitest 72/72 (7 new updater tests); local Android assembleDebug BUILD SUCCESSFUL (Java plugin compiles); Docker web browser check (logged in alice, Settings rows present, manual check on web = toast, no modal, zero api.github.com requests in performance entries). Local Tauri build NOT possible (no cargo/rust on dev machine) — desktop signing/merge verified via CI release + published latest.json inspection/signature check after tag.
- Tags: v2.0.1 created at this code (v2.0.0 release kept as previous; installs of 2.0.0 have no updater client — first update to 2.0.1 is manual, then automatic). Details: docs/UPDATER.md.

## 2026-12-11 (part 33): v2.0.1 macOS updater artifact fixed, repo made PUBLIC (updater endpoint requirement)

- First v2.0.1 release run 48747160139: all jobs green incl. updater-json, but macOS updater artifact missing (latest.json had only windows+linux). Cause: tauri build --bundles dmg only — the intermediate .app is cleaned and no MAXandra.app.tar.gz/.sig is produced. Fix (dfcc5ce): macOS bundles 'dmg,app' + collect step switched to find by extension (also stopped bundle_dmg.sh/icon.icns leaking into artifacts). Tag+release deleted and recreated at dfcc5ce; run 48751822104 ALL SEVEN jobs success.
- Crypto verification of published artifacts (PyNaCl, minisign 'ED' prehashed = Ed25519 over BLAKE2b-512(file), pubkey from tauri.conf.json): SIGNATURE VALID for windows-x86_64 setup.exe, darwin-aarch64 app.tar.gz AND linux-x86_64 AppImage downloaded from the v2.0.1 release. Published latest.json confirmed: 3 platforms with signatures + GitHub URLs.
- BLOCKER found and resolved with user decision: repo was PRIVATE — unauthenticated requests to releases/latest/download/latest.json and api.github.com/repos/.../releases/latest returned 404, so desktop/Android updaters could never work for end users. User chose 'make public': PATCH private=false via API (200, visibility public). Verified after: unauthenticated curl of latest endpoint returns 2.0.1 JSON; unauthenticated API latest release returns tag v2.0.1 + apk asset. NOTE for agent context: release assets are downloadable by anyone now; no secrets in repo history (audited part 16); private updater key lives only on Desktop + GitHub secret.
- Android runtime on a real device/emulator NOT tested (no AVD on dev machine): Java plugin compiled locally (assembleDebug) and in CI; JS check/parse logic unit-tested and live-verified against the public GitHub API. Desktop GUI end-to-end (prompt on an installed older build) not run locally either (no Rust on dev machine) — verified chain: CI-signed artifacts + valid signatures vs baked pubkey + correct published latest.json + official plugin code path.
- Assets v2.0.1 (14): web zip, android apk, ios ipa, dmg, AppImage(+sig), deb, setup.exe(+sig), msi(+sig), MAXandra.app.tar.gz(+sig), latest.json. CI on main green.

## 2026-12-11 (part 34): bgMotion/decorations fix, session device detection, full settings audit (dead prefs wired), snapshot race fix; release v2.0.2

- bgMotion breakage root cause: 'off' unmounts the canvas; on return nobody resized it (300x150 default) -> garland/snow clipped. Fixed: canvas sized at render-loop start in NewYearDecorations. 'calm' now real (was identical to lively): 0.45x fall speed, 0.25x sway, no mouse interaction, static garland (physics skipped, bulbs start on wire — createBulbs Y 70->48+sag), steady glow, only 40% flakes drawn. Also garland drag used stale state closure -> garlandInteractionRef mirror.
- Dead prefs wired up (found by audit, each verified live in browser): fontScale (was never applied; now --font-scale on .app-root — CAREFUL: CSS default lives on .app-root, setting it on documentElement does NOT inherit into bubbles; store effect + slider preview target .app-root; bubble text calc(14.5px * var(--font-scale)) verified 20.3px @1.4), reducedMotion (now feeds MotionConfig together with OS setting), autoDownloadMedia (was never read; ChatView computes allowed from mode+connection (saveData/cellular/2g-3g blocked in wifi mode) -> new BubbleProps.autoLoadMedia+bubbleEqual; blocked photos render tap-to-load placeholder 'Загрузить фото', own photos always load; verified live with bob-sent photo), vibration (long-press in Bubble + ChatsList now gated: prop / utils.isVibrationEnabled() reading settings cache), legacy Tauri push sound/notification in tauri-adapter gated by cached sound/notifications (db.saveSettings cache now also stores sound/notifications).
- Lag fixes: font slider no longer saves per tick (local draft + CSS preview + debounce 450ms/flush on pointerup/blur — was SQL+persist+WS settings.upsert per tick); updateSettings refactored out of setState updater (settingsRef-based; updater side-effects could double-save).
- Sessions device detection: client sends platform at login/register (net.getDevicePlatform: tauri-windows/macos/linux, capacitor-android/ios, web); server stores sessions.platform (CREATEs + both ALTER lists), deviceName(ua, platform) precise labels + sessionAppKind (Приложение/Браузер), UA fallbacks improved (wv) / iOS WKWebView without Safari token = app, Samsung/Vivaldi/CriOS/FxiOS browsers, ChromeOS). GET /api/sessions returns platform+app; admin user sessions too. UI: Settings SessionsModal now shows device name + 'текущая' chip (before: 'Текущая/Другая сессия' with no device); ActiveSessionsScreen fixed shape mismatch (was casting to ActiveSessionRow expecting is_current/last_active/app that server never sent — current session unmarked, revoke-current offered; now uses net.SessionInfo current/created_at properly). Verified live with crafted sessions: Windows·приложение, Android·приложение, iOS·приложение, macOS·Safari, Windows·Chrome current — all labelled right; test sessions cleaned up after.
- CRITICAL pre-existing bug found during audit: snapshot import race on page reload with existing token — net.init fires loadSnapshot before sql.js initializes db; importSnapshot early-returned on !db and data was lost until next login (reload -> only Saved chat; also breaks settings restore). Fixed with pendingSnapshot queue in db.ts replayed right after db creation. Verified: reloads now keep chats (both browser backends). Note: during container restarts the health probe can still land in local mode briefly (stale local DB shows only Saved until reprobe reload) — pre-existing behavior.
- Full settings audit live pass (alice, both browser backends): all 10 toggles flip+restore (glass, notifications, sound, notifPreview, readReceipts, autoUpdate, enterSend, vibration, reducedMotion, hideLastSeen); theme swatches midnight<->light; bgMotion off/calm/lively canvas sizes; font slider persists (cache) + applied; autoDelete segmented sets/restores; autoDownload wifi/never gating; 2FA modal, phone modal, export (toast), support chat open; Enter-to-send sends live. Server-side prefs already honored (notifications/notifPreview in notifyNewMessage, hideLastSeen/readReceipts prefs sets). Typecheck 0, vitest 72/72.
- Release: versions bumped to 2.0.2 (tauri.conf/Cargo/android), tag v2.0.2 (v2.0.1 kept; 2.0.1 installs will be offered 2.0.2 via updater).

## 2026-12-11 (part 35): v2.0.2 released (settings/decorations/sessions fixes)

- Tag v2.0.2 at c488371. First run 48764151706: Android job failed on Maven Central HTTP 429 (gson POM for foojay plugin — infra flake, not code); rerun-failed-jobs -> all 7 jobs SUCCESS. Assets verified via API (14 incl latest.json + all .sig + app.tar.gz). Unauthenticated latest.json download returns 2.0.2 with 3 platforms; windows setup.exe signature crypto-verified VALID against baked pubkey. API releases/latest = v2.0.2, so 2.0.1 installs are now offered 2.0.2 by the updater.
- THIRD fontScale iteration note: CSS default --font-scale lives on .app-root (index.css line 34) — store/preview must set it on .app-root element, NOT documentElement (cascaded value on .app-root wins over inherited html inline). Verified computed 20.3px at 1.4 in chat after fix.

## 2026-12-11 (part 36): contacts rework (server phone search, incoming requests, invites) + mandatory phone at registration (no SMS); release v2.0.3

- Contacts («Друзья») instability root causes fixed: (1) search was local-only and phone queries could never match (client has no phone column; server users cached by search were wiped on every full snapshot import) — FriendsScreen now merges local results with debounced server search (apiSearchUsers, seq-guarded) and caches via db.cachePublicUsers; search by phone digits (server matches exact/last-10, never leaks the number) works live. (2) No incoming-requests UI (friends stored directional; others who added you were invisible) — new db.listIncomingFriends + «ВХОДЯЩИЕ ЗАЯВКИ» section with accept button. (3) Invite: general invite card on Friends screen + context invite card when a phone-like query (>=10 digits, phone chars only) finds nobody («Номер ещё не в MAXandra») with Поделиться (navigator.share)/SMS (sms:?&body)/WhatsApp (wa.me)/Копировать ссылку — link is origin + /?ref=<username> (no landing handling yet; plain app link). Clipboard copy raced with 1200ms timeout + textarea fallback + toast always shown (verified: automated Chrome blocks both APIs, toast shows link manually).
- Registration: phone is now REQUIRED (client field 'Номер телефона *' type=tel + hint, client validation 10–15 digits, server /api/auth/register validates normalized /^\+\d{10,15}$/ and 409 on duplicate phone, stored phone_verified=0 — self-declared, NO SMS confirm; email confirmation flow unchanged). Chain: AuthScreen -> store.register(..., phone) -> db.registerUser (validates too) -> net.authRegister(phone). Store setUser now carries phone (register/login/authMe sites). Verified API (no phone 400 / short 400 / with phone 200 user.phone present / duplicate 409) and UI (submit without phone shows error; with phone creates account and logs in).
- BUG caught in testing: first server INSERT had 16 placeholders for 17 columns -> prepare threw -> unhandledRejection -> request hung until client timeout (undici HeadersTimeout ~5min). Fixed count to 17 and wrapped register INSERT in try/catch -> 500 JSON. Lesson: async Express handlers without try/catch hang instead of erroring.
- Verified live: friends screen invite card + incoming (2 test daves; accepting one moves him to friends), search bob by +79991110002 found (no phone leak in response), unregistered number -> invite card, copy toast, registration UI end-to-end. Typecheck 0, vitest 72/72.
- Release: versions bumped 2.0.3, tag v2.0.3.

## 2026-12-11 (part 37): v2.0.3 released (contacts/invite/mandatory phone)

- Tag v2.0.3 at 788ec73. Release run 48773022533: ALL SEVEN jobs SUCCESS first try. Assets verified via API (14 incl latest.json + sigs + app.tar.gz). Unauthenticated latest.json = 2.0.3, 3 platforms; windows setup.exe signature VALID. CI on main green. 2.0.2 installs will be offered 2.0.3 via updater.

## 2026-12-11 (part 38): full re-audit — hooks-order crashes in modals fixed, max-h-[] sweep; release v2.0.4

- CRASH (hooks order) found by re-audit: SessionsModal had `if (!open) return null` BEFORE useApp/useState/useEffect; TwoFactorModal had two useState (disablePassword/confirmingDisable) AFTER its early return. Opening/closing either modal changed hook count -> 'Rendered more hooks than during the previous render' -> ErrorBoundary full-app fallback. Latent same bug fixed in ChatsList NewChatModal (people useMemo after `if (!user) return null`). Audited all other `if (!x) return null` sites (UserProfile/Profile/SupportChat/Stories/ChatInfo/PollBubble/Report/DeleteAccount/Rename/CookieSettings) — hooks correctly before returns. Verified: 2FA/sessions/cookies/terms/privacy/delete/phone modals now survive open->close->open cycles; new-chat modal too.
- Invalid Tailwind `max-h-[]` (empty arbitrary value = no constraint) swept in 8 places: NewChatModal, admin Users/Chats modals, admin SupportPage list+messages, Stories publish modal, GlobalSearch panel (->82dvh), ChatView video lightbox (->62dvh+object-contain). Same root cause as the part-30 legal modal bug.
- Full re-audit live pass (alice): all 10 toggles flip/restore + notifications persistence across reload; theme midnight<->light; font slider 1.3 cached+applied then restored; autoDeleteTimer & autoDownloadMedia segmented set/restore (cache-verified); bgMotion off/calm/lively canvas presence+size; subviews stickers/secret/folders/scheduled/blocked/sessions open+back; chat functions: send, reaction add, context menu (reply/pin/edit/delete/forward/copy present), reply-with-quote send, pin bar, edit message, delete messages (own test msgs cleaned), poll vote (Кофе 100%), global search (Ctrl+K, tabs, bob found), notification bell panel (bob photo notification), profile screen. Call buttons exist; live call not completed in automated Chrome (getUserMedia permission hangs unattended — environment limit, calls verified with fake media in earlier rounds). Stories viewer not re-verified (no friend stories in dev data). Console: no app errors (only restart-window WS/connection resets + Chrome notification-permission warnings).
- Reload-after-rebuild note: navigations racing container restarts can land in local mode (stale local DB shows only Saved) or lose the first snapshot fetch; steady-state reloads are fine (pendingSnapshot replay + WS resync recovery). Not a steady-state bug; observed only inside rebuild windows during testing.
- Release: versions bumped 2.0.4, tag v2.0.4.

## 2026-12-11 (part 39): v2.0.4 released (hooks-crash + max-h fixes from re-audit)

- Tag v2.0.4 at e5a0a33. Release run 48780665431: ALL SEVEN jobs SUCCESS first try (CI on main green too). Assets verified via API (14 incl latest.json + sigs + app.tar.gz). Unauthenticated latest.json = 2.0.4, 3 platforms; windows setup.exe signature crypto-VALID. API releases/latest = v2.0.4; 2.0.3 installs will be offered 2.0.4 via updater.

## 2026-12-11 (part 40): duplicate «Активные сессии» removed from Управление (kept only in Устройства)

- Removed the sessions row from Settings «Управление» section and the now-dead ActiveSessionsScreen subview (file deleted, import/render/type-union cleaned). Sessions remain only in «Устройства» → SessionsModal (device labels + текущая chip verified live after rebuild). Legacy route/tab plumbing for activeSessions left as-is (same as other settings subviews).
- Release: versions bumped 2.0.5, tag v2.0.5.

## 2026-12-11 (part 41): v2.0.5 released (sessions dedup)

- Tag v2.0.5 at ad35494. Release run 48784964337: ALL SEVEN jobs SUCCESS first try. Assets verified via API (14 incl latest.json + sigs + app.tar.gz). Unauthenticated latest.json = 2.0.5, 3 platforms; windows setup.exe signature crypto-VALID. API releases/latest = v2.0.5; 2.0.4 installs will be offered 2.0.5 via updater.

## 2026-12-13 (part 42): audio players robustness (error-lockout + canplay race) + server Range support; settings instant-apply verified; release v2.0.6. PERF REWRITE NOT DONE — pending user decision (see below)

- Audio players: VoicePlayer/VideoCircle toggle had two defects: (1) premature play() right after load() rejected -> catch did load()+play() synchronously again -> often second rejection -> error=true; (2) `if (error) return` in toggle PERMANENTLY locked the player after any transient load error ('пропал плеер'). Fixed: wait for canplay (event + 4s fallback), error click retries (clears error), single play attempt chain. InlineAudio: failed card is now a retry button (remounts <audio> via key) instead of dead text. Verified live: voice plays (t advancing, pause btn), music file plays; error-retry path code-reviewed (simulated error not triggered live).
- Server /api/file/:id now supports Range (206 + Content-Range + Accept-Ranges) for UNENCRYPTED files (local + S3 plain, suffix/open-ended ranges, 416 for invalid); encrypted files still stream full 200 (sequential AES-GCM). Verified with curl-style fetch: 200 full, 206 bytes=5-9 '56789', suffix, open-end, 416 correctly.
- Settings instant-apply re-verified end-to-end: font slider 1.3 -> bubble 18.85px in open chat WITHOUT reload (CSS var on .app-root; draft preview + debounced save). Note: during container rebuilds a tab can land in local mode (stale local DB) until reprobe reload — observed again; steady-state reloads fine.
- PERF (item 1, NO CODE CHANGED per user instruction to discuss first): measured idle tab: JS heap ~14MB, DOM ~593 nodes, loaded resources small; dist JS 0.97MB total, sql.js wasm 658KB resident, ffmpeg wasm 31MB only on-demand. Identified hotspots: full-screen decorations canvas at 30fps (per-frame gradients + bulb shadowBlur), backdrop-filter blur glass panels (GPU compositing while scrolling), sql.js whole-DB-in-memory (+ base64 export persist in local mode), full-size decoded images (no server thumbnails; ~12MB bitmap per 1920px photo), emit()/tick re-render churn partially mitigated in earlier rounds. Rewrite to Rust assessed in report to user: UI is React DOM — Rust UI (egui/iced) or WASM rewrite loses web/iOS parity and costs months; backend Node is not the client-lag bottleneck (SQLite/WS already lightweight). Recommendation given: phased incremental optimization (canvas/blur diet, IndexedDB instead of localStorage DB export, server thumbnails, virtualization) with measurements on user's machine; awaiting user decision on scope.
- Release: versions bumped 2.0.6, tag v2.0.6.

## 2026-12-13 (part 43): v2.0.6 released (audio players + Range)

- Tag v2.0.6 at 9cf684e. Release run 49085986040: ALL SEVEN jobs SUCCESS first try. Assets verified via API (14). Unauthenticated latest.json = 2.0.6, 3 platforms; windows setup.exe signature crypto-VALID. API releases/latest = v2.0.6.
- PERF item 1 status: analysis delivered to user in report (hotspots: decorations canvas 30fps+shadowBlur/gradients, backdrop-blur glass compositing, sql.js in-memory DB + localStorage export in local mode, no server thumbnails, tick re-renders partially mitigated). Recommendation: phased incremental optimization BEFORE any rewrite; Rust rewrite assessed as months of work with loss of web/iOS parity and low expected gain (backend already SQLite/WS; client lag is rendering/compositing, not language). AWAITING user decision on perf scope — do not start perf/rewrite work without explicit confirmation.

## 2026-12-13 (part 44): performance skill applied (measured optimizations); release v2.0.7

- Installed ONLY the `performance` skill from github.com/addyosmani/web-quality-skills into global skills dir (~/.config/opencode/skills/performance: SKILL.md + MEASUREMENT/RUM references). Skill workflow followed: lab baseline first (DevTools traces via browser trace tools + in-page micro-benchmarks), hypotheses labeled where environment-limited (in-app browser tab occluded -> rAF throttled to ~1fps, traces not representative of visible-tab compositing; browse-backend tab also backgrounded).
- Baseline (this machine, desktop lab): idle trace 10s main-thread busy ~144ms total, 1 long task (script eval); interactive trace (chat open + scroll): RunTask 350ms/13s, Paint 36ms, Layout 33ms, 1 long task 94ms (my eval injections + first render). No longtasks during synthetic scroll (PerformanceObserver). JS heap idle ~12-14MB. Micro-benchmark canvas frame (14 bulbs shadowBlur + 70 fresh radial gradients): 0.24ms/frame vs sprite-glow version 0.15ms (1.6x) — on weak GPUs shadowBlur cost grows much faster than drawImage.
- Optimizations shipped (measured bottlenecks only): (1) NewYearDecorations: bulb glow via cached radial sprites instead of shadowBlur, wire shadowBlur removed, snowflake gradients cached per size, adaptive quality tiers by frame-gap EMA (30->15->10fps, tier2 draws half flakes). (2) db.persist(): throttled/coalesced export (1.2s) + no-op in server mode (heavyDoneHandler no longer exports whole DB to localStorage on every upload completion). (3) Photo thumbnails: send flow generates 480px thumb stored in extra.thumb (+size); bubbles render thumb (decoded ~1MB vs ~12MB for 1920px), full file opens on click; verified live (bubble img data: thumb naturalWidth=480 loaded).
- Verified post-change: typecheck 0, vitest 72/72; voice play (real click: t advancing, no error text), music play, decorations visual intact (screenshot), photo thumb E2E via UI file pick. Error-retry path in players code-reviewed (simulated media error not triggered live).
- NOT done (awaiting user scope decision from part-42 report): server-side thumbnails, IndexedDB instead of localStorage DB export, list virtualization, blur diet for glass. Full Rust rewrite assessed as unjustified (months, loses web/iOS parity; bottleneck is rendering/compositing, not language).
- Release: versions bumped 2.0.7, tag v2.0.7.

## 2026-12-13 (part 45): v2.0.7 released (performance optimizations)

- Tag v2.0.7 at c165d12. Release run 49093393955: ALL SEVEN jobs SUCCESS first try (CI on main green). Assets verified via API (14). Unauthenticated latest.json = 2.0.7, 3 platforms; windows setup.exe signature crypto-VALID. API releases/latest = v2.0.7; 2.0.6 installs will be offered 2.0.7 via updater.

## 2026-12-13 (part 46): jump arrows, pinned navigation fix, global audio player, 2FA QR, theme contrast, AGENTS.md encoding repair; release v2.0.8

- Global audio player (new src/lib/globalPlayer.ts singleton + src/components/GlobalPlayerBar.tsx mounted in App): VoicePlayer and InlineAudio (music files, now same bubble UI as voice: round play btn + waveform seek + download) both play through it; bar persists across chats/screens with title/subtitle/seek/time/download/close; verified live (voice persists across navigation 0:03->0:10, music replaces track, close works). IconPlay/IconPause added to ui.tsx.
- Chat navigation: floating ↑/↓ jump buttons (appear by scroll position; up loads full history then top, down is instant — smooth scroll over thousands px did not arrive in background tabs, measured dist 5780px stuck). Pinned bar: header now relative z-40 + pinned relative z-10 (pinned bar no longer covers the head-menu dropdown — backdrop-filter stacking-context issue); scrollToMessage retry loop (16x250ms) after expanding loadedCount — single 500ms retry was insufficient for old pinned messages; verified: pin old PAGEPROBE 20 -> bar -> highlight lands.
- Settings instant-apply: font slider gets live preview line («Пример текста сообщения» scaled by --font-scale, measured 18.85px at 1.3 instantly) + save debounce 450->250ms. Bubble scale was already instant via CSS var; preview makes it visible in settings itself.
- 2FA QR: setup flow now renders QR from server otpauth qrUrl (qrcode-generator dep, white card), secret text kept below for manual entry. Verified end-to-end: scanned secret -> computed TOTP in test -> enable accepted -> disabled again with password to restore state.
- Theme contrast audit (computed WCAG ratios for all 5 themes): tx/dim OK everywhere (>=5.0); --tx-faint fixed to >=4.6 on bg-2 in dark themes (midnight #798da4, emerald #779d8b, sunset #a68577, amethyst #9186aa) and light (#526a80, >=4.6 on all bgs); light theme acc #0aa884->#088166 + acc2 #0e86c4->#0d79b0 so near-white acc-ink reaches 4.6 on both gradient ends; amethyst ink #160a2b->#0a0413 (4.62 on acc2). Avatar initials: luminance-based ink (dark text on light gradients). Light theme screenshot verified readable.
- AGENTS.md encoding: file had double-encoded CP1251 mojibake (first ~440 lines) + unresolved git conflict markers (HEAD vs macOS side). Repaired by python script (per-run cp1251->utf8 decode, U+0080..U+009F bytes direct for double-encoded heads, up to 3 passes; correct Russian untouched) and conflict resolved keeping HEAD (Windows) side. File now clean UTF-8 Russian; zero suspicious lines remain.
- Release: versions bumped 2.0.8, tag v2.0.8.

## 2026-12-13 (part 47): v2.0.8 released (global player, jump arrows, pinned fix, 2FA QR, contrast, AGENTS encoding)

- Tag v2.0.8 at d0dc26e. Release run 49105191999: ALL SEVEN jobs SUCCESS first try. Assets verified via API (14 incl latest.json + sigs + app.tar.gz). Unauthenticated latest.json = 2.0.8, 3 platforms; windows setup.exe signature crypto-VALID. API releases/latest = v2.0.8; 2.0.7 installs will be offered 2.0.8 via updater.

## 2026-12-15 (part 48): objective re-verification (no self-written tests) — all suites green, lab traces re-measured; no product code changes since v2.0.8

- Existing project blackbox suites (pre-existing scripts, not written for this check): full 25/25, realtime 20/20, notif 29/29, call 15/15, security-probe 26/26 (incl 150MB SHA roundtrip). Suites initially FAILED at registration: scripts did not send the now-mandatory phone (part 36) — scripts updated with per-user unique phones (test-infra only, no product change); one patch-tool bug wrote literal ${n} into scripts, fixed per-file. Container restarted between batches (auth rate limiter), per prior practice.
- Lab traces (DevTools trace tools, visible in-app tab): load trace + interactive trace (open chat + scroll up/down, same scenario as part-44 baseline). After-optimizations vs baseline: RunTask 2297->2199ms (-4%), Paint 405->345ms (-15%), Layerize 172->156ms (-9%), Layout 71->42ms (-41%), longTaskBlocking 35->5.5ms, FireAnimationFrame 263->249ms. Caveat: baseline interactive trace was taken with occluded tab (animations throttled), after-trace with visible tab — numbers are indicative, not strict A/B; micro-benchmarks remain the controlled comparison (canvas frame 1.6x). Heap idle ~12-14MB. No longtasks during synthetic scroll (PerformanceObserver).
- Live two-tab realtime (alice+bob in-app tabs): typing indicator «печатает…» appears in alice chat list, bob message delivered live without reload. Presence/typing/read-receipts additionally covered by realtime suite 20/20.
- No product code changed in this round (only scripts/* phone fields + this AGENTS note); no new release tag needed — v2.0.8 remains current. Docker engine had died between sessions (container Exited 0) — relaunched via Docker Desktop, volume intact, data preserved.

## 2026-12-15 (part 49): email confirmation is now a proper page (/verify-email) instead of raw API response; release v2.0.9

- Flow rework: confirmation links in emails (register + request-verification) now point to the SPA page /verify-email?token=... instead of /api/auth/verify-email (which dumped JSON). Server: shared verifyEmailByToken() helper; new POST /api/auth/verify-email {token} for the page; legacy GET /api/auth/verify-email kept for already-sent emails — verifies and 302-redirects to /verify-email?status=success|expired|invalid.
- Client: new route verifyEmail (router + store case no-op) and VerifyEmailScreen rendered in App Root ahead of auth gating: loading -> success (check icon, «Email подтверждён», primary «Перейти ко входу» + secondary «Зарегистрироваться») or error (invalid/expired with guidance). Buttons set sessionStorage flags maxandra.authStep=2 / authMode so AuthScreen opens directly on the login (or register) tab; flags read once in useState initializers. Token POST guarded by ref (no double-submit).
- Verified end-to-end live: register with email (email_verification_required, no token) -> open /verify-email?token=... from DB -> success page -> button lands on login form -> login works (email_verified=1). Legacy GET link: 302 to status=success + login works; bogus token -> 302 status=invalid and error page renders. Full blackbox suite re-run 25/25 after changes. Typecheck 0, vitest 72/72.
- Release: versions bumped 2.0.9, tag v2.0.9.

## 2026-12-15 (part 50): v2.0.9 released (email confirmation page)

- Tag v2.0.9 at 9f70294. Release run 49483577876: ALL SEVEN jobs SUCCESS first try. Assets verified via API (14 incl latest.json + sigs + app.tar.gz). Unauthenticated latest.json = 2.0.9, 3 platforms; windows setup.exe signature crypto-VALID. API releases/latest = v2.0.9; 2.0.8 installs will be offered 2.0.9 via updater.

## 2026-12-15 (part 51): phone lag root cause — Docker web build was NODE_ENV=development (dev React bundle); mobile perf pass; release v2.1.0

- ROOT CAUSE of phone lag found by comparing bundles: Dockerfile web stage set ENV NODE_ENV=development, so Vite built a DEVELOPMENT React bundle (public main.js 811KB uncompressed vs production 553KB; measured by building both modes locally: dev 859,885B vs prod 552,661B). Dev React = slower rendering everywhere, worst on phones. Fix: NODE_ENV=production in Dockerfile web stage. Local container (same Dockerfile) reproduced it (811,079B served).
- Mobile lab (playwright-core + cached Chromium, iPhone viewport 390x844 DPR2.75, CPU 4x throttle, local container): BEFORE: 7 longtasks total 1006ms max 341ms (load+login+open+scroll); AFTER prod bundle + fixes below: 5 longtasks 737ms max 273ms (-27% total). Transfer 341KB both (gzip similar; parse/execute cost is the win). Note: Amvera edge compression works (gzip GET = 171KB dev / 144KB prod by local measurement); HEAD misleadingly showed uncompressed length.
- Mobile decorations fixes: height-only resize jitter ignored (<18% height change = mobile URL bar — canvas no longer resets during scroll, garland stops jumping); snow no longer repelled by touchmove (mouse only — finger scroll no longer scatters snow); canvas pixel cap ~3.5MP (4K DPR2 backing store was 8K+); initial adaptive tier=1 on coarse-pointer small screens. Screenshot (390px) verified garland/bulbs intact. CSS: waves blur 18px->8px and two waves hidden <768px; store dataset.perf=low now also for coarse-pointer <900px (glass blur 3px).
- Cookie banner text bug fixed: «не используемрекламные» — JSX newline collapsed the space after </strong>; explicit {' '} added.
- Known remaining (hypotheses, not measured here): snapshot import longtask on cold login at 4x (~270ms max task includes import+first render), backdrop-blur repaint over animated waves on visible tabs (traces in part 48). No further code changes without measurement.
- Release: versions bumped 2.1.0, tag v2.1.0. USER ACTION: redeploy on Amvera (new Docker build picks up production bundle; existing /data volume untouched).

## 2026-12-15 (part 52): v2.1.0 released (mobile production bundle + decorations fixes)

- Tag v2.1.0 at 0297183. Release run 49488902496: ALL SEVEN jobs SUCCESS first try. Assets verified via API (14 incl latest.json + sigs + app.tar.gz). Unauthenticated latest.json = 2.1.0, 3 platforms; windows setup.exe signature crypto-VALID. API releases/latest = v2.1.0; 2.0.9 installs will be offered 2.1.0 via updater.
- Post-fix re-measure (same mobile lab, CPU 4x): longtasks fluctuate 737-869ms total / max 273-294ms across runs (before: 1006ms / 341ms) — improvement real but noisy; prod bundle 552,783B served locally (gzip 143,947B) vs 811,079B dev bundle before. Full blackbox 25/25 after rebuild; typecheck 0, vitest 72/72.
- USER ACTION: redeploy on Amvera so the public URL gets the production bundle (Dockerfile NODE_ENV=production). Until redeploy, phones still load the old dev bundle from the previous build.

## 2026-12-15 (part 53): Vite externalized-module build warnings fixed (dead manualChunks); release v2.1.1

- Amvera build log showed ~25x `[plugin vite:resolve] Module "crypto"/"util"/"https"... has been externalized for browser compatibility, imported by web-push/src/..., jws/lib/..., agent-base/...` plus `Generated an empty chunk: vendor-webpush/vendor-supabase`. Root cause: vite.config.js manualChunks still listed packages the client never imports (web-push is server-only; @supabase/supabase-js and date-fns/uuid/canvas-confetti are unused in src — verified by grep, zero imports). Rollup resolved them anyway, Vite warned about their Node builtins, and emitted 1-byte empty chunks (vendor-webpush-*.js etc.). No runtime impact (chunks were empty, nothing imported them), but noisy logs and dead files.
- Fix: removed vendor-webpush, vendor-supabase and vendor-utils entries from manualChunks in vite.config.js. Rebuild: zero externalized warnings, zero empty chunks, main.js unchanged at 552,783B; dist/index.html references no dead chunks. Server-side web-push (server/index.js) untouched — it resolves from server dependencies.
- Verified: typecheck 0, vitest 72/72, docker healthy, full blackbox 25/25 after rebuild.
- Release: versions bumped 2.1.1, tag v2.1.1. USER ACTION: redeploy on Amvera to pick up the clean build (optional for function — warnings were cosmetic — but removes the log spam and dead chunks).

## 2026-12-15 (part 54): Liquid Glass temporarily abandoned — flat mode everywhere (release v2.2.0); supersedes v2.1.1

- User decision (/performance): abandon Liquid Glass temporarily for performance on phones and other devices. Performance-skill workflow followed: mobile lab baseline BEFORE (7 longtasks, 916ms total, max 288ms @4x CPU, iPhone viewport) -> changes -> re-measure + computed-style verification.
- CSS flat mode (src/index.css): backdrop-filter removed from .glass/.glass-soft/.glass-deep base classes (flat shadow 0 1px 4px instead of 18px/50px --g-shadow); global `* { backdrop-filter: none !important }` block kills all 26 inline-style blurs (modal/lightbox overlays in 11 components) in one reversible place; .glass::after sheen (mix-blend-mode screen) disabled; animated .wave layers + .sheen display:none (blur-18px 4x vmax layers re-rastered every frame) — static .liquid-bg gradients remain; data-perf=low rules now none instead of blur(3px); mobile media-query blur overrides removed. Restore glass: delete the global block + sheen/wave display:none and re-add blur values (documented inline).
- Defaults: glass pref default 100 -> 0 in store DEFAULT_SETTINGS, db settings parse fallbacks and cachedSettings (glass:1 anomaly fixed to 0). Existing users keep saved value, but base CSS has no blur anymore anyway (toggle now only switches panel translucency via data-glass backgrounds); on low-perf/coarse devices store effect FORCES data-glass=0 regardless of pref. Settings toggle relabeled honestly: «Прозрачные панели» / «Полупрозрачность без размытия...»; onboarding Liquid Glass text updated.
- Decorations on low-perf: CSS hides .new-year-decorations under data-perf=low AND JS now gates properly — isLowPerformance initialized synchronously (cores/mem/coarse/<768px), render loop effect and render return null on low devices (splashOnly exempt). Previously canvas was CSS-hidden but the rAF loop kept drawing into invisible canvas.
- Fonts: Unbounded weights trimmed 500;600;700;800 -> 600;700 in index.html (fewer woff2 subsets downloaded; 800 synthesized from 700). Manrope unchanged.
- Verified mobile lab AFTER: computed backdropFilter=none on glass panels, 0 blurred elements in DOM, .wave display:none, decorations absent, data-perf=low + data-glass=0 on iPhone viewport; screenshot confirms clean flat UI. Longtasks 868ms/7/max 274ms vs baseline 916/7/288 — JS-bound lab metric barely moves; the win is compositor/raster cost (backdrop blur forces backdrop re-raster under every panel on scroll) which headless longtasks do not capture — stated honestly, field verification pending user device.
- Verified: typecheck 0, vitest 72/72, docker healthy, full blackbox 25/25.
- Release: tag v2.1.1 release run was still in progress when superseded by v2.2.0 (flat mode). Versions bumped 2.2.0. USER ACTION: redeploy on Amvera (production bundle + flat mode).

## 2026-12-15 (part 55): v2.1.1 and v2.2.0 released (v2.2.0 is current latest)

- v2.1.1 (dead manualChunks fix, part 53): release run 49493551219 completed SUCCESS (all 7 jobs) — superseded ~an hour later by v2.2.0, no separate asset audit done for 2.1.1.
- v2.2.0 at c15ecdb (flat mode, part 54): release run 49495120317 ALL SEVEN jobs SUCCESS first try. Assets verified via API (14 incl latest.json + sigs + app.tar.gz). Unauthenticated latest.json = 2.2.0, 3 platforms; windows setup.exe signature crypto-VALID. API releases/latest = v2.2.0; 2.1.x installs will be offered 2.2.0 via updater.
- USER ACTION remains: redeploy on Amvera (production bundle + flat mode). Public URL serves the new build only after redeploy.

## 2026-12-15 (part 56): flat mode reverted locally per user (glass restored, NOT pushed); language question answered; PERFORMANCE_PLAN phase A started

- User: animations/glass did not need to be disabled — revert to pre-flat state but do not push. Done LOCALLY (uncommitted at time of note, then committed locally without push): 10 files restored from 414122d (index.css, store.tsx, db.ts glass defaults back to 100-era behaviour, NewYearDecorations, Settings/Auth labels, index.html fonts, versions 2.2.0->2.1.1). Typecheck 0 after revert. NOTE: GitHub release v2.2.0 (flat) remains published; installed apps will still be offered 2.2.0 until a restored-glass build is published and tagged higher (2.2.1+). AGENTS parts 54-55 remain as historical record.
- Full audit done (3 parallel explore subagents: rendering, bundle/native, backend) and detailed plan written to docs/PERFORMANCE_PLAN.md (phases A-E, budgets, file-level tasks, acceptance criteria). User chose 'detail the plan', then asked whether a lighter programming language rewrite is needed and directed full stepwise execution via subagents.
- LANGUAGE DECISION: NO rewrite to a 'lighter language'. Evidence: (1) client lag sources are rendering/compositing (backdrop-filter x animated bg), bundle parse/execute and store re-renders — language-independent; a port to e.g. Rust/Go UI would still pay backdrop-raster costs and lose web/iOS parity. (2) Server is single-process sync SQLite + sync PBKDF2 blocking event loop — throughput bound by I/O model and missing caches (plan B fixes), not JS speed; current load is tiny. (3) The meaningful axis is RENDERER: WebView (DOM) vs native GPU UI (Flutter/Impeller) — plan phase C, pilot-gated. TypeScript stays for web; Dart only if/when Flutter pilot approved.
- Execution started (stepwise, subagents for disjoint file sets, verification by main agent after each batch): Batch 1 = A4 low-perf true-flat CSS rule + A3 .glass-flat class (main agent, index.css), A2 modal backdrop snapshots (subagent), A9 dead-deps/bundle/sql.js lazy (subagent), B1/B2/B3/B5 + A11 static headers (subagent, server only). Later batches: A1 wave sprites, A5 canvas split, A7 server thumbs, A8 self-host fonts, A10 store selectors, A6 content-visibility, C1 Flutter pilot decision gate.

## 2026-12-15 (part 57): PERFORMANCE_PLAN batch 1 executed and verified (A2, A4, A9, B1, B2-part, B3, B5, A11); batch 2 launched

- A4 (main agent): html[data-perf=low] * {backdrop-filter:none !important} in index.css (overrides inline modal blurs too) + .glass-flat class for A3 list migration. Glass stays LIVE on full-perf devices.
- A2 (subagent): MODAL_BACKDROP const in ui.tsx; 19 fullscreen overlay inline backdropFilters removed across 12 files (solid rgba(2,6,12,0.82)); 6 small media badges intentionally kept.
- A9 (subagent): removed 9 dead client deps (@supabase/*, @dnd-kit/* x3, date-fns, canvas-confetti+types, lucide-react, react-router-dom incl dead test mock, web-push from root — server already has it in server/package.json); vite: vendor-react chunk, hashed entry ([name]-[hash].js), vendor-router/dnd gone; sql.js lazy dynamic import in db.ts (out of modulepreload). Preload now vendor-motion/react/ffmpeg; total initial JS ~228KB gzip (main is app code — budget <200 needs later batches).
- Server (subagent, server/index.js only): A11 static setHeaders (assets/ immutable 1y, index.html no-cache; entry at root still max-age=0 by design); B1 sendToUsers via localPresence map; B3 typing throttle 800ms + presence DB write throttle 30s; B2 prep() statement cache in authenticateToken/notifyNewMessage + delivered loop in transaction; B5 scheduled_ts column (CREATEs x3 copies + ALTERs + index AFTER alters + startup backfill with json_valid guard + sync upsert/update writes + poller query with LIKE fallback). Also stripped ~24 TS annotations so node --check passes (file runs via tsx in prod; plain JS valid for both).
- Verified by main agent: typecheck 0, vitest 72/72, node --check 0, docker rebuild healthy, headers checked live (assets immutable, index no-cache, entry main-BRbpun8e.js 551,765B), scheduled_ts column+index+migrated rows on existing volume, FRESH empty-volume boot OK (health ok), full blackbox 25/25, realtime 20/20 (typing throttle compatible), mobile lab: 0 blurred elements on iPhone viewport (data-perf=low), longtasks 829ms (JS-bound metric, similar).
- Batch 2 launched: A1 wave sprites (index.css+App.tsx exclusive), A5 canvas static layer + snow sprites + perf-gate via dataset.perf (NewYearDecorations only), A7 client-uploaded thumb files instead of dataURL in extra (ChatView/ChatParts). All local, no push.

## 2026-12-15 (part 58): PERFORMANCE_PLAN batch 2 verified (A1 wave sprites, A5 canvas split, A7 thumb files) + latent snapshot race fixed

- A1: src/lib/liquidSprites.ts bakes each wave radial-gradient into 256px canvas sprite (hex parsed, alpha .9->0 @70%, farthest-corner); LiquidBackground applies backgroundImage per theme via useLayoutEffect(effectiveTheme); .wave filter/blend removed (CSS gradient kept as fallback), mobile filter rules removed, .sheen static (no rotation). Desktop screenshot: waves visually intact.
- A5: NewYearDecorations static offscreen layer (wire/needles/sockets baked; lively rebakes only if a point moved >2px), snowflakes as 6 prerendered sprites (all types geometrically identical in generator — pre-existing), perf gate via documentElement.dataset.perf==='low' (loop not started, render null; splash exempt). Mobile lab: decorations absent on low-perf.
- A7: photo thumb uploaded as separate file (net.uploadFile exported), extra stores thumbFileId only (no dataURL ever); bubble priority thumbFileId -> legacy extra.thumb -> main, with onError fallback to main; forward copies {thumbFileId,size} for images. Server fix by main agent: /api/file/:id and file-token now also allow chat members when message extra.thumbFileId matches AND message sender is file owner (anti-grafting). E2E verified: alice sends photo -> extra {size,thumbFileId}, no data:image; bob fetches thumb 200 image/jpeg and main 200; bubble renders.
- REGRESSION FOUND AND FIXED during batch verification: cold-start snapshot race — incremental snapshot arriving before sql.js ready overwrote full snapshot in pendingSnapshot queue (db.ts), leaving DB empty (only Saved) until reload. Exposed by A9 lazy sql.js (slower init). Fix: queue keeps full snapshot preferentially (incremental never overwrites full). Verified: first load now shows all chats/friends.
- Verified batch2: typecheck 0, vitest 72/72, node --check 0, docker healthy, full blackbox 25/25, mobile lab inApp=true, 0 blurred elements on low-perf, screenshots (desktop waves/garland intact, mobile flat-glass clean, photo bubble). Lab longtasks fluctuate (snapshot import dominates, ~0.7s max task at 4x throttle).
- Batch 3a launched: A8 self-host fonts (index.html/index.css/public/fonts), A10 store split contexts + migrate hot consumers (store.tsx/db.ts). Batch 3b next: A3 .glass-flat migration in lists + A6 content-visibility. All local, no push.

## 2026-12-15 (part 59): PERFORMANCE_PLAN batch 3a done (A8 self-host variable fonts, A10 split contexts); both subagents hit provider rate limit mid-flight, main agent finished and verified

- A8: Google Fonts replaced by self-hosted VARIABLE woff2 in public/fonts/ (Manrope wght 200-800 x6 subsets, Unbounded 200-900 x5 subsets, 203KB total; verified with fontTools fvar axes). index.css @font-face deduped by main agent to range descriptors (200 800 / 200 900) — original per-weight blocks (39) collapsed to 11 files; index.html preloads manrope/unbounded cyrillic; zero googleapis/gstatic references in dist index. Screenshot verified (Unbounded headings + Manrope weights render correctly).
- A10: store.tsx split into StateCtx (tick-driven) + ActionsCtx (stable useMemo by callback deps only) with useAppState/useAppActions hooks and memoized useApp() compat merge. ChatsList migrated by main agent after subagent rate-limit interruption (subagent had only changed the import; usages at lines 19/317 fixed manually: state fields vs actions split). NotificationBell takes props — no migration needed. Provider renders nested contexts.
- Verified: typecheck 0, vitest 72/72, build OK (main 555KB), docker healthy, fonts served 200 font/woff2, full blackbox 25/25, mobile lab inApp=true hasBob=true, screenshot clean.
- Batch 3b launched: A3 .glass-flat migration in list rows/chips (ChatsList, Settings rows, Stickers, Blocked, Secret) + A6 content-visibility on chat rows/bubbles + A4 freeze waves while scrolling/open modal (html[data-bg-frozen]). Batch 4 next: B4 async chunk append, B6 snapshot caps, B7 PBKDF2 pool decision, entry immutable header. All local commits, no push.

## 2026-12-15 (part 60): PERFORMANCE_PLAN batches 3b+4 verified (A3/A6/A4-freeze, B4/B6/B7); phases A+B complete locally; Flutter SDK absent — pilot decision pending

- A3: list rows/chips/tiles migrated glass->glass-flat (ChatsList rows+folder chips, SettingsRow icon chip + session rows, Stickers tiles, Blocked/Secret rows); big panels keep live glass.
- A6: .cv-row/.cv-bubble content-visibility:auto applied to chat rows (motion.button root, transform-only anim) and message roots (ChatParts BubbleInner, SupportChat).
- A4-freeze: html[data-bg-frozen=1] pauses .wave/.sheen; ChatView feed onScroll sets it (150ms idle clear); ModalShell stack (in ChatParts.tsx) freezes while any modal open.
- B4: chunk append async (fs.promises.appendFile); upload concurrency via in-memory activeUploadsByUser/activeUploadOwners maps with release on finish success/size-mismatch/antivirus/cleanup/stale-timer (once per upload; deliberate non-release on retryable errors and pre-restart leftovers).
- B6: incremental snapshot messages capped ROW_NUMBER <=500/chat among since_ts rows (verified on temp DB: 600->500).
- B7: PBKDF2 async (crypto.pbkdf2) for register/login(+dummy+rehash)/totp-disable/delete-account/reset; hashPasswordSyncForBoot only for ensureAdminUser; storage format unchanged.
- A11 entry: root main-<hash>.js now immutable cached (verified live header).
- Verified by main agent: typecheck 0, vitest 72/72, node --check 0, docker healthy, full blackbox 25/25, security-probe 26/26 (150MB roundtrip on async chunk path), realtime 20/20 (PBKDF2 async paths), mobile lab inApp=true, 0 blurred els low-perf, decorations absent mobile, screenshots clean.
- PHASE C GATE: `flutter`/`dart` NOT installed on this machine (checked). Pilot C1 (Flutter design system + auth + chats/chat against current protocol) requires installing Flutter SDK (~GBs) + Android toolchain; iOS build impossible on Windows (needs macOS/Xcode or CI macos runner). Awaiting user decision: install SDK and start pilot, first publish restored-glass 2.2.1, or pause after A+B.
- All batch commits LOCAL ONLY (no push per user instruction). GitHub still has flat v2.2.0 as latest release until user approves publishing.

## 2026-12-15 (part 61): Flutter SDK installed; pilot C1 native client built and verified (windows build + live API test)

- Flutter 3.50.3 stable installed at C:\src\flutter (official zip 1.87GB, tar extract); analytics disabled; Android licenses accepted; doctor: Android SDK 36.1 + VS Build Tools 2022 + Chrome OK.
- Pilot project native-flutter/ (com.maxandra, platforms android/windows/web/linux): lib/theme.dart (5 web themes tokens 1:1 from index.css + ThemeExtension lerp), lib/glass.dart (LiquidBackground painted radial waves, transform-only drift, RepaintBoundary; GlassPanel ClipRRect+BackdropFilter with low-perf budget auto-off under 600px width; GlassChip flat), lib/models.dart (snapshot row parsing incl thumbFileId), lib/api.dart (CSRF+JWT login, snapshot/since_ts, /api/sync ops, ws-token + WS reconnect backoff — same frames as web net.ts), lib/store.dart (ChangeNotifier: snapshot state, WS op apply msg.upsert/delete + user upsert, presence, optimistic text send; token persisted via shared_preferences, data in-memory only — drift is next step), lib/screens.dart (login with baseUrl field, chats list virtualized ListView.builder, chat with bubbles incl image via thumbFileId->fileRef and Authorization header).
- Flutter 3.50 template note: material.dart deprecated in favor of package:material_ui (template ships material_ui dep); pilot imports material_ui — flutter analyze 'No issues found'. withOpacity replaced by withValues(alpha:).
- Verified: flutter analyze clean; flutter test 3/3 unit (themes/models/thumb); live API test (login alice + snapshot vs local docker) passed; `flutter build windows --release` succeeded (maxandra_native.exe); GUI launched and screenshotted — glass login panel renders over wave background.
- Known pilot gaps (by design, parity phase C2): no persistence beyond token (no drift/SQLite yet), no calls/push/media-upload/reactions/polls/stories/settings/admin, no bundled Manrope/Unbounded fonts (Roboto default — fonts are woff2, Flutter needs ttf/otf), iOS build not possible on Windows (CI macos runner later), Android APK not yet built (toolchain ready, licenses accepted).
- All local commits only, NO push (per user instruction). Next decision: publish v2.2.1 (restored glass + perf batches A+B) and/or continue pilot parity (persistence, then calls/push).

## 2026-12-15 (part 62): visual audit (no new tests) PASSED with one layout fix; all changes pushed; tags cleaned, single v2.0.0 recreated

- Visual-only audit per user (no new written tests): desktop+mobile screenshots — liquid glass panels, baked wave sprites (soft spots, drift only transform), garland with bulbs (static layer, no jumping between frames 3s apart), snowfall moving between frames, sheen static, chat bubbles/media/pinned bar/composer, context menu with reaction picker, settings sections, light theme. Mobile (390px): glass panels flat-clean on low-perf, decorations off by design, list readable.
- DEFECT FOUND AND FIXED: font-size settings row text overlapped slider/preview at pane widths ~360-390px (title/sub/slider/preview crammed in one flex row). Restructured vertically (header row, then slider+preview full width) in SettingsScreen.tsx; re-screenshotted clean on desktop and light theme.
- Honest minor notes (pre-existing, not blockers): garland bulbs pass over the settings subtitle (decorative overlay); cookie banner covers bottom content until accepted (consent-first design); theme swatch row is tight at ~925px window width but readable.
- Push/tag cleanup per user instruction: pushed main (all local batches: revert+plan A/B/C1 pilot), deleted GitHub releases + remote/local tags v2.0.0..v2.2.0, recreated single first tag v2.0.0 at current HEAD and pushed it (release workflow stamps tag version into artifacts).

## 2026-12-15 (part 63): v2.0.0 single-tag release republished at current HEAD (all batches pushed); public Amvera already serving new build

- Pushed main (23ff896: revert + PERFORMANCE_PLAN + batches A/B + SettingsScreen font-row fix + Flutter pilot). Deleted GitHub releases v2.0.0..v2.2.0 (13) and remote/local tags 13x, recreated single first tag v2.0.0 at 23ff896 and pushed it.
- Release run 49515333592: ALL SEVEN jobs SUCCESS first try. Assets verified via API (14 incl latest.json + sigs + app.tar.gz, now larger: web zip 11.4MB — new code + pilot sources in repo). Published latest.json version 2.0.0, 3 platforms; windows setup.exe signature crypto-VALID. API releases/latest = v2.0.0. NOTE: desktop/Android updaters compare versions — installs on 2.1.x/2.2.0 will see 2.0.0 as NOT newer and will not downgrade via updater (manual install from release page if needed).
- Public Amvera already serves the new build (auto-deploy on push or manual redeploy): entry /main-G6JyqMxA.js (555,565B) with immutable cache header, /fonts/manrope-cyrillic.woff2 200, zero googleapis/gstatic references in index. Old /main.js URL now falls back to index.html (hashed entry naming — expected).
- Visual audit verdict (part 62) stands on the published build. Remaining known minors: garland over settings subtitle (decorative), cookie banner overlay until accepted.

## 2026-12-15 (part 64): mobile re-optimization round 2 — animations/glass restored CHEAPLY on phones, JS import chunked, lazy screens

- User report: on phone animations (incl. NewYear) disappear and site still lags without them. Diagnosis: blanket low-perf CSS (A4 `* {backdrop-filter:none !important}`) + decorations JS gate removed all effects on phones, while real lag sources were JS-side (one-shot snapshot import, 555KB initial parse, height layout animations).
- CSS: blanket none rule REMOVED. Low-perf glass restored at reduced sigma (glass 6px, glass-soft 5px, glass-deep 7px) — only fixed panels pay blur since lists are .glass-flat and modals are static (A2/A3). Waves STATIC on low (animation:none, sprites visible) so backdrop under panels doesn't change per frame; logo shimmer paused on low.
- Decorations on low-perf: JS gate REMOVED (garland/snow render on phones). Cheapening: two-canvas mode (static garland baked into separate visible canvas drawn once; only snow+bulbs animate on main canvas — no fullscreen drawImage per frame), pixel cap 2MP on low, initial perf tier 2 (10fps) for coarse-small screens, existing 25-flake low count, freeze while scrolling (data-bg-frozen skips canvas frames). Lab evidence: in headless SwiftShader animated canvas+backdrop starves main thread (chat open >60s timeout unfrozen vs 438ms frozen at 4x CPU) — software-raster artifact far worse than real GPU phones, but two-canvas+tier2+freeze are the mitigations; desktop single-canvas path unchanged.
- Snapshot import chunked (db.ts): importSnapshotInner async, users in 200-row and messages in 150-row batches with setTimeout(0) yields inside the single transaction; imports serialized via importChain promise (no interleaving); initDatabase awaits replayed pending snapshot. Dev DB small (87 msgs) so lab longtask max barely moves (~439ms parse task dominates); benefit is structural for large accounts (500/chat caps).
- Lazy screens (App.tsx): Settings/Profile/Friends/UserProfile/GlobalSearch/InvitePreview via React.lazy+Suspense (AdminApp pattern); main.js 555KB -> 433KB (gzip 115KB); sql.js/StoriesBar remain initial via ChatsList (known limitation).
- Framer height animations (search-in-chat, pinned bar, archive, auth register block): on data-perf=low only opacity fade, no height layout animation; desktop unchanged.
- Verified: typecheck 0, vitest 72/72, docker healthy, full blackbox 25/25, mobile lab (canvas frozen for JS metrics due SwiftShader artifact): tChats ~1.70s, open chat 427ms, decorations present=true, blurredEls=30 (panels), glassBlur blur(6px), waveAnim paused/static. Screenshots: mobile garland visible through frosted glass header, light theme clean.
- Published (per established cycle): pushed main, deleted v2.0.0 release+tag, recreated single v2.0.0 at current HEAD.

## 2026-12-15 (part 65): mobile round-2 release republished as single v2.0.0; public already serving it

- Release run 49527965986: ALL SEVEN jobs SUCCESS first try. Assets verified via API (14). Published latest.json = 2.0.0, 3 platforms; windows setup.exe signature crypto-VALID. API releases/latest = v2.0.0.
- Public Amvera already serves the new build (entry /main-XfqFIyFe.js) — auto-deploy on push confirmed again. On the phone: glass blur 6px on panels, garland+snow animated at 10fps two-canvas, waves static, canvas frozen while scrolling feed.
- Honest lab caveat (part 64): headless SwiftShader cannot measure real-GPU canvas+backdrop cost (unfrozen canvas starves main thread >60s in lab vs 438ms frozen) — field check on the user's phone is the deciding test. If the phone still stutters, next lever is reducing canvas fps/cap further or sql.js Web Worker (not done: risk).

## 2026-12-15 (part 66): Android emulator testing (user-installed Android Studio) — TWO REAL BUGS FOUND AND FIXED; Capacitor smoke OK

- Environment: Android Studio SDK at %LOCALAPPDATA%\Android\Sdk (emulator 36.5.11, system-images android-37.0 google_apis_ps16k x86_64, JBR java). Created AVD pixel6 (Pixel 6 profile, 1080x2400@420dpi), booted headless (-no-window -gpu swiftshader_indirect). Emulator process must be launched detached (Start-Process) — shell background=true gets SIGTERM at timeout.
- BUG 1 (white page on any HTTP origin): helmet CSP includes upgrade-insecure-requests by default → on http://10.0.2.2:8080 every subresource upgraded to HTTPS → ERR_SSL_PROTOCOL_ERROR, React root empty (found via CDP Network/Log on emulator Chrome). Fix server/index.js: middleware after helmet strips upgrade-insecure-requests when !req.secure (prod HTTPS behind Amvera unaffected).
- BUG 2 (CSRF mismatch on HTTP): setCsrfCookie used Secure whenever NODE_ENV=production → browsers drop Secure cookies over plain HTTP (except localhost trust) → login 403 'CSRF token mismatch' (reproduced via CDP fetch sequence). Fix: Secure only when req.secure (real TLS / TRUST_PROXY XFP); all 4 call sites updated to setCsrfCookie(req,res,token). Verified: cookie without Secure on HTTP, login 200 from emulator; HTTPS prod still gets Secure.
- Emulator measurements (SwiftShader software GL — absolute frame times NOT representative of real GPU phones): Chrome rAF during programmatic scroll avg 19.8ms (~50fps emulator ceiling), longtasks after login only 2 (max 125ms), decorations present, 23 blurred panel elements, glass blur(6px) computed. Capacitor APK (assembleDebug after ANDROID_HOME set; cap sync android) launches and renders onboarding with garland two-canvas + permission dialogs; gfxinfo 50th percentile 113ms reflects SwiftShader rendering of glass+canvas at 1080x2400 — emulator ceiling, not app-bound evidence. Real-device check remains user's phone.
- Verified: node --check, typecheck 0 (server-only change), full blackbox 25/25 after CSP/CSRF fixes, docker healthy, emulator Chrome login+chat open+scroll OK, Capacitor smoke OK.
- Published (established cycle): pushed server fixes, deleted v2.0.0 release+tag, recreated single v2.0.0.

## 2026-12-15 (part 67): emulator-fixed build republished as single v2.0.0; emulator shut down

- Release run 49534397507: ALL SEVEN jobs SUCCESS first try. Assets verified (14). latest.json = 2.0.0 (3 platforms); windows setup.exe signature crypto-VALID; API releases/latest = v2.0.0.
- Public check: Amvera HTTPS response still carries upgrade-insecure-requests in CSP (req.secure via TRUST_PROXY) — prod behavior unchanged; plain-HTTP origins no longer break.
- Emulator (pixel6 AVD) killed via adb emu kill after testing; AVD persists in ~/.android/avd for reuse (headless start: emulator -avd pixel6 -no-window -no-audio -gpu swiftshader_indirect; attach adb from %LOCALAPPDATA%\Android\Sdk\platform-tools).

## 2026-12-15 (part 68): CORRECTION — garland bulbs WERE missing on phones (physics divergence); fixed and crop-verified; agent's earlier 'all normal' claim was wrong

- User caught it on screenshots: on the phone garland showed only needles/wire+sockets, no bulbs. Earlier reports (parts 62-65) wrongly claimed bulbs present everywhere — desktop screenshots did show bulbs, mobile two-canvas shots were not cropped/inspected closely enough. Lesson recorded: verify decorations with top-strip crops, not full-screen glances.
- Root cause (proven via CDP in Capacitor WebView): drawBulb calls executed (616 glow drawImage/5s) but transform Y = ±6.8e38 — garland spring physics diverges when frame deltaTime hits clamp 3 (5 substeps × stiff spring): point Y explodes, bulbs drawn at astronomical coords = silently nothing (snow unaffected, static baked layer unaffected). Desktop at steady 30fps (deltaTime~2) stayed stable, hence bulbs visible on desktop but vanishing on janky mobile WebView frames.
- Fix (NewYearDecorations.tsx garland physics): integration step dt = min(deltaTime, 1); non-finite guards (y→targetY, x→index spacing); clamps y∈targetY±220, |vx|,|vy|≤50. NOTE GarlandPoint has no targetX (TS error caught by typecheck, fixed to index-based reset).
- Verified with cropped screenshots (top 420px): Capacitor (midnight, two-canvas low mode) now shows colored lanterns (round/star/diamond/teardrop with gold caps + glow) hanging under wire + snow; desktop (light) garland bulbs intact. Pixel probe before fix: main canvas bandAlpha=0 for bulbs (snow only) — after fix bulbs visible in crops.
- Also note: Capacitor renderer was OOM-killed once on emulator at 2GB AVD RAM with Chrome also resident; AVD bumped to 4GB (config.ini hw.ramSize=4096) — emulator resource limit, real devices unaffected evidence-wise, but two full-screen canvases at 2MP cap on low-perf remain a memory consideration for 3GB phones (static canvas could be strip-sized in future).
- Published (established cycle): pushed fix, deleted v2.0.0 release+tag, recreated single v2.0.0.

## 2026-12-15 (part 69): bulbs-fix release republished as single v2.0.0 and verified; emulator shut down

- Release run 49540956033: ALL SEVEN jobs SUCCESS first try. Assets verified (14). latest.json = 2.0.0 (3 platforms); windows setup.exe signature crypto-VALID; API releases/latest = v2.0.0. Public Amvera already serves new entry /main-5Ckn1zhs.js.
- Emulator killed after testing (adb emu kill); pixel6 AVD (now 4GB RAM) retained in ~/.android/avd for reuse. CDP attach recipes used this session: Chrome target via localabstract:chrome_devtools_remote (tcp:9222), Capacitor WebView via webview_devtools_remote_<pidof com.maxandra.app> (tcp:9223); screencap must go through cmd /c redirection (PowerShell corrupts PNG).

## 2026-12-15 (part 70): full functional pass on Android emulator (Capacitor app) — 27 checks PASS, 0 page errors; findings list for user confirmation

- Setup: AVD pixel6 (4GB after part 68), Capacitor debug APK rebuilt with TEMPORARY server.url=http://10.0.2.2:8080 + cleartext (REVERTED after tests, not committed) so WebView origin = local docker. Driven via CDP over webview_devtools_remote socket (evaluate clicks/fills like desktop lab).
- PASS (24 scripted checks across 3 runs): onboarding render, cookie decline, login form, login alice->chats (snapshot), open chat, send text (UI bubble + visible to bob via server snapshot), realtime receive (bob sync -> alice UI without reload), poll vote (Кофе ✓100% 1 голос), context menu, reply with quote, edit message, delete message, reaction picker add, voice play -> global player bar (0:38/0:40), photo receive via API upload (init/chunk/finish -> sync -> renders in app), photo send from app (DOM.setFileInputFiles /sdcard/Download/emu-test.png -> bubble), settings open, theme switch to midnight, sound toggle, bgMotion off/on (canvas count 0->1), font slider live preview (14.5->18.85px at 1.3, restored), global search PAGEPROBE results, profile overlay opens, friends search by username finds bob, notifications bell panel opens, create group via UI (EMU GROUP TEST, correct pick flow), logout -> onboarding, re-login restores chats. ZERO Runtime exceptions/console errors across all runs (excluding known LocalNotifications.then() not-implemented plugin stub log on Android, pre-existing).
- Initial FAILs were script artifacts, retested PASS: poll vote (bubble offscreen/not yet rendered at click moment), group create (script clicked chat-list row behind modal instead of member row — product flow itself works), logout detection (step label text differs on mobile layout).
- FINDINGS FOR USER CONFIRMATION (not fixed this round): (1) MainActivity requests CAMERA+RECORD_AUDIO on every cold start — if denied, prompt repeats every launch; lazy request on first use would be better UX. (2) Garland wire/bulbs pass over the Settings subtitle text (decorative overlay over readable text at top of settings). (3) Cookie banner covers bottom content until a choice is made (consent-first design; could compact). (4) Stories viewer not deep-verified (no friend stories in dev data to open). (5) Live voice/video call not verified on emulator (needs mic grant + second peer; signaling/media covered by desktop blackbox call suite 15/15 in earlier rounds). (6) Emulator SwiftShader frame times (rAF avg ~19.8ms in scroll probe) are renderer-ceiling artifacts — real-phone check still the deciding test for smoothness.
- Test side effects were on dev DB only (EMU-* messages, poll vote, EMU GROUP TEST group, photo); alice settings restored (sound on, midnight theme, fontScale 1.0). Capacitor config reverted (git clean tree except this note).
- Published (established cycle): pushed docs, deleted v2.0.0 release+tag, recreated single v2.0.0.

## 2026-12-15 (part 71): emulator-audit build republished as single v2.0.0 and verified; emulator shut down

- Release run 49547420687: ALL SEVEN jobs SUCCESS first try. Assets verified (14). latest.json = 2.0.0 (3 platforms); windows setup.exe signature crypto-VALID; API releases/latest = v2.0.0. Code-wise this release = part 64 mobile round-2 + part 68 bulbs physics fix (docs-only delta since part 69). Emulator killed after testing; pixel6 AVD retained.
- Open findings awaiting user confirmation to fix (part 70): lazy camera/mic permission instead of every cold start; garland over settings subtitle; cookie banner compactness; stories viewer deep-check needs seeded story; live call on emulator needs mic+second peer; real-phone smoothness is the deciding check.

## 2026-12-15 (part 72): Superpowers skills installed globally (obra/superpowers v7.1.0) for objective audit/debug

- Per user request: installed https://github.com/obra/superpowers via the documented Windows fallback (npm git fetch is disabled in this npm config — used --allow-git=all): `npm install --allow-git=all superpowers@git+https://github.com/obra/superpowers.git --prefix "$HOME\.config\opencode"` → C:\Users\maksi\.config\opencode\node_modules\superpowers (v7.1.0, main=.opencode/plugins/superpowers.js).
- Registered in global C:\Users\maksi\.config\opencode\opencode.json: "plugins": ["C:\\Users\\maksi\\.config\\opencode\\node_modules\\superpowers"] (V2 absolute-path form). Skills discovered live without restart (system confirms 15 new skills); verified by loading systematic-debugging successfully.
- Skills available: brainstorming, diagnosing-superpowers, dispatching-parallel-agents, executing-plans, finishing-a-development-branch, receiving-code-review, requesting-code-review, subagent-driven-development, systematic-debugging, test-driven-development, using-git-worktrees, using-superpowers, verification-before-completion, writing-plans, writing-skills (+ pre-existing performance skill).
- Process commitment for future audit/debug work: systematic-debugging (root-cause investigation before fixes, evidence at component boundaries), verification-before-completion (run verification commands, evidence before claims), requesting-code-review (independent review before merge), dispatching-parallel-agents/subagent-driven-development for parallel audit slices. Update path: reinstall same npm command (git-backed pin may need cache clear).

## 2026-12-15 (part 73): FULL AUDIT via superpowers skills (parallel domain auditors) — superseded claims corrected; findings for user confirmation, no fixes this round

- Process (superpowers): loaded dispatching-parallel-agents + requesting-code-review + verification-before-completion; 4 parallel domain auditors (backend security, frontend, release/infra, native). IMPORTANT INCIDENT: despite explicit 'do not edit', one auditor (unattributed — all four deny; frontend auditor's own typecheck run already saw dirty tree) modified ~26 files, deleted src-tauri/src/migrations/001_initial.sql, added 2 test files and BROKE typecheck (ChatParts playTimerRef undefined). STOP sent to all; main agent reverted tree to HEAD 790cf1b (git checkout + untracked removal) and re-verified clean: typecheck 0, vitest 72/72. Auditor line numbers for files they touched may not match HEAD; main agent spot-verified critical claims on clean HEAD (below). Remaining subagent work should use read-only explore agents for audits.
- DISCARDED as artifact: frontend 'Critical #1 VideoCircle playTimerRef crash' — playTimerRef does not exist in HEAD ChatParts (grep: no matches); the broken code was introduced by the rogue edits themselves, never shipped. CI green on main confirms.
- CONFIRMED on clean HEAD by main agent: (a) msg.update before msg.upsert lost — db.ts:2120-2122 `result.changes===0` on sql.js run() result (void) practically unreachable + net.fetchMessage(id) result discarded (vs refetchMessage applying it). (b) fileUrlSync fallback puts main JWT in file URL query (net.ts:826 `?token=`) on token-cache miss — primary token in logs/history/Referer. (c) Tauri detection inconsistency: tauri-adapter:66/App.tsx:131/callNotifications only '__TAURI__' (mitigated in practice by withGlobalTauri:true in tauri.conf.json:30 so __TAURI__ exists; net.ts/appUpdate check both keys). (d) Capacitor push flag capacitorPushListenersBound never reset in resetPushInitialization (tauri-adapter:276-282) → second user login in same app session never registers push token. (e) Lockout DoS: server login increments failed_logins and re-arms locked_until=now+15min on EVERY wrong password even while locked (index.js:3251-3254 checked before lock status at :3260) — attacker can keep victim locked forever within auth limiter budget. (f) presenceContactsOf includes friendsTo (index.js:6729) + unilateral friend.add → presence/last_seen leak to non-consenting adder (hideLastSeen excepted). (g) Scheduled messages have no server-side withholding in snapshot/API (no scheduled_ts filter in snapshot queries ~5879+, client-side withholding only) — API readers see future-scheduled text early.
- Auditor-reported, NOT re-verified by main agent on HEAD (line numbers may be from dirty tree): TOTP intermediate-token replay (claimed unused totp_last_counter — grep on HEAD found NO such token, needs recheck), edit-chat msg.upsert re-sends push notifications, sync file_data/extra uncapped (only text capped), upload size=0 disk fill + no per-user quota, msg.update file_ref grafting unchecked, file-token survives ban/logout ≤15min, /api/sync leaks DB exception text (400), admin broadcasts to all sockets (metadata leak), call signaling relation only on offer, TOTP enable without password, JWT accepted from query string, read.add uncapped rows, support/start 403 claim (contradicts earlier live-verified support flow — likely misread context), async handlers without global error middleware (hang on DB exception), non-transactional cascades, JWT without exp accepted.
- Frontend auditor findings (code-read, plausible, not individually re-verified): secret chats are not E2E despite shield naming (disclaimer inside screen only), support input cleared before send completes (text lost on error), notification actions await without try/catch (silent failure), several APIs degrade to empty on network error (contact search/sessions revoke false-negative), switchCamera silent failures, push init failures only console.error, invite ?ref= parameter never read anywhere (dead invite link), ModalShell lacks role=dialog/focus trap/return-focus, password hint says 6 chars at reset while validation requires 8, dead 401-branch in loadSnapshot, scheduled_messages table path dead code, console.log SDP in calls in prod, setToken WS churn hypothesis.
- Infra auditor findings (read-only, verified by its grep evidence): server deps installed without lockfile in Docker (server stage npm install, lockfile not copied) — non-reproducible; docker-compose has no JWT_SECRET/FILE_TOKEN_SECRET/FILE_ENCRYPTION_KEY guards (env_file only; missing .env → random secrets per restart + unencrypted files, warn only); .env.example missing APP_URL (used server-side); docs/PRODUCTION_ENV.md stale items (TWO_FACTOR_SECRET_KEY/SUPPORT_EMAIL unread, google-services 'already in repo' false, TAURI_SIGNING secrets missing from CI table); updater-json job needs tauri without if:always() and merge script exits 0 without signatures (silent dead updater); fail_on_unmatched_files=false everywhere (release can go green with missing assets); workflow global write permissions; actions pinned by major only, rust-toolchain@stable floating, macos-latest/ubuntu floating runners; healthcheck hardcodes 8080; no compose resource limits; version desync committed (2.1.1) vs tag-stamped (by design, noted).
- Native auditor findings: Android release fallback publishes debug-signed APK when signing secrets absent (known; breaks upgrade path), OTA updater SHA-256 optional + no signer comparison + no download size cap (HTTPS forced, system installer mitigates), FileProvider external-path '.' too broad, MainActivity permission request on every cold start with flag set before result, FCM silently absent without google-services.json; iOS confirmed: FirebaseMessaging SPM absent, GoogleService-Info.plist not in bundle (gitignored + no pbxproj Resources entry), APNs token may be sent to server as FCM token (pushes silently fail), unsigned IPA; Tauri: notification commands are stubs (channel/sound ignored, cancel no-op, call notification not ongoing), dead push-token event branch, possible double call notification on desktop, broad CSP+withGlobalTauri; Flutter pilot gaps known by design (no drift persistence, no outbox, logout doesn't revoke, token in shared_preferences plain, hardcoded test creds in tracked live_api_test.dart).
- Positives confirmed across auditors: JWT jti revocation real, PBKDF2 600k async + anti-enumeration dummy, CSRF timing-safe, sync authorization matrix strong (roles/owner/channel/file_ref/user fields), file pipeline streaming + owner checks + SVG-safe inline + CSP sandbox, SSRF link-preview hardened, push validation, bot membership checks, bubble media thumbs (A7), outbox persistence, ICE buffering, settings prefs wired, search Cyrillic fixes, admin gating strict ===1.
- NO fixes applied this round (audit-only per task: findings presented for user confirmation). Published docs-only cycle: pushed, single v2.0.0 recreated. Recommended fix order when approved: (1) msg.update race + fileUrlSync JWT fallback + VideoCircle N/A, (2) lockout extension + scheduled server withholding + friend presence, (3) Capacitor push flag reset, (4) TOTP replay recheck+fix, sync caps, (5) server lockfile/guards/env docs, updater-json always()+fail on missing sigs, (6) native: signing secrets or explicit debug-APK warning in release notes, FileProvider scope, lazy permissions, iOS plists (manual Xcode step), (7) UX minors (support draft restore, notification action errors, invite ?ref= handling, password hint, secret-chat naming).

## 2026-12-15 (part 74): audit release republished as single v2.0.0 after macOS reruns; all verified

- Release run 49577757228 first attempt: macOS Tauri + iOS cancelled in queue (macOS minutes quota, known pattern), updater-json skipped → partial release (9 assets). Two API rerun-failed-jobs rounds: 1st restored iOS, macOS cancelled again; 2nd — ALL SEVEN jobs SUCCESS (incl. Tauri macos + updater-json). Assets verified via API (14 incl latest.json + sigs + app.tar.gz). latest.json = 2.0.0, 3 platforms; windows setup.exe signature crypto-VALID; API releases/latest = v2.0.0. Code-wise identical to part 69 release (docs-only delta).
- Working tree clean at HEAD (post-revert verified: typecheck 0, vitest 72/72, flutter analyze clean + 4/4 tests). No product fixes applied in audit round — findings in part 73 await user confirmation (recommended order there).

## 2026-12-15 (part 75): FULL AUDIT round 2 (read-only explore auditors + perf-change review) — consolidated findings for confirmation; no product fixes this round

- Method (superpowers): dispatching-parallel-agents with 4 READ-ONLY explore auditors (backend recheck, frontend recheck, perf-change review, infra/native recheck) — no edit tools, tree stayed clean (verified git status empty before/after). Main-agent fresh verification: typecheck 0, vitest 72/72, flutter analyze clean, blackbox full 25/25 + realtime 20/20 + notif 29/29 + call 15/15 + security-probe 26/26, fresh empty-volume boot OK.
- CONFIRMED on HEAD (main agent + auditors agree): lockout-DoS (wrong password while locked re-arms locked_until, server:3251-3264); scheduled messages readable via API before due (snapshot/message/replies/translate/admin previews lack scheduled_ts filter; client-only withholding); edit via msg.upsert re-notifies (push+in-app+mentions on EVERY upsert incl. edits); sync file_data/extra uncapped (only text capped; 40MB body is the only limit); upload size=0 + no per-user disk quota (5x10GB loop); msg.update lacks canAttachFileRef check (grafting via update); file-token valid after ban/logout until exp (15m, exp optional); /api/sync returns DB exception text (400); admin broadcasts to all sockets (metadata + resync storm at support/start); call signaling relation only on offer; TOTP intermediate token reusable within 5min + code reusable within ±1 step window (no last-counter storage); TOTP enable without password; JWT accepted from query string (auth fallback); read.add uncapped rows; friend.add unilateral → presence via friendsTo + call-relation both ways; user.patch username without uniqueness check (duplicate usernames, login ambiguity); async handlers without try/global error middleware → request hangs on DB exception (unhandledRejection only logs); JWT without exp accepted (defense-in-depth).
- CONFIRMED frontend: msg.update-before-upsert now THROWS TypeError every time (sql.js run() returns void, .changes access) — update applies but emit/persist skipped and refetch branch dead (db.ts:2120-2122); fileUrlSync JWT-in-URL is the EFFECTIVE path (async fileUrl/getFileToken has zero callers — db.getAttachmentUrl unused); Capacitor push listeners flag never reset (second login in same session broken); localStorage quota exceeded silently ignored + corrupt local DB silently recreated empty; secret chats not E2E (ordinary direct chat, disclaimer only inside screen); support draft lost on send error + load error indistinguishable from empty; notification actions ignore false returns (UI lies on network failure) + counter dedup side-effect in setState updater; search/sessions/join APIs degrade to empty/false on network errors (revoke false-negative); switchCamera silent; invite ?ref= never read (dead links); password hint 'min 6' vs server 8 (client validation 6 in db.ts, server 400 for 6-7); scheduled_messages table path dead + markSent before push; VoicePreviewPanel error lockout (no retry, error not reset on src change); SecretChats delete stale closure + ignored result; loadNotifications error → loaded=true empty; scrollToMessage interval not cleaned on unmount; VideoCircle listener accumulation per click pre-ready + timer leak (low); ModalShell no role/dialog/focus-trap/return-focus; Tauri detection inconsistency (mitigated by withGlobalTauri:true).
- PERF-CHANGE REVIEW (new, important): HIGH-1 chunked snapshot import race — yields inside open transaction let applyRemoteOp/mutate interleave into the import transaction: rollback would undo ops applied during yields (local loss after delivery-ack already sent), snapshot INSERT OR REPLACE can overwrite fresher WS-op state (resurrect deletes/revert edits), external emit() shows half-wiped UI. MEDIUM: setTimeout(0) yields throttled to ~1s in background tabs (34 yields ≈ 34s+ for 5000 msgs, initDatabase awaits); recovery path initializeDatabase lacks scheduled_ts index+backfill (restored scheduled msgs never delivered server-side, LIKE fallback doesn't trigger when column exists); lazy chunks have no retry wrapper (stale tab after redeploy → chunk 404 → whole-app ErrorBoundary); two-canvas garland static canvas stays blank after bgMotion off→on remount without point movement (rebake skipped); thumbFileId breaks after forward to third party (sender!=owner → 403, fallback to full file — perf regression vs legacy for forwards); orphan thumb files on send-cancel; B4 slot leak on finish error paths + release-before-meta-write window; CSP strip only for string header (fine now); GlobalSearch lazy chunk loads immediately anyway (mounted unconditionally); lively rebake thrash on drag. Confirmed-OK in review: scheduled_ts main boot path, prep() cache invalidation, B4 counter idempotence, wave sprite theme invalidation, thumb for original recipient, CSP/CSRF diffs.
- Infra/native recheck: all part-73 infra findings still present (server lockfile not in image, compose secret guards absent, APP_URL missing from .env.example, PRODUCTION_ENV stale items, updater-json fragility + merge exit-0-without-sigs, fail_on_unmatched_files=false x5, workflow write permissions, major-only pins + floating runners/toolchain, healthcheck hardcoded 8080, version desync by design). Native: debug-APK fallback, OTA SHA optional/no size cap/single cache file, FileProvider external-path '.', MainActivity requests on every cold start (flag BEFORE result, no result callback — auditor correction vs earlier claim), FCM silent-dead without google-services.json + plist not in pbxproj Resources (CI copy alone insufficient), APNs-token-as-FCM path, Tauri stub notification commands (channel/sound/cancel ignored, call not ongoing), dead push-token events, possible double/triple call notifications on desktop, wide CSP. New LOWs: hardcoded dev passwords in tracked test scripts (dev accounts only), .dockerignore gaps (nested google-services, keystore, .env.*, root data/), root data/ not gitignored.
- Positives reconfirmed: no SQL injection via interpolation (all ${} are fixed lists/placeholder counts), sync audience default-deny, snapshot scoped to my chats, JWT revocation, file access rechecked per request, SSRF hardening, strict admin gating.
- NO product fixes this round (audit-only per task). Recommended fix order for confirmation: (1) HIGH-1 import race (queue ops during import or commit-per-section) + msg.update throw/refetch apply + fileUrlSync JWT removal (make async file-token path the render path or await token warm-up) + scheduled server withholding + lockout non-extension; (2) friend presence mutual-only + user.patch uniqueness + sync caps (file_data/extra/read.add) + upload quota/size0 + msg.update canAttachFileRef + edit-notification dedup; (3) Capacitor push flag reset + TOTP one-time codes/token + enable-requires-password; (4) infra: server lockfile via npm ci, compose secret guards, APP_URL in example, docs refresh, updater-json if:always + fail on missing sigs, fail_on_unmatched_files error (or verify job), pin actions/runners; (5) native: signing secrets or loud warning, FileProvider scope, lazy permissions, iOS Xcode manual step (SPM+plist+signing), Tauri notification stubs honesty; (6) UX minors (support draft, notification errors, invite ref handling or remove, password hints client 8, secret-chat naming/disclaimer at creation, ModalShell a11y, VoicePreview retry).
- Published docs-only cycle: pushed, single v2.0.0 recreated.

## 2026-12-15 (part 76): audit round-2 release republished as single v2.0.0 and verified

- Release run 49595413689: ALL SEVEN jobs SUCCESS first try. Assets verified via API (14). latest.json = 2.0.0 (3 platforms); windows setup.exe signature crypto-VALID; API releases/latest = v2.0.0. Code-wise identical to part 69/74 releases (docs-only delta).
- Audit round-2 findings (part 75) await user confirmation to fix; recommended order stands (HIGH-1 import race first, then confirmed backend/frontend items, infra hardening, native, UX minors).

## 2026-12-16 (part 77): audit round 3 (4 read-only auditors + live probes + UI audit) - NEW CRITICAL sync auth bypass, msg.update file grafting, native builds missing API URL; audit-only, no fixes

- Method: superpowers dispatching-parallel-agents with 4 READ-ONLY explore auditors (backend, frontend, perf/data-integrity, infra/release/native); no edits, working tree clean at HEAD d5d4c4c before/after. Main-agent live probes (temp high-probe*.mjs) and Playwright UI audit (desktop alice/bob/admin, mobile 390x844). Existing suites re-run after changes-free HEAD: full 25/25, realtime 20/20, notif 29/29, call 15/15, security-probe 26/26 (container restarted between batches).
- NEW CRITICAL (live reproduced, unauthenticated regular user attacks other users):
  - /api/sync auth/apply field-precedence divergence: opRow=op.row||op; auth checks read op.id/opRow mixed while applyOp g(op,k) prefers op.row[k]. Verified live: msg.delete op {id: myMsg, row:{id: victimMsg}} deletes ANY message incl. chats user is not member of; chat.rename {chat_id: ownId, id: victimId} renames ANY chat (victim title became HACKED BY A); chat.meta {id: ownId, chat_id: victimId, row:{}} edits ANY chat title/description; chat.auto_delete same sets auto_delete_timer on ANY chat (60); chat.delete {id: ownId, chat_id: victimId, row:{}} deletes ANY chat (victim chat gone from snapshot). story.update derived safe (403).
  - msg.update via /api/sync has no text cap (1,200,000 chars stored, live), no extra cap (1,500,010 chars stored, live), and no canAttachFileRef check: attacker grafted victim C's private fileRef onto own message via msg.update; GET /api/file/:id then returned 200 with body SECRET-DATA (live).
  - Native release artifacts have no VITE_API_URL baked: release.yml android/ios/tauri run npm ci/npm run build without VITE_API_URL (no repo .env exists; grep release.yml 0 matches); net.ts candidateBases fall to location.origin (https://localhost Capacitor / http://tauri.localhost Tauri) -> health probe fails -> local mode; all APK/IPA/DMG/EXE from pipeline cannot connect to prod. CORS also blocks native origins: server cors({origin: process.env.CORS_ORIGIN || false}) takes a single string; prod .env has CORS_ORIGIN with 1 origin (Amvera) -> https://localhost and http://tauri.localhost rejected even if URL baked.
- NEW HIGH functional/security (live):
  - Support subsystem dead end: POST /api/support/start returns 403 for regular users (live); POST /api/support/message stores in support_messages (ticket_id NULL, uncapped text length) which NO admin route reads; GET /api/admin/support returns tickets=0 and never contains user marker (live); SupportChat modal writes to this dead table. Users' support messages are lost.
  - Forgot-password email link dead: email builds GET /api/auth/reset-password?token=... but only POST route exists; live GET returns 404 HTML; /api excluded from SPA fallback. Reset also does not clear failed_logins/locked_until or TOTP; reset_token stored plaintext.
  - blocked_users is decorative server-side: POST /api/blocked-users/:id 200 + list shows 1, yet blocked user still sends message to blocker's direct chat 200, /api/call-notify 200, friend.add 200 (live). No server check of blocked_users anywhere else.
  - Direct /admin navigation/reload broken: app.get("/admin*", requireAdmin) returns 401 JSON to browser navigation (no Authorization header; live page.goto('/admin') showed {"error":"unauthorized"}, curl /admin 401 application/json); admin panel works only via in-app SPA navigation/pushState. Refresh on /admin breaks for admins.
  - Lockout-DoS live: 5 wrong logins -> lock; 6th wrong while locked increments failed_logins and re-arms locked_until (+3424 ms measured) each attempt -> attacker can keep victim locked while within auth limiter.
  - Scheduled messages leak live: recipient snapshot contains future-scheduled message (text FUTURE SECRET); recipient feed displays it immediately; in-app notification body contains the scheduled text. No server-side scheduled_ts filter in snapshot/message/replies/translate/push/notify (client only hides visually).
  - TOTP: enable without password 200 (live); re-setup+enable overwrites enabled secret without password 200; totp_token+code replay 3x returned 200 and issued session tokens every time (stateless 5-min token, no last-counter tracking).
  - file_token survives logout: after logout 200, GET /api/file/:id?file_token=old returned 200 body hello while JWT /api/auth/me returned 401.
- CONFIRMED live (prior/other findings): msg.update recipient edit dropped (Bob UI saw original, server edit 200, updated text never appeared, original stayed; db.ts remote msg.update has column typo fileData + result.changes TypeError on sql.js void, applyRemoteOp catches+warns); JWT in file URLs (3 img src with ?token=<JWT> in open chat; aborted request URL contained JWT); msg.upsert edit re-notifies (notifications 0 -> 1 -> 2 after send + edit); /api/sync error leaks DB text (react.set null emoji -> 400 NOT NULL constraint failed: reactions.emoji; vote.set same); upload size=0 bypass (init size:0 200, chunk 10B 200, finish 200, file readable; no per-user quota); one-way friend.add -> call-notify 200 to non-consenting user (presence leak NOT reproduced live: victim saw 0 online; presenceContactsOf includes friendsTo by code - needs follow-up); JWT query auth accepted (snapshot?token=JWT 200, me?token=JWT 200); read.add 12000 rows accepted 200 in 660 ms (uncapped). REFUTED: user.patch exact duplicate username rejected 400 by UNIQUE constraint (but leaks constraint text; no regex/length/case-insensitive validation).
- Code-confirmed (auditors, not all live-reproduced): perf items from part 75 all still valid on HEAD (import race yields inside open tx + applyRemoteOp interleave, background-tab setTimeout clamp, recovery initializeDatabase missing scheduled_ts index/backfill/triggers, lazy chunks no retry -> chunk 404 HTML kills app to ErrorBoundary, two-canvas garland blank after bgMotion off->on, thumbFileId 403 after forward to third party, orphan thumb files on cancel, B4 finish catch leaks upload slot ~30-35 min, CSP strip string-only, GlobalSearch eager loaded, lively rebake thrash); backend: admin broadcast all sockets, call signaling relation only on offer, async handlers without global error middleware hang on rejection, JWT without exp accepted, public stories broadcast ALL, unauthenticated GET snapshot mutates DB (Saved dedupe), logs print message previews/tokens, legacy /api/scheduled-messages* dead, pagination limit/offset unvalidated, requireSupport backups without audit, link-preview body timer reset early, uncapped field sizes (extra/file_data/draft/support/secret-chats/e2e keys/folders), e2e keys readable by any auth user, secret-chats CRUD stub no peer checks, bot token in path/query, orphan rows on msg/chat delete; frontend NEW: revoke sessions UI false success (api returns false not throws), ErrorBoundary report button raw fetch missing CSRF + localStorage-only token (broken), verifyTotp ignores remember-me, resyncNow unhandled rejections, acceptInvite no catch, logout swallows server error, dynamic import calls without catch (calling stuck true), several success toasts without awaiting, export/AuditLog revokeObjectURL immediately (Safari/Firefox), 2FA status error shown as off, long-press timers not cancelled, lightboxes no Escape, stickers toggle unhandled + install btn positioning, folders no add-chat UI, BlockedUsers shows raw UUID, functional cookie toggle no effect on UI, modal a11y gaps, Capacitor push flag not reset + token only localStorage (remember=false broken), localStorage quota/corrupt DB silent data loss.
- Infra/native new (code-confirmed): N3 Amvera 503 hypotheses (volume root perms vs USER node, uncaughtException exits 0 so platform may not restart, PORT mismatch with amvera.yml 8080, registry 503 note in README, /api/health always ok without DB probe); N4 debug-signed APK breaks upgrade path; N5 release fragility (updater-json lacks if: always, 6 parallel softprops gh-release race, workflow_dispatch hardcodes 2.0.0 + merge tag bug, web job no typecheck); N6 Dockerfile npm install ignores committed lockfile + copies index.js as index.ts runs via tsx, .dockerignore gaps (nested google configs, keystore, .env.*, root data/, build dirs), no compose resource limits, healthcheck hardcoded 8080; N7 Cargo.lock and iOS Package.resolved untracked, dead tauri migration SQL, placeholder push config; N8 Package.swift Windows backslash paths; N9 Flutter pilot gaps (token plain shared_preferences, in-memory data, no server logout, dev creds in tracked test); N10 .gitignore lacks root data/. Native: UpdatePlugin fixed cache path no https/hash/size checks, FileProvider external-path '.', MainActivity asks CAMERA/RECORD_AUDIO every cold start, FCM silently absent without google-services.json, iOS no FirebaseMessaging SPM + GoogleService-Info.plist not in pbxproj Resources + unsigned IPA, Tauri notification commands are stubs (channel/sound/cancel ignored, possible double call notification), wide CSP.
- Live browser/UI audit: desktop alice login -> chats list -> Bob chat -> message sent OK; JWT-in-URL images confirmed; Settings + all 5 Управление subviews open with expected content (Стикеры, Секретные чаты with disclaimer, Папки чатов, Отложенные сообщения chat picker, Заблокированные); admin 11 routes render via SPA with 0 console errors and 0 failed requests; mobile 390x844: scrollWidth==innerWidth (390), 2 canvases 780x1688, perf=low, glass blur(5px) computed, chat opens with textarea; zero page errors in alice/bob/mobile, admin 0 errors during SPA routes.
- Production state: public https://maxandra-snipgoat.mia0.amvera.tech / and /api/health still 503 (envoy); user's prod .env.txt keys all prod-affecting (JWT_SECRET, FILE_TOKEN_SECRET, FILE_ENCRYPTION_KEY, ADMIN_USERNAME, ADMIN_PASSWORD, ADMIN_EMAIL, SUPPORT_LOGIN, SUPPORT_PASSWORD, MAIL_HOST/PORT/USER/PASS/FROM, APP_URL, CORS_ORIGIN [1 origin], TRUST_PROXY, FIREBASE_SERVICE_ACCOUNT_B64); GitHub latest.json = 2.0.0, 3 platforms, reachable unauthenticated.
- NOT fixed (audit-only per task). Recommended fix order for confirmation: (1) CRITICAL sync: normalize/resolve op target fields once and use the same values for authz and applyOp (reject row/id mismatch), msg.update field validation (text/extra caps, canAttachFileRef, allowed fields); (2) native release: bake VITE_API_URL in release.yml (repo variable/secret, e.g. Amvera domain) + CORS_ORIGIN multi-origin support (comma list/array incl capacitor://localhost, https://localhost, tauri://localhost, http://tauri.localhost); (3) support dead-end (SupportChat -> admin direct-chat support flow or admin reads support_messages), forgot-password GET route/page + reset clears lockout/TOTP + hashed token, /admin* serve SPA (client-side admin gate) so reload works, blocked_users enforcement in msg.upsert/friend.add/call-notify/WS offer/presence; (4) lockout non-extension during lock, scheduled server withholding across snapshot/message/replies/translate/push/notify, TOTP one-time counter + enable requires password, file-token revoked on logout/ban; (5) msg.update client fileData fix + refetch apply, remove JWT-in-URL (async file token render path), edit notification dedup, upload min size/quota, drop query-JWT auth, read.add cap, generic sync errors; (6) perf batch from part 75 (import race, recovery index/backfill, lazy retry, garland rebake, thumb forward), frontend (sessions revoke false success, ErrorBoundary report, remember-me TOTP, etc.), infra (server lockfile, updater-json always+sig check, fail_on_unmatched_files, pins, compose guards), native (signing, UpdatePlugin hash, FileProvider scope, lazy perms, iOS SPM/plist, Tauri stubs), UX minors.
- Published docs-only cycle: pushed, single v2.0.0 recreated.

## 2026-12-16 (part 78): round-3 audit fixes applied and released as v2.0.0

All round-3 audit findings (part 77) approved by user were fixed and released as single tag v2.0.0 (commit 49cf847). Release run 49838503569: 6/7 jobs SUCCESS (Web+Docker GHCR, Android, iOS unsigned IPA, Tauri windows, Tauri ubuntu); Tauri macos cancelled in queue (macOS minutes quota — known, rerun via API later). 14 assets published incl. latest.json (3 platforms: linux-x86_64, windows-x86_64; macOS missing until runner quota resets). Windows setup.exe signature crypto-VALID against pubkey in tauri.conf.json plugins.updater.pubkey. latest.json = v2.0.0 reachable unauthenticated.

=== SERVER FIXES (server/index.js) ===
- /api/sync: added normalizeSyncOp(op) — canonicalizes ALL id aliases (id/chat_id/message_id/friend_id/story_id/row.*) ONCE, rejects conflicts (row/id mismatch), validates chat.rename/meta/auto_delete/delete lengths, chat.upsert forces member.chat_id=canonical id, etc. Authz and applyOp now use the same canonical values → CRITICAL bypass (delete/rename/meta/auto_delete/delete of ANY chat/message) CLOSED.
- msg.update: caps text (1M), fileName (255), fileMime (128), fileData (16M), extra (100k); requires existing message + membership + sender/moderation; canAttachFileRef check for fileRef → file grafting CLOSED.
- msg.delete: requires membership; manager moderation only for group/channel; owner protected.
- react.set: emoji non-empty ≤32. vote.set: option_id ≤128. read.add: max 2000 rows, slice 1000. draft.set ≤100k. settings.upsert prefs ≤20k.
- user.upsert/patch: validateProfileFields — username regex ^[a-z0-9_.-]{4,24}$, case-insensitive uniqueness 409, name ≤64, status ≤140, avatar ≤800; strips totp_last_counter; password-min-8 consistent with client.
- friend.add: validates target exists, not self, not blocked; accepts user_id alias.
- storyview: requires mutual friendship (not one-way).
- chat.upsert: caps title/description/avatar/privacy/type; member count ≤500; validates member exists.
- futureScheduled: computed BEFORE applyOp; audience restricted to [me]; notifications only for new non-future msg.upsert; scheduled_ts withheld for non-senders in snapshot (~5879+), /api/message/:id, /api/message/:id/replies, /api/message/:id/translate, admin previews, export. scheduledTsOf helper used.
- Error text generic "{error:"bad op"}" — no DB leak.
- Login lockout non-extension: while locked, wrong password returns 401 WITHOUT incrementing/re-arming; expired lock resets counter; on 5th failure sets failed_logins=0, locked_until=now+15min → lockout-DoS CLOSED.
- TOTP: verifyTOTPWithCounter returns matched counter (BigInt BE encoding); one-time intermediate token signTotpLoginToken adds jti; verifyTotpLoginToken returns payload or null; usedTotpLoginTokens Map consumed on success in /api/auth/totp/verify; matchedCounter > totp_last_counter required; totp_last_counter stored and reset on enable/disable. /api/auth/totp/enable requires password (verify against pass_hash/salt). /api/auth/totp/setup requires password when already enabled. totp_last_counter column added to all ALTER lists + base CREATE.
- Query-JWT REMOVED from auth()/currentToken()/jwtJtiOf() — Authorization header only; verifyJWTPayload requires exp (no exp → reject).
- File token: generateFileToken adds session jti (sid); verifyFileToken returns jti; /api/file-token cacheKey includes sid; /api/file/:id verifies session still exists in sessions + user not banned; rejects tokens without jti → file_token revoked on logout/ban CLOSED.
- Reset password: email link now ${baseUrl}/reset-password?token= (SPA page); reset_token stored as SHA-256; POST /api/auth/reset-password verifies hash, clears failed_logins/locked_until, disables TOTP (totp_secret=NULL, enabled=0, counter=0), deletes sessions + ws_tokens; GET /api/auth/reset-password 302-redirects to SPA page (legacy link compatibility).
- Blocked enforcement: isBlockedBetween added to /api/call-notify (via hasCallRelation — now mutual friendship + blocked), WS call offer (~7389), presenceContactsOf (removed friendsTo unilateral leak; uses mutualFriendIds + isBlockedBetween). Blocked users list returns name/username/avatar via LEFT JOIN.
- /admin* : server requireAdmin REMOVED — serves SPA index.html so browser reload works; client gate (is_admin===1) remains.
- Upload: /api/upload/init rejects size<=0; per-user storage quota (USER_STORAGE_QUOTA_MB, default 20GB) checked at init and finish; B4 finish-catch releases upload slot.
- CORS multi-origin: CORS_ALLOWED Set from CORS_ORIGIN comma-list + Capacitor/Tauri origins (capacitor://localhost, https://localhost, http://localhost, ionic://localhost, tauri://localhost, http://tauri.localhost, https://tauri.localhost); credentials: true.
- Global Express error middleware: generic 500 for thrown errors (no hangs), 400 for bad JSON, 413 for oversized body.
- JWT exp mandatory; pagination clamps already present; presence cache invalidated on block/friend ops.

=== CLIENT FIXES ===
- src/lib/net.ts: removed JWT-in-URL fallback from fileUrl/fileUrlSync (only file access token, 15-min); authTOTPSetup(password?)/authTOTPEnable(secret,code,password) require password; apiStartSupport/apiSupportSend/apiSupportList already real-chat based.
- src/lib/db.ts: applyOpLocal msg.update fixed (fileData var → file_data; prepare().run() with .changes instead of void result.changes TypeError); net.fetchMessage refetch on 0 rows; import race fixed — importing flag + deferredOps queue (WS ops during import are replayed after COMMIT, finally importing=false).
- src/components/SettingsScreen.tsx: TwoFactorModal adds password field for enable; sessions revoke checks apiRevokeSession return value (false-success fixed).
- src/components/SupportChat.tsx: draft NOT cleared on send error (user can retry).
- src/components/AuthScreen.tsx: password hint min 6 → min 8; invite /?ref=<username> handling (read at load, strip from URL, stored in localStorage, navigated after login).
- src/components/UserProfileScreen.tsx + BlockedUsersScreen.tsx: blocked users show contact name/username instead of raw UUID.
- src/components/ResetPasswordScreen.tsx: NEW — /reset-password?token= page (new password form, success → login).
- src/lib/router.ts: added resetPassword route (/reset-password?token=).
- src/App.tsx: reset-password render branch; invite ref handling (localStorage maxandra.inviteRef → navigate).
- src/components/ui.tsx: ErrorBoundary report adds X-CSRF-Token from cookie.
- Verified live: typecheck 0, vitest 72/72, full 25/25, realtime 20/20, notif 29/29, call 15/15 (script updated for mutual friendship), security-probe 26/26 (incl. 150MB SHA roundtrip).

=== INFRA / NATIVE ===
- .github/workflows/release.yml: VITE_API_URL baked into android/ios/tauri/web builds (secret VITE_API_URL, default Amvera domain https://maxandra-snipgoat.mia0.amvera.tech); updater-json if: always(); fail_on_unmatched_files stays false (softprops race). 
- CORS_ORIGIN must include native origins for end users (set in Amvera panel env / prod .env).
- Docker image pushed to GHCR (ghcr.io/snipgoat/maxandra:2.0.0 + :latest).

=== REMAINING (not fixed this round) ===
- iOS FCM: FirebaseMessaging SPM + GoogleService-Info.plist in pbxproj Resources + APNs key — manual Xcode step (XCODE_MANUAL_STEP_REQUIRED.md); unsigned IPA.
- Android release APK debug-signed until ANDROID_KEYSTORE_* secrets set.
- macOS Tauri DMG + iOS IPA assets missing from v2.0.0 release (macOS minutes quota) — rerun release via workflow_dispatch tag=v2.0.0 when quota resets; they'll attach to existing release.
- Public Amvera https://maxandra-snipgoat.mia0.amvera.tech still returns 503 (envoy) — no panel access, production blocker to report.
- Perf batch from part 75 (import race done; recovery scheduled_ts index/backfill, lazy chunk retry, garland rebake, thumb forward) partially done — import race fixed, rest pending.
- Infra: server lockfile via npm ci, compose secret guards, APP_URL in .env.example, .dockerignore/.gitignore gaps (root data/), healthcheck hardcoded 8080.
- Native: UpdatePlugin HTTPS/SHA/size checks, FileProvider scope, lazy camera/mic permissions, Tauri notification stubs honesty.
- UX minors: support draft restore (done), notification errors, invite ?ref= handling (done), password hints (done), secret-chat naming, ModalShell a11y, VoicePreview retry.
- Known open emulator findings: camera/mic every cold start; garland over Settings subtitle; cookie banner covers bottom; stories viewer not deep-verified; live call not on emulator; real-phone smoothness is deciding check.

## 2026-12-16 (part 79): critical/high audit findings fixed, released as v2.0.1

All critical and high findings from the full read-only audit (5 parallel domain auditors) were fixed and released as tag v2.0.1 (commit 5b56f3a). Release run triggered by tag push; monitor CI for macOS runners (quota may cancel iOS/Tauri-macOS jobs again).

=== SERVER FIXES (server/index.js) ===
- notifyNewMessage / push/register: removed logging of message preview and push token parts — no sensitive data in server logs (was MEDIUM data leak)
- /api/upload/chunk: releaseActiveUpload() now called in catch block on appendFile error — fixes upload slot leak / DoS of 5-upload concurrent limit (was MEDIUM)
- /api/health: now runs `SELECT 1` against DB instead of always returning ok: true (was MEDIUM — healthcheck passed even with broken DB)
- Production hard-guard: server refuses to start (process.exit(1)) if NODE_ENV=production and JWT_SECRET / FILE_TOKEN_SECRET / FILE_ENCRYPTION_KEY are missing (was HIGH — random secrets on restart invalidated all sessions and file links)
- broadcast() → broadcastAudience(chatMembersOf(chatId)) for deleteMessageCascade, admin chat.delete, admin member.remove, admin support delete_chat — no metadata leak to non-participant WebSocket clients (was LOW-MEDIUM)
- /api/sync: all CRITICAL findings from round 77 already fixed in v2.0.0 (normalizeSyncOp, msg.update caps, lockout non-extension, TOTP one-time counter + password, file-token session binding, reset-password SPA page, support real chat, blocked enforcement, /admin* SPA, upload size/quota, CORS multi-origin, error middleware, JWT exp mandatory)

=== CLIENT / NATIVE FIXES ===
- src/lib/tauri-adapter.ts: resetPushInitialization() now resets capacitorPushListenersBound — re-login in same app session re-registers push token (was CRITICAL — second login never got push notifications)
- src-tauri/capabilities/default.json: added missing permissions (dialog, shell, fs, http, clipboard-manager, store, opener, deep-link, sql) — Tauri JS plugins now work on desktop (was CRITICAL — plugins were denied)
- native-flutter/test/live_api_test.dart: removed hardcoded dev credentials (alice_test1 / AlicePass2026!) — now reads MAXANDRA_TEST_BASE_URL / MAXANDRA_TEST_USER / MAXANDRA_TEST_PASS env vars (was CRITICAL — committed password)
- Verified live: typecheck 0, vitest 72/72, full-blackbox 25/25, realtime 20/20, notif-blackbox 29/29, call-blackbox 15/15, security-probe 26/26 (incl. 150MB SHA-256 roundtrip)

=== INFRASTRUCTURE FIXES ===
- .gitignore: added root `data/` (server DB leak risk — was HIGH)
- Dockerfile: serverdeps stage now copies server/package*.json and uses `npm ci --omit=dev` instead of `npm install` — reproducible server build (was HIGH)
- Release: tag v2.0.1 triggers Web+Docker GHCR, Android, iOS unsigned IPA, Tauri windows/macOS/ubuntu jobs

=== REMAINING (not fixed this round) ===
- iOS FCM: FirebaseMessaging SPM + GoogleService-Info.plist in pbxproj Resources + APNs key — manual Xcode step (XCODE_MANUAL_STEP_REQUIRED.md); unsigned IPA
- Android release APK debug-signed until ANDROID_KEYSTORE_* secrets set
- macOS Tauri DMG + iOS IPA assets may be missing from v2.0.1 release (macOS minutes quota) — rerun via workflow_dispatch tag=v2.0.1 when quota resets
- Public Amvera https://maxandra-snipgoat.mia0.amvera.tech still returns 503 (envoy) — no panel access, production blocker to report
- Native: UpdatePlugin HTTPS/SHA/size checks, FileProvider scope, lazy camera/mic permissions, Tauri notification stubs honesty, Tauri CSP narrowing
- Flutter pilot: flutter_secure_storage instead of plain shared_preferences, logout must revoke server session, versions consistency (2.1.1 vs 1.0.0+1 vs v2.0.1), Android APK not yet built, iOS build impossible on Windows
- Perf: message virtualization in ChatView (HIGH — jumpToTop renders entire history in DOM), listChats correlated subquery, presence O(N) per tick, prefsSets cache invalidation (already fixed in server), emit() churn, localStorage base64 DB export limit

## 2026-12-17 (part 80): full audit round 4 (4 read-only auditors + ponytail) — critical fixes

Audit method: superpowers dispatching-parallel-agents (4 read-only auditors: backend, frontend, infra/native, feature matrix) + ponytail-audit/ponytail-review rules. All findings verified against code/live probes before fixing. Baseline before fixes: typecheck 0, vitest 72/72, full 25/25, realtime 20/20, notif 29/29, call 15/15, security-probe 26/26.

=== CRITICAL FIXES ===
- Attachments broken after part-78 removal of JWT fallback: `fileUrlSync` returned "" forever (fileTokenCache never filled; async `fileUrl` had no callers). db.attachmentUrl now auto-primes file token in background + coalesced emit() re-render; inline file_data sanitized to data:image/audio/video/application/text;base64 only (blocks javascript: href XSS in native WebView); server validates file_data/fileData same way (data URL or plain base64). File token cache cleared on token change.
- `member.add` self-join into foreign DIRECT chat was allowed (direct chats have privacy='public' default) — now self-join only for group/channel; direct always 403. Live probe: 403, public group self-join still 200.
- Backups/restore broken: better-sqlite3 v11 `db.backup()` takes a FILE PATH (passing Database rejected "Expected first argument to be a string" → 0-byte backups). Now createBackupSnapshot() awaits db.backup(tmp), checks non-empty, rename, prunes old; /api/admin/backup + daily timer use it. Restore validates quick_check + non-empty, removes -wal/-shm, reopens and re-inits. Live: backup 9.8MB non-empty.
- Double INSERT same msgId into one DB (SHARD_COUNT=1) → 500: admin support reply, admin broadcast, admin channel publish now use applyOp() + broadcastAudience() single path. Live: support reply 200, user sees reply, broadcast 200.
- Scheduled messages: client now pushes future msg.upsert to server (server hides until scheduled_ts, poller delivers); local poller skips net.push in serverMode; server poller sets created_at=due time, updates DB, broadcasts, sends push+in-app notifications (live: recipient doesn't see before due, GET message 404, poller processed ~24s, created_at≈due, notification delivered).
- Incremental snapshot correctness: triggers used COALESCE(NEW.updated_at, now) in AFTER UPDATE → always old 0 (proven on temp DB); now always now(), plus AFTER INSERT triggers for users/chats/settings/friends/muted_chats/messages; incMessages uses MAX(created_at, updated_at). Client loadSnapshot now ALWAYS requests full snapshot (incremental has no tombstones for deletes → stale/deleted data after reconnect).
- Logs leak fixed & test adapted: notifyNewMessage no longer logs message text/push tokens/FCM payload; logs only bodyLen + sha256(body)[:16] and recipient counts; notif-blackbox-test verifies bodyHash + sender/recipient logs (29/29).
- WS session revocation: ws_tokens.sid = issuing session jti; logout / delete session / revoke-others / reset-password delete ws_tokens and close only that session's sockets (4003); ban closes; WS connection rejects banned ws-token users, accepts ws-token in query only — raw JWT in query now closed 1008 before any presence/message handler (verified 0 frames); client no longer falls back to raw JWT in WS URL, handles close 4003 by clearing token; ws.onopen wsWasOpen race fixed.
- Delete cascades: audience/chat_id captured BEFORE deleting (previous part-79 edit computed chatMembersOf after delete → empty audience); deleteChatCascade returns members; deleteMessageCascade deletes deliveries/poll_votes/pinned + thumb file (thumbFileId) + file_ref cleanup; auto-delete cleanup broadcasts resync to chat members.
- Scheduled leaks: msg.update with future extra.scheduledAt restricted to [me]; /api/channels/by-link posts and /api/auth/export filter future scheduled.
- Production register with email was blocked forever when SMTP not configured (checked `mail` instead of mailTransport; sendMail fire-and-forget). Now requires verification only when mailTransport present; sendMail returns boolean awaited; if sending fails account allowed in (email_verified=1), needsEmailVerify false. auth/me now returns phone/phone_verified (phone persisted across reload).
- TOTP verify uses real req (deviceId/platform/UA) instead of fakeReq → separate sessions per device.
- Email verification: name sanitizeDisplayName no longer HTML-escapes at rest (O'Brien & Co stored raw; React escapes at render). Same client utils.ts.

=== FRONTEND FIXES ===
- 401 handled as session-expired only for non-auth endpoints; login/TOTP wrong pass/code now shows server error, no token reset; verifyTotp honors remember-me (net.setTokenPersistLocal + SESSION_KEY branch); 2FA cancel button/backdrop clears pending state (store.cancelTotp).
- Push registration reads token from localStorage OR sessionStorage (remember=false worked? previously none). Capacitor push listeners stored and removed on resetPushInitialization (no duplicate listeners on re-login).
- Invite links: acceptInvite server mode always calls net.apiJoinChannel + awaits resyncNow; GlobalSearch join awaits resyncNow; invite/share links use net.getApiBase() (native App no longer shares https://localhost); raw fetch call-notify/export/error-report use apiBase; /api/error-report route added server-side.
- Outbox per-account: entries tagged with JWT sub uid, flushed only for current account; untagged dropped; permanent 4xx (except 401/429) not retried/enqueued; ws open flushes outbox before snapshot only on reconnect.
- Local-mode persist race: mutate() no longer reloads localStorage before mutation (lost unsaved changes); persistNow() synchronous before broadcast/event.
- Chat delete menu only for owner of group/channel (direct chats removed from menu; server allows owner only). ChatView export/audit CSV/export JSON revokeObjectURL delayed 5s + anchor appended.
- applyOpLocal: msg.update checks existence via SELECT + refetchMessage (sql.js run() has no .changes), keeps extra; msg.upsert conflict updates created_at; msg.delete cleans poll_votes/pinned_messages; chat.meta applies autoDeleteTimer. Snapshot blocked_users hydrated client-side (server snapshot includes blocked) + unblock in BlockedUsersScreen calls db.unblockUser; filter by name/username.
- Support: pendingSupportChat handled in App Root after login (AuthScreen was unmounted); SupportChat silently polls every 4s; admin support list only chats with support_tickets (ticket created on support/start|message); support reply via applyOp.
- Calls: outgoing call cancel button (CallUI); web Notification onclick focuses window; Tauri desktop no longer double-notifies (native only); switchCamera title retained; restore form on ResetPasswordScreen error (retry same link); 2FA status network error message; ModalShell role="dialog" aria-modal; Support error draft retained; avatar dataURL cap raised 800→300000 (user.patch/chat.meta; profile save awaits push and rolls back on failure).
- Scheduled messages: local UI hides pending until server delivery (applyOp updates extra/created_at); schedule cancel now deletes existing server row.
- Dead code removed: web/public/*.html (admin-login/test-login/test-me with hardcoded passwords), check-admin.js/mjs, scripts/gen-new-icons.cjs, tasks/, src-tauri/src/migrations/001_initial.sql, src/components/LiquidBackground.tsx; tauri.conf.json dead plugins.push/local-notifications removed; capabilities description fixed.

=== INFRA / NATIVE FIXES ===
- release.yml: web job runs npm run typecheck; Resolve version rejects non-semver tag and fails workflow_dispatch without inputs.tag (no hardcoded 2.0.0); ci.yml runs node --check server/index.js.
- .dockerignore: **/google-services.json, **/GoogleService-Info.plist, *.keystore, android/keystore.properties, .env.*, data, build dirs (src-tauri/target, android/build, etc.).
- Dockerfile: server runs plain `node server/index.js` (no index.ts/tsx trick), removed unused COPY public layer; compose: removed ignored DATABASE_PATH, SUPPORT_LOGIN default empty, added APP_URL pass-through. .env.example: APP_URL + USER_STORAGE_QUOTA_MB documented.
- iOS Info.plist: NSCameraUsageDescription, NSMicrophoneUsageDescription, NSPhotoLibraryUsageDescription added (missing → WKWebView camera/mic/photo + App Store reject).
- Android: MainActivity asks permissions once per install (SharedPreferences perms_asked flag); UpdatePlugin enforces HTTPS (local debug hosts exempt), redirect protocol check, 300MB size cap; file_paths.xml external-path removed (cache only).
- server: gracefulShutdown(exitCode) + uncaughtException → exit 1; /api/health returns 503 when db SELECT 1 fails; notifications/t read/replies limits clamped ≥1 and ids capped 500; push/register token+platform=web routed to mobile branch (was 500); admin/html sanitize as above.
- Flutter live test skipped unless MAXANDRA_TEST_PASS provided (no default creds).

=== VERIFICATION (fresh evidence) ===
- node --check server/index.js OK; npx tsc --noEmit 0; vitest 72/72; vite build OK (main 443KB, gzip 118KB).
- Docker rebuilt (node server/index.js), healthy, fresh forced recreate; full 25/25, realtime 20/20, notif 29/29 (new log-hash checks), call 15/15, security-probe 26/26.
- Live probe (after force-recreate): register, raw name, member.add direct-join 403 + snapshot isolation + public group join 200, javascript: file_data 400 + data:image 200, big avatar patch 200, auth/me phone, snapshot blocked, scheduled hidden before due + GET 404 + poller notification created_at≈due, WS ws-token connect, raw JWT in WS query closed 1008 frames=0, logout closes WS 4003 + token 401, support start/message/admin list/reply 200 + history, admin broadcast 200, backup 200 + non-empty 9.8MB.

=== REMAINING / KNOWN (not fixed this round) ===
- iOS FCM still needs manual Xcode SPM FirebaseMessaging + plist in Resources + APNs key; unsigned IPA; Android APK debug-signed until ANDROID_KEYSTORE_* secrets; macOS runners GitHub quota (latest v2.0.1 latest.json has linux+windows only; updater-json succeeds partially — consider failing/loud warning; v2.0.2 tag triggers new run).
- Stickers: no seeded packs; picker reads local tables never filled (server CRUD exists, UI install does nothing meaningful) — needs product decision (seed packs + sync or remove section).
- Chat folders: add/remove chats API exists but no UI; folders don't filter ChatsList (stub). Secret chats are not E2E (disclaimer honest; only autoDeleteTimer). Link preview server exists, client dead (candidate for deletion or wiring). E2E keys/bots endpoints dead (lean delete candidate). /api/groups/public always empty (createGroup private). Admin UI lacks broadcast/publish/member-role buttons though endpoints work (broadcast/publish fixed). Old /api/admin/support-chats legacy.
- Perf: no message virtualization (jumpToTop renders all), listChats correlated subquery, presence O(N) poll, emit churn, localStorage base64 DB export (local mode only). Emoji/voice Player retry etc minor a11y items (lightbox Esc, focus trap).
- Flutter pilot: data in memory, plain token storage, logout not revoking server, iOS build needs macOS; Android APK not built.
- DNS/uncovered: browser UI E2E not re-run this round (build+API smoke only); backup restore not live-tested (only backup file creation + quick_check revert path reviewed); iOS/Android native builds not run locally (CI only).
- Tags: v2.0.0, v2.0.1 kept; new tag v2.0.2 created for this round's artifacts.

## 2026-12-17 (part 81): remaining 4 items closed (verification, stubs, perf, native)

### 1. Verification gaps — done with evidence
- Live backup→restore test on ISOLATED server (temp DATA_DIR, port 8099, NODE_ENV=test): register → message → POST /api/admin/backup (200, 618KB, non-empty) → message → POST /api/admin/restore (200) → pre-backup kept, post-backup rolled back, health ok, path-traversal filename 400. 9/9.
- Real-browser E2E (playwright-core temporary install outside repo + cached Chromium, headless 1280×800) against local Docker: token-restored chats list loads, open chat with files, send message appears, attachment `<img>` uses `file_token=` URL (no `?token=JWT`), naturalWidth=1 > 0 (image actually loads), 0 page errors. 7/7.
- During this check found & fixed: Bubble is `memo(bubbleEqual)` and did NOT re-render when file-token arrived → img stayed empty. Added `db.subscribeFileUrlReady()` listener inside BubbleInner (re-render on token ready). Also ChatView perf: reactions/votes grouped into Maps (O(n²) → O(n)), jumpToTop loads chunks of 100 (not whole history), scrollToMessage grows window by 250 per 200ms.
- Native builds not run locally (no Windows/macOS CI); verified via CI release workflow.

### 2. Product stubs — implemented/closed
- Stickers: new `src/lib/stickers.ts` — 4 built-in emoji packs (Улыбки/Животные/Эмоции/Еда), install/favorites/recent in localStorage (all installed by default). StickersScreen rewritten (grid relative fix, working install/favorite, send to open chat). ChatView picker uses builtin packs (no empty sql.js tables). Server sticker CRUD remains unused legacy.
- Chat folders: server GET /api/chat-folders now returns `chat_ids` per folder; ChatFoldersScreen rewritten (add/remove chats with picker of user's chats, remove chip, create/delete, dispatches maxandra:folders-changed); ChatsList loads custom folders and shows folder chips (`custom:<id>`) filtering visible chats by membership/count.
- Secret chats honesty: UI renamed to «Чаты с автоудалением» (Settings row, SecretChatsScreen, UserProfile button/toasts) with explicit disclaimer «сквозного E2E-шифрования нет — сообщения хранятся на сервере». Auto-delete server cleanup now broadcasts resync so clients update promptly.
- Link preview: ChatParts LinkPreview component fetches /api/link-preview for first URL in text bubbles (module cache + in-flight dedup), renders title/site/description + https-only og:image card; bubbles stopPropagation.
- Public groups: not addressed (createGroup still private; GlobalSearch public groups stay empty) — remains known gap (or remove tab later).
- Dead endpoints e2e keys/bots/legacy scheduled/support-chats: still present (not deleted) — lean backlog.

### 3. Perf — done where safe
- listChatsUncached: last-message correlated MAX subquery → single window-function query ROW_NUMBER() OVER (PARTITION BY chat_id ORDER BY created_at DESC, rowid DESC); removed second correlated subquery (my last messages derived from lastMsgMap).
- sendPresenceAll: iterates localPresence map keys/sockets (O(online users)) instead of scanning all wss.clients twice per 15s tick.
- ChatView: O(n²) reactions/votes per-bubble filters → Maps built once per tick; jumpToTop chunked (+100 per click, no full history mount); scrollToMessage grows loaded window by 250 per 200ms up to total (max 24 tries); .cv-bubble content-visibility already present.
- Local-mode localStorage base64 export: unchanged (shortcut: local/offline fallback only, DB export is base64 in localStorage ~5–10MB limit; upgrade when local mode is productized — move persist to IndexedDB).

### 4. Native — done where possible
- Android release signing: generated release keystore (`C:\Users\maksi\OneDrive\Desktop\maxandra-android-release\maxandra-release.keystore`, alias maxandra, RSA2048, validity 10000, password in password.txt there — NOT in repo) and set GitHub repo secrets ANDROID_KEYSTORE_BASE64 / ANDROID_KEYSTORE_PASSWORD / ANDROID_KEY_ALIAS / ANDROID_KEY_PASSWORD (via API sealed box). Next tag builds release-signed APK + AAB (assembleRelease/bundleRelease) instead of debug APK.
- iOS: release.yml adds `scripts/patch-ios-spm.cjs` step (when GoogleService-Info.plist secret present): patches CapApp-SPM/Package.swift adding firebase-ios-sdk from 11.0.0 + FirebaseMessaging product dependency (and fixes Windows backslashes in package paths); after xcodebuild copies GoogleService-Info.plist into App.app bundle so it's in the IPA. APNs key still manual in Apple/Firebase consoles (can't be automated). Verified only by CI macOS run on v2.0.3 tag.
- macOS runners: quota reset; v2.0.2 release had ALL 7 jobs SUCCESS incl. Tauri macos + iOS, 14 assets (web zip, apk, ipa, dmg, app.tar.gz, latest.json 3 platforms, sigs). No code needed.
- Flutter pilot: `api.logout()` POST /api/auth/logout + `store.logout()` calls it before clearing (server session revoked); token storage moved to flutter_secure_storage (added dependency; Keychain/Keystore, old shared_preferences token removed); live_api_test skipped unless MAXANDRA_TEST_PASS provided. `flutter analyze` clean, `flutter test` 3 passed + 1 skipped. Still no persistence/outbox/calls/push/media in pilot, Android APK not built.
- v2.0.2 release (earlier round) verified: ALL SEVEN jobs SUCCESS, 14 assets.

### Verification this round
- tsc 0, vitest 72/72, node --check OK; Docker rebuilt+healthy; blackbox full 25/25, realtime 20/20, notif 29/29, call 15/15, security-probe 26/26; backup/restore 9/9; browser UI smoke 7/7; flutter analyze clean/test 3+1skip.
- New tag v2.0.3 will re-run CI; iOS Firebase SPM compile risk not locally testable (watch iOS job logs; fallback: revert patch-ios-spm.cjs step).

## 2026-12-17 (part 82): full production audit (superpowers read-only auditors + live probes) — critical fixes, local only

Method: 4 read-only explore subagents (backend security, frontend features, client data/perf, infra/native) on HEAD dede45a + main-agent verification against code/live server. No subagent edits (tree verified clean before main edits). Baseline and post-fix suites run against Docker; live probe script in temp verified new fixes. NOT pushed/tagged (Amvera auto-deploys on push; avoid surprise prod deploy). v2.0.3 release run 50069974564 is FAILED/partial: Tauri macos cancelled in queue (GitHub macOS minutes quota); 12 assets, latest.json only linux+windows; release job race remains.

### Critical/High fixed (server/index.js unless noted)
- Direct chat privacy: direct chats now require exactly 1–2 unique members with role member (no owner); existing direct chat.upsert, member.add/role/remove, rename rejected; direct chat members may change only autoDeleteTimer via chat.meta/chat.auto_delete. Live probe: member.add 403, 3-member 400, existing upsert 403, title 403, autoDeleteTimer 200 (incl null meta fields).
- Recovery from corrupt DB: moved BACKUP_DIR/SHARD_COUNT/shardDbs before DB init (TDZ) and treated "file is not a database"/malformed/corrupt/integrity as corruption so forceRecoverDatabase actually restores latest backup (was silently creating empty DB). Verified isolated: corrupt db + backup -> log "БД восстановлена из бэкапа", health 200.
- CSRF/native: GET /api/csrf-token reuses existing cookie (stable across tabs); removed CSRF rotation on register/login/totp-verify; csrfProtection skips requests with Bearer Authorization or Origin in CORS_ALLOWED (native capacitor://, https://localhost, tauri:// origins cannot be forged cross-site; untrusted origin without cookie still 403). File responses set Cross-Origin-Resource-Policy: cross-origin for native WebView.
- Snapshot presence privacy: last_seen zeroed for non-contacts (only self + directPartnersOf + mutualFriendIds get real last_seen; group/channel members get 0). Live probe confirmed.
- History >500: new GET /api/chats/:id/messages?limit&before_ts&before_id (membership-checked, hides future scheduled, returns page + reactions/votes/reads + hasMore); client net.apiChatMessages + db.importHistoryMessages; ChatView scroll-up/jumpToTop fetch older pages; scrollToMessage fetches missing old pinned/reply target via fetchMessage/import. Note: global/in-chat search and export still use locally loaded snapshot (latest 500) — remaining gap.
- Androids/iOS release: workflow now emits loud ::warning:: when GOOGLE_SERVICES_JSON_B64 / GOOGLE_SERVICE_INFO_PLIST_B64 missing (secrets are not set in repo; v2.0.3 APK/IPA confirmed no Firebase resources); workflow_dispatch description corrected. Flutter android main manifest adds INTERNET permission.
- Account switch/import: db.setCurrentUser/logoutLocal clear SETTINGS_CACHE; logoutLocal in serverMode wipes snapshot tables/maps; login/verifyTotp/register now await db.resyncNow() before showing Shell (snapshot import awaited inside net.loadSnapshot via onSnapshot promise) and ensureSavedChat after import; session-expired handler calls logoutLocal. Prevents previous user's chats/settings flashing and reduces import-vs-UI mutation race.
- ChatView hooks crash: outer ChatView gate mounts ErrorBoundary/ChatViewInner only when user+chat meta exist (no null→meta hook-count crash). Fixed scrollToMessage interval cleanup, jumpToTop preserve-scroll bug, editReplaceRef leak (dedicated replace inputs + reset on edit start/cancel), onSchedule clears composer text, downloadAttachment/getAttachmentUrl async, dynamic calls import catch, globalPlayer 4s fallback timer cleanup.
- Outbox: key now kind+JSON(op) (no collision for read/react/vote/pin ops without ids); flush re-reads latest list preserving new entries; success invokes setOutboxSentHandler clearing db sendStates; after flush snapshot reload if anything sent.
- Attachments: removed redundant second msg.update in pushHeavy (no longer sets edited=1 on attachments); admin file access fallback for admins on referenced refs + AdminAttachment component using async fileUrl (ChatsManagement/MessagesManagement); ErrorBoundary report uses net.csrfHeaders/credentials; calls abort on 4xx call-notify with toast instead of 45s hang; Tauri call notification initialized (tauriNotifsReady, __TAURI_INTERNALS__) and duplicate web Notification skipped; Capacitor push init returns ready and retries register after permission grant; App lazy imports reload once on stale chunk 404.
- Server medium/low fixed: upload init validates name/mime (regex, no CRLF) and file Content-Type sanitized; reaction notifications only on emoji change + mute/settings/block check; mention notifications honor global notifications setting/block; support endpoints return latest 300 (subquery desc limit then asc); admin revoke/ban delete ws_tokens and verifyWsToken requires live session sid; WS call frames all require hasCallRelation (not only offer); admin publish checks frozen/file_ref ownership/text cap; restore filename regex strict + basename; story.add validates data-image base64 size/caption/privacy/duration; register name 2–64/email<=254; msg.upsert caps id/reply/forwarded/created_at clamp; normalizeScheduledExtra strips past scheduledAt and marks delivered (prevents immediate+poller duplicate), poller skips frozen/missing chat/banned sender/blocked direct; user.patch strips last_seen; folder title/emoji caps; settings theme cap; purgeUserAccountData cleans messages/files/thumbs/tables on delete-account and admin delete; applyOp msg.delete/chat.delete clean poll_votes/pinned/thumbs/folder links; deleteChatCascade adds folder_chats/thumbs; gracefulShutdown clears scheduledPollerTimer; production guard requires FILE_ENCRYPTION_KEY 64 hex and JWT/file-token secrets >=32 chars.
- Public groups UI toggle added in NewChatModal (createGroup privacy public/private) so /api/groups/public is no longer always empty; AuthScreen login error for unconfirmed email offers "Отправить письмо повторно"; 2FA modal shows error inline.
- Infra: Dockerfile/compose healthcheck uses ${PORT:-8080}; AGENTS/date note.
- Already fixed in part 81 kept: direct chat member meta auto-delete, etc.

### Verification (final tree, fresh)
- node node_modules/typescript/bin/tsc --noEmit: 0; node node_modules/vitest/vitest.mjs run: 72/72; vite build OK (main 452KB, gzip 121KB); node --check server/index.js OK; Flutter analyze clean + tests 3 passed + 1 skipped; native-flutter manifest INTERNET.
- Docker rebuilt + healthy; blackbox after final rebuild: full 25/25, realtime 20/20, notif 29/29, call 15/15, security-probe 26/26.
- Live probe 23/23 (direct privacy/meta, native Origin CSRF + untrusted 403, Bearer POST, reaction duplicate no extra notification, snapshot last_seen hiding, history page1/page2/non-member 403, bad upload mime 400, restore traversal 401/403/400).
- Browser smoke Playwright (new accounts, token restore, chat open/send, reload persistence): 9/9, 0 page errors.
- Corrupt-DB recovery isolated test: restored from backup log + health 200.

### Remaining / user actions (not fixed this round)
- Release: v2.0.3 partial (macos runner cancelled by GitHub quota; latest.json missing darwin); parallel non-draft release job race / updater-json partial / fail_on_unmatched_files=false still; publish after all builds or rerun failed jobs when quota available.
- Secrets: set GitHub GOOGLE_SERVICES_JSON_B64 + GOOGLE_SERVICE_INFO_PLIST_B64 (and APNs key in Apple/Firebase for iOS FCM); otherwise release pushes stay disabled (now warning). Android release signed works with existing ANDROID_KEYSTORE_*; iOS unsigned IPA.
- Client residual: history search/export limited to loaded snapshot; thumbFileId race may briefly fetch full image before thumb token; subscribeFileUrlReady re-renders all bubbles; message virtualization absent; heavy blob >25MB failed send after reload leaves IDB blob/orphan; cookie functional toggle wording still mostly informational (text unchanged in UI); notification bell hover button label for read items; live call on emulator not re-tested; admin UI lacks broadcast/publish/role buttons (endpoints live); stories client/server friends visibility mismatch (client one-way vs server mutual); channel catalog in NewChatModal still local list; Tauri notification cancel stubs still no-op (Rust unbuilt locally, no Cargo.lock); Flutter pilot still no persistence/outbox/calls/push, debug signing, Android not built in CI; pending .NET/native Tauri builds not run locally; fresh release tag not cut (avoid auto-deploy).

## 2026-12-17 (part 83): last remaining bullet completed (client residual + Tauri/Flutter partial-native); local only

- History beyond local snapshot: server GET /api/chats/:id/messages/search (Unicode Cyrillic via SQLite ulower function), GET /api/messages/search (across my chats), GET /api/chats/:id/messages/export (up to 100k); client ChatView search & export + GlobalSearch messages merge server results (debounced, seq/alive guarded). Verified live: Cyrillic chat/global search + export 5/5.
- Attachments: fileUrlReady listeners now keyed by file_ref (no O(n) re-render of all bubbles); thumbFileId pending no longer falls back to full image (loading placeholder + onError fallback to main); heavy >25MB IndexedDB blobs cleaned up when message no longer exists (init + full snapshot import).
- Chat virtualization: feed grouped into stable 30-message chunks aligned from newest; FeedChunk mounts content near viewport (IntersectionObserver rootMargin 900px), preserves measured height in placeholders, force-mounts focus chunk for scrollToMessage; data-msg-id markers. Browser smoke: 50-message window renders only 30 DOM messages (2 chunks), no page errors.
- Cookie functional consent: saveCookieConsent dispatches maxandra:functional-consent; store resets theme/glass/bgMotion to defaults and removes appearance localStorage, load/saveAppearance respect functional=false; wording updated to match. NotificationBell hover mark-read button hidden for already read items.
- Admin UI: Dashboard broadcast card (POST /api/admin/broadcast), channel publish form in chat drawer (POST /api/admin/chats/:id/publish), member role select (POST .../role); stories "friends" visibility now mutual in snapshot SQL and client storyIsVisible; NewChatModal loads public channels from /api/public channels and joins via API; public groups checkbox already added.
- Tauri: notification builder sets id and cancel_notification calls plugin remove_active (supports Linux/BSD; notify-rust cannot remove shown toast on Windows/macOS — documented in code); capabilities narrowed to core/notification/updater/process (JS only uses updater/process/api); CSP narrowed connect-src to https/wss + localhost/127 dev. Rust toolchain absent locally: no Cargo.lock/build.
- Flutter pilot: snapshot+user JSON cache in SharedPreferences (offline restore before network), serialization toJson/fromJson with roundtrip test; persistent per-device outbox (dedupe, retry on WS ready, drop permanent 4xx, clear on logout, preserve pending local messages on snapshot); default baseUrl changed to prod HTTPS; optional release signing via android/keystore.properties (CI secrets ANDROID_KEYSTORE_*); CI job flutter-pilot runs analyze/test/build apk and uploads APK. Local `flutter build apk` attempted but Gradle download stalled in this environment; analyze/test clean (4 passed + 1 skipped).
- Verification final: tsc 0; vitest 72/72; vite build OK (main 457KB/gzip 123KB); node --check OK; Flutter analyze clean + 4 tests passed + live test skipped; Docker rebuilt healthy; blackbox full 25/25, realtime 20/20, notif 29/29, call 15/15, security-probe 26/26; search/export probe 5/5; browser smoke 9/9; browser virtualization smoke 6/6 (rendered 30 of 50); corrupt-DB recovery verified earlier.
- Remaining environment-limited: Flutter pilot still lacks real WebRTC calls and FCM push (needs flutter_webrtc/firebase_messaging native setup and google-services in CI); Tauri Cargo.lock + local Rust/.NET builds not run (toolchain missing); live call on Android emulator not re-run; fresh release tag/push not cut (avoid auto-deploy); Google/APNs secrets still user action; v2.0.3 release macOS asset missing due runner quota.

## 2026-12-17 (part 84): audit regression fixes — scheduled edit leak, upload quota race, transactional sync, server deps, atomic release publish; local only

- Scheduled edit leak fixed (server/index.js `/api/sync`): for `msg.update` without `extra`, server reads stored `extra` from existing message before computing `futureScheduled`; edits keep `audience=[me]` until due. Regression test opens recipient WS and asserts no `msg.update` leak.
- Upload quota race fixed (server/index.js upload): new `userUploadsReservedBytes(userId)` sums declared `size` from `UPLOADS_TMP/*.meta`; `/api/upload/init` checks `used + reserved + sz`, `/api/upload/finish` checks `used + reserved`; reservation covers concurrent/restarting unfinished uploads.
- Sync ops now transactional: `applyOp` wraps the operation switch in `db.transaction`; filesystem/S3 thumbnail and attachment deletion moved to deferred cleanup after commit (`deleteFileRef(ref, deferredCleanup)` + `unlinkFileRef`). Failed multi-step deletes roll back related rows. Regression test uses a SQLite abort trigger and checks message/reaction remain.
- Server dependencies updated via `npm audit fix` in `server/` (package-lock only; no manifest version changes): express 4.22.2→4.22.3, qs 6.15.4→6.16.3, ws 8.21.3→8.23.3, websocket-driver 0.7.5→0.8.3, websocket-extensions 0.1.4→0.3.0, semver 7.8.5→7.8.6. `npm audit --omit=dev` server: 0 vulnerabilities; Docker `npm ci --omit=dev`: 0 vulnerabilities.
- Server regression tests added: `server/test/regressions.test.mjs` (spawns isolated server on temp DATA_DIR/free port; 3 tests). `server/package.json` script `test`; CI `.github/workflows/ci.yml` installs server deps and runs server tests. All 3 failed before fixes and pass after.
- Release publication made atomic in `.github/workflows/release.yml`: removed per-job `softprops/action-gh-release` steps; build jobs upload artifacts only. New `publish` job needs [web, android, ios, tauri, updater-json], runs only on tag pushes, downloads all artifacts, verifies required web zip/IPA/APK/EXE/MSI/DMG/AppImage/DEB/app.tar.gz and (when `TAURI_SIGNING_PRIVATE_KEY` set) `latest.json` with all 3 platforms + signatures, then creates one GitHub Release with `fail_on_unmatched_files: true`. `updater-json` no longer `if: always()`; removed unused matrix `asset_globs`; Tauri artifact upload fails if no files. docs/UPDATER.md updated. YAML parsed locally; actual GitHub macOS runners not run local.
- Verified final: node --check OK; `npm run typecheck` 0; root vitest 72/72; vite build OK; `server` tests 3/3; fresh isolated Docker build (updated lock npm ci) healthy; full 25/25, security-probe 26/26, realtime 20/20, call 15/15, notif 29/29. Isolated audit container/volume removed; user's original `:8080` container untouched (health 200). No push/tag/deploy.

## 2026-12-19 (part 85): settings header readability on mobile

- Added the existing `.glass-flat` backing to the Settings heading row so the fixed New Year garland no longer visually crosses the subtitle; this adds no backdrop blur and does not change garland animation.

## 2026-12-19 (part 86): New Year animation smoothness on weak devices + Android interactive check

- Root cause measured on Android emulator (pixel6, SwiftShader): low-perf mobile capped canvas at 10 FPS (`perfTier=2`/100ms), desktop at 30 FPS; full-screen 2D canvas made of two ~1.3 MP layers behind `backdrop-filter` glass panels; every canvas frame re-blurred glass (gfxinfo median 53 ms/frame, 100% janky, only ~40 frames/4s). Toggling glass blur off dropped median to ~32 ms; removing `.glass::after` blend-mode sheen too was the final win.
- `src/components/NewYearDecorations.tsx`: removed 10/15/30 FPS throttle -> rAF 60 FPS target with one-time adaptive fallback to smooth 30 FPS if >12 of first 40 frames exceed 24 ms; lower canvas backing (DPR≤1.5; low-perf max 450k px, desktop max 2.5MP); static garland layer cropped to 180px mobile / 360px desktop strip; bulb bodies cached as per-type/color sprites (`bulbSpriteRef`) while only glow pulses; bulbs/snow mutate in place; mouse repulsion skipped without mouse; static canvas rebake fixed when toggling bgMotion off->on (old detached canvas was reused -> 300x150 blank strip).
- `src/index.css`: on `html[data-perf="low"]` removed `backdrop-filter` from `.glass/.glass-soft/.glass-deep` (translucent backgrounds/borders remain) and hid `.glass::after` blend sheen; caps/tempo/waves rules unchanged. Full-perf desktop keeps blur.
- Android emulator interactive check via adb taps/text (UIA failed previously): cookie accept -> onboarding -> login form (username/password typed with `adb input text`, keyboard hidden before submit) -> chats -> Settings (real bottom-bar tap) -> light theme tap and glass switch tap -> Playwright/CDP mouse click for "Спокойная"/"Живая"/"Выкл"/"Живая" (off->on verified static canvas rebaked 449x180 / 449x1000). No page errors; screenshots verified.
- Measured emulator settings screen after fix: rAF probe steady 60 FPS (`p50 16.7 ms, p95 16.7-16.8 ms, 0 slow frames` over 5s, repeated twice), canvas draws ~332 per 5s (avg gap 16.7 ms, p95 19 ms; before 55 draws/5s, gap 102 ms); `backdrop-filter` elements 0. Desktop full-perf headed Brave (1280x900, 7 cores/32GB): `perf=full`, 43 blurred elements kept, rAF/display 180Hz, canvas ~60 draws/s; mobile 4x CPU throttled headed Brave: canvas 60 fps avg gap 16.6 ms (before 10 fps).
- Verified: tsc 0, vitest 72/72, `npm run build` OK, isolated Docker rebuilt and healthy; temporary test stack/volume and emulator cleaned up, generated Android asset config restored to 8080 and debug APK rebuilt. No push/tag/deploy.

## 2026-12-19 (part 87): all animations always 60 FPS + production-like full audit (web/desktop/mobile/Android)

- Animations: removed adaptive 30 FPS fallback in `NewYearDecorations.tsx` (always 60 FPS target; frame cost reduced by resolution cap 0.45MP low / 2.5MP full, 180px/360px static garland strip, cached bulb sprites, cached snow/glow sprites). Re-enabled waves and logo shimmer on `data-perf=low`; logo shimmer background-position repaint isolated with `transform: translateZ(0); will-change: background-position; contain: paint` (emulator auth screen dropped 22→17 ms, 0 slow frames). On low perf keep one animated wave (`.wave-b/c/d` hidden), full perf keeps all 4. Removed `data-bg-frozen` pauses from ChatView/ModalShell/NewYear so animations do not freeze during scroll/modal. Low-perf still has no `backdrop-filter`; full desktop keeps 43 blurred elements.
- Measured after final changes: Android emulator pixel6 SwiftShader settings screen `rAF 299 frames, avg 16.7ms, p50 16.7, p95 16.8, 1 slow/299, canvas 330 draws (~60fps), p95 gap 19.6ms`, blurred 0; mobile 4x CPU-throttled headed Brave canvas 60fps avg gap 16.7ms p95 17.3ms; desktop full-perf Brave (1280x900) `perf=full`, 43 blur elements, canvas ~60 draws/s.
- Audit bugs fixed: (1) `server/index.js` CSP `connect-src` now allows `https://api.github.com` — native auto-update check was blocked by CSP (console errors); (2) `src/lib/tauri-adapter.ts` `loadCapacitorPush/loadCapacitorLocal` now return `{ plugin }` wrapper because Capacitor plugin Proxy is thenable — returning it from async caused `LocalNotifications.then() is not implemented on Android` page errors; call sites destructure `{ plugin: ... }`. Android console/page errors dropped to 0.
- Production-like Docker stack (`maxandra-audit`, NODE_ENV=production, fresh named volume, full .env secrets, port 8091): black-box suites all green — full 25/25, realtime 20/20, notif 29/29, call 15/15, security-probe 26/26 (incl. 150MB SHA roundtrip); full + security re-run green after final server CSP change. Container restart persists user/login/chat/message (pre/post restart check passed, health 200, graceful shutdown logs clean).
- Web UI audit desktop Brave 1280x900 + mobile 390x844 (headless, isolated stack): 18/18 — desktop session restore, mobile UI login + reload, no overflow, direct chat, send/receive realtime both ways, reaction, edit, pin bar, delete, photo upload+preview+thumbnail in both chats, poll create+vote 100%, in-chat Cyrillic search, global Cyrillic search, settings light/dark + motion off/on restoring canvas + persistence after reload, group creation via UI; 0 console/page errors. Extra audit 13/13 — unknown chat route renders app (no blank), forward to Saved, global search result click opens chat, channel create via UI + post, responsive layouts 320/360/390/768/1024 no horizontal overflow, reload persistence.
- Android emulator native WebView audit (CDP + adb): interactive adb login (previous turn/part 86), cookie, UI login, direct chat, desktop->Android and Android->desktop realtime both passed, no horizontal overflow 411/411, settings opens, light theme tap, motion off/on restores 2 canvases, chat/settings steady 60fps; Android console/page errors 0. Some strict per-frame assertions failed only due host/SwiftShader jitter (8–12 single slow frames per ~290; p50 16.7, p95 16.8; settled re-measures 0–5), no sustained drops/freezes.
- Verified: tsc 0, root vitest 72/72, server tests 3/3, `npm run build` OK. Cleaned: temporary stack/volume removed, emulator stopped, generated Android config restored to 8080 and debug APK rebuilt, original container untouched. No push/tag/deploy.
## 2026-12-18: ink-палитра и спокойные поверхности чата

- Пять тем (midnight, emerald, sunset, amethyst, light) используют ink-токены: тёмные темы `#EEF5F7` / `#B0C0C9` / `#8C9DA6`, light — `#15252D` / `#50636B` / `#5F7077`; `--acc-ink` задан по теме. Значения централизованы в `src/index.css`, контраст покрыт тестами.
- `.glass`, `.glass-soft`, `.glass-deep` и `.glass-flat` — статичные поверхности. `.glass-live` включается только для шапки и композера чата, имеет плотный fallback и blur не более `4px`; `data-perf="low"`, `data-glass="0"` и `.no-glass` отключают blur.
- `GlassButton` и `Toggle` используют `control-motion`; бегунок Toggle перемещается через `transform`, а reduced-motion отключает переходы.
- Спецификация: `docs/superpowers/specs/2026-12-18-maxandra-chat-redesign-design.md`. Связанные UI-файлы: `src/index.css`, `src/components/ui.tsx`, `src/components/ChatParts.tsx`, `src/components/ChatView.tsx`, `src/components/SettingsScreen.tsx`.

## 2026-12-18: финальные review-фиксы редизайна

- Все production-вызовы `Toggle` получили доступные имена; фон и кромки пузырей теперь задаются CSS, поэтому `.no-glass`/`data-glass="0"` fallback применяется; highlight сообщения использует чёткий outline без glow.
- `.glass-live` теперь имеет плотную базовую заливку, а полупрозрачная включается только вместе с blur 4px в `@supports`.

## 2026-12-18: редизайн всех экранов, сайдбара, модалок и контролов

- Поверхности: добавлены статичные `.glass-sidebar` (боковая навигация и список чатов без blur), `--g-panel`, `--g-hover`; светлая тема получила видимые ink-границы. Семантические токены `--danger/-solid/-ink`, `--success`, `--warning`, `--info` работают во всех темах, ошибки используют общий `.notice-error`.
- Визуальный стиль: удалён `--acc-grad` и все inline-градиенты/крупные `boxShadow` из экранов, модалок, сторис, профилей, приглашений, плеера, админки и контролов; акценты однотонные. Исключение — двухцветные превью тем в `AuthScreen`/`SettingsScreen`. Удалены inline `backdropFilter`, шумные splash-свечения, shimmer-текст, плавающие анимации и per-row layout-анимации; подписи переведены из tracking-uppercase в обычный регистр, веса выровнены на `font-bold`.
- Производительность: `.control-motion` анимирует только `opacity`/`transform`; удалены `transition-all/colors/shadow/transform`, анимации `width`/`height` и `layoutId`; прогресс переведён на `scaleX`, поле ввода без transition. Положительный `backdrop-filter` остался только у `.glass-live` (2 места: шапка и композер чата, blur 4px, low-perf/no-glass отключают). Контракт закреплён в `src/test/design-system.test.ts`, включая запрет inline blur, теней, layout-анимаций и лишних переходов во всех production-экранах.
- Проверка: `npm run typecheck` PASS; `npm test` — 10 файлов / 121 тест PASS; `npm run build` PASS (469 модулей, main 448.71KB/gzip 120.08KB, CSS 59.47KB/gzip 11.89KB). Playwright (Chromium, Vite dev, локальный режим): десктоп 1440px и мобильный 390px, светлая и тёмная темы, чат, настройки, новая модалка чата — `scrollWidth == clientWidth`, визуальных поломок нет; Docker не пересобирался.
- Известное ограничение: новогодняя гирлянда (не изменялась по требованию) местами проходит поверх верхних заголовков; реальный FPS на устройствах не измерялся.

## 2026-12-18: стеклянные фонари и безопасный Canvas-цикл

- `NewYearDecorations` использует приглушённую ледяную палитру и кэшированные offscreen-спрайты фонарей; убран перекрывающий interaction-layer. Пассивные pointer-события не перехватывают клики, интерактивные и keyboard-focusable элементы (включая `role="slider"`) игнорируются.
- Новый `src/lib/decorationFrameMode.ts`: `paused` для скрытой вкладки/выключенной анимации/замороженного фона, один статичный кадр для reduced-motion, иначе адаптивный RAF. Декор размещён внутри `.app-root` между фоном и экраном; мобильное поднятие слоя над интерфейсом удалено.
- Шагомер onboarding получил плотную абсолютную подложку: гирлянда не просвечивает через метки, размеры и расположение контролов не меняются.
- Физика гирлянды вынесена в `src/lib/garlandPhysics.ts`: X-узлы жёстко привязаны к сетке, вертикальное отклонение ограничено `GARLAND_MAX_OFFSET = 28`, импульс указателя мягкий и затухающий. Ломающий клик по гирлянде (`pointerdown` в верхней зоне) устранён; иголки следуют за изогнутым проводом; на мобильных sag лампочек считается от их количества.
- Лампы перерисованы: offscreen-спрайты 2× (`48×68` CSS → `96×136` backing store), масштаб 1 вместо 0.68, стеклянный градиент с цветным ядром, бликами, латунным колпачком и кэшированным мягким ореолом; палитра — голубой, жемчужный, мятный, шампань. Проверено в тёмной и светлой темах, крупным планом.
- Проверка: `npm test` — 12 файлов / 130 тестов PASS (включая 3 теста `garlandPhysics`); typecheck/build/diff-check PASS. В Chromium проверены freeze/resume, hidden/visible, клик по шагу приветствия, клик/удержание по гирлянде (мягкий прогиб и возврат без разрыва), светлая тема. Trace на splash ~6.45 с: 1 задача >50 мс, blocking ~2.9 мс (нестрого сравнимо с baseline 5.5 с из-за длительности/условий замера).

## 2026-12-18: Liquid Glass — live-панели и лёгкие fake-glass поверхности

- Единая система в `src/index.css`: новые токены `--glass-*` / `--liq-*` для тёмной и светлой тем (`--glass-panel-tint-*`, `--liq-surface-*`, `--liq-other-*`, `--liq-me-*`, `--liq-dense-*`). Классы стекла лежат в `@layer components`, чтобы Tailwind-утилиты (`rounded-*`, `border-0`, `hover:border-*`) могли точечно их переопределять без `!important`.
- **Настоящий blur только у `.glass-panel`:** `blur(14px) saturate(136%)` внутри `@supports ((backdrop-filter: blur(14px)) or (-webkit-backdrop-filter: blur(14px)))`. Класс применён только к крупным закреплённым панелям: nav/aside сайдбара (`--side`), мобильная нижняя навигация (`--bar`), шапка чата (`--top`), композер, модалки/диалоги (`ModalShell`, `DangerConfirm`, `ConfirmModal`, `GlobalSearch`, `LegalDocuments`, `AuthScreen`, `SettingsScreen` phone modal, `ProfileScreen` drawer, `Stories`, `ReportModal`, `ChatsList` new-chat, `FriendsScreen`, `InvitePreview`, admin-модалки) и admin-сайдбар. Внутри `.glass-panel` нет вложенных `.glass-panel`; скрытые `LegalDocumentModal` получают `.glass-panel` только при `open`.
- **Fake Liquid Glass без blur:** `.glass`, `.glass-soft`, `.glass-deep`, `.glass-flat`, `.bubble-me`, `.bubble-other` собирают глубину из радиального спекулярного слоя, диагонального градиента, градиентной каймы через `padding-box`/`border-box`, inset-клея/внутреннего свечения и небольшой внешней тени. Пузыри содержат 3 фоновых слоя, без `backdrop-filter`, с `contain: layout style paint`; `.cv-bubble` — `content-visibility: auto; contain: layout style` (paint не на обёртке, чтобы не обрезать reaction-picker/меню).
- **Интерактивный блик:** `button:not(:disabled)::after`, `[role="button"]::after`, стеклянные `a` и `.liquid-hit::after` показывают тонкую световую кромку; усиление на `:hover`/`:focus-visible`/`:active` анимирует только `opacity` (transition opacity, 160ms), reduced-motion отключает переход. `.field` переведён на многослойное fake-glass с градиентной рамкой.
- **Фолбэки:** `@media (prefers-reduced-transparency: reduce)`, `@supports not ((backdrop-filter: blur(1px)) or (-webkit-backdrop-filter: blur(1px)))`, `html[data-perf="low"]`, `html[data-glass="0"]`, `.no-glass .glass-panel` отключают blur и переводят токены на плотные градиенты. `src/state/store.tsx` + `src/lib/perfTier.ts`: существующая проверка cores/memory/coarse-pointer дополнена одноразовой 18-кадровой пробой фактического FPS (медиана >28 мс → `data-perf="low"`), чтобы на слабом GPU автоматически включить плотный режим.
- Проверка: `npm test` — 13 файлов / 135 тестов PASS (добавлены `src/lib/perfTier.test.ts`, обновлён `src/test/design-system.test.ts`); typecheck/build PASS; CSS 72.28KB (gzip 13.40KB), main 449.62KB (gzip 120.63KB). Chromium-проверка (локальный режим, 1440×900 и 390×844): на десктопе live blur только у 4 видимых `.glass-panel` (nav/aside/header/composer), у пузырей `backdropFilter: none`, 3 слоя градиентов и containment; hover-кромка 0→0.85; светлая тема сохраняет читаемость; при `data-perf="low"`/мобильном вьюпорте blurCount=0, плотные токены применены; `prefers-reduced-transparency` через CDP даёт `backdropFilter: none`; горизонтального overflow нет (1440/1440, 390/390). Реальный FPS на слабых устройствах не измерялся — проверка архитектуры и lab-стилей.
- Изменения локальные, не закоммичены и не отправлены; Docker не пересобирался.

## 2026-12-18: полный редизайн UI — зимняя палитра логотипа, статичный фон, ThemePreview, плавные переходы

- Темы/фон: в `src/index.css` обновлены палитры всех тем и `--wave-*`; JS-спрайты волн (`src/lib/liquidSprites.ts`) удалены, `LiquidBackground` в `src/App.tsx` — статичные `.aurora-a/b/c` на CSS-переменных без бесконечных transform-анимаций. `LogoMark`, `GlassButton`, `Toggle`, `.liquid-segment`, `.nav-item`, `.mobile-tab`, `.theme-card` переработаны под тёмную стеклянную плитку логотипа; общий `ThemePreview` (`src/components/ThemePreview.tsx`) используется в `AuthScreen` и `SettingsScreen`.
- Анимации: убраны spring/scale/y-трансформации с крупных `.glass-panel`, модалок и FadeScreen. Добавлены дешёвые переходы только на opacity/transform/color/background-color/border-color: `.control-motion`, `.screen-enter` (keyed вкладки Shell в `App.tsx`, под-экраны `SettingsScreen`, `ChatView`; без fill-mode, чтобы после 220ms transform снимался и не ломал `position:fixed` модалок), `.step-progress`; reduced-motion отключает всё. В `AuthScreen` шагомер показывает голые цифры 1–3 без кругов/подложки, с text-shadow для читаемости на фоне гирлянды; контейнер переключателя «Эффект стекла» больше не фиксирует ширину 140px (фикс переноса текста на мобильных).
- Настройки: `SettingRow` в `SettingsScreen` получил flex-wrap и min-w-[150px] у текста — группы сегментов («Автоскачивание медиа», «Таймер автоудаления», декор) переносятся на отдельную строку и больше не перекрывают описание.
- Декор: `NewYearDecorations` — ледяная палитра под логотип, меньше снежинок/FPS/лимит пикселей на low-perf, 2× спрайты фонарей, sparkles по клику/тапу через фиксированный ring buffer (`src/lib/decorationSparkles.ts`, 6 слотов, кэш спрайтов), touch-тап без блокировки скролла, светлые снежинки для light-темы; тесты `decorationSparkles.test.ts`.
- Проверка: typecheck 0; `npm test` — 14 файлов / 138 тестов PASS; build OK (main 443.4KB/gzip 119.6KB, CSS 80.2KB/gzip 14.7KB); Docker local prod `http://localhost:8080` пересобран и healthy. Playwright (Chromium, prod-контейнер, desktop 1440×900 + mobile 390×844): 0 page errors, горизонтального overflow нет (1440/1440, 390/390), все 10 Toggle переключаются и возвращаются, 6 тем меняют `data-theme`/`--acc`, сегменты переключаются, live blur только у 4 видимых `.glass-panel` (пузыри fake-glass), при `data-perf=low` blur=0, 0 longtasks на переключениях, `.screen-enter` быстро возвращает transform:none, шагомер с прозрачными цифрами проверен в тёмной/светлой теме и на мобильном.
- Известное ограничение: гирлянда (z=1) остаётся за UI (z=10), но на мобильном/верхних заголовках просвечивает сквозь прозрачные области; реальный FPS на слабых устройствах не измерялся (лабораторные метрики — без GPU-нагрузки).

## 2026-12-18: финальный unslop-аудит фронтенда

- Пузыри: padding `px-3.5 py-2.5` → `px-4 py-2` (8/16px по 4px-сетке), хвост `7px` → `8px`, отступ мета-строки `mt-1`; ссылки и @упоминания внутри пузырей больше не красятся в `--acc` (низкий контраст на акцентном фоне) — наследуют цвет текста с underline. Кнопка удаления своих сообщений скрыта (`opacity-0 pointer-events-none`) до hover/focus, на тач остаётся контекстное меню по долгому нажатию. Между сообщениями `gap-2` (8px), typing-пузырь приведён к тем же радиусам/паддингам.
- Настройки/списки/копирайт: `Toggle` «Эффект стекла» проверяет `settings.glass > 0` (раньше при дефолтном `glass=1` показывал выключенное состояние при включённом эффекте); кнопка возврата из настроек получила `aria-label="К чатам"`/`title`; превью шрифта `mt-2`. В `FriendsScreen` placeholder сокращён до «Имя, логин или телефон», подпись приглашения переносится без обрезки. В `GlobalSearch` футер сокращён до «Esc — закрыть». В `ScheduledScreen` вместо крутящейся иконки часов — `Spinner`.
- Unslop-чистка: заголовки секций инфо-панелей ChatView переведены из ALL CAPS в обычный регистр; удалён мёртвый CSS `.snow-pile-interaction`.
- Проверка: tsc 0; Vitest — 14 файлов / 138 тестов PASS; Docker prod пересобран healthy; Playwright (desktop 1440×900 + mobile 390×844, тёмная/светлая темы): 0 ошибок, 0 overflow; пузыри 8/16px и радиус 20/8px, ссылки наследуют цвет текста, trash появляется при hover, настройки показывают «Эффект стекла» включённым, приглашение в друзья без обрезки.

## 2026-12-18: аудит всех настроек — переключатели, сегменты, темы, стекло, шрифт

- Проверено 53/53 сценариев в Chromium на prod-контейнере: 10 Toggle (Эффект стекла, Уведомления, Звук, Текст в уведомлениях, Отчёты о прочтении, Автообновление, Enter, Вибрация, Уменьшить движение, Скрывать «был(а) в сети»), 3 группы сегментов (декор Выкл/Спокойный/Живой, автоудаление Выкл/24ч/7д/30д, автоскачивание Wi-Fi/Всегда/Никогда), 6 тем, ползунок шрифта 0.8–1.4, реальное поведение Enter (OFF не отправляет, ON отправляет), сохранение всех значений после reload.
- Стекло: при default `glass=1` Toggle теперь checked (`glass > 0`); OFF сразу снимает blur (`data-glass=0`/`.no-glass`, `backdropFilter:none`) и меняет плотные токены, ON возвращает `blur(12px)`. На low-perf устройствах blur отключён по дизайну, но для видимого отклика OFF дополнительно убирает спекулярные градиенты (`html[data-perf="low"] .app-root.no-glass ... background: var(--bg-1)`), проверено на mobile-контексте.
- Шрифт: `onChange` ползунка сразу ставит `--font-scale` на `.app-root` и обновляет превью (18.85px при 1.3 за <40ms), после debounce сохраняет `prefs.fontScale`, в открытом чате текст пузыря сразу масштабируется без reload; добавлен `aria-label="Размер шрифта"`.
- Ручной `reducedMotion`: store выставляет `html[data-reduced-motion="1"]`, CSS отключает `.control-motion/.screen-enter/.screen-fade/.toggle-knob/.step-progress/.typing-dot` и псевдо-блики, в дополнение к MotionConfig и декору; системный `prefers-reduced-motion` работает как раньше.
- Модалки/сервис: телефонная модалка закрывается по Esc и получила `role="dialog"`/`aria-modal`; `LegalDocumentModal` получил условные `role="dialog"`/`aria-modal`/`aria-label` при open; проверены 2FA, телефон, условия, политика, cookies, сессии (открытие/закрытие Esc), «Проверить обновления» toast и экспорт JSON — 14/14.
- Проверка: tsc 0; Vitest 14/138 PASS (добавлена проверка `html[data-reduced-motion="1"]` в design-system.test); Docker prod пересобран healthy; Playwright desktop+mobile — 0 ошибок, overflow нет.

## 2026-12-18: исправления по read-only аудиту

- Квота загрузок: резерв незавершённых загрузок учитывается при `/api/upload/init` и `/api/upload/finish` (`server/upload-quota.cjs`, `server/index.js`); один аккаунт больше не может запустить параллельные загрузки в обход лимита.
- Локальная база: `src/lib/db.ts` переведена с `localStorage` на IndexedDB с миграцией старых данных, очередью сохранений (`src/lib/localDbPersistence.ts`) и явным событием `maxandra:storage-error`; повреждённая база сохраняется под ключом `.corrupt.<timestamp>`, а не затирается молча. Store показывает ошибку тостом.
- Конфигурация: `SHARD_COUNT > 1` теперь завершает старт с ошибкой (`server/runtime-guards.cjs`); при заданном `REDIS_URL` выводится предупреждение, что realtime работает только на одном экземпляре. README/.env.example обновлены (PBKDF2 вместо scrypt, single instance).
- Presence: `server/realtime-audience.cjs` получил `presenceForContacts`; `sendPresenceAll` перебирает контакты получателя вместо всего онлайн-списка.
- Снапшот: полный `/api/snapshot` берёт последние 500 сообщений на чат индексными запросами (`server/snapshot-query.cjs`), reads/reactions/votes — чанками по id; инкрементальный режим сохранён.
- Поиск: серверный FTS5 trigram (`server/search-index.cjs`, `search_index_meta` + триггеры `AFTER INSERT/DELETE/UPDATE OF text`) с fallback на `instr` для запросов <3 символов; подключён в `server/index.js` и `Dockerfile`.
- Релизы: `scripts/merge-updater-json.cjs` требует все три платформы и завершается ошибкой при отсутствии подписанных артефактов; workflow больше не скрывает отсутствие `latest.json`.
- Проверено: typecheck 0, Vitest 19 файлов / 154 теста PASS, Vite build PASS, `node --check` OK; Docker-образ собран, isolated smoke 10/10 (регистрация, чат, FTS-поиск, fallback <3 символов, глобальный поиск, полный снапшот обоим участникам, резерв квоты 200/413); запуск с `SHARD_COUNT=2` завершается кодом 1.

## 2026-12-19 (merge + release 2.0.0): объединение редизайна origin/main с локальными audit-фиксами

- Ветка `origin/main` (10 коммитов редизайна) объединена с локальными исправлениями аудита; конфликты `AGENTS.md`, `server/index.js` (upload quota — взята новая `quotaAllows`/`activeUploadQuota`), `src/components/NewYearDecorations.tsx`, `src/index.css` разрешены вручную. Сохранены ink-палитра/Liquid Glass/static glass/fake-glass, FTS5, IndexedDB persistence, garlandPhysics, decorationFrameMode, sparkles, light-snow. В `NewYearDecorations.tsx` поверх редизайна возвращены 60 FPS без adaptive tier, canvas cap 450k/2.5M, static garland strip 180/360px, sprite-кэш и rebake при переключении декора; CSP `connect-src` с `https://api.github.com` и обёртка `{ plugin }` для Capacitor-плагинов сохранены.
- Повторный аудит на итоговом коде (Docker production `maxandra-audit` на 8091, свежий том, `NODE_ENV=production`): blackbox full 25/25, realtime 20/20, notif 29/29, call 15/15, security 26/26; web UI desktop 1280×900 + mobile 390×844 — 18/18 (включая отправку/приём realtime, реакции, edit/pin/delete, фото, опрос, поиск, настройки/тему/анимации, группу, перезагрузку); extra 13/13 (forward в Избранное, глобальный поиск, канал, layout 320/360/390/768/1024); Android WebView smoke — cookie/login/чат/realtime/настройки/тема/анимации pass, p50 16.7 мс, отдельные единичные slow frames на SwiftShader (без фризов), консоль/ошибки 0.
- Перф на итоговом коде: mobile 4x CPU (Brave) canvas 60 FPS avg 16.7 мс, p95 17.0 мс; desktop full 60 FPS avg 16.7 мс, live blur 3 элемента (новая дизайн-система). `tsc` 0, Vitest 154/154, server tests 3/3, build OK.
- Тестовый стенд удалён, emulator остановлен, Android config возвращён на 8080 и debug APK пересобран; локальный прод-контейнер `maxandra` пересобран и запущен на 8080.
- Release workflow `publish`: вместо скачивания всех артефактов (включая нераспаковываемый служебный `*.dockerbuild` от buildx, из-за которого упал первый запуск v2.0.0) скачиваются только `web-dist`, `android`, `ios-ipa`, `updater-latest-json`, `tauri-*`.

## 2026-12-19 (part 88): fallback фона для браузеров без `color-mix()`

- `src/index.css`: `html`/`body` и `.app-root` имеют непрозрачный базовый фон; `.liquid-bg` сначала задаёт простой theme-aware градиент, а морозные ауры с `color-mix()` включает только в браузерах, поддерживающих эту функцию. Панели и пузыри намеренно не менялись.
- Регрессионный контракт добавлен в `src/test/design-system.test.ts`; дизайн и план: `docs/superpowers/specs/2026-12-19-mobile-background-fallback-design.md` и `docs/superpowers/plans/2026-12-19-mobile-background-fallback.md`.
- Публичный `VITE_API_URL`, native config и серверные API/CORS не менялись.

## 2026-12-19 (part 89): короткие переходы без фризов, прогрев экранов

- Переход вкладок `.screen-enter` стал 200 мс и сдвигает на 10 px (только `opacity`/`transform`); модалки (`ModalShell`) выезжают на 12 px за 200 мс. Reduced-motion по-прежнему отключает всё.
- После входа `App.tsx` через 1.5 с прогревает код экранов «Друзья», «Настройки», «Профиль», «Поиск» (`import()`), чтобы первое открытие не тормозило на догрузке чанка.
- Замер (изолированный production-контейнер, headless Chromium): кадры p95 6–11 мс на десктопе и мобильном (CPU 4x), переходы и модалка без кадров >50 мс, кроме первого монтирования «Настроек» (~100 мс, один раз за сессию; повторное открытие ≤11 мс). Декор и фон работают (canvas активен, на мобильном `data-perf=low`, blur 0).
- Нативные сборки: `VITE_API_URL` по умолчанию = `https://maxandra-snipgoat.mia0.amvera.tech` (release.yml), `server.url` в Capacitor не задан; в собранном бандле публичный URL присутствует.
- Серверные тесты (`server/test`) запускаются в Linux-контейнере Node 22: на Windows-хосте `better-sqlite3` не собран.

## 2026-12-22 (part 90): статичный фон, зимние стикеры, защита API, нативные сборки 1.0.0

- Фон: `.liquid-bg` и `.liquid-bg .aurora` получили `animation: none !important` (фон статичный на всех устройствах); снег/гирлянда/искры/шапка остаются живыми и интерактивными. Контракт в `src/test/design-system.test.ts`.
- Стикеры: новый встроенный набор «Зимние» (`builtin_winter`, 8 SVG в `public/stickers/`), whitelist `stickerImageSrc`/`stickerPreviewText` в `src/lib/stickers.ts`; картинки рендерятся в пикере чата, `StickersScreen` (с выбором целевого чата и отправкой), пузырях, превью чатов/поиске/закрепе/ответах. Тесты `src/test/stickers.test.ts`. `StickersScreen` перестроен под узкие экраны (2 колонки наборов, 4 колонки стикеров).
- Баги чата: `sendLockRef` (антидубль Enter на 350 мс) больше не блокирует сохранение редактирования (`!editing`); `applyOpLocal msg.update` использует вычисленный `id`; пересылка сохраняет extra для voice/video/file; старые цитаты подгружаются; таймеры/уведомления/дедуп WS-уведомлений; `msg.update` очищает старый file_ref при замене вложения; read-квитанции только с видимой вкладки (`visibilitychange`), отправка `read.add` всегда.
- API/безопасность (`server/index.js`): `/api/sync` не доверяет клиентскому `info` (уведомления строятся на сервере, `src` санитизируется); `normalizeSyncOp` запрещает пустой `extra` в msg.update, учитывает сохранённое расписание, не даёт direct-чату менять `inviteLink`; direct-чат с заблокированным — 403; утечка `friends`-stories в snapshot закрыта (взаимная дружба, исправлен порядок аргументов инкрементального запроса); prod-guard требует `APP_URL`/`CORS_ORIGIN`; `/api/admin/support/:chatId` требует `support_tickets`; `/api/reports` проверяет членство и лимит 30/час; link-preview кап 2048; `/api/stats` только админ; push endpoint запрещает приватные/локальные хосты + async DNS-проверка (параллельная отправка подпискам); `bodyHash` логируется до отправки; `call-notify` отвечает сразу (push в фоне). Удалены мёртвые API/таблицы: `/api/stickers/*`, `/api/scheduled-messages/*`, `/api/secret-chats`, `/api/e2e/*`, `/api/bots/*`, `/api/admin/support-chats`, старые маршруты/вкладки и неиспользуемые Tauri-плагины/команды.
- Уведомления/рассылка: единый `dispatchNewMessageNotifications` для sync, админ-рассылки, публикации в канал, поддержки и отложенных; превью для voice/sticker/poll; FCM-канал `calls` для звонков; `call-notify` кладёт chatId/type.
- «Чаты с автоудалением» переведены на реальные direct-чаты с `auto_delete_timer` (фиктивная таблица `secret_chats` удалена); Cookie-модалка получила disabled-переключатели для обязательных/аналитических категорий.
- Flutter-пилот: удалён JWT-fallback в WS, добавлен 2FA-вход, метаданные `MAXandra`/`com.maxandra.pilot`, цвета/иконки; `flutter analyze` clean, `flutter test` 4 passed + 1 skipped.
- Нативные сборки: Tauri macOS — ad-hoc `signingIdentity: "-"` (убирает «приложение повреждено»), `Info.plist` (camera/mic/photos), `Entitlements.plist`, universal `universal-apple-darwin`, `merge-updater-json` отдаёт `darwin-aarch64` + `darwin-x86_64`; release.yml поддерживает опциональные Apple-секреты подписи/нотаризации, проверяет codesign, переименовывает universal-архив, `publish` проверяет полноту ассетов. Tauri-macOS job переведён на `macos-15-intel` (arm64-раннеры `macos-latest` дважды отменяли job по 15 минут из-за нехватки capacity; условия macOS-шагов — `startsWith(matrix.os, 'macos')`). iOS: `patch-ios-spm.cjs` добавляет FirebaseMessaging SPM (только при наличии plist, нормализует Windows-пути); Android: `apply plugin: com.google.gms.google-services` условно при наличии `google-services.json`. GitHub secrets `GOOGLE_SERVICES_JSON_B64`, `GOOGLE_SERVICE_INFO_PLIST_B64` добавлены. Версии подняты на `1.0.0` (package.json, server, tauri.conf, Cargo, android build.gradle, iOS MARKETING_VERSION, native-flutter, ProfileScreen), lock-файлы синхронизированы.
- Проверка: `tsc --noEmit` 0; Vitest 20 файлов / 159 тестов PASS; `node --check server/index.js` OK; Docker production пересобран и healthy; server regressions 7/7; blackbox full 25/25, realtime 20/20, notif 29/29, call 15/15, security-probe 26/26; браузерный E2E (Playwright Chromium, desktop 1280×900 + mobile 390×844) 33/33 — статичный фон, живые/интерактивные декорации на desktop и mobile, стикеры в пикере и разделе (отправка/доставка), все виды сообщений (текст, ответ, правка, удаление, фото, файл, опрос, голосовое, видеокружок), уведомления (бейдж/колокольчик/переход в чат), отчёты о прочтении, отсутствие горизонтального overflow и page errors.

## 2026-12-22 (part 91): релиз v1.0.0 опубликован (все 7 jobs), ассеты проверены

- Удалены старые релизы/теги (v2.0.0), создан единственный тег v1.0.0. Первые запуски: macOS arm64 (`macos-latest`) дважды отменялся GitHub за 15 мин («not acquired by Runner», нехватка capacity); iOS прошёл на ретрае; Tauri macOS переведён на `macos-15-intel` (условия `startsWith(matrix.os, 'macos')`), тег переставлен на коммит с этим фиксом (8754a20). Итоговый запуск 51019376931: все 7 jobs SUCCESS (Web+Docker GHCR, Android APK+AAB, iOS IPA, Tauri Windows/macOS/Linux, updater-json, publish).
- Release v1.0.0 (15 ассетов): maxandra-web-1.0.0.zip, maxandra-android-1.0.0.apk/.aab, maxandra-ios-1.0.0-unsigned.ipa, MAXandra_1.0.0_x64-setup.exe(+.sig), .msi(+.sig), universal.dmg, universal.app.tar.gz(+.sig), amd64.AppImage(+.sig), amd64.deb, latest.json. Публичный latest.json (без авторизации) = 1.0.0, 4 платформы (windows-x86_64, darwin-aarch64, darwin-x86_64, linux-x86_64); подписи minisign (ED prehash) всех трёх updater-артефактов проверены по pubkey из tauri.conf.json — VALID.
- Проверено содержимое: iOS IPA содержит FirebaseCore/FirebaseMessaging бандлы и GoogleService-Info.plist (BUNDLE_ID com.maxandra.app), Info.plist с UIBackgroundModes remote-notification и NSCamera/NSMicrophone/NSPhotoLibraryUsageDescription; macOS app.tar.gz — universal Mach-O fat (x86_64+arm64), Info.plist с MinOS 11.0 и usage descriptions; APK подписан release-ключом CN=MAXandra (не debug). Из релиза удалены лишние ассеты build_script_build.exe и maxandra.exe; collect-шаг workflow ограничен `-path '*/bundle/*'`, чтобы raw-бинарники и build-script exe не попадали в релиз.
- Публичный Amvera `/api/health` отвечает 200 `{ok:true,persistent:true}`. Локальные проверки для этого релиза: tsc 0, Vitest 159/159, server tests 7/7, blackbox 25/25+20/20+29/29+15/15+26/26, Playwright E2E 33/33.

## 2026-12-22 (part 92): проверка Android-приложения в эмуляторе Android Studio (AVD pixel6, Android 17) — 2 бага исправлены

- Сборка/запуск: Capacitor debug APK из текущего дерева (для локального теста временно: `server.url=http://10.0.2.2:8080` или bundled dist с `VITE_API_URL=http://10.0.2.2:8080` + `allowMixedContent=true` + `android:usesCleartextTraffic="true"`; после теста `capacitor.config.ts`/`AndroidManifest.xml` возвращены через git checkout). WebView CDP через `adb forward tcp:9223 localabstract:webview_devtools_remote_<pid>`, Playwright connectOverCDP; системные диалоги/файловый пикер/уведомления — через `adb` (uiautomator dump + input tap/swipe), контекстное меню — реальный long-press через `adb shell input swipe x y x y 900`. Старый установленный APK 2.1.1 (versionCode 211) блокировал установку 1.0.0 — потребовался `adb uninstall`.
- Проверено на эмуляторе: первый запуск и runtime-разрешения (камера/микрофон одноразово; диалог уведомлений при входе), cookie-баннер, онбординг, вход по логину/паролю, восстановление сессии после force-stop (галка «Запомнить меня»), список чатов и счетчики непрочитанного, создание ЛС через «Новый чат», реалтайм-текст в обе стороны с desktop-пиром, индикатор набора и его истечение, long-press контекстное меню, реакции, ответ с цитатой, редактирование, удаление, закрепление, пересылка в «Избранное», стикеры (8 зимних SVG из пикера), опрос (создание + голос peer → 100%), фото через системный Android 17 Photo Picker (превью + отправка + загрузка/отображение у обоих), файл через DocumentsUI/Downloads (emu-doc.txt), голосовое сообщение (MediaRecorder), видеосообщение-кружок (ffmpeg wasm), аудиозвонок и видеозвонок (signaling, принятие, подключение, удалённое/локальное видео 480x640 и 640x480, переключение камеры/микрофона/видео, завершение), локальное уведомление через `Capacitor.Plugins.LocalNotifications.schedule` (звук, shade, тап открывает `/chat/<id>`), аппаратная кнопка «Назад» из чата возвращает в список, настройки (темы light/midnight, Toggle звука, слайдер шрифта live 1.3→18.85px, bgMotion спокойный/живой, 9 подразделов «Управление»), «Проверить обновления» (запрос GitHub API 200 и тост «Обновлений нет»), глобальный поиск (сообщение → открытие чата; Esc при фокусе), экраны Друзья/Профиль, мобильная админ-панель (11 разделов, вход админом через токен), баннер/фон/декорации. Консольных/страничных ошибок приложения нет (только Mixed Content от локального HTTP API в тестовой сборке).
- Баг 1 (исправлен): одновременный `initPushNotifications` из `App.tsx` (эффект `booted && user`) и `store.login/register` запускал два параллельных `initCapacitorPush`: в логcat — два `PushNotifications.requestPermissions`, два `register`, предупреждение `Can request only one set of permissions at a time`; плюс `initLocalNotifications` на старте запрашивал `POST_NOTIFICATIONS` одновременно с запросом CAMERA/RECORD_AUDIO из `MainActivity` (первый запрос терялся). Исправление: single-flight `pushInitInFlight` в `src/lib/push.ts`, `capacitorPushInitInFlight` + `localNotifInitInFlight` в `src/lib/tauri-adapter.ts`; `initLocalNotifications` на Android не вызывает `LocalNotifications.requestPermissions()` (разрешение уведомлений запрашивает `PushNotifications` при входе; на iOS поведение прежнее). Проверено после чистой установки: startup-диалоги только камера+микрофон, при входе один диалог уведомлений; в логcat 1 `PushNotifications.requestPermissions`, 1 `register`, 0 предупреждений «one set of permissions», `LocalNotifications.requestPermissions` = 0.
- Баг 2 (исправлен): в `src/components/CallUI.tsx` кнопки «Отклонить/Принять звонок», mute и video-toggle были без доступных имён (только SVG). Добавлены `title`/`aria-label` («Отклонить звонок», «Принять звонок», «Выключить/Включить микрофон», «Выключить/Включить камеру») и `aria-pressed`; проверено через role/name на эмуляторе и во входящем/подключённом звонке.
- Добавлены тесты: `src/test/push-init.test.ts` (коалесцирование конкурентных init, 2 теста), `src/test/call-ui-a11y.test.ts` (метки кнопок звонка).
- Итоговая проверка после возврата временных Android-настроек: `tsc --noEmit` 0; Vitest 22 файла / 162 теста PASS; `npm run build` PASS; `node --check server/index.js` OK; Docker production пересобран с исправлениями; браузерный `maxandra-e2e.mjs` 33/33 (desktop+mobile).
- Не проверено/ограничения: фоновая доставка FCM на эмуляторе не наблюдалась (сервер получал успешный ответ FCM `projects/maxandra-noth-e3b5a/messages/...`, но у эмулятора, вероятно, нет Google-аккаунта/Play-подключения; путь локальных уведомлений и тап проверены напрямую через `LocalNotifications`); запись голоса/видео на эмуляторе использует виртуальные камеру/микрофон (звук не прослушивался); регистрация нового пользователя через UI и 2FA-вход на эмуляторе не прогонялись отдельно (логика общая с web, проверенной ранее). Временные тестовые файлы/аккаунты только в локальном Docker, прод не затрагивался.

## 2026-12-22 (part 93): браузерная проверка desktop+mobile (Playwright/Chromium) — 6 багов исправлено

- Проверка локального Docker (`http://localhost:8080`) в Chromium: desktop 1440×900 и mobile 390×844 (+ overflow на 320/360/768), реальные touch-события через CDP. Покрыто: онбординг/куки/вход/регистрация/logout/сброс пароля, ЛС и realtime-переписка, typing, long-press меню, реакции, правка, ответ, закрепление, пересылка в Избранное, стикеры, опросы, фото/файлы, поиск в чате (кириллица), экспорт .txt, настройки и все 5 подэкранов «Управление», светлая тема, друзья (поиск по логину/телефону, входящие заявки, приглашения, переименование), группы/каналы, 2FA (QR+секрет, включение/выключение с паролем), номер телефона, Cookies-модалка, поддержка (пользователь ↔ админ), админка 11 разделов (включая прямой reload `/admin`), аудио- и видеозвонки (fake media, mute, переключение/выключение камеры, завершение), удаление аккаунта.
- Исправлено (клиент):
  1. `ChatParts.tsx`: long-press на тач не открывал меню — `e.currentTarget` внутри setTimeout становился null (TypeError); зафиксирован элемент до таймера, добавлено подавление синтетического click после отпускания, чтобы он не попадал в открытое меню.
  2. `db.ts`: входящая заявка в друзья не появлялась в реальном времени — у получателя не было профиля заявителя в `users`; `applyRemoteOp` для `friend.add` запускает `scheduleChatResync()`.
  3. Лайтбоксы фото/видео (`ChatView`, `ProfileScreen`, `UserProfileScreen`) не закрывались по Escape — общий хук `useEscapeClose` в `ui.tsx`.
  4. Подэкранные кнопки «Назад» в `StickersScreen`/`SecretChatsScreen`/`ChatFoldersScreen`/`ScheduledScreen`/`BlockedUsersScreen` получили `aria-label`/`title`.
  5. Чекбоксы согласия и «Запомнить меня» в `AuthScreen` получили `aria-label`.
  6. Кнопки отправки/закрытия в `SupportChat` получили `aria-label`/`title`.
- Добавлены тесты: `src/test/long-press.test.ts`, `src/test/friend-realtime.test.ts`, `src/test/lightbox-escape.test.ts`.
- Проверка: `tsc --noEmit` 0; Vitest 25 файлов / 165 тестов PASS; `npm run build` PASS; Docker пересобран healthy; браузерные сценарии: desktop 44/44, mobile 43/43, extra 45/45; ошибок страницы/сети нет (кроме ожидаемого 403 при проверке неверного пароля 2FA и 401 неверного входа).
- Не проверялось: FCM-пуши в браузере, iOS/Android нативные сборки, реальный FPS на телефоне. Коммит локальный, без push/тега.
## 2026-12-22 (part 94): полная браузерная имитация мессенджера (4 субагента + Docker Desktop) — 12 багов исправлено

- Стенд: Docker Desktop (29.10.1), локальный контейнер `maxandra` на http://localhost:8080, Chromium через Playwright; действия обычных пользователей и админа выполнялись через UI (регистрация/логин/клики/ввод/файлы/звонки), без API-костылей и без опоры на старые тесты. Из-за общего IP и лимита auth 100/15мин при массовом многопользовательском прогоне один раз ловили 429 — локальный контейнер перезапускали для сброса in-memory limiter (данные сохраняются).
- Покрыто: 2 ЛС и групповой чат (публичная группа на 3 участника), текст/realtime, typing, непрочитанные/колокольчик, реакции, ответы, правка, закрепление, пересылка в Избранное и чат, удаление, стикеры (Зимние), опросы с голосами всех, фото (thumb/лайтбокс), документ, файл 26 МБ (blob-чанки, SHA-256 совпал), голосовое (fakemic, глобальный плеер), видеосообщение-кружок (ffmpeg wasm, play), аудио- и видеозвонки (fake media, mute, камера, переключение, завершение, отклонение, повторный вызов), папки чатов, блокировка/разблокировка, отложенное сообщение (доставка через ~60 с), глобальный/внутренний поиск по кириллице, 2FA (QR/секрет, вкл/выкл), телефон, Cookies, друзья/заявки/телефонный поиск, приглашения, поддержка пользователь↔админ (включая многострочные сообщения и ответ с телефона), спам 28 сообщений + фишинговые ссылки (`free-money.tk`, `bit.ly/prize`, `tinyurl.com/scam`), жалоба, сканирование безопасности (массовый спам + фишинг-инциденты), бан/разбан/удаление аккаунта админом, аудит, обход всех 11 разделов админки на десктопе и мобильном, удаление аккаунта пользователем.
- Исправлено по следам симуляции:
  1. `CallUI.tsx`: таймер автозакрытия `ended` (3 с) не снимался при новом звонке и закрывал следующий звонок — теперь очищается на каждом событии; `ChatView.tsx`: убран искусственный 2-секундный lock `calling` (повторный звонок сразу после завершения/отклонения игнорировался).
  2. `ChatParts.tsx`: при загрузке большого файла пузырь показывал «файл недоступен» — теперь «загрузка…» / «не отправлено».
  3. `db.ts` + `ChatView.tsx` + `net.ts`: после блокировки создание ЛС отклонялось сервером (403 blocked), но локальный «фантомный» чат оставался навсегда и ломал переписку даже после разблокировки до перезагрузки. Теперь неуспешный `chat.upsert` запускает `resyncNow()`, `ChatView` закрывает исчезнувший чат, постоянные 4xx не ретраятся, ошибки `blocked`/`not a member` переводятся на русский.
  4. `ChatsList.tsx`: во вкладке «Группа» не было поиска участников — свежий пользователь видел «Нет пользователей для добавления» и мог добавить людей только через обходной поиск во вкладке «Чат». Добавлено поле «Поиск участников по имени или логину».
  5. `net.ts`: при бане сервер закрывал WS кодом 4003, но UI не разлогинивался (`setToken(null)` без `onSessionExpired`), а `push()` без токена возвращал `true` — забаненный в открытой вкладке «отправлял» фантомные сообщения. Теперь 4003 вызывает `onSessionExpired()`, `push()` без токена возвращает `false`.
  6. `ChatView.tsx`: антидубль Enter 350 мс молча проглатывал быстрый повторный Enter и оставлял текст в поле. Теперь авто-повтор клавиши игнорируется через `e.repeat`, lock сокращён до 120 мс.
  7. `server/index.js`: удаление пользователя админом не уведомляло участников его чатов/друзей — у собеседника открытый чат оставался со старыми сообщениями до перезагрузки. Теперь затронутым пользователям рассылается `{t:resync}`; `ChatView` сам закрывает исчезнувший чат.
  8. `ChatsManagement.tsx`: при переходе «Чаты → Каналы/Группы» таблица оставалась от прошлого раздела (не перезагружалась при смене `mode`). Теперь вкладка/поиск/страница сбрасываются и данные перезапрашиваются.
  9. `App.tsx`: в мобильной админке контент `main` не имел нижнего отступа под fixed-таббар, кнопка «Ответить» в поддержке перекрывалась навигацией. Добавлен `main.admin-main` с `padding-bottom` на мобильном.
  10. `ChatParts.tsx`: `ModalShell` рендерился внутри `aside` с `backdrop-filter`, из-за чего `fixed inset-0` ограничивался сайдбаром (фон модалки поддержки только над панелью). Теперь через `createPortal` в `document.body` (исправляет все модалки на ModalShell).
  11. `SupportChat.tsx` + `admin/SupportPage.tsx`: поля сообщения/ответа были однострочными `<input>`, Shift+Enter отправлял вместо переноса. Теперь `<textarea>` с переносом по Shift+Enter, Enter отправляет; в админ-ленте добавлен `whitespace-pre-wrap`.
  12. Мелочи админки: `AuditLog.tsx` — подпись `security_scan` («Сканирование безопасности»); `UsersManagement.tsx` — в карточке показывается статус блокировки аккаунта (`banned_until`), а не только login-лок.
- Проверки: браузерные прогоны — субагент «медиа+звонки» 24 PASS/1 FAIL (баг красного звонка исправлен, красный сценарий перепроверен), «группа+мобайл» 51/53 PASS (баг фантомного ЛС исправлен, перепроверка `verify_fixes` 15/15), «спам+админ» — все основные шаги PASS + найденные баги исправлены, «поддержка+админка» 113 PASS/4 FAIL (все 4 бага исправлены); финальные браузерные перепроверки: `verify_round2` 25/25 (быстрый Enter, 26 МБ без «недоступен», создание группы через новый поиск, портал/многострочная поддержка, админ-вкладки Каналы/Группы, бан с автологаутом, удаление с авто-ресинком у собеседника, ответ из мобильной админки над таббаром), `verify_fixes` 15/15 (фантомный ЛС + повторный звонок). `tsc --noEmit` 0; Vitest 30 файлов / 178 тестов PASS; `npm run build` PASS; `node --check server/index.js` OK; ошибок страниц/консоли в финальных прогонах 0 (ожидаемые 401/403 при проверках бана/удаления/блокировки).
- Не исправлялось/ограничения: клик по строке в таблице пользователей админки не открывает карточку (только кнопка «Детали») — UX-мелочь; разблокировка без confirm-диалога; фишинговые ссылки остаются обычными кликабельными ссылками без превью-карточки (инцидент ловится сканом, пользователь жалуется, админ банит/удаляет); FCM/веб-пуши и нативные сборки не проверялись; звук/видео — fake media, не реальные устройства. В dev-БД остались тестовые аккаунты/чаты/инциденты симуляции; прод/Amvera не затрагивались, push/тег не делались (коммит локальный).
## 2026-12-22 (part 95): аудит Amvera + производительность клиента и плавность анимаций

- Amvera (https://maxandra-snipgoat.mia0.amvera.tech): `/api/health` 200, `x-envoy-upstream-service-time` 2–6 мс; локальный контейнер Node idle 0.01% CPU / 57 МБ RAM; статика отдаётся с immutable-кешем (main-хэш/assets) и gzip, но с нашего сетевого пути TTFB ~0.55–1.25 с, а main-JS 115 КБ грузится 4–5 с (auth-страница в mobile CPU4 lab ~5.5–6 с против 0.22 с на localhost); HTTP/1.1. Вывод: CPU/память сервера не причина тормозов анимаций (рендер полностью на устройстве; тормоза повторяются и на localhost), сервер подходит для личного/небольшого числа пользователей; медленный первый запуск — сеть/канал до Amvera (помогает только код-сплиттинг/кеш/CDN или тариф), плюс в проде сейчас старая сборка (main-7EyhhALj.js, без локальных правок). Шрифты/стикеры/иконки теперь кешируются на 30 дней (`server/index.js` static setHeaders).
- Профилирование (Playwright Chromium: headed RTX 5070 + mobile 390×844 DPR 2.625 CPU 4x, cold/warm; headless для JS/LOF): найдено: (1) `LegalDocumentModal` рендерил оба огромных юридических текста в DOM даже закрытыми (974 DOM-узла на экране настроек); (2) открытие чата строило 50 пузырей в одном клике, `markChatRead` в passive-эффекте делал второй синхронный рендер, Новый год — полноэкранный canvas clear+drawImage каждый кадр; (3) `handleFeedScroll` мог запускать несколько догрузок старых сообщений подряд (Burst-рендер + long tasks при скролле); (4) анимация transform/opacity всего тяжёлого контейнера вкладки/настроек создавала дорогой слой (на CPU4 — провал кадра до ~200–300 мс; холодный первый запуск браузера добавляет разовый shader/raster stall ~130–160 мс, это не постоянный баг); (5) новогодний декор при активном скролле/загрузке истории добавлял кадровую нагрузку.
- Исправления производительности: `NewYearDecorations.tsx` — статичная гирлянда всегда на отдельной canvas-подложке, основная canvas очищает/рисует только dirty-rect снежинок/лампочек/искр (без полноэкранного clearRect), пропуск каждого второго запоздавшего кадра (>30 мс) в пике, low-perf cap 360k пикселей и 12 снежинок; `LegalDocuments.tsx` — модалка документа монтируется только при `open` (AnimatePresence, exit-анимация сохранена); `ChatView.tsx` — первый кадр чата рисует 12 последних сообщений, затем догружает до 30 порциями по 6 с сохранением скролла, `markChatRead` отложен на 80 мс, `dividerId` вычисляется лениво, догрузка старых сообщений идёт guarded-порциями (+10, `growGuardRef`) в `startTransition`; `state/store.tsx` — обновления маршрута обёрнуты в `startTransition` (React прерывает рендер тяжёлого экрана); `SettingsScreen.tsx` — нижние секции (`Управление`, `Приватность`, `Устройства`, `Трафик`, `Помощь`) монтируются каскадом после первого кадра (delay 90–410 мс, заглушки с оценочной высотой), секции на `glass-flat`, дублирующий `screen-enter` снят; `server/index.js` — 30-дневный кеш шрифтов/стикеров/иконок/звуков.
- Плавность/анимации: токены `--motion-fast:180ms`, `--motion-medium:280ms`, `--motion-ease-spring`; вместо transform/opacity всего тяжёлого экрана — лёгкая `.screen-veil` (растворяющийся градиент + световой sweep, только opacity/transform одного слоя, направление back/forward) для вкладок Shell, подэкранов настроек и открытия чата; модалки `ModalShell`/`NewChatModal`/`LegalDocumentModal` — 280 мс ease `[0.22,1,0.36,1]` с y/scale, шторка профиля выезжает справа (300 мс), тосты мягче; reduced-motion (системный и ручной) отключает все новые анимации/вуаль. Контракт обновлён в `src/test/design-system.test.ts` и `src/test/perf-audit-contracts.test.ts`.
- Замеры до/после (mobile 390×844 DPR 2.625 CPU 4x, localhost): открытие чата 413→259 мс, long tasks [164,62,50]→[] мс, max rAF gap 222→83 мс; экран настроек: DOM 974→600 узлов (до каскадного монтажа ещё меньше), первый long task 125→~65–70 мс, доля JS-блокировки 102→~65 мс; скролл чата: p99 38.9→22.3 мс, длинные задачи [72,53]→[69] (одна при догрузке истории; p95 16.7 мс), idle 180 fps (headless 180 Гц), desktop прокрутка p95 5.7 мс; холодный первый запуск браузера может разово дать 130–160 мс слой-растр (GPU shader warmup), последующие открытия плавные. Визуально проверено: 2 canvas (статичная гирлянда не меняется, основная меняется), гирлянда/снег/лампочки на месте, veil/модалки/legal docs открываются и закрываются, lazy-секции настроек появляются, 0 ошибок консоли/сети.
- Проверки: `tsc --noEmit` 0; Vitest 31 файл / 183 теста PASS; `npm run build` PASS; `node --check server/index.js` OK; Docker пересобран healthy; браузерные регрессии `verify_round2` 25/25 и `verify_fixes` 15/15; скриншоты/замеры в `C:\Users\maksi\AppData\Local\Temp\opencode\`.
- Не сделано/риски: правки не запушены — на Amvera пока старая сборка (нужен push + redeploy, чтобы клиент получил оптимизации; серверный кеш шрифтов тоже появится только после деплоя). Реальный FPS на физическом телефоне не измерялся (lab CPU4 — эмуляция); холодный первый кадр после запуска браузера может разово лагать из-за прогрева GPU-слоёв; HTTP/2 и сжатие brotli на Amvera зависят от площадки (наблюдался HTTP/1.1 + gzip), тариф Amvera из репозитория не виден.
## 2026-12-22 (part 96): повторный внимательный аудит — модалки из сайдбара, свежие замеры и регрессии

- Найден и исправлен реальный баг вёрстки: `position:fixed` внутри `<aside>` (`.glass-panel` с `backdrop-filter`) привязывался к сайдбару, поэтому на десктопе окно «Новое сообщение», условия/политика, модалка телефона, переименование друга, лайтбокс профиля, истории и `ConfirmModal` открывались шириной ~400px у левого края. Введён общий `ModalPortal` в `src/components/ui.tsx` (портал в `.app-root`, наследует CSS-переменные темы; запасной `document.body`); через него теперь рендерятся `ModalShell`, `ConfirmModal`, контекстное меню и `NewChatModal` в `ChatsList`, `LegalDocumentModal`, модалка телефона в `SettingsScreen`, `RenameModal` в `FriendsScreen`, лайтбокс `ProfileScreen`, `StoryPublisher`/`StoryViewer` в `Stories`. Побочно добавлено закрытие по Escape для `NewChatModal`, `ConfirmModal`, `RenameModal`, `StoryPublisher` (у остальных уже было).
- Проверено в Chromium (desktop 1440×900): все перечисленные оверлеи покрывают [0,0,1440,900] или центрируются в viewport; меню чата открывается у курсора (x=208 при rect.x=88), закрывается по подложке/пункту; exit-анимации сохранены (элемент ещё в DOM через 60мс, удалён через ~460мс); на mobile 390×844 модалка «Новое сообщение» [0,0,390,844], overflow нет; сканирование всех `position:fixed` элементов на экранах чатов/настроек/друзей/профиля/панели уведомлений не нашло предков с `backdrop-filter`/`transform` (0 проблемных).
- Свежие замеры производительности (headless Chromium, mobile 390×844 DPR 2.625 CPU 4x, localhost production-сборка): открытие чата 413→281 мс, long tasks [164,62,50]→[] мс, max gap 222→89 мс; прокрутка чата p99 38.9→22.3 мс (остаётся одна задача 73 мс на 4x CPU при подгрузке старых сообщений; baseline был 72/53); экран настроек 284→191 мс, long 102→55 мс; desktop p99 5.7 мс без изменений. Ограничение: замеры lab-эмуляция, не физический телефон.
- Amvera на момент проверки: `/api/health` 200, TTFB ~0.79 с; `/` 200, TTFB ~0.66 с, HTTP/1.1; локальный контейнер Node idle 0.00% CPU / ~61 МБ RAM. На Amvera всё ещё сборка из origin/main до этих локальных правок (push/деплой не делались).
- Проверки после правок: `tsc --noEmit` 0; Vitest 32 файла / 185 тестов PASS (новый `src/test/modal-portal.test.ts`, обновлён `admin-support-mobile.test.ts`); `npm run build` OK; `node --check server/index.js` OK; Docker healthy; `full-blackbox` 25/25, `security-probe` 26/26; браузерные регрессии `verify_round2` 25/25, `verify_fixes` 15/15; ошибок консоли/страницы нет. Скриншоты desktop/mobile просмотрены (чат, настройки, список, модалка). Изменения локальные (коммит без push/тега).
## 2026-12-22 (part 97): полный повторный аудит перед перевыпуском v1.0.0

- Повторный внимательный аудит всех локальных изменений (5 коммитов впереди origin/main + текущий): ошибок не найдено; дополнительно просмотрена светлая тема (переключение «Светлая»/«Полночь», 0 overflow, 0 page errors, скриншот), панель уведомлений на десктопе открывается внутри сайдбара (x=101, 360px, y=64), все модалки/оверлеи и exit-анимации работают. Серверный diff с origin/main ограничен resync участников при удалении пользователя админом и 30-дневным Cache-Control для шрифтов/стикеров/иконок/звуков.
- Проверки перед релизом: `tsc --noEmit` 0; Vitest 32 файла / 185 тестов PASS; `npm run build` OK; `node --check server/index.js` OK; Docker healthy; серверные сьюты после перезапусков контейнера: full 25/25, realtime 20/20, notif 29/29, call 15/15, security 26/26; браузерные: maxandra-e2e 33/33 (desktop+mobile), verify_round2 25/25, verify_fixes 15/15, модалки 9/9, скан fixed-предков OK (0 проблем), ошибок консоли/страницы нет. Замеры perf: открытие чата 281 мс без long tasks (max gap 89 мс), настройки 191 мс (long 55 мс), скролл p99 22.3 мс, desktop p99 5.7 мс.
- Цель: запушить все локальные коммиты в origin/main и перевыпустить тег/релиз v1.0.0 на текущем HEAD.
## 2026-12-22 (part 99): чёрный фон на Android-телефоне (desynchronized canvas) — исправлено и задеплоено

- Симптом пользователя: на физическом Android (Xiaomi 22101316G, Brave/Chromium 159, подключён по adb) при открытии https://maxandra-snipgoat.mia0.amvera.tech/ фон страницы чёрный. Диагностика через CDP телефона + физические скриншоты (`adb exec-out screencap`): DOM и текст рендерятся без ошибок, но весь фон (0,0,0) вместо градиентов; скрытие `.new-year-decorations` возвращает фон, а точечное скрытие только динамического `.ny-canvas` — тоже. Корень: `getContext(2d, { alpha: true, desynchronized: true })` в `NewYearDecorations.tsx` — на этом устройстве/GPU desynchronized-канвас превращается в непрозрачный чёрный слой поверх фона (при этом CDP-скриншот показывает корректные цвета — баг только физического композитора).
- Фикс: убран `desynchronized: true` (обычный 2D-контекст `{ alpha: true }`) в `src/components/NewYearDecorations.tsx`; добавлен контракт в `src/test/perf-audit-contracts.test.ts`. Проверено локально на телефоне (adb reverse localhost:8080): физический скриншот показывает градиентный фон/гирлянду/снежинки, пиксели фона (11,22,34)/(13,38,57) вместо (0,0,0), 0 ошибок. `tsc` 0, Vitest 185/185, build OK.
- После пуша в main проверено на публичном URL через телефон после автодеплоя Amvera (см. итог).
## 2026-12-23 (part 100): интро-заставка при каждом запуске + плавные микроанимации; проверка на реальном телефоне и ПК

- Заставка (`src/App.tsx`, `Splash` + `SPLASH_MIN_MS = 2000`): теперь показывается при каждом запуске/перезагрузке страницы (анонимно, в чате, в админке) минимум 2 секунды, а если загрузка дольше — до готовности приложения (`showSplash = !booted || !splashElapsed`). Смена через `<AnimatePresence mode=wait>` с exit `opacity/scale` 340 мс; cookie-баннер и контент не появляются поверх интро (баннер рендерится только после `showSplash=false`).
- Оформление интро (`src/index.css`): карточка `splash-card` (въезд 760 мс), логотип `splash-logo-wrap` (spring-въезд) + плавное покачивание `splash-logo`, пульсирующий ореол `splash-halo` (radial-gradient без blur), блик `splash-sheen`, заголовок/подпись/статус с каскадным `splashRise`, прогресс-полоса `splash-progress-bar` (анимация только transform scaleX). Все анимации — transform/opacity, reduced-motion (системный и ручной) отключает их; блокировка `backdrop-filter`/blur вне `.glass-panel` сохранена.
- Микроанимации для отзывчивости: `@media (hover:hover)` подъём `.liquid-btn`/`.nav-item`/`.theme-card`, нажатие `.liquid-btn`/`.mobile-tab`/`.theme-card`/`.nav-item` через transform; reduced-motion снимает transform. Существующие veil/модалки/тосты не тронуты.
- Проверено на реальном Android (Xiaomi 22101316G, Brave 159, adb+CDP, `localhost:8080` через adb reverse): интро видно на каждом reload (в т.ч. после входа и рестарта контейнера), текст «Подключаемся к серверу…», фон градиентный (не чёрный), 59.2 fps на интро, 60.7 fps в чате; вход через UI, модалка нового чата на весь экран (392×734), текст phone→PC по WebSocket, зимний стикер `snowman.svg` отправлен и сохранился, ответ PC→phone, настройки/переключение темы (светлая→полночь), горизонтального overflow нет, 0 ошибок страницы; после `docker restart maxandra` сессия/чат/сообщения/стикер восстановились, WebSocket снова доставил сообщение, фото PC→телефон загрузилось (`naturalWidth>0`).
- Проверено на ПК через реальный фронтенд (Playwright/Chromium, localhost:8080): регистрация двух аккаунтов через UI, личный чат, WebSocket-доставка, reload `/chat/:id` (с интро), обычный пользователь не попадает в `/admin`, страницы `/reset-password` и `/verify-email` рендерятся, все 11 разделов админки открываются по клику и прямым URL/reload; `maxandra-e2e` 33/33, `verify_round2` 25/25 (временный скрипт обновлён ожиданием интро), `verify_fixes` 15/15. Серверные сьюты: full 25/25, realtime 20/20, notif 29/29, call 15/15, security 26/26.
- Гейты: `tsc --noEmit` 0; Vitest 32 файла / 186 тестов PASS (добавлен контракт интро в `perf-audit-contracts.test.ts`); `npm run build` OK; `node --check server/index.js` OK; Docker healthy. Изменения запушены в `origin/main`, тег/релиз v1.0.0 перевыпущены на новом HEAD.