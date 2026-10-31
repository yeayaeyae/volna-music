import type { ParsedLyrics } from '@volna/shared';

export type RepeatMode = 'off' | 'all' | 'one';

/**
 * Откуда запущено воспроизведение. Уходит в `POST /tracks/:id/listen` как `source`
 * (если сервер знает такое значение; см. catalog/listenSource.ts).
 */
export type PlayContext =
  'wave' | 'playlist' | 'album' | 'search' | 'artist' | 'genre' | 'home' | 'collection' | 'history';

/** Сведения о треке каталога (source: 'remote'). */
export interface RemoteTrackInfo {
  /** id трека на сервере */
  trackId: number;
  context: PlayContext;
  artistSlug?: string;
  albumId?: number;
  license?: string;
  attribution?: string;
  /** Источник (jamendo, audius...) и ссылка на трек у источника. */
  source?: string;
  sourceUrl?: string;
  /** Превью (Deezer, 30 с): короткий отрывок, полную версию слушают у внешних сервисов. */
  isPreview?: boolean;
  listenLinks?: { yandex?: string; vk?: string; spotify?: string };
}

/**
 * Универсальный трек плеера. Источник звука получаем лениво через getSrc:
 * для локальных файлов это object URL, для треков каталога — короткоживущая ссылка на поток.
 */
export interface PlayerTrack {
  id: string;
  title: string;
  artist: string;
  album?: string;
  durationSec?: number;
  coverUrl?: string;
  /** Превью обложки (80-160 px) для диска острова и акцента; без него берётся coverUrl. */
  coverThumbUrl?: string;
  source: 'local' | 'remote';
  getSrc: () => Promise<string>;
  /** Только для remote. */
  remote?: RemoteTrackInfo;
  /** Только для local: текст песни из тегов или парного .lrc (null - текста нет). */
  getLyrics?: () => Promise<ParsedLyrics | null>;
  /** Ссылка из getSrc ещё действительна (нет — перед play перезапрашиваем). Без метода считается вечной. */
  isSrcFresh?: () => boolean;
  /** Забыть закэшированную ссылку (после ошибки загрузки). */
  invalidateSrc?: () => void;
}
