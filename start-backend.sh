#!/bin/sh
# MAXandra backend launcher.
set -e

ENV_FILE="$(cd "$(dirname "$0")" && pwd)/.env"
if [ -f "$ENV_FILE" ]; then
  set -a
  . "$ENV_FILE"
  set +a
fi

export NODE_ENV="${NODE_ENV:-production}"
export PORT="${PORT:-3000}"
export DATABASE_PATH="${DATABASE_PATH:-/data/maxandra.sqlite}"
mkdir -p "$(dirname "$DATABASE_PATH")" /data/nginx/client_body_temp /data/emoji

# Секреты — строго через env. Хардкодированных дефолтов больше нет:
# main.ts и crypto.util.ts бросают fatal error, если JWT_SECRET / TWO_FACTOR_SECRET_KEY не заданы.
if [ -z "$JWT_SECRET" ]; then echo "ERROR: JWT_SECRET is not set — refusing to start with an insecure fallback."; exit 1; fi
if [ -z "$TWO_FACTOR_SECRET_KEY" ]; then echo "ERROR: TWO_FACTOR_SECRET_KEY is not set — refusing to start with an insecure fallback."; exit 1; fi
if [ -z "$MAIL_HOST" ]; then echo "WARNING: MAIL_HOST is not set — 2FA recovery emails will only be logged."; fi

# Firebase Cloud Messaging (опционально). Ключ НЕ должен лежать в репозитории.
# Укажите один из способов:
#   FIREBASE_SERVICE_ACCOUNT_B64=<base64 от service-account-key.json>
#   FIREBASE_SERVICE_ACCOUNT_PATH=/путь/к/service-account-key.json
#   FIREBASE_SERVICE_ACCOUNT=<исходный JSON>
# Если ни один не задан — FCM-push отключается, web-push (VAPID) работает autonomously.
if [ -z "$FIREBASE_SERVICE_ACCOUNT_B64" ] && [ -z "$FIREBASE_SERVICE_ACCOUNT_PATH" ] && [ -z "$FIREBASE_SERVICE_ACCOUNT" ]; then
  echo "WARNING: Firebase credentials not set — FCM push notifications disabled."
fi

APP_DIR=/app/backend
[ -d "$APP_DIR" ] || APP_DIR="$(cd "$(dirname "$0")/backend" && pwd)"
cd "$APP_DIR"
exec node dist/main
