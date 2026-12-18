# MAXandra — кроссплатформенный мессенджер с интерфейсом Liquid Glass

Полноценный мессенджер на русском языке: настоящие аккаунты, личные и групповые чаты,
каналы, истории (24/48 ч), друзья, видеосообщения-кружки со звуком, голосовые, опросы,
реакции, пересылка, отложенные сообщения, поиск и синхронизация в реальном времени.

Работает 24/7: сервер с базой SQLite разворачивается в **Amvera Cloud**, данные хранятся
в постоянном хранилище **`/data`** и переживают перезапуски, обновления и пересборки.
Сервер рассчитан на один экземпляр процесса (`SHARD_COUNT=1`): WebSocket-рассылка, звонки и presence
не синхронизируются между несколькими репликами.

---

## Запуск проекта (для разработки)

```bash
npm install
npm run dev        # http://localhost:5173 — приложение само подключится к серверу
```

При старте фронтенд опрашивает `/api/health`:
- **сервер доступен** → облачный режим: авторитетная база на сервере, снапшот + WebSocket;
- **сервера нет** → автономный режим: локальная SQLite (sql.js/WASM) в localStorage,
  синхронизация между окнами браузера через BroadcastChannel.

---

## Полноценная работа 24/7 на Amvera Cloud

### 1. Деплой (делается один раз)

1. Зарегистрируйтесь на [amvera.ru](https://amvera.ru), пополните баланс.
2. Создайте приложение: **«Создать» → «Из Git-репозитория»** (или загрузите архив).
3. **Обязательно выберите окружение «Docker»** (не «Node.js»!) — Dockerfile в корне
   сам собирает фронтенд и сервер.
4. В корне репозитория уже лежит `amvera.yml`:
   ```yaml
   meta:
     environment: docker
   build:
     dockerfile: Dockerfile
   run:
     persistenceMount: /data     # постоянное хранилище
     containerPort: "8080"
   ```
5. Нажмите **«Собрать»** и дождитесь статуса *Running*.
6. Откройте выданный домен (например `https://maxandra-xxx.amvera.io`) — готово.

**Что происходит под капотом:**
- `Dockerfile`: этап 1 собирает фронтенд (`npm run build`), этап 2 ставит серверные
  зависимости и копирует сервер + `dist/`.
- Сервер слушает порт `8080` и раздаёт и API, и фронтенд.
- База SQLite создаётся автоматически в **`/data/maxandra.db`** — это `persistenceMount`
  из `amvera.yml`, т.е. **постоянное хранилище Amvera**
  (см. [документацию](https://docs.amvera.ru/applications/storage.html#data)).
  Код сервера использует **абсолютный путь `/data`** — именно так, как требует Amvera.
  Файлы из `/data` не теряются при перезагрузке и пересборке контейнера.

### 2. Проверка, что база действительно в `/data`

Откройте `https://<ваш-домен>.amvera.io/api/debug` — должно быть:

```json
{ "dataDir": "/data", "dataPersistent": true, "dbExists": true, "mode": "web+api", "uploads": "chunked-v1" }
```

- `dataPersistent: false` → том не смонтирован: проверьте `persistenceMount: /data`
  в `amvera.yml` и пересоберите приложение.
- `mode: "api-only"` → см. раздел «Cannot GET /» ниже.
- **`uploads`** — версия протокола загрузки файлов. `"chunked-v1"` означает, что сервер
  принимает файлы **любого размера** (кусками). Если поля нет — развернулась старая
  сборка: большие файлы не пройдут, нужно успешно пересобрать приложение (см. раздел про
  ошибку 503 ниже).

В логах контейнера при старте видно строку:
`📦 База данных: /data/maxandra.db`.

### 3. Если сайт показывает «Cannot GET /»

Сервер запустился, но не нашёл собранный фронтенд. Почти всегда причина одна:
**приложение на Amvera создано с окружением «Node.js», а не «Docker»** — тогда
фронтенд не собирается внутрь контейнера.

Исправление: панель Amvera → приложение → **«Конфигурация»** → тип окружения **Docker**,
Dockerfile: `Dockerfile` (корень репозитория) → **«Пересобрать»**.
После сборки `/api/debug` покажет `"mode": "web+api"`, и на главной откроется мессенджер.

### 4. Обновление приложения

Просто запушьте изменения в репозиторий (или нажмите «Пересобрать» в панели).
База в `/data` при этом **сохраняется** — аккаунты, чаты и истории не пропадут.

### 5. Ошибка сборки «503 Service Unavailable … cr.yandex»

Если в логе сборки видно примерно такое:

```
error checking push permissions ... POST https://cr.yandex/.../blobs/uploads/:
unexpected status code 503 Service Unavailable ... connection timeout
```

это **временный сбой реестра контейнеров Amvera** (пуш образа не прошёл), а не ошибка
в коде. Лечение: подождите 2–5 минут и нажмите **«Пересобрать»** ещё раз. Обычно
проходит со второй-третьей попытки. Если повторяется долго — напишите в поддержку
Amvera, приложив `request-id` из лога.

### 6. Где хранятся файлы (фото, видео, голосовые, документы)

Все вложения — **отдельными файлами на постоянном томе** в папке **`/data/uploads`**
(рядом с базой `/data/maxandra.db`), а в базе хранится только лёгкая ссылка `file_ref`.
Благодаря этому:

- нет ограничений на размер и тип файла (`.exe`, `.zip`, `.rar` и т.д.);
- прокси Amvera не пропускает большие одиночные запросы («payload too large»),
  поэтому внутри клиент нарезает файл на куски по ~440 КБ, которые гарантированно
  проходят прокси, а сервер собирает их в **один файл** в `/data/uploads` с
  проверкой итогового размера (целостность). Это невидимая механика — со стороны
  пользователя файл отправляется как обычно, любого размера;
- ни браузер, ни сервер не держат файл в памяти целиком, поэтому гигабайтные
  файлы отправляются без падений;
- файлы переживают перезапуски и пересборки контейнера.

Проверить можно в файловом менеджере Amvera: откройте папку `Data/uploads` — там
лежат файлы с именами вида `<uuid>` и `<uuid>.meta`.

---

## Если фронтенд и сервер на разных доменах

По умолчанию клиент ищет сервер на своём origin. При раздельном размещении задайте
адрес API при сборке фронтенда:

```bash
VITE_API_URL=https://api.ваш-домен.ru npm run build
```

(WebSocket-адрес клиент выведет из него автоматически: `https→wss`, `http→ws`.)

---

## Страницы и ссылки (роутинг)

У мессенджера — настоящие страницы с реальными URL (History API). Это значит, что адрес
в строке браузера отражает открытый экран, работают кнопки «Назад/Вперёд», а по ссылке
можно перейти сразу на нужный экран:

| URL | Страница |
|---|---|
| `/` | Список чатов |
| `/chat/<id>` | Конкретный чат / группа / канал |
| `/c/<код>` или `/+<код>` | Переход по ссылке на канал или группу. Если вы уже участник — сразу открывает; если нет — показывает превью (аватар, название, число участников) с кнопкой «Вступить» |
| `/friends` | Друзья |
| `/settings` | Настройки мессенджера (отдельная страница) |
| `/profile` | Мой профиль и «Мой контент» |
| `/user/<id>` | Профиль другого пользователя |

При открытии ссылки на канал или группу мессенджер находит их (локально или на сервере).
Если пользователь уже участник — чат открывается сразу. Если нет — всплывает окно-превью
с аватаром, названием, типом (канал/группа) и числом участников/подписчиков, с кнопкой
«Вступить» — после вступления чат открывается, а в адресе остаётся сама ссылка. Сервер
раздаёт `index.html` на все не-API пути, поэтому прямые переходы по URL работают и после
полной перезагрузки страницы.

**Группы всегда приватные**: у них нет выбора «публичный/частный», а для вступления
используется ссылка-приглашение (создаётся автоматически, владелец может её скопировать
или перевыпустить в окне «Управление группой»). Каналы могут быть публичными (видны в
каталоге, ссылка задаётся вручную) или частными (только ссылка-приглашение).

Ссылку можно не только **скопировать**, но и **«Поделиться»** прямо в мессенджере —
выбрать чат, и приглашение уйдёт туда сообщением. Ссылки на каналы/группы внутри
сообщений — кликабельные и открываются **в той же вкладке** через внутренний роутер
(без перехода на новую вкладку), сразу показывая окно вступления или сам чат.

## Возможности

**Аккаунты и безопасность**
- Регистрация/вход, пароль хешируется (PBKDF2-SHA256: 600 000 итераций на сервере, 120 000 на клиенте).
- «Запомнить меня»: с галочкой — авто-вход, без — вход заново после закрытия браузера.
- Профиль: имя, **логин**, статус, фото.

**Чаты и сообщения**
- Личные чаты, **группы** (приватные, вход по ссылке-приглашению) и **каналы**
  (пишут только админы; публичные — в каталоге, частные — по ссылке-приглашению).
- **«Избранное»** — личный чат-закладка; пересылка туда сохраняет сообщения.
- Папки «Все / Личные / Группы / Каналы», поиск, закрепление чатов, архив, «без звука».
- Текст с кликабельными ссылками, фото (с подписью), файлы **любого расширения и размера**
  (с прогрессом), голосовые, **видеосообщения-кружки (MP4 со звуком — играют везде)**, опросы.
- **Видео и аудио любых форматов проигрываются прямо в чате**; любое вложение
  (фото/видео/голос/файл) можно **скачать** через меню сообщения.
- Ответы, **редактирование с заменой фото/файла**, удаление, пересылка, копирование,
  реакции-эмодзи, галочки прочтения + «кто прочитал», закрепление сообщений
  (листание закреплённых, переход к сообщению, открепление через меню),
  отложенные сообщения (удерживайте кнопку отправки), черновики, поиск по чату,
  экспорт истории в .txt, **удаление чата/группы/канала** через меню чата (ПКМ / удержание).

**Истории**
- Публикация на **24 или 48 часов**, приватность: все / только друзья / только я.
- **Сохранение в профиль** — история остаётся видимой после истечения срока.
- Просмотр с прогресс-барами, пауза удержанием, счётчик и **список зрителей (только автор)**,
  сохранение/удаление своих историй.

**Друзья и профили**
- Раздел «Друзья»: поиск людей, заявки, взаимная дружба, быстрые действия.
- Профиль пользователя по клику на аватар/имя в чате: данные, онлайн-статус,
  **медиа и файлы из общего чата**, истории; «Написать» и «В друзья».

**Настройки (отдельная страница, `/settings`)**
- Оформление: темы (Полночь / Светлая / Изумруд / Закат / Аметист / «Как в системе»),
  **«Живой фон»** (Стоп/Спокойно/Живо), эффекты стекла.
- Чаты и сообщения: «Enter отправляет», звук, вибрация. Уведомления.
- Приватность: «скрывать время входа», «отчёты о прочтении».
- Безопасность: **«Управление устройствами»** (список устройств с входом в аккаунт,
  выход с любого из них).

**Профиль (`/profile`)** — имя, логин, статус, фото + раздел «Мой контент»
(медиа, файлы и сохранённые истории).

---

## Архитектура

```
server/index.js    — Express + better-sqlite3 + ws: REST, снапшот, синхронизация, presence
                     база — /data/maxandra.db, вложения — /data/uploads (постоянное хранилище)
src/lib/db.ts      — клиентский слой SQLite (sql.js/WASM): облачный и автономный режимы
src/lib/net.ts     — сеть: health-проба, снапшот, операции, WS, загрузка вложений
src/lib/video.ts   — видео-конвейер: запись (только с микрофоном) → MP4 (ffmpeg.wasm)
src/lib/crypto.ts  — PBKDF2-SHA256 для паролей
src/state/store.tsx— сессия, настройки, real-time (WS + BroadcastChannel), тосты
src/components/    — экраны: вход, чаты, диалог, друзья, профили, истории
Dockerfile         — двухэтапная сборка (фронтенд + сервер)
amvera.yml         — деплой: Docker, persistenceMount: /data, порт 8080
```

**Вложения без ограничений:** любое фото/видео/голос/файл любого расширения и размера
отправляется одним HTTP-запросом, который сервер стримит прямо на диск в `/data/uploads`
(не держа файл в памяти). В базе остаётся только ссылка `file_ref`. По WebSocket уходит
лишь лёгкое уведомление — сообщение у собеседника появляется мгновенно. Видео и аудио
(в т.ч. отправленные как файлы) **проигрываются прямо в чате**; если браузер не знает
контейнер (mkv/avi и т.п.), показывается карточка со скачиванием. Любое вложение можно
скачать через меню сообщения → «Скачать».

---

## Нативные приложения: Android, iOS, macOS, Windows, Linux

MAXandra построена так, что **сервер один (на Amvera), а клиентов может быть сколько
угодно**. Нативное приложение — это «обёртка» вокруг того же веб-интерфейса, которая
подключается к вашему серверу на Amvera Cloud. Поэтому синхронизация с сайтом
получается **автоматически и бесплатно**: приложение, сайт и все устройства работают
с одной и той же базой через один API и один WebSocket-канал. Ничего дополнительно
настраивать для синхронизации не нужно — достаточно при сборке указать адрес вашего
сервера Amvera.

### Общий принцип (как это устроено)

```
┌─────────────┐  ┌─────────────┐  ┌─────────────┐
│ Сайт в      │  │ Android     │  │ iOS /       │
│ браузере    │  │ приложение  │  │ десктоп     │
└──────┬──────┘  └──────┬──────┘  └──────┬──────┘
       │                │                │
       └────────────────┼────────────────┘
                        ▼
        ┌───────────────────────────────┐
        │  Один сервер MAXandra         │
        │  на Amvera Cloud (REST + WS)  │
        │  база: /data/maxandra.db      │
        └───────────────────────────────┘
```

- **Мобильные (Android, iOS)** — обёртка [Capacitor](https://capacitorjs.com).
- **Десктоп (macOS, Windows, Linux)** — [Tauri](https://tauri.app) (лёгкий, на Rust)
  или, как альтернатива, Electron.

Во всех случаях «тело» приложения — это собранный фронтенд (`dist/`), внутрь которого
при сборке вшит адрес вашего сервера Amvera.

### Что уже готово в репозитории

- **`capacitor.config.ts`** — конфигурация Capacitor (appId, `webDir: dist`, splash,
  цвет фона). Команда `npx cap init` не нужна — конфиг уже есть.
- **`index.html`** — мета-теги для полноэкранного режима iOS/Android
  (`apple-mobile-web-app-capable`, `viewport-fit=cover`), иконка, манифест PWA.
- **Нижняя навигация** учитывает safe-area (выемки и индикатор iPhone).
- **Runtime-адрес сервера**: клиент ищет API в порядке
  `localStorage["maxandra.api"]` → `VITE_API_URL` → `location.origin`. Это значит, что
  адрес можно задать и без пересборки (например, из нативного кода при старте).

### Шаг 0. Подготовка (обязательно для всех платформ)

**1. Узнайте адрес вашего сервера на Amvera** — например
`https://maxandra-xxxx.amvera.io`.

**2. Соберите фронтенд, указав этот адрес** (переменная `VITE_API_URL` вшивается в бандл):

```bash
npm install
VITE_API_URL=https://maxandra-xxxx.amvera.io npm run build
```

> В Linux/macOS префикс `VITE_API_URL=... npm run build` работает в терминале.
> В Windows (PowerShell) используйте:
> `$env:VITE_API_URL="https://maxandra-xxxx.amvera.io"; npm run build`
> или задайте переменную в панели «Environment».
> Если переменную не указать, приложение возьмёт `window.location.origin` — для
> нативной обёртки это не подойдёт, поэтому адрес указывать обязательно.

**3. Результат сборки** лежит в папке `dist/` — она и станет «начинкой» приложений.

---

### 🤖 Android

**Что нужно:** Node.js, Android Studio (скачать с developer.android.com).

```bash
# 1. Установить платформу Android (core и cli уже в package.json, capacitor.config.ts уже в корне)
npm install
npm install @capacitor/android

# 2. Добавить платформу Android (создаст папку android/)
npx cap add android

# 3. Скопировать собранный фронтенд (dist/) в нативный проект
npx cap sync android

# 4. Открыть в Android Studio
npx cap open android
```

> `npx cap init` запускать **не нужно** — конфигурация `capacitor.config.ts`
> (appId `com.maxandra.app`, `webDir: dist`) уже есть в корне репозитория.
> При желании поменяйте `appId` на свой.

В Android Studio: **Build → Build Bundle(s) / APK(s) → Build APK(s)**. Готовый
`app-debug.apk` появится в `android/app/build/outputs/apk/debug/`. Установите его на
телефон (разрешите «установку из неизвестных источников») — приложение подключится к
Amvera и синхронизируется с сайтом.

**Разрешения для камеры и микрофона** (видеосообщения-кружки). Откройте
`android/app/src/main/AndroidManifest.xml` и добавьте внутрь `<manifest>`:

```xml
<uses-permission android:name="android.permission.RECORD_AUDIO" />
<uses-permission android:name="android.permission.CAMERA" />
<uses-permission android:name="android.permission.INTERNET" />
```

**Публикация в Google Play:** в Android Studio **Build → Generate Signed Bundle**
(нужен keystore — создаётся там же), загрузите `.aab` в
[Google Play Console](https://play.google.com/console) (аккаунт разработчика, разовый
взнос $25), пройдите проверку и опубликуйте.

---

### 🍎 iOS

**Что нужно:** компьютер **macOS** и Xcode (из App Store). Собрать iOS-приложение на
Windows/Linux нельзя — это ограничение Apple.

```bash
# (после Шага 0 и установки Capacitor, как в Android)
npx cap add ios
npx cap sync ios
npx cap open ios
```

В Xcode: выберите свою команду подписи (Signing & Capabilities → Team). Для теста на
своём iPhone достаточно **бесплатного Apple ID** — подключите телефон кабелем и
нажмите ▶ (Run). Для публикации нужен платный аккаунт Apple Developer ($99/год):
тогда **Product → Archive → Distribute App → App Store Connect**, после чего
отправьте приложение на ревью в [App Store Connect](https://appstoreconnect.apple.com).

**Разрешения.** В Xcode откройте `ios/App/App/Info.plist` и добавьте ключи:
`NSMicrophoneUsageDescription` и `NSCameraUsageDescription` с текстом, например
«Для записи видеосообщений».

---

### 🖥 macOS, 🪟 Windows, 🐧 Linux (Tauri)

Tauri собирает маленькие быстрые десктоп-приложения (в отличие от Electron — без
встроенного Chromium, используется системный WebView).

**Что нужно:** Node.js и набор инструментов Rust ([rustup](https://rustup.rs)), а также
системные зависимости Tauri для вашей ОС — список на
[tauri.app/start/prerequisites](https://tauri.app/start/prerequisites/).

```bash
# 1. Установить Tauri CLI
npm install --save-dev @tauri-apps/cli

# 2. Инициализировать (укажите: папка с фронтендом = dist, команда сборки = npm run build)
npx tauri init

# 3. Собрать приложения для текущей ОС
npx tauri build
```

Результат в `src-tauri/target/release/bundle/`:

| Платформа | Формат | Где искать |
|---|---|---|
| **macOS** | `.dmg` и `.app` | `bundle/dmg/`, `bundle/macos/` |
| **Windows** | `.msi` и `.exe` (NSIS) | `bundle/msi/`, `bundle/nsis/` |
| **Linux** | `.deb` и `.AppImage` | `bundle/deb/`, `bundle/appimage/` |

> Tauri собирает приложение **только для той ОС, на которой запущен** `tauri build`.
> Для кросс-сборки (например, Windows-версии с Linux) используют GitHub Actions —
> матричный workflow, который запускает сборку на `windows-latest`, `macos-latest` и
> `ubuntu-latest`.

**Альтернатива — Electron** (если нужен один код для всех трёх ОС и привычнее JS-стек):
`npm install --save-dev electron electron-builder`, в `package.json` указать
`"main": "electron/main.js"` и `"build": { "directories": { "output": "release" } }`,
затем `npx electron-builder --mac --win --linux`. Electron проще в кросс-сборке, но
приложения получаются заметно тяжелее, чем у Tauri.

---

### 🔄 Как работает синхронизация (и почему не нужно ничего настраивать)

1. И сайт, и каждое приложение при старте опрашивают `/api/health` по вшитому адресу
   Amvera и подключаются к REST API + WebSocket (`wss://...`).
2. Авторизация, снапшот базы, операции и presence идут через **один и тот же сервер**,
   поэтому всё, что сделано на телефоне, мгновенно видно на сайте и наоборот.
3. Все данные — на сервере, поэтому смена устройства или перезапуск приложения ничего
   не теряют: при входе загружается актуальный снапшот базы.

**Требования:** сервер Amvera должен быть доступен по HTTPS (WSS) — у Amvera это так
по умолчанию. Камера/микрофон в WebView работают только по защищённому соединению,
поэтому не используйте `http://`.

### Чек-лист перед публикацией

- [ ] В сборку вшит `VITE_API_URL` с адресом Amvera (проверьте: откройте DevTools →
      Network → запрос к `/api/health` идёт на ваш домен).
- [ ] Добавлены разрешения камеры/микрофона (Android) или ключи Info.plist (iOS).
- [ ] Приложение тестируется по HTTPS/WSS.
- [ ] Для магазинов: подписанный бандл (AAB для Google Play, Archive для App Store,
      подписанные `.msi`/`.dmg` для десктопа).

---

## 🔔 Push-уведомления

MAXandra поддерживает полноценные push-уведомления для всех платформ:
- **Веб-браузеры** — через Web Push API (VAPID)
- **Android/iOS** — через Capacitor Push Notifications (FCM/APN)
- **Десктоп** — через Web Push (в Tauri/Electron) или системные уведомления

Уведомления приходят как **системные**, даже когда приложение закрыто или находится в фоне.

### Как это работает

```
┌─────────────────┐     ┌──────────────────┐     ┌─────────────────┐
│ Клиент (Web/    │────▶│ Сервер MAXandra  │────▶│ APNs (iOS) /    │
│ Android / iOS)  │     │ (VAPID ключи)    │     │ FCM (Android)   │
└─────────────────┘     └──────────────────┘     └─────────────────┘
        ▲                       │                        │
        │                       ▼                        ▼
        │              ┌──────────────────┐     ┌─────────────────┐
        └──────────────│ Push-подписка    │     │ Системное       │
                       │ в SQLite         │     │ уведомление     │
                       └──────────────────┘     └─────────────────┘
```

1. При входе в аккаунт клиент запрашивает разрешение на уведомления
2. Браузер/приложение генерирует токен/подписку и отправляет её серверу
3. Сервер хранит подписки в таблице `push_subscriptions`
4. При новом сообщении сервер отправляет push всем получателям
5. ОС показывает системное уведомление пользователю

### Настройка для веба (браузеры)

**Для браузера ничего дополнительно настраивать не нужно** — VAPID ключи генерируются
автоматически при первом запуске сервера и сохраняются в `/data/vapid-keys.json`.

При первом входе браузер запросит разрешение на показ уведомлений — пользователь должен
разрешить. После этого подписка сохраняется на сервере.

**Важно:** Web Push работает только по **HTTPS** (кроме localhost).

### Настройка для Android

1. **Создайте проект в Firebase Console:**
   - Откройте https://console.firebase.google.com
   - Создайте новый проект (или используйте существующий)
   - Добавьте Android-приложение с пакетом `com.maxandra.app`
   - Скачайте `google-services.json`

2. **Добавьте `google-services.json` в проект:**
   ```bash
   # Скопируйте файл в android/app/
   cp google-services.json android/app/
   ```

3. **Обновите `android/app/build.gradle`:**
   ```gradle
   dependencies {
     // ... другие зависимости
     implementation 'com.google.firebase:firebase-messaging:23.0.0'
   }
   
   // В конце файла добавьте:
   apply plugin: 'com.google.gms.google-services'
   ```

4. **Настройте Capacitor Push:**
   Откройте `android/app/src/main/java/com/maxandra/app/MainActivity.java` и добавьте
   в `onCreate()`:
   ```java
   // После super.onCreate(savedInstanceState);
   PushNotifications.implementation = new PushNotificationImplementation(this);
   ```

5. **Для продакшена:** настройте интеграцию сервера с FCM API (см. раздел ниже).

### Настройка для iOS

1. **Создайте Apple Push Certificate:**
   - Откройте https://developer.apple.com
   - Создайте App ID с включённым "Push Notifications"
   - Создайте сертификат APNs (Apple Push Notification service)
   - Экспортируйте `.p8` файл

2. **Настройте проект в Xcode:**
   - Откройте `ios/App/App.xcworkspace`
   - В Signing & Capabilities добавьте "Push Notifications"
   - Выберите созданный App ID

3. **Для продакшена:** загрузите `.p8` в сервис推送 (OneSignal, Firebase и т.д.)
   или настройте прямую интеграцию с APNs на сервере.

### Интеграция с FCM/APN на сервере (для продакшена)

По умолчанию сервер MAXandra логирует токены мобильных устройств, но не отправляет
реальные push-уведомления через FCM/APN. Для полноценной работы в продакшене:

**Вариант 1: Firebase Cloud Messaging (рекомендуется)**

1. Установите Firebase Admin SDK:
   ```bash
   npm install firebase-admin
   ```

2. Добавьте в `server/index.js`:
   ```javascript
   import admin from 'firebase-admin';
   
   // Инициализация (путь к сервисному ключу из Firebase Console)
   admin.initializeApp({
     credential: admin.credential.cert(require('./service-account-key.json'))
   });
   
   // В функции sendPushNotification замените логирование на:
   await admin.messaging().send({
     token: sub.token,
     notification: {
       title: payload.title,
       body: payload.body
     },
     data: {
       chatId: payload.chatId,
       messageId: payload.messageId
     }
   });
   ```

**Вариант 2: Сторонние сервисы**

Используйте OneSignal, Pusher Beams или аналогичные сервисы — они берут на себя
интеграцию с FCM/APN, а вы вызываете их REST API вместо прямого вызова FCM.

### Проверка работы и отладка

**1. Проверка через браузер (DevTools):**

Откройте DevTools (F12) → Console и проверьте логи:
```
[MAXandra Push] Registering Service Worker...
[MAXandra Push] Service Worker registered: https://ваш-домен/
[MAXandra Push] Notification permission: granted
[MAXandra Push] Fetching VAPID public key from server...
[MAXandra Push] VAPID public key received: BKZqLw...
[MAXandra Push] Subscribing to push notifications...
[MAXandra Push] Subscribed to push: https://fcm.googleapis.com/fcm/send/...
[MAXandra Push] Full subscription: {...}
[MAXandra Push] Sending subscription to server...
[MAXandra Push] Subscription registered on server
```

**2. Проверка на сервере:**

После регистрации подписки в логах сервера должно быть:
```
🔑 [push/vapid-key] Запрос VAPID public key
📝 [push/register] Получен запрос на регистрацию push-подписки:
   userId: user-xxx
   platform: web
   endpoint: https://fcm.googleapis.com/...
   keys.p256dh: present
   keys.auth: present
✅ [push/register] Push-подписка зарегистрирована для пользователя user-xxx (web), id=xxx
```

**3. Тестирование отправки уведомления:**

Отправьте сообщение другому пользователю и проверьте логи сервера:
```
🔔 [notifyNewMessage] Начинаем отправку уведомлений для чата chat-xxx, сообщение msg-xxx
🔔 [notifyNewMessage] Получатели: user-yyy
🔔 [notifyNewMessage] Отправитель: Иван, превью: Привет!
🔔 [notifyNewMessage] У пользователя user-yyy найдено 1 push-подписок
🔔 [notifyNewMessage] Payload для user-yyy: {"title":"MAXandra","body":"Иван: Привет!",...}
🔔 [notifyNewMessage] Отправляем Web Push пользователю user-yyy на endpoint: https://fcm.googleapis.com/...
✅ [notifyNewMessage] Web Push успешно отправлен пользователю user-yyy
🔔 [notifyNewMessage] Завершили отправку уведомлений
```

**4. Проверка в браузере:**

- Откройте DevTools → Application → Notifications
- Должна отображаться активная подписка
- При получении уведомления оно появится в системном центре уведомлений Windows/macOS

**5. curl-тесты:**

```bash
# Проверка VAPID ключа
curl https://ваш-домен.amvera.io/api/push/vapid-key
# Ожидаемый ответ: {"publicKey":"BKZqLw..."}

# Проверка доступности Service Worker
curl https://ваш-домен.amvera.io/sw-push.js
# Должен вернуть JavaScript код Service Worker

# Проверка здоровья сервера
curl https://ваш-домен.amvera.io/api/health
# Ожидаемый ответ: {"ok":true,"name":"maxandra",...}
```

**6. Чек-лист если уведомления не приходят:**

- [ ] HTTPS включён (или localhost для разработки)
- [ ] Пользователь дал разрешение на уведомления в браузере
- [ ] Service Worker `/sw-push.js` доступен по HTTPS
- [ ] В логах браузера нет ошибок при регистрации Service Worker
- [ ] В логах сервера есть запись о регистрации push-подписки
- [ ] В логах сервера есть запись об отправке Web Push при новом сообщении
- [ ] Браузер не в режиме инкогнито (Service Workers не работают в инкогнито)
- [ ] Кэш браузера очищен (иногда помогает hard refresh: Ctrl+Shift+R)

**7. Перерегистрация подписки:**

Если подписка устарела, можно принудительно перерегистрировать:
```javascript
// В консоли браузера на странице приложения
localStorage.removeItem('maxandra.push.v1');
location.reload();
```

Затем снова разрешите уведомления при запросе браузера.

### Отключение уведомлений

Пользователь может отключить уведомления:
- В настройках браузера/ОС
- Через настройки мессенджера (звук, превью)
- При выходе из аккаунта (подписка удаляется автоматически)

### Troubleshooting

| Проблема | Решение |
|----------|---------|
| Уведомления не приходят в браузере | Проверьте HTTPS, разрешение в браузере, VAPID ключи в `/data/vapid-keys.json` |
| Уведомления не приходят на Android | Проверьте `google-services.json`, разрешения в манифесте, FCM токен |
| Уведомления не приходят на iOS | Проверьте APNs сертификат, Push Notifications capability в Xcode |
| Уведомления приходят, но без звука | Проверьте настройки звука в ОС и в самом мессенджере |
| Service Worker не регистрируется | Очистите кэш браузера, проверьте путь `/sw-push.js` |

---

## 📋 Полный чек-лист подключения push-уведомлений

### Для веб-приложения (браузер)

1. **HTTPS обязателен** — Web Push работает только по HTTPS (или localhost для разработки)
2. **VAPID ключи** — генерируются автоматически при первом запуске сервера, хранятся в `/data/vapid-keys.json`
3. **Service Worker** — файл `/sw-push.js` должен быть доступен по адресу `https://ваш-домен/sw-push.js`
4. **Разрешение пользователя** — браузер запросит разрешение на показ уведомлений

**Проверка работы:**
```bash
# 1. Проверьте, что сервер отдаёт VAPID public key
curl https://ваш-домен.amvera.io/api/push/vapid-key

# 2. Проверьте, что service worker доступен
curl https://ваш-домен.amvera.io/sw-push.js

# 3. Проверьте логи сервера после отправки тестового сообщения
# Ищите строки: 🔔 Web Push отправлен пользователю...
```

### Для Android (Capacitor + FCM)

1. **Firebase проект**:
   - Создайте проект в [Firebase Console](https://console.firebase.google.com)
   - Добавьте Android-приложение (package name: `com.maxandra.app`)
   - Скачайте `google-services.json` и положите в `android/app/`

2. **Настройка Capacitor**:
   ```bash
   npm install @capacitor/firebase-messaging
   npx cap sync android
   ```

3. **Разрешения** в `android/app/src/main/AndroidManifest.xml`:
   ```xml
   <uses-permission android:name="android.permission.POST_NOTIFICATIONS" />
   ```

4. **FCM токен** — приложение получит его автоматически и отправит на сервер через `/api/push/register` с `platform: "android"`

**Проверка работы:**
- В логах сервера: `📱 Mobile Push для... (android)`
- В Firebase Console → Cloud Messaging → отправьте тестовое уведомление

### Для iOS (Capacitor + APNs)

1. **Apple Developer аккаунт** ($99/год):
   - Создайте App ID с Push Notifications capability
   - Создайте Push Notification сертификат (Production)
   - Скачайте и установите сертификат

2. **Xcode настройка**:
   - Откройте `ios/App/App.xcworkspace`
   - В Signing & Capabilities добавьте Push Notifications
   - Выберите ваш Team и Bundle Identifier

3. **Capacitor плагин**:
   ```bash
   npm install @capacitor/push-notifications
   npx cap sync ios
   ```

4. **APNs токен** — приложение получит его и отправит на сервер через `/api/push/register` с `platform: "ios"`

**Проверка работы:**
- В логах сервера: `📱 Mobile Push для... (ios)`
- Тест через Apple Push Notification service

### Для десктопа (Tauri)

1. **Windows/macOS/Linux** используют системные уведомления через API ОС
2. **Tauri API** уже включает уведомления — дополнительная настройка не требуется
3. Уведомления работают когда приложение запущено (нет FCM/APNs для десктопа)

---

## 🔧 Интеграция с FCM (Firebase Cloud Messaging) для Android

Для полноценной работы push-уведомлений на Android нужно настроить отправку через FCM API.

### 1. Получите Server Key

1. Firebase Console → Project Settings → Cloud Messaging
2. Скопируйте **Server key** (или создайте новый)

### 2. Добавьте отправку в серверный код

В файле `server/index.js` в функции `sendPushNotification` замените заглушку для mobile на:

```javascript
import axios from 'axios';

// ... внутри sendPushNotification ...
} else if (sub.platform === 'android' && sub.token) {
  // FCM HTTP v1 API
  const fcmPayload = {
    message: {
      token: sub.token,
      notification: {
        title: payload.title,
        body: payload.body,
        icon: payload.icon,
        click_action: `/?chatId=${payload.chatId}`
      },
      data: {
        chatId: payload.chatId,
        messageId: payload.messageId,
        senderName: payload.senderName
      }
    }
  };
  
  await axios.post(
    'https://fcm.googleapis.com/v1/projects/YOUR_PROJECT_ID/messages:send',
    fcmPayload,
    {
      headers: {
        'Authorization': 'Bearer YOUR_FIREBASE_ACCESS_TOKEN',
        'Content-Type': 'application/json'
      }
    }
  );
  console.log(`📱 FCM Push отправлен пользователю ${userId}`);
}
```

**Примечание:** Для production используйте OAuth 2.0 для получения access token или Firebase Admin SDK.

### 3. Альтернатива: Firebase Admin SDK

Установите SDK:
```bash
npm install firebase-admin
```

Добавьте в начало `server/index.js`:
```javascript
import admin from 'firebase-admin';
import serviceAccount from './path-to-service-account.json' assert { type: 'json' };

admin.initializeApp({
  credential: admin.credential.cert(serviceAccount)
});
```

Используйте для отправки:
```javascript
await admin.messaging().send({
  token: sub.token,
  notification: { title: payload.title, body: payload.body },
  data: { chatId: payload.chatId, messageId: payload.messageId }
});
```

---

## 🔧 Интеграция с APNs (Apple Push Notification service) для iOS

### 1. Получите APNs сертификат

1. Apple Developer → Certificates, Identifiers & Profiles
2. Создайте Push Notification сертификат (Production)
3. Экспортируйте как `.p8` файл (Private Key)
4. Сохраните Team ID и Bundle ID

### 2. Используйте библиотеку `apn`

```bash
npm install apn
```

Добавьте в `server/index.js`:
```javascript
import apn from 'apn';

const apnProvider = new apn.Provider({
  token: {
    key: "path/to/AuthKey.p8",
    keyId: "YOUR_KEY_ID",
    teamId: "YOUR_TEAM_ID"
  },
  production: true
});

// ... внутри sendPushNotification ...
} else if (sub.platform === 'ios' && sub.token) {
  const note = new apn.Notification();
  note.expiry = Math.floor(Date.now() / 1000) + 3600;
  note.topic = "com.maxandra.app";
  note.alert = {
    title: payload.title,
    body: payload.body
  };
  note.data = {
    chatId: payload.chatId,
    messageId: payload.messageId
  };
  
  const result = await apnProvider.send(note, sub.token);
  console.log(`🍎 APNs Push отправлен пользователю ${userId}`);
}
```

---

## 🧪 Тестирование push-уведомлений

### Быстрый тест через curl

```bash
# 1. Получите VAPID public key
VAPID_KEY=$(curl -s https://ваш-домен.amvera.io/api/push/vapid-key | jq -r '.publicKey')
echo "VAPID Public Key: $VAPID_KEY"

# 2. Зарегистрируйтесь в веб-приложении и подпишитесь на уведомления
# (через интерфейс мессенджера)

# 3. Отправьте сообщение другому пользователю
# Уведомление должно прийти автоматически

# 4. Проверьте логи сервера
# Ищите: 🔔 Web Push отправлен пользователю...
```

### Тест через Postman/curl

```bash
# Регистрация подписки (нужен авторизационный токен)
curl -X POST https://ваш-домен.amvera.io/api/push/register \
  -H "Authorization: Bearer YOUR_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "endpoint": "https://fcm.googleapis.com/fcm/send/...",
    "keys": {
      "p256dh": "BOkL..._Q",
      "auth": "aBcd..."
    },
    "platform": "web"
  }'
```

---

## 📊 Мониторинг и статистика

Сервер ведёт лог всех отправленных уведомлений:

```
🔔 Web Push отправлен пользователю user-123 на https://fcm.googleapis.com/fcm/send/e...
📱 Mobile Push для user-456 (android): токен dJK7HgF3...
❌ Ошибка отправки push пользователю user-789: Subscription expired
```

**Метрики для отслеживания:**
- Количество активных подписок (таблица `push_subscriptions`)
- Процент успешных доставок
- Количество удалённых подписок (410/404 ошибки)

---

## ⚠️ Важные замечания

1. **HTTPS обязателен** для Web Push (кроме localhost)
2. **VAPID ключи** хранятся в `/data/vapid-keys.json` — не теряйте их при миграции
3. **FCM/APNs** требуют отдельной настройки для production
4. **iOS** требует реального устройства для тестирования (симулятор не поддерживает push)
5. **Android** эмулятор поддерживает FCM, но нужен настроенный Google Play Services
6. **Desktop** уведомления работают только когда приложение запущено
7. **Браузеры** могут блокировать уведомления если пользователь запретил их
