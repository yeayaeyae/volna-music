# Модель данных (укрупнённая ERD)

```mermaid
erDiagram
  USERS ||--o| ARTISTS : "может быть"
  USERS ||--o{ PLAYLISTS : владеет
  USERS ||--o{ LIKES : ставит
  USERS ||--o{ LISTENS : слушает
  USERS ||--o{ COMMENTS : пишет
  USERS ||--o{ FOLLOWS : подписывается
  ARTISTS ||--o{ ALBUMS : выпускает
  ARTISTS ||--o{ TRACK_ARTISTS : участвует
  ALBUMS ||--o{ TRACKS : содержит
  TRACKS ||--o{ TRACK_ARTISTS : ""
  TRACKS }o--o{ GENRES : "track_genres"
  PLAYLISTS ||--o{ PLAYLIST_TRACKS : ""
  TRACKS ||--o{ PLAYLIST_TRACKS : ""
  TRACKS ||--o{ COMMENTS : ""
  TRACKS ||--o{ REPOSTS : ""
```

## Таблицы

| Таблица                        | Ключевые поля                                                                                                                                                                                                       |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| users                          | id, email (unique, null для OAuth-only), password_hash, yandex_id (unique), display_name, username (unique), avatar_url, role (`listener` / `artist` / `moderator` / `admin`), created_at                           |
| refresh_tokens                 | id, user_id FK, token_hash, expires_at, revoked_at                                                                                                                                                                  |
| artists                        | id, user_id FK (null для импортированных), name, slug, bio, avatar_url, source (`local` / `jamendo`), external_id                                                                                                   |
| albums                         | id, artist_id FK, title, cover_key, release_date, type (`album` / `single` / `ep`)                                                                                                                                  |
| tracks                         | id, album_id FK (null), title, duration_sec, audio_key, original_key, status (`processing` / `pending_moderation` / `published` / `rejected`), source, external_id, license, attribution, play_count, search_vector |
| track_artists                  | track_id FK, artist_id FK, role (`main` / `feat`)                                                                                                                                                                   |
| genres / track_genres          | id, name, slug / track_id, genre_id                                                                                                                                                                                 |
| playlists                      | id, owner_id FK, title, description, cover_key, is_public                                                                                                                                                           |
| playlist_tracks                | playlist_id FK, track_id FK, position, added_at                                                                                                                                                                     |
| likes                          | user_id FK, track_id FK, value (`1` лайк / `-1` дизлайк для волны), created_at                                                                                                                                      |
| saved_albums / saved_playlists | user_id FK, album_id / playlist_id FK                                                                                                                                                                               |
| follows                        | follower_id FK, artist_id FK (или followee_user_id)                                                                                                                                                                 |
| listens                        | id, user_id FK, track_id FK, listened_at, seconds_played, source (`wave` / `playlist` / `album` / `search`)                                                                                                         |
| comments                       | id, user_id FK, track_id FK, body, timestamp_sec (комментарий к моменту трека, как в SoundCloud), status                                                                                                            |
| reposts                        | user_id FK, track_id FK, created_at                                                                                                                                                                                 |
| reports                        | id, reporter_id FK, target_type, target_id, reason, status                                                                                                                                                          |

## Правила

- Трек виден в каталоге только со статусом `published`.
- Прослушивание засчитывается в `play_count` после 30 секунд.
- Пара (user_id, track_id) в likes и reposts уникальна.
- Удаление артиста — мягкое (soft delete), чтобы не ломать плейлисты пользователей.
