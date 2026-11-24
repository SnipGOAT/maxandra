# Деплой MAXandra на Timeweb Cloud
#
# Timeweb Cloud — облачный провайдер (timeweb.ru).
# Деплой через Docker-контейнер на виртуальный сервер (VDS) или через
# Timeweb Container Platform (аналог Amvera, но на Timeweb).
#
# Вариант 1: VDS (виртуальный сервер) + Docker
#   1. Зарегистрируйтесь на timeweb.ru, пополните баланс.
#   2. Закажите VDS (минимум 2 ГБ ОЗУ, 20 ГБ диска).
#   3. Подключитесь по SSH, установите Docker:
#      curl -fsSL https://get.docker.com | sh
#   4. Клонируйте репозиторий:
#      git clone https://github.com/SnipGOAT/maxandra.git
#      cd maxandra
#   5. Запустите контейнер:
#      docker-compose up -d
#   6. Откройте порт 8080 в межсетевом экране Timeweb.
#   7. Откройте http://<IP-сервера>:8080 — фронтенд и API работают.
#
# Вариант 2: Timeweb Container Platform (облачные контейнеры)
#   1. Подключите к Timeweb Container Platform (аналог Amvera).
#   2. Создайте приложение из Dockerfile (как в Amvera).
#   3. Укажите:
#      - Dockerfile: Dockerfile (корень репозитория)
#      - Порт: 8080
#      - Постоянный том: /data (если поддерживается)
#   4. Добавьте переменные окружения:
#      - MAIL_HOST, MAIL_PORT, MAIL_USER, MAIL_PASS
#      - CORS_ORIGIN=https://<ваш-домен>.timeweb.space
#      - SUPPORT_LOGIN, SUPPORT_PASSWORD
#      - NODE_ENV=production
#   5. Соберите и запустите.
#
# Важно для Timeweb:
# - Проверьте, что порт 8080 открыт в межсетевом экране (на VDS).
# - Для HTTPS: настройте reverse proxy (nginx) с SSL-сертификатом,
#   или используйте встроенный TLS-терминал Timeweb.
# - База данных: SQLite в /data (постоянный том). При отсутствии
#   постоянного тома данные будут теряться при перезапуске.
# - Для продакшена рекомендуется заменить SQLite на PostgreSQL
#   (доступен в Timeweb Cloud как managed-база данных).
#
# Переменные окружения для docker-compose (см. docker-compose.yml):
#   MAIL_HOST=smtp.gmail.com
#   MAIL_PORT=465
#   MAIL_USER=ваш@email.ru
#   MAIL_PASS=пароль-приложения
#   MAIL_FROM=MAXandra <ваш@email.ru>
#   CORS_ORIGIN=https://ваш-домен.timeweb.space
#   SUPPORT_LOGIN=support
#   SUPPORT_PASSWORD=пароль-для-поддержки