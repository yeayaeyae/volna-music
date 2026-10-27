#!/usr/bin/env bash
# Восстановление БД из дампа backup-db.sh. ПЕРЕЗАПИСЫВАЕТ текущие данные БД.
# Запуск: ./infra/scripts/restore-db.sh backups/volna-20261027-031500.dump
# Без подтверждения (для автоматизации): FORCE=1
set -euo pipefail

# shellcheck source=infra/scripts/_common.sh
source "$(dirname "${BASH_SOURCE[0]}")/_common.sh"

file="${1:-}"
if [ -z "$file" ] || [ ! -f "$file" ]; then
  echo "Использование: $0 <файл.dump>" >&2
  echo "Доступные бэкапы:" >&2
  ls -1t "${BACKUP_DIR:-$ROOT_DIR/backups}"/volna-*.dump 2>/dev/null | head -10 >&2 || true
  exit 1
fi
: "${POSTGRES_USER:?}" "${POSTGRES_DB:?}"

if [ "${FORCE:-0}" != "1" ]; then
  read -r -p "База '$POSTGRES_DB' будет перезаписана данными из $file. Продолжить? [yes/N] " answer
  [ "$answer" = "yes" ] || { echo "Отменено."; exit 1; }
fi

echo "==> остановка api (закрыть соединения с БД)"
dc stop api

echo "==> восстановление"
# --clean --if-exists: пересоздаёт объекты поверх существующих
dc exec -T postgres pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" \
  --clean --if-exists --no-owner --exit-on-error < "$file"

echo "==> запуск api"
dc up -d api
echo "Готово."
