import { hasLyricsText, type ParsedLyrics } from '@volna/shared';
import { queryOptions, useQuery } from '@tanstack/react-query';
import { localLyricsKey } from '../local/localLibraryStore';
import type { PlayerTrack } from '../player/types';
import { getTrackLyrics } from './api';

/** Текст трека каталога. `null` в кэше - «текста нет» (404), это состояние тоже кэшируется. */
export const lyricsQuery = (trackId: number) =>
  queryOptions({
    queryKey: ['lyrics', trackId],
    queryFn: ({ signal }) => getTrackLyrics(trackId, signal),
    staleTime: 5 * 60_000,
  });

export type LyricsStatus = 'idle' | 'loading' | 'ready' | 'none';

export interface TrackLyricsState {
  status: LyricsStatus;
  lyrics: ParsedLyrics | null;
}

/**
 * Есть ли текст у трека и сам текст. Трек каталога - запрос к API (404 = нет текста),
 * локальный - IndexedDB (теги файла или парный .lrc). Ошибка сети считается «текста нет»:
 * кнопка просто неактивна, а при следующем открытии запрос повторится.
 */
export function useTrackLyrics(track: PlayerTrack | undefined): TrackLyricsState {
  const remoteId = track?.remote?.trackId;
  const localId = track?.source === 'local' ? track.id.replace(/^local:/, '') : undefined;
  const getLocal = track?.getLyrics;

  const remote = useQuery({ ...lyricsQuery(remoteId ?? 0), enabled: remoteId !== undefined });
  const local = useQuery({
    queryKey: localLyricsKey(localId ?? ''),
    queryFn: async () => (await getLocal?.()) ?? null,
    enabled: localId !== undefined && getLocal !== undefined,
    staleTime: Infinity,
  });

  const query = remoteId !== undefined ? remote : local;
  if (remoteId === undefined && (localId === undefined || getLocal === undefined)) {
    return { status: 'idle', lyrics: null };
  }
  if (query.isPending) return { status: 'loading', lyrics: null };
  const data = query.data;
  if (!data || !hasLyricsText(data)) return { status: 'none', lyrics: null };
  return { status: 'ready', lyrics: { format: data.format, lines: data.lines } };
}
