# syntax=docker/dockerfile:1
# Образ API. Контекст сборки - КОРЕНЬ репозитория:
#   docker build -f apps/api/Dockerfile -t volna-api .
#   docker build -f apps/api/Dockerfile --target migrate -t volna-api-migrate .
# Стадии: base (манифесты) -> deps (все зависимости) -> build (tsup); prod-deps (только prod) -> runtime.
# Цель migrate - отдельный образ с sequelize-cli, миграциями и сидами (в runtime их нет).

ARG NODE_VERSION=22

# ---------- манифесты workspaces: npm ci сверяет их с package-lock.json ----------
FROM node:${NODE_VERSION}-alpine AS base
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY e2e/package.json e2e/

# ---------- все зависимости api (вкл. dev) ----------
FROM base AS deps
RUN --mount=type=cache,target=/root/.npm \
    npm ci --workspace=@volna/api --no-audit --no-fund

# ---------- сборка ----------
FROM deps AS build
COPY tsconfig.base.json ./
COPY packages/shared packages/shared
COPY apps/api apps/api
RUN npm run build -w @volna/api

# ---------- только prod-зависимости ----------
FROM base AS prod-deps
RUN --mount=type=cache,target=/root/.npm \
    npm ci --workspace=@volna/api --omit=dev --no-audit --no-fund

# ---------- миграции: sequelize-cli + миграции + сиды ----------
FROM deps AS migrate
ENV NODE_ENV=production
WORKDIR /app/apps/api
COPY apps/api/.sequelizerc ./
COPY apps/api/src/db/sequelize-cli.config.cjs src/db/
COPY apps/api/migrations migrations
COPY apps/api/seeders seeders
USER node
CMD ["npx", "sequelize-cli", "db:migrate"]

# ---------- runtime ----------
FROM node:${NODE_VERSION}-alpine AS runtime
ENV NODE_ENV=production \
    PORT=4000
WORKDIR /app
# корневой package.json с "workspaces" нужен config/env.ts для определения корня репозитория
COPY --from=prod-deps --chown=node:node /app/package.json ./
COPY --from=prod-deps --chown=node:node /app/node_modules ./node_modules
COPY --from=prod-deps --chown=node:node /app/apps/api/package.json apps/api/
COPY --from=build --chown=node:node /app/apps/api/dist apps/api/dist
WORKDIR /app/apps/api
USER node
EXPOSE 4000
HEALTHCHECK --interval=15s --timeout=5s --start-period=20s --retries=5 \
  CMD wget -q -O /dev/null "http://127.0.0.1:${PORT}/api/health" || exit 1
CMD ["node", "dist/server.js"]
