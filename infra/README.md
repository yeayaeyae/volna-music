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

---

# Production: деплой на VPS с нуля

Состав (`infra/docker-compose.prod.yml`): `postgres` 17, `minio` (+ одноразовый `minio-init` создаёт бакеты), `api`, `nginx` (статика фронта, reverse proxy, HTTPS), `certbot` (продление сертификата). Наружу открыты только порты 80 и 443; PostgreSQL, MinIO и API доступны лишь во внутренней сети Docker. Консоль MinIO слушает `127.0.0.1:9001` на сервере (доступ через `ssh -L 9001:localhost:9001 user@сервер`).

Маршрутизация Nginx: `/api/*` и `/media/*` -> API; `GET /audio/*` -> MinIO (presigned-ссылки на аудио, S3_PUBLIC_ENDPOINT = `https://<DOMAIN>`); всё остальное -> статика фронта с SPA-фолбэком на `index.html`.

## 1. Что подготовить

- VPS с Ubuntu 22.04/24.04, от 2 ГБ RAM, открытые входящие порты 22, 80, 443.
- Домен и A (и при необходимости AAAA) запись `volna.example.com` -> IP сервера. Сертификат не выпустится, пока DNS не обновился (`dig +short volna.example.com`).
- Для входа через Яндекс: приложение на https://oauth.yandex.ru с Callback URI `https://<DOMAIN>/auth/yandex/callback`.

## 2. Сервер: пользователь, файрвол, Docker

```bash
# под root: непривилегированный пользователь для деплоя
adduser deploy && usermod -aG sudo deploy

# файрвол
ufw allow OpenSSH && ufw allow 80/tcp && ufw allow 443/tcp && ufw enable

# Docker Engine + Compose v2 (официальный репозиторий)
apt-get update && apt-get install -y ca-certificates curl git
install -m 0755 -d /etc/apt/keyrings
curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu $(. /etc/os-release && echo $VERSION_CODENAME) stable" > /etc/apt/sources.list.d/docker.list
apt-get update && apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
usermod -aG docker deploy
```

Дальше работайте под `deploy` (перелогиньтесь, чтобы применилась группа `docker`). Ограничение логов контейнеров уже задано в compose-файле.

## 3. Код и секреты

```bash
sudo mkdir -p /opt/volna && sudo chown deploy: /opt/volna
git clone <url-репозитория> /opt/volna && cd /opt/volna
cp .env.example .env && chmod 600 .env
```

Заполните `.env` (описание каждой переменной - в `.env.example`, раздел PRODUCTION). Минимум:

| Переменная                                 | Значение                                  |
| ------------------------------------------ | ----------------------------------------- |
| `DOMAIN`, `LETSENCRYPT_EMAIL`              | домен без схемы; email для Let's Encrypt  |
| `POSTGRES_DB`, `POSTGRES_USER`             | например `volna`                          |
| `POSTGRES_PASSWORD`, `MINIO_ROOT_PASSWORD` | `openssl rand -hex 24`                    |
| `MINIO_ROOT_USER`                          | например `volna-minio`                    |
| `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`  | разные значения, `openssl rand -hex 32`   |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD`            | первый администратор (пароль 8+ символов) |
| `YANDEX_CLIENT_ID`, `YANDEX_CLIENT_SECRET` | из кабинета Яндекса (необязательно)       |
| `JAMENDO_CLIENT_ID`                        | для импорта каталога (необязательно)      |

`DATABASE_URL`, `S3_*`, `WEB_ORIGIN`, `YANDEX_REDIRECT_URI`, `TRUST_PROXY`, `NODE_ENV` в production задаёт compose-файл. Пароли пишите без спецсимволов: пароль БД подставляется в URL.

## 4. Первый запуск

```bash
./infra/scripts/deploy.sh      # сборка образов, миграции, up -d
```

Сразу после этого сайт отвечает по HTTPS с временным самоподписанным сертификатом (браузер предупредит). Выпустите настоящий:

```bash
STAGING=1 ./infra/scripts/init-cert.sh   # необязательно: пробный выпуск, чтобы не упереться в лимиты Let's Encrypt
# если пробный прошёл, удалите его и выпустите боевой:
docker compose --env-file .env -f infra/docker-compose.prod.yml run --rm --entrypoint certbot certbot delete --cert-name "$DOMAIN"
./infra/scripts/init-cert.sh
```

Скрипт запрашивает сертификат через webroot (HTTP-проверка на порту 80), перезапускает nginx и включает сервис `certbot`, который проверяет продление каждые 12 часов; nginx перечитывает сертификаты раз в 6 часов автоматически.

Начальные данные (жанры и администратор из `ADMIN_EMAIL`/`ADMIN_PASSWORD`). Сиды `dev-users` и `demo-catalog` в production не запускайте:

```bash
cd /opt/volna
dc="docker compose --env-file .env -f infra/docker-compose.prod.yml"
$dc run --rm migrate npx sequelize-cli db:seed --seed 20261023000001-genres.cjs
$dc run --rm migrate npx sequelize-cli db:seed --seed 20261023000003-admin.cjs
```

Проверка: `curl -fsS https://<DOMAIN>/api/health` должен вернуть `{"data":{"status":"ok",...}}`.

## 5. Обновление

```bash
cd /opt/volna && ./infra/scripts/deploy.sh
```

Скрипт делает `git pull --ff-only`, пересобирает образы, применяет миграции (`sequelize-cli db:migrate`), выполняет `up -d` и ждёт, пока `api` станет healthy. Перед обновлением со сменой схемы БД сделайте бэкап (раздел 6). Откат кода: `git checkout <тег/коммит> && SKIP_PULL=1 ./infra/scripts/deploy.sh` (миграции вниз вручную: `$dc run --rm migrate npx sequelize-cli db:migrate:undo`).

## 6. Бэкапы

`infra/scripts/backup-db.sh` делает `pg_dump -Fc` в `BACKUP_DIR` (по умолчанию `/opt/volna/backups`) и удаляет дампы старше `BACKUP_KEEP_DAYS` (по умолчанию 7) суток. Ежедневно через cron (`crontab -e` под `deploy`):

```cron
15 3 * * * /opt/volna/infra/scripts/backup-db.sh >> /var/log/volna-backup.log 2>&1
```

(`sudo touch /var/log/volna-backup.log && sudo chown deploy: /var/log/volna-backup.log`, либо пишите лог в домашний каталог.)

Восстановление (перезаписывает данные БД, на время останавливает api):

```bash
./infra/scripts/restore-db.sh backups/volna-20261027-031500.dump
```

Скрипт бэкапит только PostgreSQL. Файлы MinIO (загруженные треки, обложки) лежат в Docker volume `volna_minio-data`; копируйте их отдельно (снимок диска VPS у провайдера или `mc mirror`). Дампы на том же диске не защищают от потери сервера - периодически копируйте их наружу (`scp`/`rclone`).

## 7. Эксплуатация

```bash
dc="docker compose --env-file .env -f infra/docker-compose.prod.yml"
$dc ps                 # состояние и healthcheck
$dc logs -f api        # логи
$dc restart nginx      # перечитать конфиг/сертификат
```

## Возможные проблемы (production)

- `init-cert.sh` падает с ошибкой проверки: DNS ещё не указывает на сервер, закрыт порт 80 (ufw, фаервол провайдера) или nginx не запущен (`$dc logs nginx`).
- Лимиты Let's Encrypt (5 неудачных попыток в час): отлаживайте с `STAGING=1`.
- Все пользователи делят один лимит запросов - проверьте, что запросы идут через nginx (`TRUST_PROXY=1` задан compose-файлом).
- Nginx не стартует с ошибкой про `ngx_http_brotli_*`: модуль не установился в образе. Уберите две строки `load_module` и блок `brotli*` в `infra/nginx/nginx.conf` (останется gzip).
- Пароли Postgres/MinIO применяются при первом создании volume; смена в `.env` позже не изменит уже созданную БД.

---

# Облако без своего сервера (Render + Neon + Supabase)

Образ `infra/render/Dockerfile` и `render.yaml` в корне описывают альтернативу VPS: один контейнер (API + сайт, `SERVE_WEB=1`). Инструкция для владельца: [docs/DEPLOY.md](../docs/DEPLOY.md).
