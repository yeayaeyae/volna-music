# infra

Инфраструктура для локальной разработки Volna: PostgreSQL 17 и MinIO.
Нужен установленный Docker (Docker Desktop или Docker Engine + Compose v2).

## Запуск

```bash
cp .env.example .env   # один раз, по желанию: без .env работают значения по умолчанию
docker compose -f infra/docker-compose.dev.yml up -d
```

Контейнер `minio-init` создаст бакеты `audio-original`, `audio` (приватные) и `covers` (публичное чтение) и завершится — это нормально. Повторный запуск безопасен.

Статус и логи:

```bash
docker compose -f infra/docker-compose.dev.yml ps
docker compose -f infra/docker-compose.dev.yml logs -f minio-init
```

## Адреса

| Сервис        | Адрес                 | Доступ по умолчанию                                 |
| ------------- | --------------------- | --------------------------------------------------- |
| PostgreSQL    | `localhost:5432`      | БД/пользователь/пароль: `volna` / `volna` / `volna` |
| MinIO S3 API  | http://localhost:9000 | `volna` / `volna-secret`                            |
| Консоль MinIO | http://localhost:9001 | `volna` / `volna-secret`                            |

Приложения (`apps/api`, `apps/web`) запускаются отдельно: `npm run dev`.

## Остановка

```bash
docker compose -f infra/docker-compose.dev.yml down
```

Данные сохраняются в Docker volume'ах `volna-dev_postgres-data` и `volna-dev_minio-data` и переживают `down`.

## Сброс данных

Полностью удаляет БД и все файлы в MinIO (флаг `-v` удаляет volume'ы):

```bash
docker compose -f infra/docker-compose.dev.yml down -v
docker compose -f infra/docker-compose.dev.yml up -d
```

Пароли и логин Postgres применяются только при первом создании БД. После смены `POSTGRES_*` нужен сброс данных.

## Возможные проблемы

- Порты 5432 / 9000 / 9001 заняты — остановите локальный Postgres или поменяйте левую часть `ports` в compose-файле.
- Docker Desktop не запущен — команды `docker compose` падают с ошибкой подключения к daemon; запустите Docker Desktop и дождитесь статуса «Engine running».
