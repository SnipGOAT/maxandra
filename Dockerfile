# ---------- Этап 1: сборка фронтенда ----------
FROM node:22-alpine AS web
WORKDIR /web
ENV NODE_ENV=production
COPY package*.json ./
RUN npm ci --include=dev
COPY . .
RUN npm run build
RUN test -f dist/index.html || (echo "dist/index.html не найден после npm run build" && exit 1)

# ---------- Этап 2: компиляция серверных зависимостей (better-sqlite3 — нативный модуль) ----------
FROM node:22-alpine AS serverdeps
RUN apk add --no-cache python3 make g++
WORKDIR /build
COPY server/package*.json ./
RUN npm ci --omit=dev

# ---------- Этап 3: финальный образ (без компиляторов — минимальный размер, быстрый пуш) ----------
FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production

# Добавляем dumb-init для корректной обработки сигналов
RUN apk add --no-cache dumb-init

# Непривилегированный пользователь приложения (node, uid/gid 1000 из базового образа):
# процесс не работает от root — компрометация приложения не равна root в контейнере.
# Свежие volume на /data инициализируются из образа с владельцем node.
RUN mkdir -p /data && chown node:node /data

# готовые node_modules из этапа компиляции (python3/make/g++ сюда НЕ попадают)
COPY --from=serverdeps /build/node_modules ./server/node_modules
COPY server/package.json ./server/package.json
COPY server/index.js ./server/index.js
COPY server/admin-core.cjs ./server/admin-core.cjs
COPY server/realtime-audience.cjs ./server/realtime-audience.cjs
COPY server/upload-quota.cjs ./server/upload-quota.cjs
COPY server/runtime-guards.cjs ./server/runtime-guards.cjs
COPY server/search-index.cjs ./server/search-index.cjs
COPY server/snapshot-query.cjs ./server/snapshot-query.cjs
COPY server/chat-roles.cjs ./server/chat-roles.cjs
# service-account-key.json НЕ копируется в образ — используйте Docker secrets или переменные окружения
# COPY server/service-account-key.json ./server/service-account-key.json
COPY --from=web /web/dist ./dist

# /data — точка монтирования постоянного хранилища Amvera (база: /data/maxandra.db)
ENV DATA_DIR=/data
ENV PORT=8080 DIST_DIR=/app/dist
VOLUME ["/data"]
EXPOSE 8080

# Healthcheck — проверяет /api/health каждые 30 секунд
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget --no-verbose --tries=1 --spider "http://localhost:${PORT:-8080}/api/health" || exit 1

# Используем dumb-init для корректной обработки SIGTERM
USER node

ENTRYPOINT ["dumb-init", "--"]
CMD ["node", "server/index.js"]
