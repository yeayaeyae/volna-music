import { z } from 'zod';
import { decodeHtmlEntities } from '../lib/html-entities.js';

/**
 * Клиент Audius API v1 (https://docs.audius.org): ключ не нужен, обязателен app_name.
 * Таймаут на запрос, повторы с экспоненциальной паузой на 429 / 5xx / сеть, минимальная пауза между
 * запросами. fetch, sleep и часы подменяются в тестах.
 */

export const AUDIUS_BASE_URL = 'https://api.audius.co/v1';
export const AUDIUS_APP_NAME = 'volna';

export type AudiusErrorKind = 'rate_limited' | 'unavailable' | 'api' | 'bad_response';

export class AudiusError extends Error {
  constructor(
    public readonly kind: AudiusErrorKind,
    message: string,
    public readonly status?: number,
  ) {
    super(message);
    this.name = 'AudiusError';
  }
}

const str = z.string().catch('');
const idLike = z.union([z.string(), z.number()]).transform(String);
const imageSet = z
  .object({ '150x150': str, '480x480': str, '1000x1000': str })
  .partial()
  .nullish()
  .catch(null);

const rawTrackSchema = z.object({
  id: idLike,
  title: str,
  duration: z.coerce.number().catch(0),
  genre: z.string().nullish().catch(null),
  release_date: z.string().nullish().catch(null),
  created_at: z.string().nullish().catch(null),
  permalink: str,
  is_streamable: z.boolean().catch(false),
  is_delete: z.boolean().catch(false),
  is_unlisted: z.boolean().catch(false),
  is_premium: z.boolean().catch(false),
  stream_conditions: z.unknown().nullish(),
  artwork: imageSet,
  user: z
    .object({
      id: idLike,
      name: str,
      handle: str,
      profile_picture: imageSet,
    })
    .nullish()
    .catch(null),
});

export interface AudiusTrack {
  id: string;
  title: string;
  durationSec: number;
  genre: string;
  releaseDate: string | null;
  permalink: string;
  streamable: boolean;
  /** причина, по которой трек нельзя импортировать: удалён, скрыт, платный или gated */
  restricted: boolean;
  artwork480: string | null;
  artwork150: string | null;
  artistId: string;
  artistName: string;
  artistHandle: string;
  avatar480: string | null;
}

const httpsOrNull = (value: string | undefined | null) =>
  value && /^https:\/\//i.test(value) ? value.slice(0, 1000) : null;

/** Разбор элемента data; null - нет id, названия или артиста. */
export function parseAudiusTrack(raw: unknown): AudiusTrack | null {
  const parsed = rawTrackSchema.safeParse(raw);
  if (!parsed.success) return null;
  const t = parsed.data;
  if (!t.id || !t.title.trim() || !t.user || !t.user.id || !(t.user.name || t.user.handle)) {
    return null;
  }
  const date = t.release_date ?? t.created_at ?? '';
  const iso = /^(\d{4}-\d{2}-\d{2})/.exec(date)?.[1] ?? null;
  return {
    id: t.id,
    title: decodeHtmlEntities(t.title.trim()),
    durationSec: Math.max(0, Math.round(t.duration)),
    genre: t.genre ?? '',
    releaseDate: iso,
    permalink: t.permalink,
    streamable: t.is_streamable,
    restricted:
      t.is_delete ||
      t.is_unlisted ||
      t.is_premium ||
      (t.stream_conditions !== null && t.stream_conditions !== undefined),
    artwork480: httpsOrNull(t.artwork?.['480x480']),
    artwork150: httpsOrNull(t.artwork?.['150x150']),
    artistId: t.user.id,
    artistName: decodeHtmlEntities((t.user.name || t.user.handle).trim()),
    artistHandle: t.user.handle,
    avatar480: httpsOrNull(
      t.user.profile_picture?.['480x480'] ?? t.user.profile_picture?.['150x150'],
    ),
  };
}

/** Трек можно стримить и показывать без ограничений. */
export const isImportable = (t: AudiusTrack): boolean =>
  t.streamable && !t.restricted && t.durationSec > 0;

export const audiusStreamUrl = (id: string): string =>
  `${AUDIUS_BASE_URL}/tracks/${encodeURIComponent(id)}/stream?app_name=${AUDIUS_APP_NAME}`;

export const audiusTrackUrl = (t: Pick<AudiusTrack, 'permalink'>): string | null =>
  t.permalink.startsWith('/') ? `https://audius.co${t.permalink}`.slice(0, 1000) : null;

export interface AudiusClientOptions {
  baseUrl?: string;
  fetch?: typeof fetch;
  minIntervalMs?: number;
  maxRetries?: number;
  backoffBaseMs?: number;
  timeoutMs?: number;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

export class AudiusClient {
  requests = 0;
  private lastRequestAt = Number.NEGATIVE_INFINITY;
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;
  private readonly minIntervalMs: number;
  private readonly maxRetries: number;
  private readonly backoffBaseMs: number;
  private readonly timeoutMs: number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly now: () => number;

  constructor(options: AudiusClientOptions = {}) {
    this.baseUrl = (options.baseUrl ?? AUDIUS_BASE_URL).replace(/\/+$/, '');
    this.fetchImpl = options.fetch ?? fetch;
    this.minIntervalMs = options.minIntervalMs ?? 200;
    this.maxRetries = options.maxRetries ?? 3;
    this.backoffBaseMs = options.backoffBaseMs ?? 500;
    this.timeoutMs = options.timeoutMs ?? 8000;
    this.sleep = options.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.now = options.now ?? Date.now;
  }

  /** Популярное: time=week|month|allTime, genre - название жанра Audius. */
  trending(o: {
    time?: 'week' | 'month' | 'allTime';
    genre?: string;
    limit?: number;
    offset?: number;
  }): Promise<unknown[]> {
    return this.list('/tracks/trending', {
      time: o.time ?? 'week',
      ...(o.genre ? { genre: o.genre } : {}),
      limit: String(o.limit ?? 50),
      offset: String(o.offset ?? 0),
    });
  }

  searchTracks(query: string, limit = 20): Promise<unknown[]> {
    return this.list('/tracks/search', { query, limit: String(limit) });
  }

  searchUsers(query: string, limit = 5): Promise<unknown[]> {
    return this.list('/users/search', { query, limit: String(limit) });
  }

  userTracks(userId: string, limit = 30): Promise<unknown[]> {
    return this.list(`/users/${encodeURIComponent(userId)}/tracks`, {
      limit: String(limit),
      sort: 'plays',
    });
  }

  /** Сырые элементы data. */
  private async list(path: string, params: Record<string, string>): Promise<unknown[]> {
    const body = await this.request(path, params);
    const data = (body as { data?: unknown }).data;
    return Array.isArray(data) ? data : [];
  }

  private async throttle(): Promise<void> {
    const wait = this.lastRequestAt + this.minIntervalMs - this.now();
    if (wait > 0) await this.sleep(wait);
    this.lastRequestAt = this.now();
  }

  private async request(path: string, params: Record<string, string>): Promise<object> {
    const qs = new URLSearchParams({ ...params, app_name: AUDIUS_APP_NAME });
    const url = `${this.baseUrl}${path}?${qs}`;
    for (let attempt = 0; ; attempt++) {
      await this.throttle();
      this.requests += 1;
      let response: Response | undefined;
      try {
        response = await this.fetchImpl(url, {
          headers: { Accept: 'application/json' },
          signal: AbortSignal.timeout(this.timeoutMs),
        });
      } catch {
        response = undefined;
      }
      const retryable = !response || response.status === 429 || response.status >= 500;
      if (retryable) {
        if (attempt >= this.maxRetries) {
          if (response?.status === 429) {
            throw new AudiusError('rate_limited', 'Audius: превышен лимит запросов (429)', 429);
          }
          throw new AudiusError(
            'unavailable',
            response
              ? `Audius недоступен: HTTP ${response.status}`
              : 'Audius недоступен: сеть или таймаут',
            response?.status,
          );
        }
        const retryAfter = Number(response?.headers.get('retry-after'));
        await this.sleep(
          Number.isFinite(retryAfter) && retryAfter >= 0
            ? Math.min(retryAfter * 1000, 30_000)
            : this.backoffBaseMs * 2 ** attempt,
        );
        continue;
      }
      const res = response!;
      if (!res.ok) throw new AudiusError('api', `Audius вернул HTTP ${res.status}`, res.status);
      let body: unknown;
      try {
        body = await res.json();
      } catch {
        throw new AudiusError('bad_response', 'Audius вернул не JSON', res.status);
      }
      if (typeof body !== 'object' || body === null) {
        throw new AudiusError('bad_response', 'Audius вернул неожиданный ответ');
      }
      return body;
    }
  }
}

const NON_MUSIC = /podcast|audiobook|comedy|spoken|kids/i;
const GENRE_MAP: Record<string, string> = {
  'hip-hop/rap': 'hip-hop',
  'r&b/soul': 'rnb',
  alternative: 'indie',
  'lo-fi': 'lounge',
  experimental: 'electronic',
  hyperpop: 'pop',
  devotional: 'ambient',
  acoustic: 'folk',
  world: 'folk',
  dancehall: 'reggae',
  disco: 'electronic',
  punk: 'rock',
};

/** Жанр Audius -> slug основного жанра; 'skip' - не музыка; null - не определён (будет pop). */
export function mapAudiusGenre(genre: string): string | 'skip' | null {
  const g = genre.trim().toLowerCase();
  if (!g) return null;
  if (NON_MUSIC.test(g)) return 'skip';
  return GENRE_MAP[g] ?? null;
}
