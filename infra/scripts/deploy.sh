#!/usr/bin/env bash
# Деплой/обновление на сервере: git pull -> сборка образов -> миграции -> up -d.
# Запуск (на VPS, из любого каталога): ./infra/scripts/deploy.sh
# Переменные: SKIP_PULL=1 - не делать git pull (деплой текущей рабочей копии).
set -euo pipefail

# shellcheck source=infra/scripts/_common.sh
source "$(dirname "${BASH_SOURCE[0]}")/_common.sh"
cd "$ROOT_DIR"

if [ "${SKIP_PULL:-0}" != "1" ]; then
  echo "==> git pull"
  git pull --ff-only
fi

echo "==> сборка образов (api, migrate, nginx)"
dc --profile tools build

echo "==> запуск postgres и minio"
dc up -d postgres minio minio-init

echo "==> миграции БД"
dc run --rm migrate

echo "==> up -d"
dc up -d --remove-orphans

echo "==> ожидание готовности api"
for _ in $(seq 1 30); do
  status="$(docker inspect --format '{{.State.Health.Status}}' "$(dc ps -q api)" 2>/dev/null || echo unknown)"
  [ "$status" = "healthy" ] && break
  sleep 2
done
if [ "${status:-unknown}" != "healthy" ]; then
  echo "api не стал healthy (статус: ${status:-unknown}). Логи: docker compose --env-file .env -f infra/docker-compose.prod.yml logs api" >&2
  exit 1
fi

echo "==> очистка старых образов"
docker image prune -f >/dev/null

dc ps
echo "Готово: https://${DOMAIN:-<DOMAIN не задан>}"
