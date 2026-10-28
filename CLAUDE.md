# Volna — музыкальный стриминговый сервис

Аналог Яндекс Музыки / Spotify / SoundCloud. Курсовой проект по «Основам проектной деятельности».
Рабочее название «Volna» (можно поменять).

## Ключевые решения (согласованы с владельцем)

- Стек: React + Vite + TypeScript (frontend), Node.js + Express + TypeScript (backend), PostgreSQL + Sequelize.
- Платформа: веб + PWA (адаптив, установка на телефон, фоновое воспроизведение, Media Session API).
- Контент: стартовый каталог из Jamendo API (CC-лицензии) + загрузка треков артистами.
- Вход: Яндекс ID (OAuth authorization code flow) + email/пароль. JWT access + refresh в httpOnly cookie.
- Хранилище аудио: MinIO (S3-совместимое), стриминг через presigned URL / HTTP Range.
- Деплой: свой VPS, Docker Compose, Nginx + HTTPS.
- Функции MVP: главная фича «Саундтрек твоей жизни» (музыкальная галактика, гео-память, тайники на карте — см. docs/FEATURE_SOUNDTRACK.md), плеер и плейлисты, каталог артистов и альбомов. Этап 2 (после недели 8): загрузка треков артистами и модерация, UI подписок, соцфункции; серверная «Моя волна» — в неделю 8, если будет запас.
- Геолокация — только по явному согласию пользователя: пока гео-память выключена, приложение не обращается к геолокации вообще.

## Структура репозитория

```
apps/web      — React + Vite (PWA)
apps/api      — Express API
packages/shared — общие типы и схемы (zod) для web и api
infra         — docker-compose, nginx, скрипты деплоя
docs          — ТЗ, план, архитектура, модель данных, API
```

## Соглашения

- Монорепо на npm workspaces. Node 22 LTS.
- Единый формат ответа API: `{ data, meta }` для успеха, `{ error: { code, message } }` для ошибок.
- Валидация входных данных — zod, схемы лежат в `packages/shared`.
- Миграции БД только через sequelize-cli, никаких `sync({ alter })` в production.
- Секреты — только в `.env` (в git попадает лишь `.env.example`).
- Коммиты: Conventional Commits (`feat:`, `fix:`, `docs:`, `chore:`), на русском или английском.
- Перед изменением API сначала обновить `docs/API.md`, затем код.

## Документы

- [docs/PLAN.md](docs/PLAN.md) — дорожная карта на 8 недель, MoSCoW, риски
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — архитектура и потоки данных
- [docs/DATA_MODEL.md](docs/DATA_MODEL.md) — ERD
- [docs/API.md](docs/API.md) — REST-контракт

## Агенты (`.claude/agents/`)

analyst, backend-dev, frontend-dev, db-architect, media-engineer, devops, qa-tester.
Тимлид (основная сессия) ставит задачи агентам и собирает результат.
