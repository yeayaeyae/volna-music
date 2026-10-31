import { z } from 'zod';
import { geoPointSchema } from './geo.js';

// Контракт стриминга и прослушиваний (docs/API.md, раздел Media).

/** Прослушивание засчитывается в play_count, начиная с этого числа секунд. */
export const LISTEN_COUNT_THRESHOLD_SEC = 30;
/** Не чаще одной записи для пары (пользователь, трек) за это окно. */
export const LISTEN_DEDUP_WINDOW_SEC = 30;
/** Верхняя граница secondsPlayed (сутки) - защита от мусора. */
export const LISTEN_MAX_SECONDS = 86_400;

/** Контексты запуска прослушивания (listens.source; CHECK - миграция 20261028000001-listen-sources-collection-history). */
export const LISTEN_SOURCES = [
  'wave',
  'playlist',
  'album',
  'artist',
  'genre',
  'search',
  'home',
  'collection',
  'history',
] as const;
export type ListenSourceDto = (typeof LISTEN_SOURCES)[number];

export const listenBodySchema = z.object({
  secondsPlayed: z
    .number({ error: 'Поле «secondsPlayed» должно быть числом' })
    .int('Поле «secondsPlayed» должно быть целым')
    .min(0, 'Поле «secondsPlayed» не может быть отрицательным')
    .max(LISTEN_MAX_SECONDS, `Поле «secondsPlayed» не больше ${LISTEN_MAX_SECONDS}`),
  source: z.enum(LISTEN_SOURCES, {
    error: `Поле «source» должно быть одним из: ${LISTEN_SOURCES.join(', ')}`,
  }),
  /** Только при включённой гео-памяти; сервер огрубляет и не хранит исходные координаты. */
  geo: geoPointSchema.optional(),
});
export type ListenBody = z.infer<typeof listenBodySchema>;

/** Ответ GET /tracks/:id/stream-url. */
export interface StreamUrlResponse {
  /** относительный URL для audio.src */
  url: string;
  /** ISO-время окончания действия ссылки */
  expiresAt: string;
}

/** Ответ POST /tracks/:id/listen. */
export interface ListenResponse {
  /** запись в listens создана */
  recorded: boolean;
  /** play_count увеличен */
  counted: boolean;
  /** только если в запросе было `geo` */
  geoRecorded?: boolean;
  geoSkipped?: 'disabled' | 'not_counted' | 'home_zone' | 'low_accuracy';
}
