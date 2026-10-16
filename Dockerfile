# ---- builder ----
FROM node:22-alpine AS builder
WORKDIR /app
COPY backend/package*.json backend/
COPY frontend/package*.json frontend/
RUN cd backend && npm ci --include=dev
RUN cd frontend && npm ci
COPY . .
RUN cd frontend && npm run build
RUN cd backend && npm run build
RUN cd backend && npm prune --omit=dev

# ---- runtime (same Node 22 Alpine so native modules like bcrypt load) ----
FROM node:22-alpine AS runtime
RUN apk add --no-cache nginx supervisor
COPY --from=builder /app/backend/dist /app/backend/dist
COPY --from=builder /app/backend/package*.json /app/backend/
COPY --from=builder /app/backend/node_modules /app/backend/node_modules
COPY --from=builder /app/frontend/dist /usr/share/nginx/html
COPY start-backend.sh /app/start-backend.sh
RUN chmod +x /app/start-backend.sh
COPY nginx/default.conf /etc/nginx/conf.d/default.conf
COPY nginx/nginx.conf /etc/nginx/nginx.conf
COPY supervisord.conf /etc/supervisord.conf
WORKDIR /app/backend
EXPOSE 80
# Постоянный том для SQLite и временных файлов nginx (монтируется Amvera через persistenceMount: /data)
VOLUME ["/data"]
CMD ["/usr/bin/supervisord", "-c", "/etc/supervisord.conf"]
