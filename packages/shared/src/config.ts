// Публичный конфиг сервера (контракт: docs/API.md, раздел Config).

export interface PublicConfigDto {
  /** вход через Яндекс ID настроен на сервере */
  yandexEnabled: boolean;
  /** импорт плейлистов Spotify по ссылке настроен на сервере */
  spotifyImportEnabled: boolean;
}
