#!/bin/sh
# MAXandra backend launcher.
# Environment variables come from the container (Amvera "Переменные" section).
# Defaults let the app boot even if a variable is missing (see warnings in logs).
set -e

# Local dev: load .env into the environment so Amvera-style vars are visible
ENV_FILE="$(cd "$(dirname "$0")" && pwd)/.env"
if [ -f "$ENV_FILE" ]; then
  set -a
  . "$ENV_FILE"
  set +a
fi

export NODE_ENV="${NODE_ENV:-production}"
export PORT="${PORT:-3000}"
export DATABASE_PATH="${DATABASE_PATH:-/data/maxandra.sqlite}"
mkdir -p "$(dirname "$DATABASE_PATH")"
mkdir -p /data/nginx/client_body_temp

if [ -z "$JWT_SECRET" ]; then
  echo "WARNING: JWT_SECRET is not set — using an insecure default. Set it in Amvera variables!"
fi
if [ -z "$TWO_FACTOR_SECRET_KEY" ]; then
  echo "WARNING: TWO_FACTOR_SECRET_KEY is not set — using an insecure default. Set it in Amvera variables!"
fi
if [ -z "$FIREBASE_SERVICE_ACCOUNT" ] && [ -z "$FIREBASE_SERVICE_ACCOUNT_B64" ]; then
  echo "WARNING: FIREBASE_SERVICE_ACCOUNT is not set — Android push (FCM) disabled."
fi
if [ -z "$MAIL_HOST" ]; then
  echo "WARNING: MAIL_HOST is not set — 2FA recovery emails will only be logged."
fi

APP_DIR=/app/backend
[ -d "$APP_DIR" ] || APP_DIR="$(cd "$(dirname "$0")/backend" && pwd)"
cd "$APP_DIR"
exec node dist/main
