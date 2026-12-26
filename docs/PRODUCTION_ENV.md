# Переменные окружения MAXandra — куда класть на продакшене

Актуальный рабочий `.env` лежит **локально** в корне проекта:
`C:\Users\maksi\maxandra\.env` (в git не попадает, в `.gitignore`).
Значения секретов в репозиторий и в этот файл не пишутся — только имена
и назначение. Шаблон для нового окружения: `.env.example` в корне.

## Куда переносить значения при деплое

| Место | Что туда класть |
|---|---|
| **Amvera (панель проекта → переменные окружения)** | Все серверные переменные из таблицы ниже (секции Сервер/Секреты/CORS/Админ/Support/Почта/Firebase). Именно они читает контейнер в проде. |
| **`C:\Users\maksi\maxandra\.env`** | Локальная разработка и `docker compose` на своём ПК. |
| **GitHub → Settings → Secrets → Actions** | Только CI-подписи (секция «CI/CD секреты» ниже). Серверные секреты в GitHub не нужны. |
| **`/data` (том Amvera)** | VAPID-ключи генерируются сами и лежат в `/data/vapid-keys.json` — переносить не нужно, главное не терять том. |

## Серверные переменные (Amvera + локальный .env)

### Обязательные секреты (если пустые — сервер сгенерирует случайные при старте,
сессии и файловые ссылки умрут при рестарте)

| Переменная | Назначение |
|---|---|
| `JWT_SECRET` | Подпись JWT-токенов (64 hex) |
| `FILE_TOKEN_SECRET` | Подпись токенов доступа к файлам (64 hex) |
| `FILE_ENCRYPTION_KEY` | Ключ AES-256-GCM шифрования файлов на диске (64 hex). Без него файлы лежат открыто |
| `TWO_FACTOR_SECRET_KEY` | Секрет 2FA |

### Сервер и прокси

| Переменная | Значение на Amvera |
|---|---|
| `NODE_ENV` | `production` |
| `PORT` | `8080` (контейнер слушает 8080; Amvera терминирует TLS снаружи) |
| `TRUST_PROXY` | `1` (Amvera = один доверенный прокси-хоп; без него rate-limit видит IP прокси) |
| `CORS_ORIGIN` | Публичный HTTPS-домен проекта на Amvera: `https://maxandra-snipgoat.mia0.amvera.tech` |
| `APP_URL` | Публичный HTTPS-адрес сервера (ссылки подтверждения email и сброса пароля): `https://maxandra-snipgoat.mia0.amvera.tech` |
| `DATA_DIR` | `/data` (в образе задан по умолчанию) |

### Администратор и Support

| Переменная | Назначение |
|---|---|
| `ADMIN_USERNAME` / `ADMIN_PASSWORD` / `ADMIN_EMAIL` | Учётная запись администратора, создаётся/обновляется при старте |
| `SUPPORT_LOGIN` / `SUPPORT_PASSWORD` / `SUPPORT_EMAIL` | Backup/restore-доступ. Пустой пароль = доступ полностью отключён |

### Почта

| Переменная | Назначение |
|---|---|
| `MAIL_HOST` / `MAIL_PORT` / `MAIL_USER` / `MAIL_PASS` / `MAIL_FROM` | SMTP для подтверждения email и сброса пароля |

SMS-подтверждение и регистрация по телефону убраны: номер телефона на аккаунте
сохраняется без SMS (`POST /api/auth/phone/set`, `phone_verified=0`) и используется
только для поиска контактов по номеру в `/api/users/search`.

### Push

| Переменная | Назначение |
|---|---|
| `FIREBASE_SERVICE_ACCOUNT_B64` | Весь service-account JSON в base64 одной строкой (приоритетный вариант). Сервер инициализирует Firebase Admin SDK при старте |
| `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` | Необязательно: если пустые, ключи генерируются в `/data/vapid-keys.json` |

### Опционально (сейчас выключено вашим выбором)

| Переменная | Состояние |
|---|---|
| `S3_BUCKET/S3_REGION/S3_ENDPOINT/S3_ACCESS_KEY/S3_SECRET_KEY/S3_CDN_URL` | Пустые → файлы хранятся локально в `/data/uploads` с шифрованием. Задать — и сервер начнёт лить в S3 (при ошибке откат на локаль) |
| `REDIS_URL` | Пустой → сессии/presence через SQLite (достаточно для одного инстанса) |
| `AV_SCAN_ENABLED` / `CLAMSCAN_PATH` / `AV_MAX_FILE_MB` | Антивирусное сканирование вложений |
| `TRANSLATE_API_*` | Переводчик ссылок |

### Игнорируемые

- `DATABASE_PATH` — сервер всегда использует `<DATA_DIR>/maxandra.db`, переменная ни на что не влияет.

## CI/CD секреты (GitHub → Settings → Secrets → Actions)

Необязательные — без них релиз всё равно собирается (см. воркфлоу
`.github/workflows/release.yml`):

| Секрет | Что даёт |
|---|---|
| `ANDROID_KEYSTORE_BASE64` (+ `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`) | Подписанный релизный Android APK/AAB. Без него собирается debug-подписанный APK (устанавливается, но не для магазинов) |
| `GOOGLE_SERVICES_JSON_B64` | Свежий `google-services.json` для Android-сборки (в репозитории уже есть актуальный) |
| `GOOGLE_SERVICE_INFO_PLIST_B64` | Свежий `GoogleService-Info.plist` для iOS-сборки (в репозитории уже есть актуальный) |

## Релиз по тегу

```bash
git tag v2.1.0
git push origin v2.1.0
```

Сработает `.github/workflows/release.yml`: веб-zip, Docker-образ в GHCR,
Android APK/AAB, unsigned IPA для iOS и Tauri-установщики (Windows/macOS/Linux)
прикрепятся к GitHub Release с этим тегом. Версии во всех нативных конфигах
проставит `scripts/set-version.cjs`.
