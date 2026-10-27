# Архитектура

```
Браузер / PWA (React + Vite)
        │  HTTPS
        ▼
     Nginx ──────────────► статика фронта
        │ /api                    │ /media (presigned, Range)
        ▼                         ▼
 Express API (Node.js) ───────► MinIO (аудио, обложки)
        │                         ▲
        ├──► PostgreSQL           │
        ├──► Worker (ffmpeg) ─────┘  транскодирование загрузок
        ├──► Yandex ID OAuth
        └──► Jamendo API (импорт каталога)
```

## Компоненты

- **apps/web** — SPA на React + Vite + TypeScript. Роутинг: react-router. Состояние плеера: zustand.
  Запросы: TanStack Query. Плеер на `HTMLAudioElement`, Media Session API. PWA: vite-plugin-pwa.
- **apps/api** — Express + TypeScript, Sequelize, zod-валидация, JWT (access 15 мин, refresh 30 дней в httpOnly cookie).
- **Worker** — отдельный процесс в том же пакете api: очередь задач на транскодирование (pg-boss поверх PostgreSQL, чтобы не тащить Redis).
- **MinIO** — бакеты `audio-original`, `audio`, `covers`. Клиент получает короткоживущий presigned URL на трек.
- **PostgreSQL** — единая БД, полнотекстовый поиск через `tsvector` + `pg_trgm`.

## Потоки

1. **Прослушивание:** клиент → `GET /api/tracks/:id/stream-url` (Bearer) → короткоживущий подписанный URL (30 мин) → `<audio src>` → `GET /api/tracks/:id/stream?token=…`: драйвер `s3` отвечает 302 на presigned URL MinIO (Range обрабатывает MinIO), драйвер `local` отдаёт файл сам (206/Range); внешний `audio_url` (Jamendo) — 302 на него. Прослушивание фиксирует `POST /api/tracks/:id/listen` (≥ 30 с → `play_count`). Обложки: `GET /media/covers/<key>`.

   Хранилище абстрагировано (`apps/api/src/media/storage.ts`): `STORAGE_DRIVER=local|s3` (local — папка `MEDIA_LOCAL_DIR`, по умолчанию в dev/test; s3 — MinIO, по умолчанию в production).

2. **Загрузка трека:** артист → `POST /api/uploads` (multipart) → файл в `audio-original` → задача worker → ffmpeg → `audio` → статус `pending_moderation` → модератор одобряет → `published`.
3. **Моя волна:** API подбирает треки по жанрам из лайков и истории, исключая недавно прослушанные и дизлайки; ответ — очередь из N треков, догружается по мере прослушивания.
4. **Импорт Jamendo:** админ-скрипт/эндпоинт тянет треки по жанрам, сохраняет метаданные и ссылку на аудио (или копирует в MinIO), хранит лицензию и атрибуцию.
