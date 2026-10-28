#!/bin/sh
# Старт контейнера «всё в одном» (Render и любой Docker-хостинг):
#   1. миграции БД (при ошибке контейнер завершается, деплой считается неудачным);
#   2. при SEED_ON_START=1 - жанры, администратор и демо-каталог В ФОНЕ: сайт отвечает сразу,
#      каталог наполняется в течение пары минут (на бесплатном Render диск не постоянный);
#   3. сервер (PORT выдаёт хостинг, по умолчанию 10000).
set -eu
cd /app/apps/api

node dist/bootstrap.js migrate

case "$(printf '%s' "${SEED_ON_START:-0}" | tr 'A-Z' 'a-z')" in
  1|true|yes|on)
    echo "SEED_ON_START: запускаю наполнение каталога в фоне"
    (node dist/bootstrap.js seed || echo "SEED_ON_START: наполнение не удалось, сайт продолжает работать") &
    ;;
esac

exec node dist/server.js
