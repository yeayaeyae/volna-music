#!/usr/bin/env bash
# Бэкап PostgreSQL: pg_dump (custom format) в $BACKUP_DIR с ротацией (по умолчанию 7 дней).
# Запуск вручную: ./infra/scripts/backup-db.sh
# Ежедневно через cron (crontab -e): 15 3 * * * /opt/volna/infra/scripts/backup-db.sh >> /var/log/volna-backup.log 2>&1
# Файлы MinIO этот скрипт НЕ копирует (только БД).
set -euo pipefail

# shellcheck source=infra/scripts/_common.sh
source "$(dirname "${BASH_SOURCE[0]}")/_common.sh"

BACKUP_DIR="${BACKUP_DIR:-$ROOT_DIR/backups}"
BACKUP_KEEP_DAYS="${BACKUP_KEEP_DAYS:-7}"
: "${POSTGRES_USER:?}" "${POSTGRES_DB:?}"

mkdir -p "$BACKUP_DIR"
umask 077
stamp="$(date +%Y%m%d-%H%M%S)"
target="$BACKUP_DIR/volna-$stamp.dump"
tmp="$target.partial"

# пишем во временный файл: оборванный дамп не должен выглядеть как годный бэкап
if ! dc exec -T postgres pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" --format=custom --no-owner > "$tmp"; then
  rm -f "$tmp"
  echo "[$(date -Is)] ОШИБКА: pg_dump не выполнен" >&2
  exit 1
fi
if [ ! -s "$tmp" ]; then
  rm -f "$tmp"
  echo "[$(date -Is)] ОШИБКА: дамп пустой" >&2
  exit 1
fi
mv "$tmp" "$target"
echo "[$(date -Is)] бэкап создан: $target ($(du -h "$target" | cut -f1))"

# ротация: удаляем дампы старше BACKUP_KEEP_DAYS суток
find "$BACKUP_DIR" -maxdepth 1 -name 'volna-*.dump' -type f -mtime "+$BACKUP_KEEP_DAYS" -print -delete
