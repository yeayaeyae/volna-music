# Volna 🎧

Музыкальный стриминговый сервис — аналог Яндекс Музыки, Spotify и SoundCloud.
Веб + PWA, каталог из Jamendo (CC) и загрузка треков артистами.

**Стек:** React + Vite + TypeScript · Node.js + Express · PostgreSQL + Sequelize · MinIO · Docker Compose · Nginx

## Документация

- [План и MoSCoW](docs/PLAN.md)
- [Архитектура](docs/ARCHITECTURE.md)
- [Модель данных](docs/DATA_MODEL.md)
- [API](docs/API.md)

## Быстрый старт

Чтобы просто посмотреть и потестировать проект, нужен только Node.js 22+ (ни Docker, ни Яндекс ID не требуются).

### Локально

```bash
npm ci
npm run local
```

Команда сама создаст `.env` (со случайными секретами), поднимет встроенный PostgreSQL, применит миграции, загрузит тестовых пользователей и демо-каталог, запустит API и сайт.
Откройте http://localhost:5173 и войдите тестовым аккаунтом, например `listener@volna.local`. Пароль — в выводе команды и в `.env` (`SEED_USER_PASSWORD`).
Остановка — Ctrl+C. Данные сохраняются между запусками; начать с нуля — `npm run local -- --reset`.

Проверка production-сборки: `npm run local:prod`.

### В GitHub Codespaces

1. Откройте https://codespaces.new/yeayaeyae/volna-music и нажмите «Create codespace» (либо на странице репозитория: Code → Codespaces → Create codespace on main).
2. Подождите, пока выполнится `npm ci` (1–3 минуты). Затем в терминале запустится `npm run local`; если этого не произошло — выполните команду вручную.
3. Когда в терминале появится баннер «Volna запущена», откройте вкладку «Ports» и нажмите на адрес порта 5173 (или дождитесь автоматического открытия браузера). Логины и пароль — в баннере.

Подробности, флаги и частые проблемы — в [docs/LOCAL_RUN.md](docs/LOCAL_RUN.md).

## Разработка с Docker (PostgreSQL и MinIO)

Для разработки «как на сервере» (MinIO вместо локальных файлов) нужен Docker Desktop — см. [infra/README.md](infra/README.md). Приложения запускаются через `npm run dev`.
