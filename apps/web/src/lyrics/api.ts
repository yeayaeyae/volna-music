import type { LyricsDto } from '@volna/shared';
import { apiRequest, ApiRequestError } from '../api/client';

/**
 * Текст трека каталога (`GET /tracks/:id/lyrics`, публичный). 404 - не ошибка, а «текста нет»:
 * возвращаем null, чтобы TanStack Query закэшировал это состояние и кнопка не дёргала сервер повторно.
 */
export async function getTrackLyrics(
  trackId: number,
  signal?: AbortSignal,
): Promise<LyricsDto | null> {
  try {
    const { data } = await apiRequest<LyricsDto>(`/tracks/${trackId}/lyrics`, {
      auth: false,
      ...(signal && { signal }),
    });
    return data;
  } catch (e) {
    if (e instanceof ApiRequestError && e.status === 404) return null;
    throw e;
  }
}
