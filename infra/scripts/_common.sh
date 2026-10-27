#!/usr/bin/env bash
# Общие переменные для скриптов infra/scripts. Подключается через `source`.

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
ENV_FILE="$ROOT_DIR/.env"
COMPOSE_FILE="$ROOT_DIR/infra/docker-compose.prod.yml"

if [ ! -f "$ENV_FILE" ]; then
  echo "Нет файла $ENV_FILE. Создайте его: cp .env.example .env и заполните (см. infra/README.md)." >&2
  exit 1
fi

# Значения .env нужны и самим скриптам (DOMAIN, POSTGRES_*, BACKUP_*). Читаем построчно KEY=VALUE,
# а не через `source`: пароли со спецсимволами не должны исполняться как shell-код.
CR=$(printf '\r')
while IFS= read -r line || [ -n "$line" ]; do
  case "$line" in
    [A-Z_]*=*)
      key="${line%%=*}"
      val="${line#*=}"
      val="${val%"$CR"}"
      case "$val" in
        \"*\") val="${val:1:${#val}-2}" ;;
        \'*\') val="${val:1:${#val}-2}" ;;
      esac
      export "$key=$val"
      ;;
  esac
done < "$ENV_FILE"

# `dc ...` = docker compose с prod-файлом и секретами из корневого .env
dc() {
  docker compose --env-file "$ENV_FILE" -f "$COMPOSE_FILE" "$@"
}
