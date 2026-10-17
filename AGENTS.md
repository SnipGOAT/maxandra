# AGENTS.md

## Project Structure
- **Frontend**: `frontend/` (Vite + React 19 + TypeScript + Zustand + socket.io-client + Capacitor)
- **Backend**: `backend/` (NestJS + TypeORM + SQLite)
- **Docker**: Multi-stage build at repo root

## Essential Commands

### Frontend (`frontend/`)
```bash
# Dev server
npm run dev

# Build (tsc + vite)
npm run build

# TypeScript typecheck
npx tsc --noEmit

# Lint
npm run lint
npx eslint src --max-warnings 0

# Preview build
npm run preview
```

### Backend (`backend/`)
```bash
# Dev server
npm run start:dev

# Build
npm run build

# Lint
npm run lint

# Test
npm run test
npm run test:e2e
```

### Docker (repo root)
```bash
# Build backend image
docker build -t maxandra-backend .

# Run with required env vars
docker run -d -p 8080:80 \
  -e JWT_SECRET=<your-secret> \
  -e TWO_FACTOR_SECRET_KEY=<your-totp-secret> \
  -e MAIL_HOST=<smtp-host> \
  -e DATABASE_PATH=/data/maxandra.sqlite \
  -v maxandra-data:/data \
  maxandra-backend
```

## Required Environment Variables (Backend)
- `JWT_SECRET` — JWT signing secret (required)
- `TWO_FACTOR_SECRET_KEY` — TOTP secret for 2FA (required)
- `MAIL_HOST` — SMTP host (required)
- `DATABASE_PATH` — SQLite database path (default: `/data/maxandra.sqlite`)

## Design System
- **Liquid Glass**: CSS-based `--glass-fluidity` variable (0-1) controls blur/transparency
- **Components**: `Glass.tsx` exports `GlassPanel`, `GlassButton`, `GlassInput`, `GlassSlider`, `GlassAvatar`, `Modal`, `GlassText`
- **Animations**: `framer-motion` page transitions (disabled if `settings.reducedMotion` is enabled)
