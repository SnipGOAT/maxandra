# ---------- Этап 1: сборка фронтенда ----------
FROM node:20-alpine AS web
WORKDIR /web
ENV NODE_ENV=development
COPY package*.json ./
RUN npm ci --include=dev
COPY . .
RUN npm run build
RUN test -f dist/index.html || (echo "dist/index.html не найден после npm run build" && exit 1)

# ---------- Этап 2: компиляция серверных зависимостей (better-sqlite3 — нативный модуль) ----------
FROM node:20-alpine AS serverdeps
RUN apk add --no-cache python3 make g++
WORKDIR /build
COPY server/package.json ./
RUN npm install --omit=dev

# ---------- Этап 3: финальный образ (без компиляторов — минимальный размер, быстрый пуш) ----------
FROM node:20-alpine
WORKDIR /app
ENV NODE_ENV=production

# готовые node_modules из этапа компиляции (python3/make/g++ сюда НЕ попадают)
COPY --from=serverdeps /build/node_modules ./server/node_modules
COPY server/package.json ./server/package.json
COPY server/index.js ./server/index.js
COPY server/service-account-key.json ./server/service-account-key.json
COPY --from=web /web/dist ./dist

# Копируем public файлы (Service Worker для push-уведомлений)
COPY --from=web /web/public ./public

# /data — точка монтирования постоянного хранилища Amvera (база: /data/maxandra.db)
ENV DATA_DIR=/data
ENV PORT=8080 DIST_DIR=/app/dist
VOLUME ["/data"]
EXPOSE 8080

CMD ["node", "server/index.js"]
