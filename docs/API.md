# REST API (черновик контракта)

Базовый путь `/api`. Ответ: `{ data, meta }`, ошибка: `{ error: { code, message, details? } }`. Подробный контракт Auth и Settings — ниже (раздел «Общие правила» и далее).
Списки — пагинация `?page=&limit=`, в `meta` — `{ page, limit, total }`.

| Группа     | Эндпоинты                                                                                                                                                                                | Назначение                           |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------ |
| Auth       | `POST /auth/register` · `POST /auth/login` · `POST /auth/refresh` · `POST /auth/logout` · `GET /auth/yandex/url` · `POST /auth/yandex/callback` · `GET /auth/me`                         | Вход по email и через Яндекс ID      |
| Search     | `GET /search?q=&type=track,album,artist` (playlist - с недели 5), `GET /home`                                                                                                            | Единый поиск                         |
| Tracks     | `GET /tracks` · `GET /tracks/:id` · `GET /tracks/:id/stream-url` · `GET /tracks/:id/stream` · `POST /tracks/:id/listen` · `GET /media/covers/:key`                                       | Каталог и стриминг                   |
| Lyrics     | `GET /tracks/:id/lyrics` (строки и слова для караоке, публичный)                                                                                                                        | Текст песни                          |
| Albums     | `GET /albums` · `GET /albums/:id` · `POST/PATCH/DELETE /albums` (артист)                                                                                                                 | Альбомы                              |
| Artists    | `GET /artists` · `GET /artists/:slug` · `GET /artists/:slug/tracks` · `POST/DELETE /artists/:id/follow`                                                                                  | Страницы артистов, подписки          |
| Genres     | `GET /genres[?all=1]` · `GET /genres/:slug/tracks`                                                                                                                                       | Жанры                                |
| Config     | `GET /config`                                                                                                                                                                            | Публичный конфиг (флаги функций)     |
| Import     | `POST /import/parse` · `POST /import/link` · `POST /import/match` · `POST /import/apply`                                                                                                 | Перенос музыки с других площадок     |
| Library    | `PUT/DELETE /me/likes/{tracks,albums,artists,playlists}/:id` · `GET /me/likes/{tracks,albums,artists,playlists}` · `POST /me/likes/{…}/check` · `GET /me/collection` · `GET /me/history` | Лайки, коллекция, история            |
| Playlists  | `GET /me/playlists` · `POST /playlists` · `GET/PATCH/DELETE /playlists/:id` · `POST /playlists/:id/tracks` · `DELETE /playlists/:id/tracks/:entryId` · `PUT /playlists/:id/tracks/order` | Плейлисты                            |
| Wave       | `GET /wave?seed=genre:rock`                                                                                                                                                              | «Моя волна» — порция рекомендаций    |
| Social     | `GET/POST /tracks/:id/comments` · `DELETE /comments/:id` · `PUT/DELETE /tracks/:id/repost` · `GET /users/:username` · `GET /feed`                                                        | Комментарии, репосты, профили, лента |
| Uploads    | `POST /uploads` (multipart) · `GET /uploads/:id/status`                                                                                                                                  | Загрузка треков артистом             |
| Moderation | `GET /admin/moderation` · `POST /admin/tracks/:id/approve` · `POST /admin/tracks/:id/reject` · `GET /admin/reports`                                                                      | Модерация                            |
| Admin      | `POST /admin/import/jamendo` · `GET /admin/users` · `PATCH /admin/users/:id` · `GET /admin/stats`                                                                                        | Администрирование                    |
| Galaxy | `GET /me/galaxy` | Галактика коллекции |
| Geo-memory | `GET/PUT /me/geo-memory/settings` · `GET /me/geo-memory` · `GET /me/geo-memory/place?geohash=` · `GET /me/geo-memory/nearby?lat=&lng=` · `GET /me/geo-memory/export` · `DELETE /me/geo-memory` · `geo?` в `POST /tracks/:id/listen` | Гео-память |
| Caches (черновик) | `POST /caches` · `GET /caches?bbox=` · `GET /caches/mine` · `GET /caches/by-code/:code` · `POST /caches/:id/open` · `GET /caches/:id/finds` · `DELETE /caches/:id` · `POST /caches/:id/report` · `POST /admin/caches/:id/hide\|restore` | Музыкальные тайники |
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

Ошибки: 503 `YANDEX_NOT_CONFIGURED`, если `YANDEX_CLIENT_ID` пуст. Клиенту не нужно вызывать этот эндпоинт «на пробу»: доступность входа через Яндекс отдаёт публичный `GET /config` (`yandexEnabled`).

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
- Жанр в `GET /genres` и на витрине виден, если в нём не меньше **3** видимых треков (`trackCount ≥ 3`, константа `GENRE_MIN_TRACKS`); `GET /genres?all=1` отдаёт все жанры с `trackCount ≥ 1`. `GET /genres/:slug/tracks` для существующего пустого жанра → 200 с пустым списком (скрытые из списка жанры открываются по slug).
- Названия жанров во всех ответах (`GenreDto.name`, `TrackDto.genres[].name`, `GalaxyDto`) русские: для известных slug название берётся из справочника `GENRE_NAMES_RU` (`packages/shared/src/genres.ts`: `country` → «Кантри», `blues` → «Блюз», `rock` → «Рок» и т. д.), для неизвестных — как в БД.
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
  "album": {
    "id": 4,
    "title": "Лето",
    "coverUrl": "/media/covers/jamendo/4.jpg",
    "coverThumbUrl": "/media/covers/jamendo/thumb/4.jpg"
  },
  "genres": [{ "slug": "rock", "name": "Рок" }],
  "coverUrl": "/media/covers/jamendo/4.jpg",
  "coverThumbUrl": "/media/covers/jamendo/thumb/4.jpg",
  "license": "CC BY-SA 3.0",
  "licenseUrl": "https://creativecommons.org/licenses/by-sa/3.0/",
  "attribution": "Автор: Волна, Jamendo",
  "source": "jamendo",
  "playCount": 120,
  "streamUrl": "/api/tracks/7/stream"
}
```

- `artists` — главные (`main`) первыми, затем `feat`; не пуст. `genres` — по алфавиту, может быть пустым.
- `license` — короткий код лицензии, `licenseUrl` — страница лицензии (только для CC-кодов, у демо-контента нет), `attribution` — строка автора/источника для показа. `trackNumber`, `album`, `license`, `licenseUrl`, `attribution` отсутствуют в JSON, если значения нет (трек вне альбома, свой трек без лицензии).
- `coverUrl` — обложка альбома трека (`/media/covers/<cover_key>`) или `null`. Файл по этому пути отдаёт media-часть сервера.
- `coverThumbUrl` — превью обложки (около 200 px) для миниатюр 40–160 px; присутствует в `TrackDto`, `TrackDto.album` и `AlbumDto`. Если превью ещё нет (старый импорт, демо-обложки SVG), равно `coverUrl`; `null` только когда обложки нет вовсе. Клиенту достаточно `coverThumbUrl ?? coverUrl`.
- `source` — `local` · `jamendo` · `audius` · `deezer`. Для `deezer` (мейнстрим-каталог, только 30-секундные превью): `isPreview: true`, `previewSeconds: 30`, `sourceUrl` (страница трека на deezer.com), `listenLinks: { yandex, vk, spotify }` — поисковые ссылки «артист трек» для полного прослушивания (`https://music.yandex.ru/search?text=…`, `https://vk.com/audio?q=…`, `https://open.spotify.com/search/…`, значение в `encodeURIComponent`); у остальных источников этих полей нет. Обложки Deezer — внешние https-URL (`cover_xl` / `cover_medium`). Для `audius` в `TrackDto` есть `sourceUrl` (ссылка на трек на audius.co); интерфейс обязан показать «Powered by Audius» со ссылкой. `coverUrl`/`coverThumbUrl` у Audius — внешние https-URL (480 и 150 px), а не `/media/covers/...`; фото артиста `avatarUrl` тоже внешний URL. `durationSec` — секунды или `null`. `streamUrl` — относительный путь потока (см. раздел стриминга).

`AlbumDto`:

```json
{
  "id": 4,
  "title": "Лето",
  "coverUrl": "/media/covers/jamendo/4.jpg",
  "coverThumbUrl": "/media/covers/jamendo/thumb/4.jpg",
  "releaseDate": "2025-06-01",
  "type": "album",
  "trackCount": 9,
  "artist": { "id": 2, "name": "Волна", "slug": "volna" }
}
```

`license` и `licenseUrl` (опционально, как у `TrackDto`) присутствуют, только если у всех видимых треков альбома одна и та же лицензия. `type` — `album` · `single` · `ep`; `releaseDate` — `YYYY-MM-DD` или `null`; `coverUrl` — `string | null`. `AlbumDetailDto` = `AlbumDto` + `tracks: TrackDto[]` (только видимые, по `trackNumber` по возрастанию, треки без номера — в конце по `id`).

`ArtistDto`:

```json
{
  "id": 2,
  "name": "Волна",
  "slug": "volna",
  "bio": "Инди-группа из Казани",
  "avatarUrl": "/media/covers/jamendo/artists/77.jpg",
  "trackCount": 12
}
```

`bio` и `avatarUrl` — `string | null`. `avatarUrl`: фото артиста (для Jamendo — копия в нашем хранилище, `/media/covers/jamendo/artists/<id>.jpg`); если фото нет — обложка его последнего видимого альбома с обложкой (по `releaseDate` убыв., затем `id`), `null` — только если нет ни того, ни другого. `trackCount` — число видимых треков артиста (любая роль). `ArtistDetailDto` = `ArtistDto` + `followersCount` (число подписчиков), `topTracks: TrackDto[]` (до 10 треков по `playCount` убыв., затем `id` убыв.), `albums: AlbumDto[]` (все видимые альбомы, `releaseDate` убыв., без даты — в конце, затем `id` убыв.).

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

`?ids=1,2,3` — выборка по id (1…50, целые через запятую): ответ в порядке запроса, дубли схлопываются, невидимые и несуществующие пропускаются; остальные параметры и пагинация игнорируются, `meta = { page: 1, limit: <число id>, total: <найдено> }`. Неверный формат или больше 50 id — 400 `VALIDATION_ERROR`.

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

Жанры, в которых не меньше 3 видимых треков (по умолчанию), по русскому названию (без учёта регистра). `?all=1` (также `true`) отдаёт все жанры с хотя бы одним видимым треком; иное значение — 400. Без пагинации. Ответ `200`: `{ data: GenreDto[], meta: { total } }`. Блок `genres` в `GET /home` использует тот же порог.

### GET /api/genres/:slug/tracks

Треки жанра; параметры `sort`, `page`, `limit` как у `GET /tracks`. Ответ `200`: `{ data: TrackDto[], meta: { page, limit, total } }`. Ошибки: 404, если жанра нет.

### GET /api/search

`?q=<текст>&type=track,album,artist&limit=<1…50, по умолчанию 10>`.

- `q` — обрезается по краям (trim), 1…100 символов. Пустой/из пробелов, отсутствует, длиннее 100 или с NUL — 400 `VALIDATION_ERROR` (поле `q`).
- `type` — список через запятую из `track`, `album`, `artist` (регистр значимый, дубли игнорируются). Без `type` — все три группы. Неизвестное значение (в т. ч. `playlist` — поиск по плейлистам появится вместе с плейлистами, неделя 5) — 400 `VALIDATION_ERROR` (поле `type`).
- `limit` — максимум элементов в **каждой** группе (пагинации в поиске нет).

Ответ `200`: `{ "data": SearchResultDto, "meta": { "q": "<нормализованный q>", "limit": 10 } }`. В `data` присутствуют только запрошенные группы; группа без результатов — пустой массив (200, не ошибка). Подсветки совпадений нет.

**Живая догрузка из Jamendo** (только при заданном `JAMENDO_CLIENT_ID`, гостям тоже). Если среди запрошенных типов есть `track`, локальных треков найдено меньше `min(10, limit)` и `q` не короче 2 символов, сервер параллельно спрашивает Jamendo `GET /tracks?search=<q>&limit=20` (`include=musicinfo licenses`) и `GET /artists?namesearch=<q>&limit=5`; для найденных артистов дополнительно берутся их популярные треки (`artist_id=…`, до 20). Только CC-треки с аудиоссылкой импортируются существующим идемпотентным импортёром (аудио остаётся ссылкой, обложки, превью и фото уходят в хранилище, жанры через `mapGenreTag`), после чего локальный поиск повторяется и ответ уже содержит новое. Ограничения:
- общий таймаут на Jamendo — 2,5 с; не успели — отдаётся локальный результат, импорт досчитывается в фоне, следующий такой же запрос его увидит;
- кэш по нормализованному `q` (trim, нижний регистр, схлопнутые пробелы) — 1 час, в памяти инстанса; повторный запрос Jamendo по тому же `q` не делается (неудачные попытки в кэше не остаются);
- не больше 60 обращений к Jamendo в минуту на инстанс (скользящее окно); при исчерпании Jamendo не опрашивается, ответ локальный;
- потолок каталога `JAMENDO_MAX_TRACKS` (по умолчанию 6000 jamendo-треков, чтобы не переполнить хранилище): когда он достигнут, догрузка (поиск и страница артиста) ничего не запрашивает и не импортирует, `meta.jamendo = { queried: false, imported: 0, capped: true }`, в лог раз в час пишется одна строка. Автоимпорт на старте тоже не выходит за потолок.

В `meta` добавляется `jamendo: { "queried": boolean, "imported": number }` (только когда догрузка включена): `queried` — были ли обращения к Jamendo в этом запросе (кэш, лимит, короткий `q`, достаточно локальных результатов — `false`), `imported` — сколько новых треков добавлено к моменту ответа (при таймауте 0).

**Живая догрузка Jamendo выключена по умолчанию** (`JAMENDO_LIVE=0`, каталог Jamendo заморожен: ~191 импортированный трек остаётся). Всё описанное выше про Jamendo действует только при `JAMENDO_LIVE=1` и заданном `JAMENDO_CLIENT_ID`.

**Живая догрузка Audius** (`AUDIUS_LIVE=1`, по умолчанию включена в production, ключ не нужен). Те же правила, что у Jamendo (условие `< min(10, limit)` локальных треков и `q` ≥ 2 символа, общий таймаут 2,5 с с досчётом в фоне, кэш по `q` 1 час, лимит 60 обращений/мин на инстанс, отдельные от Jamendo): параллельно `GET https://api.audius.co/v1/tracks/search?query=<q>&limit=20&app_name=volna` и `GET /users/search?query=<q>&limit=5`; для двух первых найденных пользователей берутся их треки (`/users/{id}/tracks`, до 10). Импортируются только треки с `is_streamable = true`, без `is_delete`, `is_unlisted`, `is_premium` и без `stream_conditions`. В `meta` добавляется `audius: { "queried": boolean, "imported": number }` (только при включённом `AUDIUS_LIVE`). Если включены оба источника, они опрашиваются параллельно, каждый со своим таймаутом.

**Живая догрузка Deezer** (`DEEZER_LIVE=1`, по умолчанию 1 в production, ключ не нужен). Та же механика, что у Audius (таймаут 2,5 с с досчётом в фоне, кэш по `q` 1 час, лимит 60 обращений/мин, отдельные счётчики), выполняется параллельно с Audius и Jamendo: `GET https://api.deezer.com/search?q=<q>&limit=25`. В `meta` добавляется `deezer: { queried, imported }` (только при включённом `DEEZER_LIVE`). Страница артиста с `source = deezer` и < 10 видимых треков догружает `GET /artist/{id}/top?limit=30`.

Страница артиста `GET /api/artists/:slug`: если артист из Audius (`source = audius`) и у него меньше 10 видимых треков, догружаются его треки (`/users/{id}/tracks`, до 30) с тем же таймаутом, кэшем и лимитом. Если артист из Jamendo (`source = jamendo`) и у него в каталоге меньше 10 видимых треков, при открытии догружаются его популярные треки (`/tracks?artist_id=<external_id>`, до 30) с тем же таймаутом 2,5 с, кэшем (по артисту, 1 час) и лимитом; не успели — отдаются локальные данные, импорт заканчивается в фоне.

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

Слушать можно без входа (гость). Элемент `<audio>` не умеет слать заголовок `Authorization`, поэтому доступ выдаётся короткоживущей ссылкой: клиент вызывает `stream-url` (с Bearer, если он есть), получает `url` и ставит его в `audio.src`.

### GET /api/tracks/:id/stream-url

Bearer необязателен (`optionalAuth`): гость тоже получает ссылку. Если заголовок `Authorization` передан, он должен быть валидным (иначе 401). Трек должен быть виден по правилам каталога (раздел «Правила видимости»): `published`, главный артист существует и не удалён. Гостевой лимит: `RATE_LIMIT_GUEST_STREAM_MAX` (по умолчанию 120) запросов за окно на IP, сверх лимита 429 `RATE_LIMITED`; запросы с Bearer лимитом не ограничиваются.

Ответ `200`: `{ "data": { "url": "/api/tracks/42/stream?token=<jwt>", "expiresAt": "2026-10-27T12:30:00.000Z" } }`.

`token` — JWT HS256 (секрет `JWT_ACCESS_SECRET`, `aud = "stream"`, claims `sub` = id пользователя или `"guest"`, `tid` = id трека), TTL 30 минут (1800 с). Он не годится как access-токен и наоборот, привязан к одному треку. `url` относительный (тот же origin, что и API). Токен в query не пишется в логи (сервер вырезает `token` из URL запроса перед логированием, в том числе когда имя параметра записано в процент-кодировке, например `%74oken`).

Ошибки: 401 `UNAUTHORIZED` (только при невалидном переданном Bearer), 403 `ACCOUNT_BLOCKED`, 404 `NOT_FOUND` (нет трека, статус не `published`, некорректный id), 429 `RATE_LIMITED` (гость).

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

Bearer необязателен. Гость (без `Authorization`) получает `200 { recorded: false, counted: false }`, ничего не пишется (ни `listens`, ни `play_count`); трек при этом проверяется на видимость (404). Для авторизованного фиксирует прослушивание (история `listens`, счётчик `play_count`).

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

### Источник Audius

Открытый API `https://api.audius.co/v1` (документация https://docs.audius.org), ключ не нужен, в каждом запросе обязателен `app_name=volna`. Условия использования API Audius: приложение должно показывать «Powered by Audius» со ссылкой на трек/артиста на audius.co, нельзя скрывать атрибуцию, нельзя перепродавать и скачивать треки в обход API; стрим берётся только через `/tracks/{id}/stream`. Клиент `integrations/audius.ts`: таймаут 8 с, повторы (до 3) с экспоненциальной паузой на 429/5xx/сеть, пауза между запросами `AUDIUS_MIN_INTERVAL_MS` (200 мс).

Что импортируется: `/tracks/trending` (`time=week|allTime`, `genre`), `/tracks/search`, `/users/{id}/tracks`. Берутся только треки с `is_streamable`, без `is_delete`, `is_unlisted`, `is_premium` и без `stream_conditions`/`download_conditions`-ограничений на стрим, с длительностью > 0 и не из нетекстовых жанров (Podcasts, Audiobooks, Comedy, Spoken Word, Kids). Идемпотентность — по `(source='audius', external_id)` у артистов (id пользователя Audius), альбомов (каждый трек — сингл, `external_id` = id трека) и треков. Поля: `audio_url` = `https://api.audius.co/v1/tracks/<id>/stream?app_name=volna` (`GET /api/tracks/:id/stream` отвечает 302), `source_url` = `https://audius.co<permalink>`, `attribution` = «Артист — Трек, Audius. Источник: ссылка», `license` не заполняется. Обложки и фото **не копируются**: `albums.cover_url_external` = `artwork.480x480`, `cover_thumb_url_external` = `artwork.150x150`, `artists.avatar_url` = `profile_picture.480x480`. Жанр Audius маппится в справочник (`mapAudiusGenre`: Hip-Hop/Rap→hip-hop, R&B/Soul→rnb, Alternative→indie, Lo-Fi→lounge, Techno/House/Trap…→electronic и т. д.; неизвестный → pop).

Автоимпорт на старте (`apps/api/src/server.ts`, в фоне; `AUDIUS_IMPORT=1`, по умолчанию 1 в production): если audius-треков меньше 400 — trending `week` и `allTime` (по 100) и trending по жанрам справочника (Pop, Rock, Electronic, Hip-Hop/Rap, Jazz, Classical, Ambient, Metal, Folk, Soundtrack, Reggae, Country, Blues, R&B/Soul, Latin, Alternative, по 20), потолок 500 треков, паузы 2 с между проходами, ошибки только логируются. Хранилище не растёт.

CSP режима SERVE_WEB: `media-src` и `img-src` содержат `https:`, потому что стрим Audius редиректит на content-node с разными доменами (список нод динамический), а обложки и аватары лежат на разных CDN-хостах.

### Источник Deezer (превью 30 с)

Открытый API `https://api.deezer.com` без ключа (лимит 50 запросов за 5 с, клиент `integrations/deezer.ts` держит паузу ≥ 150 мс, таймаут 8 с, повторы на 429/5xx/сеть и на ошибку `{error:{code:4}}` — quota). Доступны только превью по 30 секунд; интерфейс обязан показывать, что это превью, и давать `listenLinks` для полного прослушивания.

Импорт: `/chart/0/tracks` (до 100), `/chart/{genreId}/tracks` по жанрам Deezer (маппинг в наш справочник: Pop→pop, Rap/Hip Hop→hip-hop, Rock→rock, Dance/Electro→electronic, R&B→rnb, Alternative→indie, Jazz, Classical, Reggae, Metal, Country, Blues, Latin, Folk и т. д.), всего до 600 треков. Идемпотентность по `(source='deezer', external_id)` у артистов (id артиста Deezer), альбомов (каждый трек — сингл, `external_id` = id трека) и треков (id трека Deezer). Берутся треки с `readable` и `duration > 0`. Поля: `audio_url` = `https://api.deezer.com/track/<id>` (служебная ссылка, **не** превью: превью-URL подписаны и протухают, поэтому не хранятся), `source_url` = `link` трека, `attribution` = «Артист — Трек, Deezer (превью 30 с)». Обложки внешние: `albums.cover_url_external` = `album.cover_xl`, `cover_thumb_url_external` = `album.cover_medium`; `artists.avatar_url` = `artist.picture_xl`.

Стрим: `GET /api/tracks/:id/stream-url` для deezer отдаёт обычную подписанную ссылку на наш `/stream`; `GET /api/tracks/:id/stream` делает `GET https://api.deezer.com/track/<external_id>` (кэш 10 минут в памяти) и отвечает 302 на свежий `preview`. Нет `preview` или Deezer недоступен → 404 `NOT_FOUND`.

Автоимпорт на старте (в фоне; `DEEZER_IMPORT=1`, по умолчанию 1 в production): если deezer-треков меньше 500 — проходы chart с паузой между запросами (по умолчанию 300 мс), ошибки только логируются. «Моя волна» строится на клиенте; серверной выборки для неё нет, превью в такую выборку не попадают.

### Импорт каталога Jamendo (CLI)

`npm run import:jamendo -w @volna/api -- --genre rock --limit 50 [--copy-audio]`. Эндпоинт `POST /admin/import/jamendo` (US-12) будет вызывать тот же сервис; в этой итерации реализован только CLI.

| Параметр       | Значение                                                                                                                          |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `--genre`      | жанр Jamendo (тег), можно несколько: `--genre rock --genre pop` или `--genre rock,pop`. Обязателен                                |
| `--popular`    | вместо `--genre`: самые популярные треки без жанрового фильтра (`order=popularity_total`), например `--popular --limit 60`. Жанры берутся из `musicinfo` трека |
| `--limit`      | сколько подходящих треков принять на жанр (по умолчанию 50)                                                                       |
| `--order`      | сортировка Jamendo (`popularity_total` по умолчанию)                                                                              |
| `--copy-audio` | скачать mp3 в бакет `audio` (`audio_key`). Только для треков с `audiodownload_allowed`; остальные остаются на внешнем `audio_url` |
| `--dry-run`    | ничего не писать, только показать отчёт                                                                                           |

Отчёт: `{ imported, updated, skipped, skippedReasons, audioCopied, coversCopied, failed, requests }`. Идемпотентность — по `(source='jamendo', external_id)` у артистов, альбомов и треков. Берутся только треки с CC-лицензией (`license_ccurl` — валидный http(s) URL с хостом `creativecommons.org` или `www.creativecommons.org` и путём `/licenses/*` или `/publicdomain/zero/*`; вхождение строки в чужой адрес не считается) и непустой аудиоссылкой. Повторный импорт не меняет `deleted_at` у артистов, альбомов и треков: мягко удалённое остаётся удалённым. Невалидная дата выпуска (`0000-00-00`, `2020-02-30`) превращается в `null`, трек импортируется, в лог пишется предупреждение. В `tracks.license` пишется короткий код (`CC BY-NC-ND 3.0`), в `tracks.attribution` — «Артист — Трек, Jamendo, CC … (ссылка на лицензию). Источник: ссылка на трек». Лимиты: пауза между запросами `JAMENDO_MIN_INTERVAL_MS` (по умолчанию 600 мс), повторы с экспоненциальной паузой на 429/5xx/сетевые ошибки (до 4 раз, `Retry-After` учитывается). `client_id` не попадает в логи и сообщения об ошибках.

Автоимпорт Jamendo на старте выполняется только при `JAMENDO_AUTOIMPORT=1` (по умолчанию 0, каталог заморожен; догон фото и превью `JAMENDO_BACKFILL` работает как раньше). Автоимпорт на старте: `bootstrap.js seed` (при `SEED_ON_START=1`) первым шагом, если задан `JAMENDO_CLIENT_ID` и в БД меньше 900 треков с `source='jamendo'`, импортирует 200 общих популярных и по 50 популярных в жанрах pop, rock, electronic, hiphop, jazz, classical, ambient, metal, folk, lounge, soundtrack, reggae, country, blues, rnb, latin (≈1000 треков, потолок 1100 jamendo-треков; проходы идут по очереди с паузой 3 с, идемпотентно, сбой одного прохода не отменяет остальные). Остальной каталог Jamendo подтягивается по запросу (живая догрузка в `GET /search` и на странице артиста). Теги Jamendo маппятся в основные жанры сида (hiphop→hip-hop, funk→rnb и т.п.); неизвестные теги новых жанров не создают, трек без подходящего тега получает `pop`. Аудио не копируется (`audio_url` на Jamendo, стрим отдаёт 302), в хранилище копируются обложки, превью обложек и фото артистов (см. ниже). Ошибки только логируются. CSP режима SERVE_WEB разрешает `https://*.jamendo.com` в `media-src` и `img-src`.

**Фото артистов и превью обложек.** После импорта треков сервис пачками (до 50 id) запрашивает `GET /artists/?id=…&imagesize=300` и копирует фото в бакет `covers` (`jamendo/artists/<external_id>.<ext>`), в `artists.avatar_url` пишется `/media/covers/jamendo/artists/<id>.<ext>`; Jamendo без картинки (пустое поле `image`) — `avatar_url` остаётся `null`. Для каждой новой обложки альбома дополнительно сохраняется превью: в URL обложки параметр `width` заменяется на `200`, файл кладётся в `jamendo/thumb/<album_external_id>.<ext>`, ключ пишется в `albums.cover_thumb_key` (в `AlbumDto`/`TrackDto` — `coverThumbUrl`). Отчёт импорта дополнен полями `avatarsCopied` и `thumbsCopied`.

**Догон при старте.** `apps/api/src/server.ts` после запуска в фоне (не блокируя запросы; отключается `JAMENDO_BACKFILL=0`, требует `JAMENDO_CLIENT_ID`) выполняет `runCatalogBackfill`: (1) фото артистов `source='jamendo'` без `avatar_url`; (2) превью для альбомов `source='jamendo'` с `cover_key`, но без `cover_thumb_key` (картинка берётся через `GET /albums/?id=…&imagesize=200`, для синглов `s<trackId>` — через `GET /tracks/?id=…&imagesize=200`). Идемпотентно: обработанное повторно не запрашивается, сбой одной записи не прерывает остальные, ошибки только логируются.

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
| `DEMO_CATALOG`            | `off` в production при заданном `JAMENDO_CLIENT_ID`, иначе `on` | `on`/`off`: сид встроенного демо-каталога на старте. При `off` демо-артисты (`demo-rNN`) мягко удаляются, их треки скрываются; Jamendo и `.demo-extra` не затрагиваются |
| `RATE_LIMIT_GUEST_STREAM_MAX` | `120`                             | лимит `stream-url` для гостей, на IP за окно        |
| `RATE_LIMIT_IMPORT_MAX`   | `10`                                  | лимит `import/parse`, `import/link`, `import/match` на пользователя за окно |
| `SPOTIFY_CLIENT_ID`, `SPOTIFY_CLIENT_SECRET` | пусто              | включают импорт публичных плейлистов Spotify по ссылке (client credentials) |
| `JAMENDO_MAX_TRACKS`      | `6000`                                | потолок jamendo-треков в каталоге для живой догрузки и автоимпорта |
| `JAMENDO_LIVE`            | `0`                                   | живая догрузка Jamendo в поиске и на странице артиста |
| `JAMENDO_AUTOIMPORT`      | `0`                                   | автоимпорт Jamendo на старте (`bootstrap.js seed`) |
| `AUDIUS_IMPORT`           | `1` в production, иначе `0`           | автоимпорт trending Audius на старте сервера |
| `AUDIUS_LIVE`             | `1` в production, иначе `0`           | живая догрузка Audius (поиск, страница артиста, `lookupExternal`) |
| `AUDIUS_MIN_INTERVAL_MS`  | `200`                                 | пауза между запросами к Audius |
| `DEEZER_IMPORT`           | `1` в production, иначе `0`           | автоимпорт чартов Deezer (превью 30 с) на старте |
| `DEEZER_LIVE`             | `1` в production, иначе `0`           | живая догрузка Deezer (поиск, страница артиста, `lookupExternal`) |
| `DEEZER_MIN_INTERVAL_MS`  | `150`                                 | пауза между запросами к Deezer |
| `JAMENDO_BACKFILL`        | `1`                                   | фоновый догон фото артистов и превью обложек при старте сервера |

---

## Lyrics: текст песни (караоке)

Типы и zod-схемы — `packages/shared/src/lyrics.ts`. Текст хранится в БД в исходном виде (LRC или plain, таблица `track_lyrics`), сервер сам разбирает его в структуру; клиент получает готовые строки и слова. Тот же парсер (`parseLrc`, `parseLyrics`) экспортируется из `@volna/shared` для локальных `.lrc`-файлов на фронте.

### GET /api/tracks/:id/lyrics

Публичный (токен не нужен). Ответ `200`:

```json
{
  "data": {
    "format": "lrc",
    "source": "demo",
    "language": "ru",
    "lines": [
      {
        "startMs": 4200,
        "endMs": 8100,
        "text": "Ветер уносит снег",
        "words": [
          { "startMs": 4200, "text": "Ветер " },
          { "startMs": 4900, "text": "уносит " },
          { "startMs": 5700, "text": "снег" }
        ]
      },
      { "startMs": 8100, "endMs": 8600, "text": "" }
    ]
  }
}
```

| Поле                | Значение                                                                                                                                                      |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `format`            | `lrc` — есть таймкоды; `plain` — просто текст без времени                                                                                                     |
| `source`            | `manual` · `jamendo` · `demo`                                                                                                                                 |
| `language`          | код языка (`ru`, `en`, ...); поле отсутствует, если язык неизвестен                                                                                           |
| `lines[].startMs`   | начало строки, мс от начала трека (у `plain` всегда `0`)                                                                                                      |
| `lines[].endMs`     | начало следующей строки с большим временем; `null` у последней строки и у всех строк `plain`                                                                  |
| `lines[].text`      | текст строки; пустая строка `""` — пауза (в `plain` — разрыв между куплетами)                                                                                 |
| `lines[].words`     | необязательное: пословная разметка (Enhanced LRC). Есть только у строк, где она задана; `words.map(w => w.text).join('') === text`, пробел между словами входит в `text` предыдущего слова |

Правила:

- Строки отсортированы по `startMs`. Времена слов не убывают и не раньше `startMs` строки.
- Нет трека, трек невиден по правилам каталога (раздел «Правила видимости»), у трека нет текста (или в нём нет ни одной непустой строки) → 404 `NOT_FOUND`. Плохой `:id` → 400 `VALIDATION_ERROR`.
- Успешный ответ: `Cache-Control: public, max-age=300`; ошибки — без него.

Поддерживаемый разбор LRC: теги `[mm:ss.xx]`, `[mm:ss.xxx]`, `[mm:ss]`; несколько таймкодов на строке (повтор строки); слова `<mm:ss.xx>` (Enhanced LRC, A2); `[offset:±ms]` (по спецификации LRC положительное значение сдвигает текст раньше: время = метка − offset); метатеги `ar`, `ti`, `al`, `by`, ... игнорируются; строки без таймкода в LRC-документе отбрасываются; текст вообще без таймкодов → `format: "plain"`. Ограничения: исходный текст до 64 КБ, до 2000 строк, строка до 500 символов. Некорректный ввод парсер не роняет.

Источники текста: демо-сид (`source = demo`), импорт Jamendo при `include=lyrics` (`source = jamendo`, всегда `plain`), ручная загрузка (`manual`, API загрузки появится вместе с кабинетом артиста).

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

---

## Config: публичный конфиг

### GET /api/config

Без авторизации. Флаги функций, зависящих от настроек сервера; фронт по ним решает, что показывать, и не делает «пробных» запросов (например, `GET /auth/yandex/url` при ненастроенном входе).

```json
{ "data": { "yandexEnabled": true, "spotifyImportEnabled": false } }
```

- `yandexEnabled` — заданы `YANDEX_CLIENT_ID` и `YANDEX_CLIENT_SECRET` (вход через Яндекс ID работает).
- `spotifyImportEnabled` — заданы `SPOTIFY_CLIENT_ID` и `SPOTIFY_CLIENT_SECRET` (`POST /import/link` принимает ссылки Spotify).
- Секреты в ответ не попадают. `Cache-Control: public, max-age=300`.

---

## Import: перенос музыки с других площадок

Типы и zod-схемы — `packages/shared/src/import.ts`. Чистые парсеры `parseImportText`, `parseImportCsv`, `parseImportContent` экспортируются из `@volna/shared` (без Node API, годятся для фронта: предпросмотр без запроса).

Сценарий: `parse` (текст или CSV) либо `link` (ссылка на плейлист) → список позиций `ImportItem` → `match` (подбор в каталоге) → пользователь подтверждает → `apply` (плейлист или лайки).

Все эндпоинты требуют `Authorization: Bearer` (401 `UNAUTHORIZED`, 403 `ACCOUNT_BLOCKED`). Ответы — `Cache-Control: private, no-store`.

`ImportItem`: `{ "artist": "Наутилус Помпилиус", "title": "Скованные одной цепью", "album": "Разлука" }`. `artist` и `title` обязательны, непустые, до 300 символов; `album` необязателен.

Лимит частоты: `parse`, `link` и `match` делят один счётчик, **10 запросов за 60 с на пользователя** (`RATE_LIMIT_IMPORT_MAX`); сверх лимита — 429 `RATE_LIMITED` с `Retry-After`. `apply` лимитом частоты не ограничен.

### POST /api/import/parse

Разбор текста или CSV без внешних запросов.

Тело: `{ "source": "text" | "csv", "content": "…" }`. `content` — непустая строка, не более 1 МБ в UTF-8 (иначе 400 `VALIDATION_ERROR`).

Ответ `200`: `{ "data": { "items": ImportItem[] }, "meta": { "total": 120, "skipped": 3, "truncated": false } }`. `total` — число позиций в `items`; `skipped` — пропущенных строк (пустые не считаются); `truncated: true` — позиций было больше 2000, возвращены первые 2000.

**`source: "text"`** — одна позиция на строку, порядок строго «Артист — Трек»; формат «Трек — Артист» не угадывается. Разделитель — первое вхождение ` - `, ` – `, ` — ` (с пробелами) либо `–`/`—` без пробелов, либо табуляция. Обрабатывается: BOM, `\r\n`, лишние пробелы, нумерация в начале (`1.`, `01)`, `(3)`, `#4`, `5 -` при наличии второго разделителя), длительность в конце (`3:45`, `(3:45)`, `[1:02:03]`), окружающие кавычки (`"…"`, `«…»`). `feat.` остаётся в тексте (учитывается при подборе). Пропускаются: пустые строки, строки без разделителя, строки с пустым артистом или названием без букв и цифр, ссылки, строки длиннее 500 символов.

**`source: "csv"`** — разделитель (`,` `;` табуляция `|`) и колонки определяются автоматически по заголовкам первой строки (без учёта регистра):

| Что | Распознаваемые заголовки |
| --- | --- |
| название | `Track Name` (Exportify/Spotify), `Track name` (TuneMyMusic), `title`, `track`, `song`, `Название`, `Трек`, `Композиция`, `Песня` |
| артист | `Artist Name(s)`, `Artist Name` (Exportify, TuneMyMusic), `artist`, `artists`, `Исполнитель`, `Исполнители`, `Артист` |
| альбом | `Album Name`, `Album`, `album`, `Альбом` |

`Album Artist Name(s)` не принимается за артиста трека. Несколько артистов в одной ячейке (`A;B` в Exportify) склеиваются через «, ». Кавычки RFC 4180 (с запятыми и переводами строк внутри) поддерживаются. Если колонки названия и артиста не найдены — 400 `VALIDATION_ERROR` (`details[0].field = "content"`).

### POST /api/import/link

Тело: `{ "url": "https://www.deezer.com/ru/playlist/908622995" }`. Ответ `200`: `{ "data": { "name": "Мой плейлист", "items": ImportItem[] }, "meta": { "source": "deezer", "kind": "playlist", "total": 87, "truncated": false } }` (до 2000 позиций).

| Площадка | Поведение |
| --- | --- |
| Deezer | публичные плейлисты и альбомы (`/playlist/<id>`, `/album/<id>` с любым языковым префиксом; короткие ссылки `link.deezer.com` и `deezer.page.link` раскрываются вручную, не более 3 переходов). Данные — открытый `api.deezer.com` без ключа, постранично по 100 |
| Spotify | `open.spotify.com/playlist/<id>`, `/album/<id>`; только если заданы `SPOTIFY_CLIENT_ID`/`SPOTIFY_CLIENT_SECRET` (client credentials, публичные плейлисты). Иначе 422 `SOURCE_NOT_CONFIGURED` |
| Яндекс Музыка и любые другие хосты | 422 `SOURCE_UNSUPPORTED` с подсказкой «скопируйте список текстом или выгрузите CSV через TuneMyMusic». Неофициальные API не используются |

Защита от SSRF: ссылка разбирается через `new URL`; допускаются только `https:` (и `http:`, который заменяется на `https:`) без логина/пароля и нестандартного порта; хост сравнивается со списком известных (IP-адреса, `localhost`, поддомены вне списка отклоняются как `SOURCE_UNSUPPORTED`); запросы идут только к фиксированным хостам `api.deezer.com`, `api.spotify.com`, `accounts.spotify.com`, а редиректы никогда не выполняются автоматически (`redirect: 'manual'`): `Location` проверяется по тому же списку, переход на любой другой хост (в том числе внутренний адрес) — `SOURCE_UNSUPPORTED`. Таймаут одного запроса 8 с, общий бюджет 30 с, размер ответа не более 2 МБ.

Ошибки: 400 `VALIDATION_ERROR` (не URL), 422 `SOURCE_UNSUPPORTED`, 422 `SOURCE_NOT_CONFIGURED`, 422 `SOURCE_NOT_FOUND` (плейлист не найден или закрыт), 502 `SOURCE_UNAVAILABLE` (площадка недоступна, таймаут, неожиданный ответ), 429.

### POST /api/import/match

Подбор треков каталога по списку позиций.

Тело: `{ "items": ImportItem[], "lookupJamendo": false }`. `items` — 1…500 позиций за запрос (больше — несколько запросов; `index` относится к текущему запросу). `lookupJamendo` необязателен, по умолчанию `false`.

Ответ `200`: `{ "data": ImportMatchResult[], "meta": { "total": 3, "matched": 1, "ambiguous": 1, "missing": 1, "jamendo": { "enabled": true, "requests": 1 } } }`; элемент:

```json
{
  "index": 0,
  "status": "matched",
  "score": 0.97,
  "track": { "…": "TrackDto" },
  "candidates": [],
  "source": "jamendo-new"
}
```

- `index` — позиция в `items`; результат есть на каждую позицию, в том же порядке.
- `status`: `matched` — уверенное совпадение, есть `track`; `ambiguous` — возможные варианты, есть `candidates` (до 5 `TrackDto`, лучший первым), `track` нет; `missing` — не найдено. `track` и `candidates` отсутствуют, когда неприменимы.
- `score` — оценка лучшего кандидата 0…1 (две цифры); у `missing` без кандидатов 0.
- `source: "jamendo-new"` / `"audius-new"` / `"deezer-new"` — только у `matched`-трека, найденного и импортированного из Jamendo / Audius в этом запросе (остальные поля `source` не имеют).

**Как подбирается.** Кандидаты берутся из каталога существующим поиском (`search.service`: полнотекст `russian` + триграммы `pg_trgm`, видимость по правилам каталога): по названию и дополнительно среди треков артистов с похожим именем. Для каждого кандидата считается похожесть названия `T` и артиста `A` (0…1).

Нормализация строки перед сравнением: нижний регистр; `ё` → `е`; удаление диакритики; удаление всего в круглых/квадратных/фигурных скобках («(Remix)», «[Live]», «(feat. X)»); удаление `feat.`/`ft.`/`featuring`/`при уч.` и всего после них; удаление хвоста после тире с пометкой версии (` - Remastered 2011`, ` - Radio Edit`, ` - Live`, ` - Remix`, ` - Single Version`, ` - Mono`, ` - Deluxe` и т. п.); `&` → `and`; знаки препинания → пробел; схлопывание пробелов. Далее сравниваются две формы: обычная и латинская транслитерация кириллицы («Земфира» ↔ «Zemfira», «Нирвана» ↔ «Nirvana»); берётся лучшая. Артист в позиции может быть списком (`,`, `;`, `&`, ` x `, ` feat. `, ` и `): сравнивается каждое имя со всеми артистами трека (главные и `feat`), берётся лучшая пара.

Похожесть двух строк: 1 при равенстве; иначе максимум из `1 − levenshtein / maxLen` и той же метрики по словам, отсортированным по алфавиту (устойчиво к перестановке слов); если слова одной строки целиком входят в другую (например «Ленинград» и «Ленинград group»), не ниже 0.85.

Итоговая оценка `score = 0.55·T + 0.45·A`. Пороги (константы `MATCH_THRESHOLDS`):

| Статус | Условие |
| --- | --- |
| `matched` | `T ≥ 0.85` и `A ≥ 0.8` (лучший кандидат по `score`, при равенстве — с большим `playCount`) |
| `ambiguous` | не `matched`, но есть кандидаты с `T ≥ 0.6` и `A ≥ 0.5` |
| `missing` | иначе |

**`lookupExternal: true`** (необязательное булево, по умолчанию `false`). Сначала Audius, потом для всё ещё `missing` — Deezer (`GET /search?q=…&limit=5`, при `DEEZER_LIVE=1`, до 50 запросов, импорт как `deezer-new`). Для `missing`-позиций выполняется до 50 запросов в Audius (`GET /tracks/search?query=<артист> <название>&limit=5`, при `AUDIUS_LIVE=1`); берутся треки, пригодные к импорту (`is_streamable` и т. д.), применяются те же пороги, найденное импортируется и возвращается как `matched` с `source: "audius-new"`. `meta.external = { "enabled": boolean, "requests": number }`. `lookupJamendo` оставлен для совместимости и по-прежнему ищет в Jamendo (нужен `JAMENDO_CLIENT_ID`); на новые клиенты ориентироваться не нужно.

**`lookupJamendo: true`.** Для позиций со статусом `missing` (не `ambiguous`) выполняется до 50 запросов в Jamendo (`GET /tracks?name=<название>&artist_name=<артист>`, без скобок и `feat.`). Берутся только треки с CC-лицензией (`parseCcLicense`) и аудиоссылкой, затем применяются те же пороги; найденные импортируются существующим импортёром (идемпотентно по `external_id`, аудио остаётся ссылкой `audio_url`, обложка и превью копируются) и возвращаются как `matched` с `source: "jamendo-new"`. Позиции сверх 50 остаются `missing`. Без `JAMENDO_CLIENT_ID` флаг игнорируется (`meta.jamendo.enabled = false`). Запросы к Jamendo идут с паузой `JAMENDO_MIN_INTERVAL_MS`, поэтому запрос с поиском может идти десятки секунд.

Ошибки: 400 `VALIDATION_ERROR` (пустой список, > 500 позиций, пустые поля), 429.

### POST /api/import/apply

Тело: `{ "target": "playlist" | "likes", "playlistName": "Из Spotify", "isPublic": false, "trackIds": [12, 7, 9] }`.

| Поле | Правила |
| --- | --- |
| `target` | `playlist` — создать плейлист; `likes` — поставить лайки |
| `playlistName` | только для `playlist`; те же правила, что у `title` плейлиста (1…100 символов); по умолчанию «Импорт YYYY-MM-DD» |
| `isPublic` | только для `playlist`, по умолчанию `false` |
| `trackIds` | 1…2000 целых id треков; дубли схлопываются, порядок сохраняется |

Ответ `200`: `{ "data": { "playlistId": 31, "added": 118, "skipped": 4 } }`. `playlistId` есть только при `target = "playlist"` и только если плейлист создан (если ни один трек не добавляется — плейлист не создаётся, `added: 0`). `skipped` — треки, которые не добавлены: невидимые или несуществующие, повторы, для плейлиста — сверх лимита 1000 записей, для лайков — уже лайкнутые.

Права и лимиты те же, что у плейлистов и лайков: создание плейлиста сверх 200 — 409 `PLAYLIST_LIMIT`; в плейлист попадают первые 1000 видимых треков списка. Лайки ставятся тем же правилом, что `PUT /me/likes/tracks/:id` (дизлайк заменяется лайком). Операция выполняется в одной транзакции.

Ошибки: 400 `VALIDATION_ERROR`, 409 `PLAYLIST_LIMIT`.

### Коды ошибок import

| HTTP | code | Когда |
| --- | --- | --- |
| 400 | `VALIDATION_ERROR` | схема тела, слишком большое содержимое, в CSV нет нужных колонок |
| 422 | `SOURCE_UNSUPPORTED` | ссылка на неподдерживаемую площадку (в том числе Яндекс Музыка) или запрещённый хост/редирект |
| 422 | `SOURCE_NOT_CONFIGURED` | Spotify без ключей на сервере (подсказка про CSV через Exportify) |
| 422 | `SOURCE_NOT_FOUND` | плейлист/альбом не найден или закрыт |
| 429 | `RATE_LIMITED` | больше 10 запросов `parse`/`link`/`match` в минуту |
| 502 | `SOURCE_UNAVAILABLE` | внешняя площадка недоступна |

---

## SEO и шаринг (режим SERVE_WEB)

При `SERVE_WEB=1` сервер перед отдачей `index.html` подставляет в `<head>` `<title>`, `<meta name="description">`, `<link rel="canonical">`, Open Graph (`og:type`, `og:site_name`, `og:title`, `og:description`, `og:url`, `og:image`, `og:locale`) и Twitter (`twitter:card`, `twitter:title`, `twitter:description`, `twitter:image`). Уже имеющиеся в шаблоне теги того же имени заменяются.

| Путь | Источник данных |
| --- | --- |
| `/` | по умолчанию: «Volna — музыка, которая звучит как вы», описание сервиса, картинка `/og-image.png` (1200×630) |
| `/artist/:slug` | имя артиста, `bio` (до 200 символов) или «Слушайте …», его фото/обложка |
| `/album/:id` | «Альбом — Артист», число треков, обложка |
| `/playlist/:id` | только **публичные** плейлисты: название, описание, число треков; приватные и несуществующие — обычный `index.html` без подстановки |
| `/genre/:slug` | русское название жанра |

Все значения экранируются (`& < > " '`). Картинки — абсолютные URL (`WEB_ORIGIN` + путь обложки). Результат кэшируется в памяти на 5 минут по пути; при любой ошибке БД или шаблона отдаётся обычный `index.html`. Остальные SPA-пути отдают `index.html` без подстановки. Ответ `Cache-Control: no-cache`.

---

# Саундтрек: галактика, гео-память, тайники

> **Гео-память реализована (финальный контракт ниже); тайники — ещё черновик.** Концепция и правила: [FEATURE_SOUNDTRACK.md](FEATURE_SOUNDTRACK.md); таблицы: [DATA_MODEL.md](DATA_MODEL.md), раздел «Саундтрек». Типы и zod-схемы — `packages/shared/src/galaxy.ts`, `geo.ts`, `caches.ts`.

## Общие правила раздела

- Формат ответов, ошибки валидации, Bearer, коды `UNAUTHORIZED`/`ACCOUNT_BLOCKED` — как выше. Публичны только `GET /caches` и `GET /caches/by-code/:code`; всё остальное требует Bearer.
- Ответы `/me/*` — `Cache-Control: private, no-store` (кроме `/me/galaxy`, см. ниже).
- Координаты: `lat` — число −90…90, `lng` — −180…180, `accuracy` — метры, число 0…10000. **Тела запросов с координатами не пишутся в логи; координаты не передаются в query** (кроме `bbox` публичной области карты, это не положение пользователя).
- `bbox` = `minLng,minLat,maxLng,maxLat` (4 числа через запятую, десятичные). Неверный порядок, пересечение 180° или NaN — 400 `VALIDATION_ERROR` (поле `bbox`).
- Геолокация по IP на сервере не используется ни для какой функции.
- Логи: `lat`/`lng` в query и теле запроса не пишутся (pino: query вырезан, в URL значения `lat`/`lng` заменяются на `[redacted]`, тело не логируется).
- **Жёсткое правило (G-1…G-7 из FEATURE_SOUNDTRACK §0):** клиент не вызывает геолокацию и не шлёт координаты, пока гео-память выключена; для тайников — только по явному действию, разово. Сервер дополнительно защищается: при `enabled = false` координаты в `listen` игнорируются, `nearby` отвечает 409 `GEO_DISABLED`.
- Лимиты частоты (скользящее окно в памяти процесса, ключ — пользователь, для публичных — IP): см. таблицу в конце раздела.

## Galaxy

### GET /api/me/galaxy

Реализовано. Данные «Музыкальной галактики» текущего пользователя (только свои). Координат нет: раскладку считает клиент по хэшам.

Параметры: `limit` — 1…5000 (по умолчанию 5000). Некорректное значение — 400 `VALIDATION_ERROR`.

Ответ `200` (пустая коллекция — те же поля с пустыми массивами):

```json
{
  "data": {
    "stars": [
      {
        "track": {
          "id": 7, "title": "Летать", "artist": { "id": 2, "name": "Волна" },
          "coverThumbUrl": "/media/covers/jamendo/4_thumb.jpg", "source": "jamendo"
        },
        "plays": 27, "lastPlayedAt": "2026-10-27T18:00:00.000Z",
        "genre": "rock", "liked": true, "constellationId": "rock"
      }
    ],
    "edges": [{ "a": 7, "b": 9, "weight": 4, "kind": "listen" }],
    "constellations": [{ "id": "rock", "genre": "rock", "name": "Рок", "starCount": 23 }],
    "artistClusters": [{ "artistId": 2, "name": "Волна", "constellationId": "rock", "starCount": 5 }],
    "nebulae": [{ "id": 12, "title": "Для бега", "trackIds": [7, 9] }]
  },
  "meta": { "total": 5300, "returned": 5000, "truncated": true, "generatedAt": "2026-10-31T10:00:00.000Z" }
}
```

Правила:

- Звёзды — уникальные видимые треки из лайков (`value = 1`), `listens` за 365 дней и треков собственных плейлистов. `track` — минимальный вид (`id`, `title`, `artist` = главный артист, `coverThumbUrl`, `source`, `isPreview` только у `deezer`); полные `TrackDto` — через `GET /api/tracks?ids=`. `plays` — число прослушиваний трека пользователем, `lastPlayedAt` — `null`, если не слушал, `genre` — slug первого жанра или `null`.
- При `total > limit` — отбор по `plays` убыв., `lastPlayedAt` убыв., `liked`, `id`.
- `edges` (`a < b`, дублей нет, ≤ 3 ребра на звезду, только между возвращёнными звёздами). Приоритет: `listen` (подряд прослушанные разные треки с интервалом ≤ 30 мин за 365 дней, `weight` = число пар), затем `artist` (общий главный артист), затем `playlist` (общий плейлист); для `artist`/`playlist` звёзды группы соединяются цепочкой, `weight = 1`.
- `constellations` — по жанру (`id` = slug жанра, `other` для треков без жанра), порядок: `starCount` убыв., затем `id`. `artistClusters` — артисты с ≥ 2 звёзд внутри созвездия. `nebulae` — собственные плейлисты (с хотя бы одной звездой), `trackIds` — только возвращённые звёзды.
- `Cache-Control: private, max-age=60`, `ETag` (хэш тела), `Vary: Accept-Encoding`; `If-None-Match` → `304`. Ответ сжимается gzip при `Accept-Encoding: gzip`; цель — ≤ 400 КБ на 5000 звёзд.

Ошибки: 400 `VALIDATION_ERROR`, 401.

## Гео-память

Объекты:

`GeoSettingsDto`:

```json
{
  "enabled": false,
  "precision": "precise",
  "consentVersion": null,
  "consentAt": null,
  "homeZones": [{ "lat": 55.7951, "lng": 49.1064, "radiusM": 300 }],
  "currentConsentVersion": "2026-11-01"
}
```

`precision`: `precise` (geohash 7, ~150 м) · `approx` (geohash 6, ~1 км). Координаты зон возвращаются округлёнными до центра ячейки geohash 7.

### GET /api/me/geo-memory/settings

Ответ `200`: `{ data: GeoSettingsDto }`. Для пользователя, ни разу не включавшего функцию: `enabled = false`, `consentVersion = null`, `homeZones = []`. Вызов **не** требует и не содержит координат.

### PUT /api/me/geo-memory/settings

Полная замена. Тело:

```json
{ "enabled": true, "precision": "approx", "consentVersion": "2026-11-01", "homeZones": [{ "lat": 55.79, "lng": 49.1, "radiusM": 300 }] }
```

| Поле | Правила |
| --- | --- |
| `enabled` | boolean |
| `precision` | `precise` · `approx` |
| `consentVersion` | обязателен при `enabled = true`: строка, равная `currentConsentVersion`; при `false` игнорируется |
| `homeZones` | 0…5; `radiusM` — целое 200…1000 |

Поведение: `enabled: false → true` фиксирует `consent_at = now()` и версию. `enabled: true → false` не стирает записи (для стирания — `DELETE`). Центры домашних зон огрубляются до центра ячейки geohash 7; старые записи внутри новых зон не удаляются (удаление по зонам — не реализовано). Данные пользователя до первого `PUT` не создаются.

Ответ `200`: `{ data: GeoSettingsDto }`. Ошибки: 400 `VALIDATION_ERROR`; 409 `GEO_CONSENT_OUTDATED` (версия не равна текущей); 401.

### Расширение POST /api/tracks/:id/listen

В тело добавляется необязательное поле `geo`:

```json
{ "secondsPlayed": 42, "source": "album", "geo": { "lat": 55.7961, "lng": 49.1089, "accuracy": 35 } }
```

- Клиент включает `geo` **только если** гео-память включена, разрешение выдано и положение получено разовым запросом за ≤ 3 с (иначе поле опускается).
- Сервер записывает место только если выполнены **все** условия: `settings.enabled = true`; прослушивание `counted = true`; точка вне домашних зон; `accuracy ≤ 2000`. Иначе поле молча игнорируется (это не ошибка). При `enabled = false` `geo` не обрабатывается и не логируется; `geoSkipped = "disabled"`.
- Запись: центр ячейки geohash длины 7 (`precise`) или 6 (`approx`); исходные `lat/lng/accuracy` не сохраняются и не логируются.
- Схема `geo`: `lat`, `lng` обязательны, `accuracy` необязательно; неверные числа — 400 `VALIDATION_ERROR` (`geo.lat`…). Лишние поля запрещены.
- Значение `source = place` (саундтрек места) пока не добавлено — планируется отдельно.
- Ответ дополняется: `{ "recorded": true, "counted": true, "geoRecorded": true, "geoSkipped": "disabled" | "not_counted" | "home_zone" | "low_accuracy" }` — `geoRecorded` и `geoSkipped` присутствуют только если в запросе было `geo`; без `geo` ответ прежний.

### GET /api/me/geo-memory

Кластеры мест в прямоугольнике (записи только текущего пользователя). Параметры:

| Параметр | Значение |
| --- | --- |
| `bbox` | обязательно; ширина ≤ 180° |
| `zoom` | целое 1…19 (по умолчанию 10); длина geohash-префикса: ≤ 9 → 4; 10–12 → 5; 13–14 → 6; ≥ 15 → 7 |
| `from`, `to` | ISO-даты (включительно/исключительно), необязательно |

Ответ `200`:

```json
{
  "data": {
    "places": [
      { "geohash": "ucfv0", "lat": 55.79, "lng": 49.12, "listenCount": 34, "trackCount": 12, "lastListenedAt": "2026-09-01T12:00:00.000Z",
        "topTracks": [{ "id": 7, "title": "Летать", "artistName": "Волна", "count": 5 }] }
    ]
  },
  "meta": { "zoom": 12, "prefixLength": 5, "truncated": false }
}
```

До 300 мест (по убыванию `listenCount`, `meta.truncated`). Если `enabled = false`, функция недоступна для **записи**, но уже сохранённые данные пользователя остаются читаемыми (US-41/44); чужие данные недоступны никак.

### GET /api/me/geo-memory/place

`geohash` (query, обязательный) — 1…7 символов `[0-9b-hjkmnp-z]`. Параметры: `from`, `to`, `page`, `limit` (1…50). Ответ `200`: `{ data: [{ "track": TrackDto, "listenCount": 9, "lastListenedAt": "…" }], meta: { page, limit, total } }` — по `listenCount` убыв. Невидимые треки скрыты. Для запуска «саундтрека места» клиент берёт первую страницу (до 50) и ставит в очередь, `source = place`.

### GET /api/me/geo-memory/nearby

Подсказка «Ты здесь уже был». Query: `lat`, `lng` (разовое положение; значения в логи не попадают, ответ `no-store`).

- `enabled = false` (в том числе пользователь без настроек) → 409 `GEO_DISABLED` (координаты не обрабатываются).
- Ищутся записи в той же ячейке и её соседях (geohash длины 6 для `approx`, 7 для `precise`); место должно иметь ≥ 3 прослушиваний; координата в домашней зоне → `data: null`.
- Выбирается месяц с наибольшим числом прослушиваний, отличный от текущего.

Ответ `200`: `{ "data": { "place": { "geohash": "ucfv0q8", "lat": …, "lng": … }, "memory": { "month": "2026-05", "listenCount": 9, "tracks": [TrackDto, TrackDto, TrackDto] } } }` или `{ "data": null }`. Не чаще одного непустого ответа раз в 6 часов на пользователя (`GEO_NEARBY_COOLDOWN_HOURS`, память процесса); в остальное время — `{ "data": null }`.

### GET /api/me/geo-memory/export

`200`, `Content-Type: application/json`, `Content-Disposition: attachment; filename="volna-geo-memory.json"`. Тело: `{ exportedAt, settings, homeZones, records: [{ listenedAt, trackId, geohash, lat, lng, precision }] }`. Лимит: 1 запрос в минуту (в тестовом окружении отключён).

### DELETE /api/me/geo-memory

«Выключить и стереть всё» одним запросом: физически удаляет все записи `geo_memory` пользователя, ставит `enabled = false`, удаляет домашние зоны и сбрасывает согласие. Ответ `204`; идемпотентен. Автоочистки нет: записи хранятся, пока пользователь сам не удалит. Не влияет на `listens` и `play_count`.

### Ошибки гео-памяти

| HTTP | code | Когда |
| --- | --- | --- |
| 400 | `VALIDATION_ERROR` | координаты, `bbox`, `zoom`, `homeZones` |
| 409 | `GEO_DISABLED` | `nearby` при выключенной настройке |
| 409 | `GEO_CONSENT_OUTDATED` | версия согласия не равна текущей |

## Тайники

Объекты:

`CachePublicDto` (карта, без авторизации):

```json
{ "id": 31, "publicLat": 55.7962, "publicLng": 49.1081, "radiusM": 100, "mode": "multi", "findsCount": 3,
  "expiresAt": "2026-12-01T00:00:00.000Z", "authorName": null, "foundByMe": false, "shareCode": "k3Xp9QwA2Lc" }
```

`authorName` — `null` для анонимного тайника; `foundByMe` — только при наличии Bearer. Точная позиция, трек и послание не входят.

`CacheOwnerDto` (автору) = публичные поля + `message`, `track: TrackDto`, `lat`, `lng` (точные), `isAnonymous`, `status`, `reportsCount`, `createdAt`, `hiddenReason?`.

`CacheOpenedDto`: `{ "cache": { "id": 31, "message": "…", "author": { "username": "anna", "displayName": "Аня" } | null, "track": TrackDto | null, "findsCount": 4 }, "firstFind": true }`.

Параметры: `R = 50 м` (`CACHE_OPEN_RADIUS_M`), публичный круг 100 м, `accuracy` для открытия ≤ 30 м (`CACHE_MAX_ACCURACY_M`), для создания ≤ 50 м, свежесть позиции ≤ 30 с, предельная скорость 55 м/с — всё в конфигурации.

### POST /api/caches

Тело: `{ "trackId": 7, "message": "Выбери закат", "lat": 55.7961, "lng": 49.1089, "accuracy": 12, "mode": "multi", "expiresInDays": 30, "isAnonymous": true }`.

| Поле | Правила |
| --- | --- |
| `trackId` | видимый трек |
| `message` | trim, 0…280, без управляющих символов, без `http`/`www.`/доменных ссылок |
| `lat`, `lng`, `accuracy` | обязательны; `accuracy ≤ 50` |
| `mode` | `once` · `multi` |
| `expiresInDays` | целое 1…90, по умолчанию 30 |
| `isAnonymous` | boolean, по умолчанию `false` |

Ответ `201`: `{ data: CacheOwnerDto }`. Ошибки: 400, 401, 403, 404 `NOT_FOUND` (трек), 409 `CACHE_ACTIVE_LIMIT` (20 активных), 422 `CACHE_ACCURACY_LOW`, 422 `CACHE_FORBIDDEN_ZONE`, 429 `CACHE_DAILY_LIMIT` (5 за 24 ч, `Retry-After`).

### GET /api/caches?bbox=

Публичный. Параметры: `bbox` (обязателен, ширина и высота ≤ 0.5°). Возвращаются только `active`, не истёкшие, не закрытые. До 200 меток; `meta = { truncated }`. Ответ `200`: `{ data: CachePublicDto[], meta }`. `publicLat/publicLng` — центр круга: реальная точка, смещённая на 0…80 м детерминированно (`HMAC(секрет, id)`), не меняется между запросами. `Cache-Control: public, max-age=30`. Ошибки: 400.

### GET /api/caches/by-code/:code

Публичный. Для ссылки-приглашения: `{ data: { cache: CachePublicDto } }` без `foundByMe`. Скрытый, просроченный, найденный одноразовый, неизвестный код → 404 / 410 (`CACHE_EXPIRED`/`CACHE_EXHAUSTED`).

### POST /api/caches/:id/open

Тело: `{ "lat": 55.7960, "lng": 49.1085, "accuracy": 8, "positionTimestamp": 1761645600000 }` (`positionTimestamp` — `GeolocationPosition.timestamp`, мс). Клиент вызывает только после нажатия «Открыть тайник», с разовым запросом положения.

Порядок проверок (первая сработавшая даёт ошибку):

1. тайник существует и `active`, не истёк, не закрыт; автор ≠ пользователь;
2. лимиты попыток: ≤ 5 неудачных на этот тайник в час и ≤ 30 всего в час;
3. `accuracy ≤ 30`;
4. `positionTimestamp` не старше 30 с и не позже `now + 5 с`;
5. скорость относительно последней попытки пользователя за последний час ≤ 55 м/с;
6. расстояние (гаверсинус до точной позиции) ≤ 50 м.

Успех — `200 { data: CacheOpenedDto }`: запись в `cache_finds` (идемпотентно), `findsCount` +1, для `once` статус `found` (транзакция с блокировкой строки тайника: ровно один победитель). Повторное открытие тем же пользователем — тот же ответ, `firstFind: false`. Каждая попытка (кроме отказов по пп. 1–2) пишется в `cache_open_attempts` (хранится 7 дней).

Ошибки: 400; 401; 403 `ACCOUNT_BLOCKED`; 403 `CACHE_TOO_FAR` (в `error.details` — `distanceM`, округлено до 10 м); 403 `CACHE_SPEED_SUSPECT`; 404 `NOT_FOUND`; 409 `CACHE_OWN`; 410 `CACHE_EXPIRED`; 410 `CACHE_EXHAUSTED`; 422 `CACHE_ACCURACY_LOW`; 422 `CACHE_POSITION_STALE`; 429 `CACHE_ATTEMPTS_LIMIT`.

Предел защиты: проверки не отличают подделку, правдоподобную по всем показателям (см. FEATURE_SOUNDTRACK §5.2).

### GET /api/caches/mine

Свои тайники (любой статус, кроме `removed`), новые сверху, `page`/`limit`. `{ data: CacheOwnerDto[], meta }`.

### GET /api/caches/:id/finds

Только автор (чужой/несуществующий — 404). `{ data: [{ "user": { "username", "displayName", "avatarUrl" }, "foundAt": "…" }], meta: { page, limit, total } }`.

### DELETE /api/caches/:id

Автор снимает тайник: `204`, статус `removed`. Чужой/несуществующий — 404; повтор — 204.

### POST /api/caches/:id/report

Тело: `{ "reason": "unsafe_place", "comment": "На территории школы" }`; `reason` — `spam` · `abuse` · `unsafe_place` · `personal_data` · `other`; `comment` до 500. Видимый (`active`) тайник. Ответ `201 { data: { reported: true } }`; повторная жалоба того же пользователя — `200`. При 3 открытых жалобах от разных пользователей статус автоматически `hidden`. Ошибки: 400, 401, 404, 409 `CACHE_OWN`.

### POST /api/admin/caches/:id/hide · /restore

Роли `moderator`, `admin` (иначе 403 `FORBIDDEN`). `hide` — тело `{ "reason": "…" }` (1…500); `restore` — без тела. Ответ `200 { data: CacheOwnerDto }`. Ошибки: 404, 409 `INVALID_STATUS`.

### Ошибки тайников

| HTTP | code | Когда |
| --- | --- | --- |
| 403 | `CACHE_TOO_FAR` | расстояние > 50 м |
| 403 | `CACHE_SPEED_SUSPECT` | скорость между попытками > 55 м/с |
| 409 | `CACHE_OWN` | действие над собственным тайником |
| 409 | `CACHE_ACTIVE_LIMIT` | 20 активных |
| 410 | `CACHE_EXPIRED` / `CACHE_EXHAUSTED` | срок истёк / одноразовый уже найден |
| 422 | `CACHE_ACCURACY_LOW` | `accuracy` выше порога |
| 422 | `CACHE_POSITION_STALE` | позиция старше 30 с |
| 422 | `CACHE_FORBIDDEN_ZONE` | запретная зона |
| 429 | `CACHE_DAILY_LIMIT` / `CACHE_ATTEMPTS_LIMIT` | лимиты создания / попыток |

## Лимиты частоты раздела (по умолчанию)

| Эндпоинт | Лимит |
| --- | --- |
| `GET /me/galaxy` | 30 / мин |
| `GET /caches` (публичный, по IP) | 60 / мин |
| `GET /caches/by-code/:code` | 30 / мин по IP |
| `POST /caches` | 5 / 24 ч (бизнес-лимит) + 10 / мин |
| `POST /caches/:id/open` | 5 неудач/час на тайник, 30 попыток/час |
| `POST /caches/:id/report` | 20 / час |
| `GET /me/geo-memory*`, `POST …/nearby` | 60 / мин |
| `GET /me/geo-memory/export` | 1 / мин |

Превышение — `429 RATE_LIMITED` с `Retry-After` (или специфичный код из таблицы выше).

## Карта (конфигурация клиента)

`VITE_MAP_TILE_URL`, `VITE_MAP_ATTRIBUTION` — адрес растровых тайлов и подпись (по умолчанию OpenStreetMap, «© OpenStreetMap contributors»). Подробности и запасные провайдеры: FEATURE_SOUNDTRACK §6.
