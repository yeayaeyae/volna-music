# Бизнес-процессы (BPMN в mermaid)

Нотация упрощённая: `flowchart` с дорожками-подграфами по участникам; ромб — шлюз (условие); скруглённые узлы — начало/конец; `[[...]]` — подпроцесс. Правила и коды ошибок — в [USER_STORIES.md](USER_STORIES.md) (раздел 3), эндпоинты — в [API.md](API.md).

Участники: **Пользователь** (слушатель/артист), **Web** (SPA), **API**, **БД**, **Яндекс ID**, **Worker**, **MinIO**, **Модератор**.

## 1. Регистрация и вход по email

Истории: US-01, US-02, US-07. Токены: access 15 мин в теле ответа, refresh 30 дней в cookie `volna_rt`.

```mermaid
flowchart TD
  subgraph U["Пользователь"]
    U1(["Открывает форму"])
    U2["Вводит email, пароль и имя при регистрации"]
    U9["Видит сообщение об ошибке"]
  end
  subgraph W["Web (SPA)"]
    W1{"Регистрация или вход?"}
    W2["POST /auth/register"]
    W3["POST /auth/login"]
    W4["Сохраняет accessToken в памяти"]
    W5(["Переход в приложение"])
  end
  subgraph A["API"]
    A0{"Лимит 10 запросов в минуту с IP?"}
    A1["Нормализация и zod-валидация"]
    A2{"Данные валидны?"}
    A3{"Email свободен?"}
    A4["Хэш пароля, генерация username, роль listener"]
    A5["Поиск пользователя по email"]
    A6{"Пароль верен?"}
    A7{"Аккаунт заблокирован?"}
    A8["Создаёт refresh, выдаёт accessToken и cookie volna_rt"]
    E429["429 RATE_LIMITED"]
    E400["400 VALIDATION_ERROR"]
    E409["409 EMAIL_TAKEN"]
    E401["401 INVALID_CREDENTIALS, одинаково для любой причины"]
    E403["403 ACCOUNT_BLOCKED"]
  end
  subgraph D["БД"]
    D1[("users: чтение")]
    D3[("users: запись")]
    D2[("refresh_tokens")]
  end

  U1 --> W1
  W1 -->|Регистрация| U2
  W1 -->|Вход| U2
  U2 --> W2
  U2 --> W3
  W2 --> A0
  W3 --> A0
  A0 -->|Превышен| E429
  A0 -->|Нет| A1
  A1 --> A2
  A2 -->|Нет| E400
  A2 -->|Да, регистрация| A3
  A2 -->|Да, вход| A5
  A3 -->|Занят| E409
  A3 -->|Свободен| A4
  A4 --> D3
  A4 --> A8
  A5 --> D1
  D1 --> A6
  A6 -->|Нет, или пользователя нет| E401
  A6 -->|Да| A7
  A7 -->|Да| E403
  A7 -->|Нет| A8
  A8 --> D2
  D2 --> W4
  W4 --> W5
  E429 --> U9
  E400 --> U9
  E409 --> U9
  E401 --> U9
  E403 --> U9
```

## 2. Вход через Яндекс ID

Истории: US-05, US-07. OAuth authorization code flow; `state` одноразовый, TTL 10 мин.

```mermaid
flowchart TD
  subgraph U["Пользователь"]
    U1(["Нажимает Войти через Яндекс"])
    U2["Разрешает доступ на странице Яндекса"]
    U3["Видит сообщение и ссылку на вход по email"]
  end
  subgraph W["Web (SPA)"]
    W1["GET /auth/yandex/url"]
    W2["Редирект на url авторизации"]
    W3["Страница /auth/yandex/callback читает code и state"]
    W4{"В URL есть error?"}
    W5["POST /auth/yandex/callback с code и state"]
    W6["Сохраняет accessToken, переход в приложение"]
  end
  subgraph A["API"]
    A1["Генерирует state, ставит cookie volna_oauth_state, формирует url"]
    A2{"state валиден и совпал с cookie?"}
    A3["Обмен code на токен Яндекса"]
    A4["Запрос профиля: id, login, email, имя, аватар"]
    A5{"Есть пользователь с этим yandex_id?"}
    A6{"Есть пользователь с этим email?"}
    A7{"У него уже другой yandex_id?"}
    A8["Записывает yandex_id, обнуляет password_hash, отзывает все refresh"]
    A9["Создаёт пользователя: listener, без пароля, username из login"]
    A10["Выдаёт accessToken и cookie volna_rt"]
    E1["400 INVALID_STATE"]
    E2["400 YANDEX_AUTH_FAILED"]
    E3["502 YANDEX_UNAVAILABLE"]
    E4["409 ACCOUNT_CONFLICT"]
  end
  subgraph Y["Яндекс ID"]
    Y1["Экран согласия"]
    Y2{"Пользователь разрешил?"}
    Y3["Сервер OAuth: token и info"]
  end
  subgraph D["БД"]
    D1[("users")]
    D2[("refresh_tokens")]
  end

  U1 --> W1
  W1 --> A1
  A1 --> W2
  W2 --> Y1
  Y1 --> Y2
  Y2 -->|Нет| W3
  Y2 -->|Да| U2
  U2 --> W3
  W3 --> W4
  W4 -->|Да, access_denied| U3
  W4 -->|Нет| W5
  W5 --> A2
  A2 -->|Нет| E1
  A2 -->|Да| A3
  A3 --> Y3
  Y3 -->|invalid_grant| E2
  Y3 -->|Таймаут или 5xx| E3
  Y3 -->|Успех| A4
  A4 --> A5
  A5 -->|Да| A10
  A5 -->|Нет| A6
  A6 -->|Нет| A9
  A6 -->|Да| A7
  A7 -->|Да| E4
  A7 -->|Нет| A8
  A8 --> D1
  A9 --> D1
  D1 --> A10
  A10 --> D2
  D2 --> W6
  E1 --> U3
  E2 --> U3
  E3 --> U3
  E4 --> U3
```

## 3. Продление и завершение сессии

Истории: US-03, US-04, US-06.

```mermaid
flowchart TD
  subgraph W["Web (SPA)"]
    W1(["Запрос с access получил 401 или приложение только открыто"])
    W2["POST /auth/refresh, один вызов на все вкладки"]
    W3["Сохраняет новый accessToken, повторяет запрос"]
    W4(["Показывает страницу входа"])
    W5(["Пользователь нажал Выйти"])
    W6["POST /auth/logout, очистка памяти и кэша"]
  end
  subgraph A["API"]
    A1{"Cookie volna_rt есть и токен известен?"}
    A2{"Токен уже отозван?"}
    A3{"Токен не истёк?"}
    A4["Отзывает старый refresh, создаёт новый, ставит cookie"]
    A5["Отзывает все refresh пользователя, очищает cookie, 401 REFRESH_REUSED"]
    A6["401 REFRESH_INVALID, очищает cookie"]
    A7["Отзывает текущий refresh, очищает cookie, 200"]
  end
  subgraph D["БД"]
    D1[("refresh_tokens: чтение")]
    D2[("refresh_tokens: запись")]
  end

  W1 --> W2
  W2 --> A1
  A1 -->|Нет| A6
  A1 -->|Да| D1
  D1 --> A2
  A2 -->|Да, повторное использование| A5
  A2 -->|Нет| A3
  A3 -->|Нет| A6
  A3 -->|Да| A4
  A4 --> D2
  A4 --> W3
  A5 --> D2
  A5 --> W4
  A6 --> W4
  W5 --> W6
  W6 --> A7
  A7 --> D2
  A7 --> W4
```

## 4. Прослушивание трека

Истории: US-13, US-14, US-19. Аудио идёт напрямую из MinIO, API байты не проксирует.

```mermaid
flowchart TD
  subgraph U["Пользователь"]
    U1(["Нажимает play на треке"])
    U2["Слушает, перематывает, ставит паузу"]
  end
  subgraph W["Web (SPA)"]
    W1["Ставит трек в очередь, запрашивает stream"]
    W2["HTMLAudioElement играет по presigned URL"]
    W3{"Прошло 30 секунд?"}
    W4["POST /tracks/:id/listen с secondsPlayed и source"]
    W5{"Трек закончился?"}
    W6["Следующий трек по очереди, shuffle и repeat"]
    W7["Повторно запрашивает URL при истечении"]
    W8["Показывает сообщение: трек недоступен"]
  end
  subgraph A["API"]
    A1{"Access валиден?"}
    A2{"Трек существует и published?"}
    A3["Формирует presigned URL, TTL 30 мин"]
    A4["Пишет listens, увеличивает play_count"]
    E1["401 UNAUTHORIZED"]
    E2["404 NOT_FOUND"]
  end
  subgraph M["MinIO"]
    M1["Отдаёт аудио по Range 206"]
  end
  subgraph D["БД"]
    D1[("tracks")]
    D2[("listens")]
  end

  U1 --> W1
  W1 --> A1
  A1 -->|Нет| E1
  A1 -->|Да| A2
  A2 --> D1
  A2 -->|Нет| E2
  A2 -->|Да| A3
  A3 --> W2
  W2 --> M1
  M1 --> U2
  U2 --> W3
  W3 -->|Да| W4
  W4 --> A4
  A4 --> D2
  W3 -->|Нет| W5
  W4 --> W5
  W5 -->|Да| W6
  W6 --> W1
  W5 -->|Нет| U2
  M1 -.->|403 URL истёк| W7
  W7 --> W1
  E1 --> W8
  E2 --> W8
```

## 5. Загрузка трека артистом с модерацией

Истории: US-20, US-21. Статусы трека: `processing` → `pending_moderation` → `published` | `rejected` (ошибка обработки — `failed` в статусе загрузки).

```mermaid
flowchart TD
  subgraph AR["Артист"]
    R1(["Выбирает файл, заполняет название и жанры"])
    R2["Видит статус загрузки"]
    R3["Видит причину отклонения и может загрузить исправленный трек"]
    R4(["Трек опубликован"])
  end
  subgraph W["Web (SPA)"]
    W1["POST /uploads, multipart"]
    W2["Опрашивает GET /uploads/:id/status"]
  end
  subgraph A["API"]
    A1{"Роль artist или admin?"}
    A2{"Формат по содержимому, размер до 100 МБ?"}
    A3["Сохраняет оригинал, создаёт трек processing, ставит задачу"]
    A4["Очередь модерации: GET /admin/moderation"]
    A5["approve: статус published"]
    A6["reject с причиной: статус rejected"]
    E1["403 FORBIDDEN"]
    E2["400 или 413: файл недопустим"]
  end
  subgraph WK["Worker (pg-boss + ffmpeg)"]
    K1["Берёт задачу, транскодирует в AAC или MP3"]
    K2{"Успешно?"}
    K3["До 3 повторов, затем статус failed"]
    K4["Сохраняет в audio, статус pending_moderation"]
  end
  subgraph S["MinIO"]
    S1[("audio-original")]
    S2[("audio")]
  end
  subgraph MD["Модератор"]
    M1["Слушает оригинал, проверяет метаданные"]
    M2{"Контент допустим?"}
  end
  subgraph D["БД"]
    D1[("tracks")]
  end

  R1 --> W1
  W1 --> A1
  A1 -->|Нет| E1
  A1 -->|Да| A2
  A2 -->|Нет| E2
  A2 -->|Да| A3
  A3 --> S1
  A3 --> D1
  A3 --> K1
  A3 --> W2
  W2 --> R2
  K1 --> S1
  K1 --> K2
  K2 -->|Нет| K3
  K3 --> D1
  K3 --> R2
  K2 -->|Да| K4
  K4 --> S2
  K4 --> D1
  K4 --> A4
  A4 --> M1
  M1 --> M2
  M2 -->|Да| A5
  M2 -->|Нет| A6
  A5 --> D1
  A5 --> R4
  A6 --> D1
  A6 --> R3
  E1 --> R2
  E2 --> R2
```

Примечание: до публикации трек виден только владельцу и модераторам; в каталог, поиск и «Мою волну» попадают только `published`.
