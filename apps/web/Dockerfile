# syntax=docker/dockerfile:1
# Образ nginx: статика фронта (Vite) + reverse proxy + HTTPS. Контекст сборки - КОРЕНЬ репозитория:
#   docker build -f apps/web/Dockerfile -t volna-nginx .
# Берётся Alpine-nginx, а не официальный образ nginx: у Alpine есть пакет с модулем brotli.

ARG NODE_VERSION=22
ARG ALPINE_VERSION=3.22

FROM node:${NODE_VERSION}-alpine AS build
RUN apk add --no-cache brotli
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY e2e/package.json e2e/
RUN --mount=type=cache,target=/root/.npm \
    npm ci --workspace=@volna/web --no-audit --no-fund
COPY tsconfig.base.json ./
COPY packages/shared packages/shared
COPY apps/web apps/web
RUN npm run build -w @volna/web
# предсжатие для gzip_static / brotli_static: nginx не тратит CPU на статику
RUN find apps/web/dist -type f \( -name '*.js' -o -name '*.css' -o -name '*.html' -o -name '*.svg' \
      -o -name '*.json' -o -name '*.webmanifest' \) \
      -exec sh -c 'gzip -9 -k -f "$1" && brotli -q 11 -k -f "$1"' _ {} \;

FROM alpine:${ALPINE_VERSION} AS runtime
RUN apk add --no-cache nginx nginx-mod-http-brotli openssl \
 && mkdir -p /run/nginx /var/www/certbot /etc/nginx/dummy
COPY infra/nginx/nginx.conf /etc/nginx/nginx.conf
COPY infra/nginx/site.conf.template /etc/nginx/site.conf.template
COPY infra/nginx/entrypoint.sh /entrypoint.sh
COPY --from=build /app/apps/web/dist /usr/share/volna/web
RUN chmod +x /entrypoint.sh
EXPOSE 80 443
HEALTHCHECK --interval=15s --timeout=3s --start-period=10s --retries=3 \
  CMD wget -q -O /dev/null http://127.0.0.1/healthz || exit 1
ENTRYPOINT ["/entrypoint.sh"]
