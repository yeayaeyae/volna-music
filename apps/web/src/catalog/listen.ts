import type { ListenSourceDto } from '@volna/shared';
import { apiRequest } from '../api/client';
import { getListenGeo } from '../geo/record';
import type { PlayContext } from '../player/types';

/**
 * Значение `source` для POST /tracks/:id/listen. Контексты запуска клиента совпадают с LISTEN_SOURCES
 * из packages/shared, поэтому значение уходит как есть. Расхождение ловит типизация: если в PlayContext
 * появится контекст, которого нет в LISTEN_SOURCES, это ошибка компиляции.
 */
export function toListenSource(context: PlayContext): ListenSourceDto {
  return context;
}

/** Отправляет отчёт о прослушивании. Ошибки не мешают музыке: просто пропускаем. */
export async function postListen(
  trackId: number,
  secondsPlayed: number,
  context: PlayContext,
): Promise<void> {
  try {
    // пока гео-память выключена, это мгновенный undefined без обращения к геолокации
    const geo = await getListenGeo();
    await apiRequest(`/tracks/${trackId}/listen`, {
      method: 'POST',
      json: {
        secondsPlayed: Math.max(0, Math.floor(secondsPlayed)),
        source: toListenSource(context),
        ...(geo ? { geo } : {}),
      },
    });
  } catch {
    /* сеть или сервер недоступны — прослушивание не засчитается, воспроизведение не страдает */
  }
}
