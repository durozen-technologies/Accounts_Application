# Multi-stage build for Next.js frontend (build context: repository root)
FROM node:22-alpine AS builder
WORKDIR /app

ARG NEXT_PUBLIC_API_URL=/api/v1
ARG NEXT_PUBLIC_SESSION_IDLE_TIMEOUT_SECONDS=1800
ARG INTERNAL_BACKEND_URL=http://accounts-backend:4000
ENV NEXT_PUBLIC_API_URL=$NEXT_PUBLIC_API_URL
ENV NEXT_PUBLIC_SESSION_IDLE_TIMEOUT_SECONDS=$NEXT_PUBLIC_SESSION_IDLE_TIMEOUT_SECONDS
ENV INTERNAL_BACKEND_URL=$INTERNAL_BACKEND_URL

COPY package.json package-lock.json ./
COPY backend/package.json ./backend/package.json
COPY frontend/package.json ./frontend/package.json

RUN npm ci --workspace=frontend --include-workspace-root

COPY frontend ./frontend
RUN npm --workspace=frontend run build

FROM node:22-alpine AS runner
WORKDIR /app/frontend
ENV NODE_ENV=production
ENV PORT=3000
ENV HOSTNAME=0.0.0.0

ARG NEXT_PUBLIC_API_URL=/api/v1
ARG NEXT_PUBLIC_SESSION_IDLE_TIMEOUT_SECONDS=1800
ARG INTERNAL_BACKEND_URL=http://accounts-backend:4000
ENV NEXT_PUBLIC_API_URL=$NEXT_PUBLIC_API_URL
ENV NEXT_PUBLIC_SESSION_IDLE_TIMEOUT_SECONDS=$NEXT_PUBLIC_SESSION_IDLE_TIMEOUT_SECONDS
ENV INTERNAL_BACKEND_URL=$INTERNAL_BACKEND_URL

COPY package.json package-lock.json /app/
COPY backend/package.json /app/backend/package.json
COPY frontend/package.json ./package.json

RUN npm ci --omit=dev --workspace=frontend --include-workspace-root --prefix /app

COPY --from=builder /app/frontend/.next ./.next
COPY --from=builder /app/frontend/public ./public
COPY --from=builder /app/frontend/next.config.ts ./next.config.ts
COPY --from=builder /app/node_modules/typescript /app/node_modules/typescript

EXPOSE 3000

CMD ["npm", "run", "start", "--", "-H", "0.0.0.0", "-p", "3000"]
