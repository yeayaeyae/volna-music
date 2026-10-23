# REST API (черновик контракта)

Базовый путь `/api`. Ответ: `{ data, meta }`, ошибка: `{ error: { code, message, details? } }`. Подробный контракт Auth и Settings — ниже (раздел «Общие правила» и далее).
Списки — пагинация `?page=&limit=`, в `meta` — `{ page, limit, total }`.

| Группа     | Эндпоинты                                                                                                                                                                | Назначение                           |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------ |
| Auth       | `POST /auth/register` · `POST /auth/login` · `POST /auth/refresh` · `POST /auth/logout` · `GET /auth/yandex/url` · `POST /auth/yandex/callback` · `GET /auth/me`         | Вход по email и через Яндекс ID      |
| Search     | `GET /search?q=&type=track,album,artist,playlist`                                                                                                                        | Единый поиск                         |
| Tracks     | `GET /tracks` · `GET /tracks/:id` · `GET /tracks/:id/stream` · `POST /tracks/:id/listen`                                                                                 | Каталог и стриминг                   |
| Albums     | `GET /albums/:id` · `POST/PATCH/DELETE /albums` (артист)                                                                                                                 | Альбомы                              |
| Artists    | `GET /artists/:slug` · `GET /artists/:slug/tracks` · `POST/DELETE /artists/:id/follow`                                                                                   | Страницы артистов, подписки          |
| Genres     | `GET /genres` · `GET /genres/:slug/tracks`                                                                                                                               | Жанры                                |
| Library    | `GET /me/likes` · `PUT/DELETE /tracks/:id/like` · `PUT /tracks/:id/dislike` · `GET /me/history` · `GET /me/following`                                                    | Коллекция пользователя               |
| Playlists  | `GET/POST /playlists` · `GET/PATCH/DELETE /playlists/:id` · `POST /playlists/:id/tracks` · `DELETE /playlists/:id/tracks/:trackId` · `PATCH /playlists/:id/tracks/order` | Плейлисты                            |
| Wave       | `GET /wave?seed=genre:rock`                                                                                                                                              | «Моя волна» — порция рекомендаций    |
| Social     | `GET/POST /tracks/:id/comments` · `DELETE /comments/:id` · `PUT/DELETE /tracks/:id/repost` · `GET /users/:username` · `GET /feed`                                        | Комментарии, репосты, профили, лента |
| Uploads    | `POST /uploads` (multipart) · `GET /uploads/:id/status`                                                                                                                  | Загрузка треков артистом             |
| Moderation | `GET /admin/moderation` · `POST /admin/tracks/:id/approve` · `POST /admin/tracks/:id/reject` · `GET /admin/reports`                                                      | Модерация                            |
| Admin      | `POST /admin/import/jamendo` · `GET /admin/users` · `PATCH /admin/users/:id` · `GET /admin/stats`                                                                        | Администрирование                    |
| Health     | `GET /health`                                                                                                                                                            | Доступность API, БД и MinIO          |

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
