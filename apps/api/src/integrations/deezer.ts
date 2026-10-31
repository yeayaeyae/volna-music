import { z } from 'zod';
import { decodeHtmlEntities } from '../lib/html-entities.js';

/**
 * Клиент открытого API Deezer (https://developers.deezer.com/api), ключ не нужен. Доступны только
 * превью по 30 с. Лимит Deezer - 50 запросов за 5 с: минимальная пауза между запросами, таймаут,
 * повторы с экспоненциальной паузой на 429 / 5xx / сеть / quota (error.code 4). fetch, sleep и часы
 * подменяются в тестах.
 */

export const DEEZER_BASE_URL = 'https://api.deezer.com';

export type DeezerErrorKind = 'rate_limited' | 'unavailable' | 'api' | 'bad_response';

export class DeezerError extends Error {
  constructor(
    public readonly kind: DeezerErrorKind,
    message: string,
    public readonly status?: number,
  ) {
    super(message);
    this.name = 'DeezerError';
  }
}

const str = z.string().catch('');
const idLike = z.union([z.string(), z.number()]).transform(String);

const rawTrackSchema = z.object({
  id: idLike,
  title: str,
  readable: z.boolean().catch(true),
  duration: z.coerce.number().catch(0),
  link: str,
  preview: str,
  release_date: z.string().nullish().catch(null),
  artist: z
    .object({ id: idLike, name: str, picture_xl: str.optional(), picture_medium: str.optional() })
    .nullish()
    .catch(null),
  album: z
    .object({ id: idLike.optional(), title: str.optional(), cover_xl: str.optional(), cover_medium: str.optional() })
    .nullish()
    .catch(null),
});

export interface DeezerTrack {
  id: string;
  title: string;
  durationSec: number;
  link: string | null;
  releaseDate: string | null;
  hasPreview: boolean;
  artistId: string;
  artistName: string;
  avatar: string | null;
  cover: string | null;
  coverThumb: string | null;
}

const httpsOrNull = (value: string | undefined | null) =>
  value && /^https:\/\//i.test(value) ? value.slice(0, 1000) : null;

/** Разбор элемента data; null - нет id, названия или артиста. */
export function parseDeezerTrack(raw: unknown): DeezerTrack | null {
  const parsed = rawTrackSchema.safeParse(raw);
  if (!parsed.success) return null;
  const t = parsed.data;
  if (!t.id || t.id === '0' || !t.title.trim() || !t.artist?.id || !t.artist.name.trim()) {
    return null;
  }
  const iso = /^(\d{4}-\d{2}-\d{2})/.exec(t.release_date ?? '')?.[1] ?? null;
  const cover = httpsOrNull(t.album?.cover_xl) ?? httpsOrNull(t.album?.cover_medium);
  return {
    id: t.id,
    title: decodeHtmlEntities(t.title.trim()),
    durationSec: Math.max(0, Math.round(t.duration)),
    link: httpsOrNull(t.link),
    releaseDate: iso,
    hasPreview: t.readable && t.preview.length > 0,
    artistId: t.artist.id,
    artistName: decodeHtmlEntities(t.artist.name.trim()),
    avatar: httpsOrNull(t.artist.picture_xl) ?? httpsOrNull(t.artist.picture_medium),
    cover,
    coverThumb: httpsOrNull(t.album?.cover_medium) ?? cover,
  };
}

/** Трек можно показывать в каталоге (превью-ссылку в БД не храним, но она должна быть). */
export const isDeezerImportable = (t: DeezerTrack): boolean => t.hasPreview && t.durationSec > 0;

/** Служебная ссылка на трек в API (не превью, не протухает); кладётся в tracks.audio_url. */
export const deezerTrackApiUrl = (id: string): string =>
  `${DEEZER_BASE_URL}/track/${encodeURIComponent(id)}`;

export interface DeezerClientOptions {
  baseUrl?: string;
  fetch?: typeof fetch;
  minIntervalMs?: number;
  maxRetries?: number;
  backoffBaseMs?: number;
  timeoutMs?: number;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

export class DeezerClient {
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

  constructor(options: DeezerClientOptions = {}) {
    this.baseUrl = (options.baseUrl ?? DEEZER_BASE_URL).replace(/\/+$/, '');
    this.fetchImpl = options.fetch ?? fetch;
    this.minIntervalMs = options.minIntervalMs ?? 150;
    this.maxRetries = options.maxRetries ?? 3;
    this.backoffBaseMs = options.backoffBaseMs ?? 1000;
    this.timeoutMs = options.timeoutMs ?? 8000;
    this.sleep = options.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.now = options.now ?? Date.now;
  }

  /** Чарт: genreId 0 - общий. */
  chart(genreId: number, limit = 100): Promise<unknown[]> {
    return this.list(`/chart/${genreId}/tracks`, { limit: String(limit) });
  }

  searchTracks(query: string, limit = 25): Promise<unknown[]> {
    return this.list('/search', { q: query, limit: String(limit) });
  }

  artistTop(artistId: string, limit = 30): Promise<unknown[]> {
    return this.list(`/artist/${encodeURIComponent(artistId)}/top`, { limit: String(limit) });
  }

  /** Один трек (со свежей подписанной ссылкой preview). */
  track(id: string): Promise<unknown> {
    return this.request(`/track/${encodeURIComponent(id)}`, {});
  }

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
    const qs = new URLSearchParams(params).toString();
    const url = `${this.baseUrl}${path}${qs ? `?${qs}` : ''}`;
    for (let attempt = 0; ; attempt++) {
      await this.throttle();
      this.requests += 1;
      let response: Response | undefined;
      let body: unknown;
      try {
        response = await this.fetchImpl(url, {
          headers: { Accept: 'application/json' },
          signal: AbortSignal.timeout(this.timeoutMs),
        });
        if (response.ok) body = await response.json().catch(() => undefined);
      } catch {
        response = undefined;
      }
      // Deezer отвечает 200 с { error: { code: 4 } } при превышении квоты
      const quota =
        typeof body === 'object' &&
        body !== null &&
        (body as { error?: { code?: number } }).error?.code === 4;
      const retryable = !response || response.status === 429 || response.status >= 500 || quota;
      if (retryable) {
        if (attempt >= this.maxRetries) {
          if (quota || response?.status === 429) {
            throw new DeezerError('rate_limited', 'Deezer: превышен лимит запросов', response?.status);
          }
          throw new DeezerError(
            'unavailable',
            response
              ? `Deezer недоступен: HTTP ${response.status}`
              : 'Deezer недоступен: сеть или таймаут',
            response?.status,
          );
        }
        await this.sleep(this.backoffBaseMs * 2 ** attempt);
        continue;
      }
      const res = response!;
      if (!res.ok) throw new DeezerError('api', `Deezer вернул HTTP ${res.status}`, res.status);
      if (typeof body !== 'object' || body === null) {
        throw new DeezerError('bad_response', 'Deezer вернул не JSON', res.status);
      }
      if ('error' in body) throw new DeezerError('api', 'Deezer вернул ошибку', res.status);
      return body;
    }
  }
}

/** Жанры чартов Deezer -> slug нашего справочника. */
export const DEEZER_GENRES: Array<{ id: number; slug: string }> = [
  { id: 132, slug: 'pop' },
  { id: 116, slug: 'hip-hop' },
  { id: 152, slug: 'rock' },
  { id: 113, slug: 'electronic' },
  { id: 106, slug: 'electronic' },
  { id: 165, slug: 'rnb' },
  { id: 85, slug: 'indie' },
  { id: 129, slug: 'jazz' },
  { id: 98, slug: 'classical' },
  { id: 144, slug: 'reggae' },
  { id: 464, slug: 'metal' },
  { id: 466, slug: 'folk' },
  { id: 169, slug: 'rnb' },
  { id: 197, slug: 'latin' },
  { id: 173, slug: 'soundtrack' },
];
