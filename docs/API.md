# REST API (черновик контракта)

Базовый путь `/api`. Ответ: `{ data, meta }`, ошибка: `{ error: { code, message } }`.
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
