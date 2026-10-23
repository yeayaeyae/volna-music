export type RepeatMode = 'off' | 'all' | 'one';

/**
 * Универсальный трек плеера. Источник звука получаем лениво через getSrc:
 * для локальных файлов это object URL, позже для серверных — presigned URL.
 */
export interface PlayerTrack {
  id: string;
  title: string;
  artist: string;
  album?: string;
  durationSec?: number;
  coverUrl?: string;
  source: 'local' | 'remote';
  getSrc: () => Promise<string>;
}
