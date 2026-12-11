# Multi-stage build for NestJS backend (build context: repository root)
FROM node:22-alpine AS builder
WORKDIR /app

COPY package.json package-lock.json ./
COPY backend/package.json ./backend/package.json
COPY frontend/package.json ./frontend/package.json

RUN npm ci --workspace=backend --include-workspace-root

COPY backend ./backend
RUN npm --workspace=backend run build

FROM node:22-alpine AS runner
WORKDIR /app/backend
ENV NODE_ENV=production

COPY package.json package-lock.json /app/
COPY backend/package.json ./package.json
COPY frontend/package.json /app/frontend/package.json

RUN npm ci --omit=dev --workspace=backend --include-workspace-root --prefix /app

COPY --from=builder /app/backend/dist ./dist

RUN mkdir -p /app/backend/uploads

EXPOSE 4000

CMD ["sh", "-c", "node dist/database/run-startup-migrations.js && ( [ -z \"$SUPERADMIN_PASSWORD\" ] || node dist/database/seeds/seed.js ) && node dist/main"]
