# syntax=docker/dockerfile:1
# Образ «всё в одном» для Render и подобных хостингов: один контейнер = API + собранный фронт
# (SERVE_WEB=1). Контекст сборки - КОРЕНЬ репозитория:
#   docker build -f infra/render/Dockerfile -t volna-render .
#   docker run --rm -p 10000:10000 --env-file .env volna-render
# Стадии: deps (все зависимости) -> build (web + api); prod-deps (только prod) -> runtime.
# В runtime нет исходников, dev-зависимостей, sequelize-cli и сида тестовых пользователей.

ARG NODE_VERSION=22

# ---------- манифесты workspaces: npm ci сверяет их с package-lock.json ----------
FROM node:${NODE_VERSION}-alpine AS base
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY e2e/package.json e2e/

# ---------- все зависимости api и web (вкл. dev: нужны для сборки) ----------
FROM base AS deps
RUN npm ci --workspace=@volna/api --workspace=@volna/web --no-audit --no-fund

# ---------- сборка: shared вшивается в web и api ----------
FROM deps AS build
COPY tsconfig.base.json ./
COPY packages/shared packages/shared
COPY apps/api apps/api
COPY apps/web apps/web
RUN npm run build -w @volna/web && npm run build -w @volna/api

# ---------- только prod-зависимости api ----------
FROM base AS prod-deps
RUN npm ci --workspace=@volna/api --omit=dev --no-audit --no-fund

# ---------- runtime ----------
FROM node:${NODE_VERSION}-alpine AS runtime
ENV NODE_ENV=production \
    SERVE_WEB=1 \
    TRUST_PROXY=1 \
    PORT=10000
WORKDIR /app
# корневой package.json с "workspaces" нужен config/env.ts для определения корня репозитория
COPY --from=prod-deps --chown=node:node /app/package.json ./
COPY --from=prod-deps --chown=node:node /app/node_modules ./node_modules
COPY --from=prod-deps --chown=node:node /app/apps/api/package.json apps/api/
COPY --from=build --chown=node:node /app/apps/api/dist apps/api/dist
COPY --from=build --chown=node:node /app/apps/api/migrations apps/api/migrations
# сиды: только безопасные для production (жанры, первый администратор); dev-users и demo-catalog не копируются
COPY --from=build --chown=node:node /app/apps/api/seeders/20261023000001-genres.cjs apps/api/seeders/
COPY --from=build --chown=node:node /app/apps/api/seeders/20261023000003-admin.cjs apps/api/seeders/
COPY --from=build --chown=node:node /app/apps/web/dist apps/web/dist
COPY --chown=node:node infra/render/start.sh /app/start.sh
RUN chmod +x /app/start.sh
# локальное хранилище (STORAGE_DRIVER=local) и каталог для него должны быть доступны на запись
RUN mkdir -p /app/apps/api/.media && chown node:node /app/apps/api/.media
USER node
EXPOSE 10000
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=5 \
  CMD wget -q -O /dev/null "http://127.0.0.1:${PORT}/api/health" || exit 1
CMD ["/app/start.sh"]
