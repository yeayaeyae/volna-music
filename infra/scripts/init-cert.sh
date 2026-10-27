#!/usr/bin/env bash
# Первый выпуск сертификата Let's Encrypt (webroot). Выполнять один раз после первого deploy.sh,
# когда DNS домена уже указывает на сервер, а порты 80/443 открыты.
# Тест без лимитов LE: STAGING=1 ./infra/scripts/init-cert.sh (сертификат будет недоверенным).
set -euo pipefail

# shellcheck source=infra/scripts/_common.sh
source "$(dirname "${BASH_SOURCE[0]}")/_common.sh"
cd "$ROOT_DIR"

: "${DOMAIN:?DOMAIN не задан в .env}"
: "${LETSENCRYPT_EMAIL:?LETSENCRYPT_EMAIL не задан в .env}"

echo "==> nginx должен быть запущен (HTTP-проверка идёт через него)"
dc up -d nginx

staging=()
[ "${STAGING:-0}" = "1" ] && staging=(--staging)

echo "==> запрос сертификата для $DOMAIN"
dc run --rm --entrypoint certbot certbot certonly --webroot -w /var/www/certbot \
  -d "$DOMAIN" --email "$LETSENCRYPT_EMAIL" --agree-tos --no-eff-email \
  --non-interactive "${staging[@]}"

echo "==> перезапуск nginx (entrypoint подхватит боевой сертификат)"
dc restart nginx
dc up -d certbot
echo "Готово: https://$DOMAIN"
