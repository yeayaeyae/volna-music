# REST API (черновик контракта)

Базовый путь `/api`. Ответ: `{ data, meta }`, ошибка: `{ error: { code, message, details? } }`. Подробный контракт Auth и Settings — ниже (раздел «Общие правила» и далее).
Списки — пагинация `?page=&limit=`, в `meta` — `{ page, limit, total }`.

| Группа     | Эндпоинты                                                                                                                                                                                | Назначение                           |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------ |
| Auth       | `POST /auth/register` · `POST /auth/login` · `POST /auth/refresh` · `POST /auth/logout` · `GET /auth/yandex/url` · `POST /auth/yandex/callback` · `GET /auth/me`                         | Вход по email и через Яндекс ID      |
| Search     | `GET /search?q=&type=track,album,artist` (playlist - с недели 5), `GET /home`                                                                                                            | Единый поиск                         |
| Tracks     | `GET /tracks` · `GET /tracks/:id` · `GET /tracks/:id/stream-url` · `GET /tracks/:id/stream` · `POST /tracks/:id/listen` · `GET /media/covers/:key`                                       | Каталог и стриминг                   |
| Albums     | `GET /albums` · `GET /albums/:id` · `POST/PATCH/DELETE /albums` (артист)                                                                                                                 | Альбомы                              |
| Artists    | `GET /artists` · `GET /artists/:slug` · `GET /artists/:slug/tracks` · `POST/DELETE /artists/:id/follow`                                                                                  | Страницы артистов, подписки          |
| Genres     | `GET /genres` · `GET /genres/:slug/tracks`                                                                                                                                               | Жанры                                |
| Library    | `PUT/DELETE /me/likes/{tracks,albums,artists,playlists}/:id` · `GET /me/likes/{tracks,albums,artists,playlists}` · `POST /me/likes/{…}/check` · `GET /me/collection` · `GET /me/history` | Лайки, коллекция, история            |
| Playlists  | `GET /me/playlists` · `POST /playlists` · `GET/PATCH/DELETE /playlists/:id` · `POST /playlists/:id/tracks` · `DELETE /playlists/:id/tracks/:entryId` · `PUT /playlists/:id/tracks/order` | Плейлисты                            |
| Wave       | `GET /wave?seed=genre:rock`                                                                                                                                                              | «Моя волна» — порция рекомендаций    |
| Social     | `GET/POST /tracks/:id/comments` · `DELETE /comments/:id` · `PUT/DELETE /tracks/:id/repost` · `GET /users/:username` · `GET /feed`                                                        | Комментарии, репосты, профили, лента |
| Uploads    | `POST /uploads` (multipart) · `GET /uploads/:id/status`                                                                                                                                  | Загрузка треков артистом             |
| Moderation | `GET /admin/moderation` · `POST /admin/tracks/:id/approve` · `POST /admin/tracks/:id/reject` · `GET /admin/reports`                                                                      | Модерация                            |
| Admin      | `POST /admin/import/jamendo` · `GET /admin/users` · `PATCH /admin/users/:id` · `GET /admin/stats`                                                                                        | Администрирование                    |
| Health     | `GET /health`                                                                                                                                                                            | Доступность API, БД и MinIO          |

---

## Общие правила

- Успех: `{ data, meta? }`. `meta` присутствует только у списков (`{ page, limit, total }`) и там, где указано явно.
- Ошибка: `{ error: { code, message, details? } }`. `message` — на русском, пригоден для показа пользователю; `code` — стабильный машинный код.
- Ошибка валидации (400 `VALIDATION_ERROR`) содержит `error.details: [{ field, message }]`, где `field` — путь к полю (`email`, `background.blur`, для корня тела — `body`).
- Поля JSON — camelCase. Все запросы с телом — `Content-Type: application/json`.
- Защищённые эндпоинты требуют `Authorization: Bearer <accessToken>`.
- Cookie отправляются браузером только на `/api/auth/*` (`Path=/api/auth`); клиент должен использовать `credentials: 'include'` (в dev запросы идут через Vite proxy, `SameSite=Lax` достаточно).

### Объекты

`PublicUser`:

```json
{
  "id": 1,
  "email": "anna@example.com",
  "username": "anna",
  "displayName": "Аня",
  "avatarUrl": null,
  "role": "listener",
  "hasPassword": true,
  "yandexLinked": false,
  "createdAt": "2026-10-23T10:00:00.000Z"
}
```

`email` и `avatarUrl` могут быть `null` (Яндекс не вернул email/аватар). `role` — `listener` · `artist` · `moderator` · `admin`. Поля `password_hash` и `yandex_id` не отдаются никогда; о них говорят только флаги `hasPassword` и `yandexLinked`.

`AuthResponse` = `{ accessToken: string, user: PublicUser }`.

### Токены и cookie

| Что         | Параметры                                                                                                                                                                             |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Access      | JWT HS256, TTL 15 мин (`exp - iat = 900`), claims `sub` (id пользователя), `role`, `iat`, `exp`. Клиент хранит только в памяти, шлёт `Authorization: Bearer`.                         |
| Refresh     | Случайные 32 байта (base64url), TTL 30 дней, в БД только SHA-256 хэш. Передаётся cookie `volna_rt`: `HttpOnly; SameSite=Lax; Path=/api/auth; Max-Age=2592000`, `Secure` в production. |
| OAuth state | Cookie `volna_oauth_state`: `HttpOnly; SameSite=Lax; Path=/api/auth; Max-Age=600`, `Secure` в production.                                                                             |
| Очистка     | `Set-Cookie: <имя>=; Max-Age=0; Path=/api/auth` (остальные атрибуты те же).                                                                                                           |
| Ротация     | Каждый `POST /auth/refresh` выдаёт новый refresh, старый получает `revoked_at` и ссылку `replaced_by_id`.                                                                             |
| Reuse       | Предъявлен отозванный refresh: отзываются все активные refresh пользователя, cookie очищается, ответ 401 `REFRESH_REUSED`.                                                            |
| Сессии      | Каждый вход/регистрация создаёт отдельную запись; несколько устройств допустимы. Сохраняются `user_agent` и `ip`.                                                                     |

### Коды ошибок auth и settings

| HTTP | code                    | Когда                                                                                           |
| ---- | ----------------------- | ----------------------------------------------------------------------------------------------- |
| 400  | `VALIDATION_ERROR`      | не прошла zod-схема (в т. ч. невалидный JSON, тело настроек > 4 КБ); есть `details`             |
| 400  | `INVALID_STATE`         | state OAuth отсутствует, не совпал с cookie, подделан, просрочен (> 10 мин) или уже использован |
| 400  | `YANDEX_AUTH_FAILED`    | Яндекс отклонил `code` (`invalid_grant`)                                                        |
| 401  | `INVALID_CREDENTIALS`   | неверный email или пароль (в т. ч. email не найден, у аккаунта нет пароля) — ответ идентичен    |
| 401  | `UNAUTHORIZED`          | нет, просрочен или подделан access; пользователь удалён                                         |
| 401  | `REFRESH_INVALID`       | нет cookie, токен неизвестен или истёк                                                          |
| 401  | `REFRESH_REUSED`        | повторное использование отозванного refresh                                                     |
| 403  | `ACCOUNT_BLOCKED`       | пользователь заблокирован администратором                                                       |
| 403  | `FORBIDDEN`             | роль не позволяет действие                                                                      |
| 409  | `EMAIL_TAKEN`           | email уже зарегистрирован                                                                       |
| 409  | `USERNAME_TAKEN`        | явно заданный username занят                                                                    |
| 409  | `ACCOUNT_CONFLICT`      | email из Яндекса принадлежит аккаунту, привязанному к другому Яндекс ID                         |
| 429  | `RATE_LIMITED`          | превышен лимит; заголовок `Retry-After` (секунды, 1…60)                                         |
| 502  | `YANDEX_UNAVAILABLE`    | таймаут (> 10 с), сетевая ошибка или 5xx от Яндекса                                             |
| 503  | `YANDEX_NOT_CONFIGURED` | на сервере не задан `YANDEX_CLIENT_ID`                                                          |

Любая другая непредвиденная ошибка — 500 `INTERNAL`.

### Лимиты частоты

Счётчик в памяти процесса, ключ — IP клиента (`X-Forwarded-For` учитывается только при `TRUST_PROXY` > 0). Считаются все запросы, успешные и нет; проверка выполняется до разбора тела и пароля. Окно фиксированное, 60 с.

| Эндпоинты                                                               | Лимит (по умолчанию) | Переменные окружения                             |
| ----------------------------------------------------------------------- | -------------------- | ------------------------------------------------ |
| `POST /auth/login`, `POST /auth/register`, `POST /auth/yandex/callback` | 10 / 60 с, общий     | `RATE_LIMIT_AUTH_MAX`, `RATE_LIMIT_WINDOW_MS`    |
| `POST /auth/refresh`                                                    | 30 / 60 с            | `RATE_LIMIT_REFRESH_MAX`, `RATE_LIMIT_WINDOW_MS` |

При превышении: `429`, заголовок `Retry-After: <секунды>`, тело `{ "error": { "code": "RATE_LIMITED", "message": "Слишком много попыток, повторите через минуту" } }`. На остальные эндпоинты лимит не распространяется.

---

## Auth

### POST /api/auth/register

Регистрация по email. Пользователь создаётся с ролью `listener` (поле `role` в теле игнорируется) и сразу авторизован.

Тело:

```json
{
  "email": "New.User@Example.com",
  "password": "abcdef12",
  "displayName": "Аня",
  "username": "dj_wave"
}
```

`username` необязателен.

| Поле          | Правила (применяются после нормализации)                                                                                                                                                                           |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `email`       | trim, нижний регистр, формат email, длина ≤ 254; уникален без учёта регистра                                                                                                                                       |
| `password`    | не trim-ится; 8–72 символа и не более 72 байт в UTF-8 (ограничение bcrypt); минимум одна буква (`\p{L}`) и одна цифра                                                                                              |
| `displayName` | trim, 1–50 символов, без управляющих символов                                                                                                                                                                      |
| `username`    | trim, нижний регистр, 3–30 символов, `^[a-z0-9_]+$`, уникален. Если не передан — генерируется из локальной части email (недопустимые символы → `_`, ≤ 25 символов, дополняется до 3, при коллизии суффикс `_NNNN`) |

Ответ `201`: `{ "data": { "accessToken": "…", "user": PublicUser } }` + `Set-Cookie: volna_rt=…`.

Ошибки: 400 `VALIDATION_ERROR`, 409 `EMAIL_TAKEN`, 409 `USERNAME_TAKEN`, 429 `RATE_LIMITED`.

Пример ошибки валидации (`400`):

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Проверьте введённые данные",
    "details": [{ "field": "password", "message": "Пароль должен содержать хотя бы одну цифру" }]
  }
}
```

### POST /api/auth/login

Тело: `{ "email": "anna@example.com", "password": "abcdef12" }`. Формат пароля при входе не проверяется (кроме непустоты), чтобы не раскрывать политику паролей.

Ответ `200`: `{ "data": { "accessToken": "…", "user": PublicUser } }` + `Set-Cookie: volna_rt=…`.

Ошибки: 400 `VALIDATION_ERROR` (нет полей, невалидный email), 401 `INVALID_CREDENTIALS` (неверный пароль, неизвестный email, аккаунт без пароля — тело ответа идентично, при неизвестном email выполняется фиктивная проверка хэша), 403 `ACCOUNT_BLOCKED` (только при верном пароле), 429 `RATE_LIMITED`.

### POST /api/auth/refresh

Без тела. Refresh берётся из cookie `volna_rt`.

Ответ `200`: `{ "data": { "accessToken": "…", "user": PublicUser } }` + новый `Set-Cookie: volna_rt=…`; предыдущий refresh отозван.

Ошибки (при каждой cookie очищается):

- 401 `REFRESH_INVALID` — cookie нет, токен неизвестен или истёк (остальные сессии не затрагиваются);
- 401 `REFRESH_REUSED` — предъявлен уже отозванный токен, отозваны все сессии пользователя;
- 403 `ACCOUNT_BLOCKED` — пользователь заблокирован, текущий refresh отозван;
- 429 `RATE_LIMITED`.

### POST /api/auth/logout

Без тела. Отзывает только текущий refresh (из cookie). Идемпотентен: без cookie, с неизвестным или истёкшим токеном — тоже `200`.

Ответ `200`: `{ "data": null }` + `Set-Cookie: volna_rt=; Max-Age=0; Path=/api/auth`.

### GET /api/auth/me

Требует Bearer access. Данные читаются из БД (смена роли видна сразу).

Ответ `200`: `{ "data": { "user": PublicUser } }`.

Ошибки: 401 `UNAUTHORIZED` (нет/неверная схема/подделан/просрочен токен, пользователь удалён), 403 `ACCOUNT_BLOCKED`.

### GET /api/auth/yandex/url

Начало входа через Яндекс ID (authorization code flow). Доступно гостям.

Ответ `200`: `{ "data": { "url": "https://oauth.yandex.ru/authorize?response_type=code&client_id=…&redirect_uri=…&scope=login%3Aemail+login%3Ainfo+login%3Aavatar&state=…" } }` + `Set-Cookie: volna_oauth_state=<state>`. Каждый вызов выдаёт новый `state` (подписанный, TTL 10 мин, одноразовый). `redirect_uri` — `YANDEX_REDIRECT_URI` (страница фронта `/auth/yandex/callback`).

Ошибки: 503 `YANDEX_NOT_CONFIGURED`, если `YANDEX_CLIENT_ID` пуст.

### POST /api/auth/yandex/callback

Фронт получает `code` и `state` из query своей страницы `/auth/yandex/callback` и передаёт их сюда.

Тело: `{ "code": "…", "state": "…" }`.

Порядок: проверка state (подпись, TTL, совпадение с cookie `volna_oauth_state`, одноразовость) → обмен `code` на токен (`POST https://oauth.yandex.ru/token`) → профиль (`GET https://login.yandex.ru/info?format=json`, `Authorization: OAuth <token>`) → сопоставление пользователя:

1. есть пользователь с таким `yandex_id` — вход под ним, данные профиля не перезаписываются;
2. иначе, если Яндекс вернул `default_email` и есть пользователь с таким email (без учёта регистра): если у него нет `yandex_id` — записывается `yandex_id`, **`password_hash` обнуляется, все его refresh отзываются** (подтверждения email нет, защита от захвата аккаунта), выдаётся новая сессия; если у него другой `yandex_id` — 409 `ACCOUNT_CONFLICT`;
3. иначе создаётся пользователь: `email = default_email` или `null`, без пароля, роль `listener`, `displayName` = `real_name` / `display_name` / `login` (≤ 50), `username` по правилу генерации от `login`, `avatarUrl = https://avatars.yandex.net/get-yapic/<default_avatar_id>/islands-200` (если аватар не пустой).

Ответ `200`: `{ "data": { "accessToken": "…", "user": PublicUser } }` + `Set-Cookie: volna_rt=…`; cookie `volna_oauth_state` очищается (в том числе при ошибках).

Ошибки: 400 `VALIDATION_ERROR` (нет `code` или `state`), 400 `INVALID_STATE`, 400 `YANDEX_AUTH_FAILED`, 403 `ACCOUNT_BLOCKED`, 409 `ACCOUNT_CONFLICT`, 429 `RATE_LIMITED`, 502 `YANDEX_UNAVAILABLE`, 503 `YANDEX_NOT_CONFIGURED`.

`YANDEX_AUTH_FAILED` также возвращается, если профиль Яндекса непригоден (нет `id` или он длиннее 64 символов). Слишком длинный аватар не ошибка: `avatarUrl` остаётся `null`.

---

## Settings (настройки оформления)

Объект `UiSettings` (схема `uiSettingsSchema` в `packages/shared`, лишние поля запрещены):

```json
{
  "version": 1,
  "theme": "dark",
  "accent": "#6d4aff",
  "background": { "type": "solid" },
  "fontSize": "m",
  "density": "normal"
}
```

| Поле         | Значения                                                                                                                                    |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `version`    | ровно `1`                                                                                                                                   |
| `theme`      | `dark` · `light` · `system`                                                                                                                 |
| `accent`     | цвет `#rrggbb` (hex, 6 цифр)                                                                                                                |
| `background` | `{ "type": "solid" }` · `{ "type": "gradient", "gradientId": "<строка 1–40 символов>" }` · `{ "type": "image", "blur": 0–30, "dim": 0–80 }` |
| `fontSize`   | `s` · `m` · `l`                                                                                                                             |
| `density`    | `normal` · `compact`                                                                                                                        |

Значение по умолчанию (`defaultUiSettings`): `dark`, `#6d4aff`, `solid`, `m`, `normal` (акцент `#6d4aff` даёт контраст с белым текстом ≥ 4.5:1, WCAG AA). Картинка фона хранится только на устройстве, на сервер уходят `type`, `blur`, `dim`.

Эта схема — актуальный контракт; она заменяет таблицу значений в USER_STORIES §9 (там `S/M/L`, `comfortable`, `preset`, `blur` до 20).

### GET /api/me/settings

Требует Bearer access. Данные берутся по `sub` токена.

Ответ `200`: `{ "data": { "settings": UiSettings }, "meta": { "isDefault": boolean } }`. Если на сервере настройки ещё не сохранялись (или сохранённое значение не проходит текущую схему), возвращается `defaultUiSettings` и `meta.isDefault = true`. По этому признаку клиент решает, отправлять ли гостевые локальные настройки (`PUT`) или применить серверные.

Ошибки: 401 `UNAUTHORIZED`, 403 `ACCOUNT_BLOCKED`.

### PUT /api/me/settings

Требует Bearer access. Тело — объект `UiSettings` целиком (полная замена, без частичных обновлений), размер тела ≤ 4 КБ.

Ответ `200`: `{ "data": { "settings": UiSettings }, "meta": { "isDefault": false } }` — сохранённые настройки.

Ошибки: 400 `VALIDATION_ERROR` (`theme: "blue"`, `accent: "red"`, `blur: 99`, лишнее поле, тело > 4 КБ; сохранённое значение не меняется), 401 `UNAUTHORIZED`, 403 `ACCOUNT_BLOCKED`.

---

## Catalog и Search (каталог, артисты, альбомы, жанры, поиск)

Все эндпоинты раздела публичные (токен не нужен), только `GET`. Типы DTO и zod-схемы query-параметров — `packages/shared/src/catalog.ts`.

### Правила видимости

- Трек виден, только если `status = 'published'` и у него есть хотя бы один главный артист (`role = main`), причём ни один главный артист не удалён мягко (`artists.deleted_at`). Остальные статусы (`processing`, `pending_moderation`, `rejected`) нигде не отдаются и в счётчиках не учитываются.
- Мягко удалённый артист: `GET /artists/:slug` → 404, из списков, поиска и витрины он скрыт; его альбомы и треки (где он главный) скрыты вместе с ним. Удалённый `feat`-артист просто не показывается в `artists` трека.
- Альбом виден (списки, поиск, `GET /albums/:id`), если его артист не удалён и в нём есть хотя бы один видимый трек; иначе `GET /albums/:id` → 404. `trackCount` и `tracks` считаются только по видимым трекам.
- В списках и поиске артист виден, если у него есть хотя бы один видимый трек (`trackCount ≥ 1`). Страница `GET /artists/:slug` открывается и для артиста без треков (пустые `topTracks` и `albums`).
- Жанр в `GET /genres` и на витрине виден, если в нём есть хотя бы один видимый трек (`trackCount ≥ 1`); `GET /genres/:slug/tracks` для существующего пустого жанра → 200 с пустым списком.
- Те же правила видимости трека действуют для воспроизведения: `GET /tracks/:id/stream-url`, `GET /tracks/:id/stream` и `POST /tracks/:id/listen` для невидимого трека (не `published`, нет живого главного артиста, главный артист удалён мягко) → 404 `NOT_FOUND`. Правило реализовано один раз (`trackVisible` в `services/catalog-sql.ts`) и общее для каталога и стриминга.
- Поле `album` в `TrackDto` отсутствует (а `coverUrl` равен `null`), если альбом трека невидим (`GET /albums/:id` для него даёт 404): ссылка не должна вести на несуществующую страницу.

### Пагинация, сортировка, кэш

- Списки: `?page=` (целое 1…100000, по умолчанию 1) и `?limit=` (целое 1…50, по умолчанию 20). Значения вне диапазона и нечисловые — 400 `VALIDATION_ERROR` (не обрезаются молча); допускается только запись десятичными цифрами (`^[0-9]+$`): `0x10`, `1e1`, `+5`, `5.`, пробелы и пустая строка — 400. `page` за пределом данных — 200 и пустой `data`.
- Ответ списка: `{ "data": [...], "meta": { "page": 1, "limit": 20, "total": 90 } }`; `total` — число всех подходящих записей (без учёта `page`/`limit`).
- Порядок всегда детерминирован: при равенстве ключа сортировки — по `id` (убывание для `new`/`popular`, возрастание для `title`/`name`).
- Неизвестные query-параметры игнорируются; повторяющийся параметр (`?limit=1&limit=2`) — 400.
- Успешные ответы (200) публичных GET отдаются с `Cache-Control: public, max-age=60`; ответы с ошибкой — без него.
- Path-параметр `:id` — целое 1…2147483647, иначе 400 `VALIDATION_ERROR`; неизвестный `:id` и `:slug` — 404 `NOT_FOUND`. Строковые параметры не могут содержать символ NUL (400).

### Объекты

`TrackDto`:

```json
{
  "id": 7,
  "title": "Летать",
  "durationSec": 215,
  "trackNumber": 3,
  "artists": [
    { "id": 2, "name": "Волна", "slug": "volna", "role": "main" },
    { "id": 5, "name": "Гость", "slug": "gost", "role": "feat" }
  ],
  "album": { "id": 4, "title": "Лето", "coverUrl": "/media/covers/jamendo/4.jpg" },
  "genres": [{ "slug": "rock", "name": "Рок" }],
  "coverUrl": "/media/covers/jamendo/4.jpg",
  "license": "CC BY-SA 3.0",
  "attribution": "Автор: Волна, Jamendo",
  "source": "jamendo",
  "playCount": 120,
  "streamUrl": "/api/tracks/7/stream"
}
```

- `artists` — главные (`main`) первыми, затем `feat`; не пуст. `genres` — по алфавиту, может быть пустым.
- `trackNumber`, `album`, `license`, `attribution` отсутствуют в JSON, если значения нет (трек вне альбома, свой трек без лицензии).
- `coverUrl` — обложка альбома трека (`/media/covers/<cover_key>`) или `null`. Файл по этому пути отдаёт media-часть сервера.
- `source` — `local` · `jamendo`. `durationSec` — секунды или `null`. `streamUrl` — относительный путь потока (см. раздел стриминга).

`AlbumDto`:

```json
{
  "id": 4,
  "title": "Лето",
  "coverUrl": "/media/covers/jamendo/4.jpg",
  "releaseDate": "2025-06-01",
  "type": "album",
  "trackCount": 9,
  "artist": { "id": 2, "name": "Волна", "slug": "volna" }
}
```

`type` — `album` · `single` · `ep`; `releaseDate` — `YYYY-MM-DD` или `null`; `coverUrl` — `string | null`. `AlbumDetailDto` = `AlbumDto` + `tracks: TrackDto[]` (только видимые, по `trackNumber` по возрастанию, треки без номера — в конце по `id`).

`ArtistDto`:

```json
{
  "id": 2,
  "name": "Волна",
  "slug": "volna",
  "bio": "Инди-группа из Казани",
  "avatarUrl": "https://example.com/a.jpg",
  "trackCount": 12
}
```

`bio` и `avatarUrl` — `string | null`; `trackCount` — число видимых треков артиста (любая роль). `ArtistDetailDto` = `ArtistDto` + `followersCount` (число подписчиков), `topTracks: TrackDto[]` (до 10 треков по `playCount` убыв., затем `id` убыв.), `albums: AlbumDto[]` (все видимые альбомы, `releaseDate` убыв., без даты — в конце, затем `id` убыв.).

`GenreDto`: `{ "id": 3, "slug": "rock", "name": "Рок", "trackCount": 12 }`.

`SearchResultDto`: `{ "tracks"?: TrackDto[], "albums"?: AlbumDto[], "artists"?: ArtistDto[] }` — только запрошенные группы (см. поиск).

### Коды ошибок каталога

| HTTP | code               | Когда                                                                                           |
| ---- | ------------------ | ----------------------------------------------------------------------------------------------- |
| 400  | `VALIDATION_ERROR` | `page`/`limit` вне диапазона, неизвестный `sort`/`type`, `q` пуст или длиннее 100, плохой `:id` |
| 404  | `NOT_FOUND`        | нет трека, альбома (или он без видимых треков), артиста, жанра с таким `:id`/`:slug`            |

### GET /api/tracks

Каталог опубликованных треков.

| Параметр        | Значение                                                                                                                                                                  |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `genre`         | slug жанра; неизвестный жанр — пустой список (200)                                                                                                                        |
| `artist`        | slug артиста (трек, где он участвует в любой роли); неизвестный/удалённый — пустой список                                                                                 |
| `album`         | id альбома                                                                                                                                                                |
| `sort`          | `new` (по умолчанию: дата публикации `published_at`, при `null` — `created_at`, убыв.) · `popular` (`play_count` убыв.) · `title` (по названию без учёта регистра, возр.) |
| `page`, `limit` | см. пагинацию                                                                                                                                                             |

Фильтры комбинируются через И. Ответ `200`: `{ data: TrackDto[], meta: { page, limit, total } }`.

### GET /api/tracks/:id

Ответ `200`: `{ "data": TrackDto }`. Ошибки: 400 (плохой id), 404 (нет трека или он не виден). Поток аудио `GET /api/tracks/:id/stream` описан отдельно (media).

### GET /api/albums

Видимые альбомы. Параметры: `artist` (slug артиста), `sort` — `new` (по умолчанию: `created_at` убыв.) · `release` (`release_date` убыв., без даты — в конце) · `title`; `page`, `limit`. Ответ `200`: `{ data: AlbumDto[], meta: { page, limit, total } }`.

### GET /api/albums/:id

Ответ `200`: `{ "data": AlbumDetailDto }` (метаданные, артист, обложка, `releaseDate`, `type`, треки по номерам). Лицензия и атрибуция (импорт Jamendo) — в полях `license`/`attribution` треков. Ошибки: 400, 404.

### GET /api/artists

Видимые артисты. `sort`: `popular` (по умолчанию: сумма `play_count` видимых треков артиста убыв., затем `id`) · `name` (по имени без учёта регистра, возр.); `page`, `limit`. Ответ `200`: `{ data: ArtistDto[], meta: { page, limit, total } }`.

### GET /api/artists/:slug

Ответ `200`: `{ "data": ArtistDetailDto }`. Ошибки: 404 (нет либо мягко удалён). Все треки артиста с пагинацией — `GET /api/tracks?artist=<slug>`.

### GET /api/genres

Жанры с видимыми треками, по названию (без учёта регистра). Без пагинации. Ответ `200`: `{ data: GenreDto[], meta: { total } }`.

### GET /api/genres/:slug/tracks

Треки жанра; параметры `sort`, `page`, `limit` как у `GET /tracks`. Ответ `200`: `{ data: TrackDto[], meta: { page, limit, total } }`. Ошибки: 404, если жанра нет.

### GET /api/search

`?q=<текст>&type=track,album,artist&limit=<1…50, по умолчанию 10>`.

- `q` — обрезается по краям (trim), 1…100 символов. Пустой/из пробелов, отсутствует, длиннее 100 или с NUL — 400 `VALIDATION_ERROR` (поле `q`).
- `type` — список через запятую из `track`, `album`, `artist` (регистр значимый, дубли игнорируются). Без `type` — все три группы. Неизвестное значение (в т. ч. `playlist` — поиск по плейлистам появится вместе с плейлистами, неделя 5) — 400 `VALIDATION_ERROR` (поле `type`).
- `limit` — максимум элементов в **каждой** группе (пагинации в поиске нет).

Ответ `200`: `{ "data": SearchResultDto, "meta": { "q": "<нормализованный q>", "limit": 10 } }`. В `data` присутствуют только запрошенные группы; группа без результатов — пустой массив (200, не ошибка). Подсветки совпадений нет.

Что ищется: треки — по `title`; альбомы — по `title`; артисты — по `name`. Совпадение по имени артиста не добавляет его треки в группу `tracks` (они в `artists` и `GET /tracks?artist=`). Видимость — по правилам выше.

Как ищется (для каждого типа):

1. Полнотекстовый поиск: `websearch_to_tsquery('russian', q)` против `tracks.search_vector` (для альбомов и артистов — `to_tsvector('russian', …)` на лету). Даёт морфологию: «песни» находит «Песня». Операторы web-синтаксиса (`-слово`, `or`, кавычки) безопасно разбираются, но не входят в контракт: триграммная ветка (п. 2) ищет по тексту запроса целиком, поэтому исключение слов не гарантируется.
2. Триграммное сходство `pg_trgm`: `word_similarity(q, название) ≥ 0.3` (для `q` короче 3 символов порог 0.5). Находит префиксы («лета» → «Летать»), опечатки в 1–2 символа и любой регистр. Для запроса на кириллице дополнительно проверяется его транслитерация в латиницу («нирвана» → `nirvana` находит «Nirvana»).
3. Ранжирование: `score = max(fts: 1 + ts_rank, trigram: word_similarity) + бонус` (точное совпадение названия без учёта регистра +2, начало названия +0.5); при равенстве — `play_count` убыв. (треки), затем `id`.

Не поддерживается: обратная транслитерация (латиница → кириллица: «nirvana» не найдёт «Нирвана»), поиск по тексту песен, исправление раскладки клавиатуры.

### GET /api/home

Витрина главной (до 12 элементов в каждом блоке; пустой каталог — пустые массивы):

```json
{
  "data": {
    "newTracks": [],
    "newAlbums": [],
    "popularTracks": [],
    "genres": [],
    "popularArtists": []
  }
}
```

Элементы: `newTracks` — `TrackDto[]` как `sort=new`; `newAlbums` — `AlbumDto[]` как `GET /albums?sort=new`; `popularTracks` — `TrackDto[]` как `sort=popular`; `genres` — `GenreDto[]` с наибольшим `trackCount` (затем по названию); `popularArtists` — `ArtistDto[]` как `GET /artists?sort=popular`. `meta` нет.

---

## Media: стриминг, обложки, прослушивания

Хранилище абстрагировано драйвером (`STORAGE_DRIVER=local|s3`): `local` — папка `MEDIA_LOCAL_DIR` (разработка и тесты, Docker не нужен), `s3` — MinIO (production). Контракт для клиента одинаков: аудио всегда запрашивается через `GET /api/tracks/:id/stream`.

Элемент `<audio>` не умеет слать заголовок `Authorization`, поэтому доступ выдаётся короткоживущей ссылкой: клиент вызывает `stream-url` (с Bearer), получает `url` и ставит его в `audio.src`.

### GET /api/tracks/:id/stream-url

Требует Bearer access. Трек должен быть виден по правилам каталога (раздел «Правила видимости»): `published`, главный артист существует и не удалён.

Ответ `200`: `{ "data": { "url": "/api/tracks/42/stream?token=<jwt>", "expiresAt": "2026-10-27T12:30:00.000Z" } }`.

`token` — JWT HS256 (секрет `JWT_ACCESS_SECRET`, `aud = "stream"`, claims `sub` = id пользователя, `tid` = id трека), TTL 30 минут (1800 с). Он не годится как access-токен и наоборот, привязан к одному треку. `url` относительный (тот же origin, что и API). Токен в query не пишется в логи (сервер вырезает `token` из URL запроса перед логированием, в том числе когда имя параметра записано в процент-кодировке, например `%74oken`).

Ошибки: 401 `UNAUTHORIZED`, 403 `ACCOUNT_BLOCKED`, 404 `NOT_FOUND` (нет трека, статус не `published`, некорректный id).

### GET /api/tracks/:id/stream

Аутентификация: `?token=` из `stream-url` либо `Authorization: Bearer <access>` (для fetch-клиентов и curl). Трек должен быть виден по правилам каталога (как у `stream-url`); пользователь не заблокирован.

Что отдаётся (зависит от того, где лежит аудио):

| Источник аудио                                                        | Ответ                                                                                                                                                                                                                                         |
| --------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `audio_key`, драйвер `local`                                          | API отдаёт файл сам: `200` или `206` (Range); заголовки `Content-Type`, `Content-Length`, `Accept-Ranges: bytes`, `ETag`, `Last-Modified`, `Cache-Control: private, max-age=600`                                                              |
| `audio_key`, драйвер `s3`                                             | `302 Found`, `Location` — presigned URL MinIO (TTL `S3_PRESIGN_TTL_SEC`, по умолчанию 1800, не более 3600), `Cache-Control: no-store`. Range и условные запросы обрабатывает MinIO                                                            |
| нет `audio_key`, есть `audio_url` (импорт Jamendo без `--copy-audio`) | `302 Found` на внешний URL, `Cache-Control: no-store`. Не-ASCII символы адреса кодируются в `Location` (WHATWG URL, например кириллица -> `%D0%BC…`); адрес, который не разбирается как http(s) URL или содержит управляющие символы -> `404` |

Почему для S3 редирект, а не прокси: трафик аудио идёт мимо Node.js (экономия CPU и памяти VPS), MinIO сам поддерживает Range. Цена: MinIO должен быть доступен браузеру по `S3_PUBLIC_ENDPOINT` (через Nginx), а истёкший presigned URL нужно перезапрашивать через `stream-url`.

Поведение Range (драйвер `local`):

- `Range: bytes=0-1023` → `206`, `Content-Range: bytes 0-1023/<size>`; `bytes=500-` (до конца), `bytes=-500` (последние 500 байт); конец диапазона за пределами файла (в том числе больше 2^53, например `bytes=0-18446744073709551615`) обрезается до `size - 1`, ответ `206`.
- Начало за пределами файла (`start >= size`), `start > end`, `bytes=-0`, нечисловой диапазон → `416` `RANGE_NOT_SATISFIABLE` с заголовком `Content-Range: bytes */<size>`.
- Несколько диапазонов (`bytes=0-1,5-6`) и единицы, отличные от `bytes`, игнорируются: `200` с полным файлом (допускается RFC 9110).
- `If-Range`: если значение не совпадает с текущим `ETag`/`Last-Modified`, Range игнорируется (`200`).
- `If-None-Match` / `If-Modified-Since` → `304`.
- `HEAD` отвечает теми же заголовками без тела.

Ошибки: 401 `UNAUTHORIZED` (нет токена, подделан, просрочен, выдан для другого трека, пользователь удалён), 403 `ACCOUNT_BLOCKED`, 404 `NOT_FOUND` (нет трека, трек невиден по правилам каталога, файл отсутствует в хранилище, внешний адрес непригоден), 416 `RANGE_NOT_SATISFIABLE`. При 401 клиент запрашивает новый `stream-url` и продолжает с той же позиции.

### POST /api/tracks/:id/listen

Требует Bearer access. Фиксирует прослушивание (история `listens`, счётчик `play_count`).

Тело: `{ "secondsPlayed": 42, "source": "album" }`. `secondsPlayed` — целое 0…86400; `source` — `wave` · `playlist` · `album` · `artist` · `genre` · `search` · `home` · `collection` · `history` (контекст запуска: откуда начато воспроизведение; значение вне списка — 400 `VALIDATION_ERROR`, поле `source`).

Правила:

- Трек должен быть виден по правилам каталога (иначе 404 `NOT_FOUND`).
- Запись в `listens` создаётся всегда (в том числе при `secondsPlayed < 30`: она нужна для «Моей волны»), кроме защиты от накрутки: если у пары (пользователь, трек) уже есть запись моложе 30 секунд, новая не создаётся.
- Если длительность трека известна (`duration_sec > 0`), в запись `listens.seconds_played` пишется `min(secondsPlayed, durationSec)`: прослушивание не может быть длиннее трека.
- `tracks.play_count` увеличивается на 1 (`UPDATE … SET play_count = play_count + 1`, атомарно) только если прослушивание засчитано, и только вместе с созданием записи. Засчитывается: `secondsPlayed >= 30` для обычных треков; для короткого трека (`durationSec < 30`) — когда он прослушан почти целиком, `min(secondsPlayed, durationSec) >= max(1, durationSec - 1)`. Правдоподобие: если заявлено больше `durationSec + 5` секунд (так не бывает при реальном воспроизведении, это накрутка), запись создаётся, но `counted: false`. Для треков без известной длительности действует только порог 30 с.
- Проверка «последняя запись моложе 30 с», вставка и инкремент выполняются в одной транзакции под advisory-lock пары (user, track): параллельные запросы не удваивают счётчик.

Ответ `200`: `{ "data": { "recorded": true, "counted": true } }` — `recorded`: запись создана; `counted`: `play_count` увеличен. При срабатывании защиты: `recorded: false, counted: false` (это не ошибка, статус тоже 200).

Ошибки: 400 `VALIDATION_ERROR` (`secondsPlayed` < 0 или не целое, неизвестный `source`), 401 `UNAUTHORIZED`, 403 `ACCOUNT_BLOCKED`, 404 `NOT_FOUND`.

### GET /media/covers/:key

Публичный (без авторизации) доступ к обложкам из бакета `covers`. `:key` — ключ объекта, может содержать `/` (например `/media/covers/demo/aurora.svg`). Готовую ссылку клиент берёт из поля `coverUrl` DTO каталога.

- `200` с `Content-Type` объекта (`image/jpeg`, `image/png`, `image/svg+xml`), `Cache-Control: public, max-age=86400`, `ETag`, `Last-Modified`; `304` на условные запросы. Для SVG добавляются `Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; sandbox` и `X-Content-Type-Options: nosniff`.
- `404 NOT_FOUND` — нет объекта; ключи с `..`, абсолютные пути и прочие небезопасные ключи тоже дают 404 (хранилище их не принимает).
- Работает одинаково для обоих драйверов (обложки малы, поэтому проксируются, а не редиректятся).

### Импорт каталога Jamendo (CLI)

`npm run import:jamendo -w @volna/api -- --genre rock --limit 50 [--copy-audio]`. Эндпоинт `POST /admin/import/jamendo` (US-12) будет вызывать тот же сервис; в этой итерации реализован только CLI.

| Параметр       | Значение                                                                                                                          |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `--genre`      | жанр Jamendo (тег), можно несколько: `--genre rock --genre pop` или `--genre rock,pop`. Обязателен                                |
| `--limit`      | сколько подходящих треков принять на жанр (по умолчанию 50)                                                                       |
| `--order`      | сортировка Jamendo (`popularity_total` по умолчанию)                                                                              |
| `--copy-audio` | скачать mp3 в бакет `audio` (`audio_key`). Только для треков с `audiodownload_allowed`; остальные остаются на внешнем `audio_url` |
| `--dry-run`    | ничего не писать, только показать отчёт                                                                                           |

Отчёт: `{ imported, updated, skipped, skippedReasons, audioCopied, coversCopied, failed, requests }`. Идемпотентность — по `(source='jamendo', external_id)` у артистов, альбомов и треков. Берутся только треки с CC-лицензией (`license_ccurl` — валидный http(s) URL с хостом `creativecommons.org` или `www.creativecommons.org` и путём `/licenses/*` или `/publicdomain/zero/*`; вхождение строки в чужой адрес не считается) и непустой аудиоссылкой. Повторный импорт не меняет `deleted_at` у артистов, альбомов и треков: мягко удалённое остаётся удалённым. Невалидная дата выпуска (`0000-00-00`, `2020-02-30`) превращается в `null`, трек импортируется, в лог пишется предупреждение. В `tracks.license` пишется короткий код (`CC BY-NC-ND 3.0`), в `tracks.attribution` — «Артист — Трек, Jamendo, CC … (ссылка на лицензию). Источник: ссылка на трек». Лимиты: пауза между запросами `JAMENDO_MIN_INTERVAL_MS` (по умолчанию 600 мс), повторы с экспоненциальной паузой на 429/5xx/сетевые ошибки (до 4 раз, `Retry-After` учитывается). `client_id` не попадает в логи и сообщения об ошибках.

Новая колонка `tracks.audio_url` (внешний URL аудио) и ослабленный CHECK: `published` требует `audio_key` или `audio_url` (миграция `20261027000001-track-audio-url.cjs`).

### Демо-каталог

`npm run seed:demo -w @volna/api` (также `db:seed`) создаёт без ключей и сети ~12 вымышленных артистов, ~16 альбомов и ~60 треков (`source = local`, `external_id = demo-…`, лицензия «CC0 (demo)»), синтезирует аудио (MP3 128 kbps) и SVG-обложки и кладёт их в хранилище. Идемпотентен; в production отказывается запускаться. `npm run seed:demo -w @volna/api -- --remove` удаляет демо-данные и файлы.

### Переменные окружения (media)

| Переменная                | По умолчанию                          | Назначение                                          |
| ------------------------- | ------------------------------------- | --------------------------------------------------- |
| `STORAGE_DRIVER`          | `local` (dev/test), `s3` (production) | драйвер хранилища                                   |
| `MEDIA_LOCAL_DIR`         | `apps/api/.media`                     | корень файлов драйвера `local`                      |
| `S3_PUBLIC_ENDPOINT`      | значение `S3_ENDPOINT`                | адрес MinIO, доступный браузеру (для presigned URL) |
| `S3_PRESIGN_TTL_SEC`      | `1800`                                | TTL presigned URL, максимум 3600                    |
| `JAMENDO_CLIENT_ID`       | пусто                                 | ключ Jamendo API                                    |
| `JAMENDO_MIN_INTERVAL_MS` | `600`                                 | минимальная пауза между запросами к Jamendo         |

---

## Library: лайки, коллекция, плейлисты, история

Схемы и DTO — `packages/shared/src/library.ts`. Все ответы раздела отдаются с `Cache-Control: private, no-store`.

### Общие правила library

- Все `/api/me/*` и запись в плейлисты требуют `Authorization: Bearer`. 401 `UNAUTHORIZED`, 403 `ACCOUNT_BLOCKED` — как в Auth. Исключение: `GET /api/playlists/:id` — токен необязателен (см. ниже); если заголовок `Authorization` передан, он обязан быть валидным (иначе 401).
- Невидимые по правилам каталога сущности (трек не `published`, главный артист удалён и т. д.; альбом без видимых треков; мягко удалённый артист; чужой приватный плейлист) **не попадают в ответы** (списки, счётчики, `check`, коллекция, история, плейлисты), а на запись (`PUT` лайка, добавление в плейлист) дают 404 `NOT_FOUND`. Правила — те же `trackVisible` / `albumVisible` / `findPlayableTrack`, что у каталога и стриминга. Строки в БД при этом остаются: если трек снова становится видимым, лайк и место в плейлисте возвращаются.
- Пагинация списков: `?page=&limit=` как в каталоге (`limit` 1…50, по умолчанию 20; `meta: { page, limit, total }`; `total` считается по видимым записям).
- Path-параметры `:id` / `:entryId` — целое 1…2147483647, иначе 400 `VALIDATION_ERROR`.

### Лайки, подписки, сохранённое

Один набор эндпоинтов для четырёх видов сущностей `{kind}`:

| `{kind}`    | Что                                  | Таблица               | Видимость цели                                                             |
| ----------- | ------------------------------------ | --------------------- | -------------------------------------------------------------------------- |
| `tracks`    | лайк трека                           | `likes` (`value = 1`) | трек виден (`trackVisible`)                                                |
| `albums`    | сохранённый альбом                   | `saved_albums`        | альбом виден (`albumVisible`)                                              |
| `artists`   | подписка на артиста                  | `follows`             | артист не удалён мягко (страница открывается и без треков)                 |
| `playlists` | сохранённый чужой публичный плейлист | `saved_playlists`     | плейлист публичный (свой сохранить нельзя: 409 `CANNOT_SAVE_OWN_PLAYLIST`) |

**`PUT /api/me/likes/{kind}/:id`** — поставить лайк / подписаться / сохранить. Идемпотентен: повторный вызов — тоже `204`, `created_at` не меняется. Ответ `204` без тела. Для треков, если там дизлайк (`value = -1`, для «Моей волны»), он заменяется лайком. Ошибки: 400, 401, 403 `ACCOUNT_BLOCKED`, 404 (цель не найдена или невидима).

**`DELETE /api/me/likes/{kind}/:id`** — снять. Идемпотентен: `204`, даже если лайка не было, цель не существует или стала невидимой (снять можно всегда). Для треков удаляется только лайк (`value = 1`), дизлайк не затрагивается.

**`GET /api/me/likes/{kind}`** — список, новые сверху (`created_at` убыв., затем `id` убыв.). `data` — `TrackDto[]` / `AlbumDto[]` / `ArtistDto[]` / `PlaylistDto[]`. `meta` — `{ page, limit, total }`. Артисты в списке — без требования «есть треки» (`trackCount` может быть 0).

**`POST /api/me/likes/{kind}/check`** — пометка сердечек в списках. Тело: `{ "ids": [1, 2, 3] }` — 1…100 целых 1…2147483647 (дубли допустимы и схлопываются). Ответ `200`: `{ "data": { "1": true, "2": false, "3": false } }` — ключ на каждый переданный id; `true` только для видимого и лайкнутого. Неизвестный и невидимый id — `false`, не ошибка. Ошибки: 400 (пустой или более 100 id, не целые).

### GET /api/me/collection

Сводка для страницы «Моя коллекция». Ответ `200`:

```json
{
  "data": {
    "tracks": { "total": 42, "items": [] },
    "albums": { "total": 3, "items": [] },
    "artists": { "total": 5, "items": [] },
    "playlists": { "total": 2, "items": [] },
    "savedPlaylists": { "total": 1, "items": [] }
  }
}
```

`items` — первые 6 элементов в порядке соответствующего списка (`TrackDto[]`, `AlbumDto[]`, `ArtistDto[]`, `PlaylistDto[]` — свои плейлисты, новые сверху, и сохранённые чужие). `total` — число видимых элементов. `meta` нет.

### Плейлисты

`PlaylistDto`:

```json
{
  "id": 12,
  "title": "Для бега",
  "description": "Быстрые треки",
  "isPublic": true,
  "coverUrl": null,
  "trackCount": 18,
  "owner": { "id": 1, "username": "anna", "displayName": "Аня", "avatarUrl": null },
  "createdAt": "2026-10-27T10:00:00.000Z",
  "updatedAt": "2026-10-27T10:05:00.000Z"
}
```

`description` — `string | null`. `coverUrl` — обложка, заданная плейлисту (`/media/covers/<cover_key>`), иначе `null` (загрузка обложки плейлиста пока не реализована). `trackCount` — число **видимых** треков. `PlaylistDetailDto` = `PlaylistDto` + `tracks: PlaylistEntryDto[]`; `PlaylistEntryDto` = `{ "id": 301, "addedAt": "…", "track": TrackDto }`. `id` записи (`entryId`) — идентификатор вхождения трека в плейлист, по нему удаляют и переставляют; порядок массива `tracks` = порядок воспроизведения (позиции наружу не отдаются).

Поля ввода (схемы в `packages/shared`):

| Поле          | Правила                                                                                                                                           |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `title`       | trim, 1…100 символов, без управляющих символов, хотя бы один видимый символ (те же правила, что у `displayName`)                                  |
| `description` | необязательно; trim, до 500 символов; перевод строки допустим, остальные управляющие символы и NUL — нет; пустая строка и `null` = «без описания» |
| `isPublic`    | boolean; при создании по умолчанию `false`                                                                                                        |

Лимиты: у пользователя до **200** плейлистов (создание сверх лимита — 409 `PLAYLIST_LIMIT`), в плейлисте до **1000** записей (409 `PLAYLIST_TRACK_LIMIT`; лимит считается по всем записям, включая скрытые).

**`GET /api/me/playlists`** — свои плейлисты, новые сверху (`created_at` убыв., `id` убыв.). `{ data: PlaylistDto[], meta: { page, limit, total } }`.

**`POST /api/playlists`** — тело `{ "title": "Для бега", "description": "…", "isPublic": false }`. Ответ `201`: `{ data: PlaylistDto }`. Ошибки: 400, 401, 409 `PLAYLIST_LIMIT`.

**`GET /api/playlists/:id`** — плейлист и его видимые треки (все, без пагинации; ≤ 1000). Доступен владельцу и любому (в том числе гостю без токена) для публичного плейлиста. Чужой приватный и несуществующий — одинаково 404 `NOT_FOUND` (существование не раскрывается). Ответ `200`: `{ data: PlaylistDetailDto }`.

**`PATCH /api/playlists/:id`** — частичное обновление `title` / `description` / `isPublic` (минимум одно поле, иначе 400). Ответ `200`: `{ data: PlaylistDto }`. Только владелец. Чужой **публичный** плейлист — 403 `FORBIDDEN`; чужой **приватный** или несуществующий — 404.

**`DELETE /api/playlists/:id`** — удаление вместе с записями и сохранениями у других пользователей. Ответ `204`. Права как у PATCH (403 / 404).

**`POST /api/playlists/:id/tracks`** — тело `{ "trackId": 7 }`. Трек добавляется в конец. Трек должен быть виден, иначе 404. Дубли не создаются: если трек уже в плейлисте, возвращается существующая запись со статусом `200` (новая — `201`). Ответ: `{ data: PlaylistEntryDto }`. Ошибки: 400, 401, 403/404 (права как у PATCH), 404 (трек невиден), 409 `PLAYLIST_TRACK_LIMIT`. Повторное добавление существующего трека даёт 200 даже при достигнутом лимите.

**`DELETE /api/playlists/:id/tracks/:entryId`** — убрать запись; оставшиеся сдвигаются без дыр. Ответ `204`. Ошибки: 403/404 по правам; 404 `NOT_FOUND`, если записи с таким `entryId` в этом плейлисте нет (в том числе при повторном вызове).

**`PUT /api/playlists/:id/tracks/order`** — полная перестановка. Тело `{ "entryIds": [303, 301, 302] }` — все видимые записи плейлиста ровно по одному разу (до 1000, без дублей) в новом порядке. Если набор не совпадает с текущим (кто-то добавил или удалил запись) — 409 `PLAYLIST_CHANGED`, состояние не меняется; клиент перечитывает плейлист. Скрытые (невидимые) записи уходят в конец в прежнем относительном порядке. Ответ `204`.

Конкурентность: каждое изменение состава или порядка выполняется в транзакции под блокировкой строки плейлиста (`SELECT … FOR UPDATE`), создание плейлиста — под блокировкой строки пользователя (лимит 200). Позиции в БД всегда плотные `0…n-1`; параллельные добавления не получают одинаковую позицию.

### GET /api/me/history

История прослушиваний из `listens`, новые сверху. `{ data: HistoryItemDto[], meta: { page, limit, total } }`.

`HistoryItemDto`: `{ "id": 910, "track": TrackDto, "listenedAt": "…", "secondsPlayed": 187, "source": "album", "repeatCount": 3 }`.

- Учитываются только прослушивания сейчас видимых треков (скрытые не видны и не разрывают серию).
- **Схлопывание:** подряд идущие прослушивания одного и того же трека (в хронологии пользователя нет прослушиваний других треков между ними, независимо от интервала) показываются одной записью: `id`, `listenedAt`, `secondsPlayed`, `source` — последнего прослушивания серии, `repeatCount` — число прослушиваний в серии (≥ 1). Одинаковые треки, разделённые другим треком, остаются отдельными записями.
- Порядок: `listenedAt` убыв., затем `id` убыв. `total` — число записей после схлопывания.

### Коды ошибок library

| HTTP | code                       | Когда                                                                           |
| ---- | -------------------------- | ------------------------------------------------------------------------------- |
| 400  | `VALIDATION_ERROR`         | не прошла схема (id, тело, пагинация, `ids` > 100 и т. д.)                      |
| 403  | `FORBIDDEN`                | запись в чужой публичный плейлист                                               |
| 404  | `NOT_FOUND`                | цель невидима или не существует; чужой приватный плейлист; нет записи `entryId` |
| 409  | `PLAYLIST_LIMIT`           | уже 200 плейлистов                                                              |
| 409  | `PLAYLIST_TRACK_LIMIT`     | в плейлисте уже 1000 записей                                                    |
| 409  | `PLAYLIST_CHANGED`         | набор `entryIds` не совпал с составом плейлиста                                 |
| 409  | `CANNOT_SAVE_OWN_PLAYLIST` | попытка сохранить свой плейлист в коллекцию                                     |
