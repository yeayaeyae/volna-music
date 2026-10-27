#!/bin/sh
# Готовит конфиг и запускает nginx.
# Если боевого сертификата Let's Encrypt ещё нет, nginx стартует с временным самоподписанным
# (иначе он не поднимется, а без него certbot не пройдёт HTTP-проверку). Первый выпуск: infra/scripts/init-cert.sh.
set -eu

: "${DOMAIN:?DOMAIN не задан}"
case "$DOMAIN" in
  *[!a-zA-Z0-9.-]* | '') echo "Некорректный DOMAIN: $DOMAIN" >&2; exit 1 ;;
esac

LE_DIR="/etc/letsencrypt/live/$DOMAIN"
DUMMY_DIR="/etc/nginx/dummy"

if [ -s "$LE_DIR/fullchain.pem" ] && [ -s "$LE_DIR/privkey.pem" ]; then
  SSL_DIR="$LE_DIR"
  echo "TLS: сертификат Let's Encrypt для $DOMAIN"
else
  SSL_DIR="$DUMMY_DIR"
  echo "TLS: сертификата Let's Encrypt нет, используется временный самоподписанный"
  if [ ! -s "$DUMMY_DIR/fullchain.pem" ]; then
    openssl req -x509 -nodes -newkey rsa:2048 -days 30 -subj "/CN=$DOMAIN" \
      -keyout "$DUMMY_DIR/privkey.pem" -out "$DUMMY_DIR/fullchain.pem" 2>/dev/null
  fi
fi

mkdir -p /etc/nginx/conf.d
sed -e "s|__DOMAIN__|$DOMAIN|g" -e "s|__SSL_DIR__|$SSL_DIR|g" \
  /etc/nginx/site.conf.template > /etc/nginx/conf.d/site.conf

nginx -t

# подхватываем продлённые сертификаты: reload раз в 6 часов
(
  while :; do
    sleep 6h
    nginx -s reload || true
  done
) &

exec nginx -g 'daemon off;'
