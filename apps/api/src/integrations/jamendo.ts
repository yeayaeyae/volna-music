import { z } from 'zod';
import { decodeHtmlEntities } from '../lib/html-entities.js';

/**
 * Клиент Jamendo API v3.0 (https://developer.jamendo.com/v3.0).
 *  - client_id берётся из конфигурации и НИКОГДА не попадает в сообщения об ошибках и логи;
 *  - соблюдение лимитов: минимальная пауза между запросами и повторы с экспоненциальной паузой
 *    на 429 / 5xx / сетевые ошибки (с учётом Retry-After);
 *  - fetch, sleep и часы подменяются в тестах: сеть не нужна.
 */

export const JAMENDO_BASE_URL = 'https://api.jamendo.com/v3.0';
/** максимум треков за запрос по документации */
export const JAMENDO_MAX_PAGE_SIZE = 200;

export type JamendoErrorKind = 'auth' | 'rate_limited' | 'unavailable' | 'api' | 'bad_response';

export class JamendoError extends Error {
  constructor(
    public readonly kind: JamendoErrorKind,
    message: string,
    public readonly status?: number,
  ) {
    super(message);
    this.name = 'JamendoError';
  }
}

export interface JamendoTrack {
  id: string;
  name: string;
  duration: number;
  artistId: string;
  artistName: string;
  artistIdStr: string;
  albumId: string;
  albumName: string;
  albumImage: string;
  image: string;
  licenseCcUrl: string;
  position: number | null;
  releaseDate: string | null;
  /** URL потокового аудио (формат задаётся audioformat) */
  audio: string;
  /** URL скачивания; пустой, если автор запретил скачивание */
  audioDownload: string;
  audioDownloadAllowed: boolean;
  shareUrl: string;
  genres: string[];
  /** текст песни (include=lyrics); пустая строка, если Jamendo его не отдал */
  lyrics: string;
  /** язык текста (musicinfo.lang, 2 буквы) или пустая строка */
  lyricsLang: string;
}

const text = z
  .union([z.string(), z.number()])
  .transform((value) => String(value).trim())
  .catch('');

const nameText = text.transform(decodeHtmlEntities);

const rawTrackSchema = z.object({
  id: text,
  name: nameText,
  duration: z.coerce.number().catch(0),
  artist_id: text,
  artist_name: nameText,
  artist_idstr: text,
  album_id: text,
  album_name: nameText,
  album_image: text,
  image: text,
  license_ccurl: text,
  position: z.coerce.number().int().nullable().catch(null),
  releasedate: text,
  audio: text,
  audiodownload: text,
  audiodownload_allowed: z.boolean().catch(false),
  shareurl: text,
  lyrics: z.string().catch(''),
  musicinfo: z
    .object({
      tags: z.object({ genres: z.array(z.string()).catch([]) }).catch({ genres: [] }),
      lang: z.string().catch(''),
    })
    .nullish()
    .catch(null),
});

/** Разбор одного элемента results; null - в записи нет обязательных полей (id, название, артист). */
export function parseJamendoTrack(raw: unknown): JamendoTrack | null {
  const parsed = rawTrackSchema.safeParse(raw);
  if (!parsed.success) return null;
  const t = parsed.data;
  if (!t.id || !t.name || !t.artist_id || !t.artist_name) return null;
  return {
    id: t.id,
    name: t.name,
    duration: Math.max(0, Math.round(t.duration)),
    artistId: t.artist_id,
    artistName: t.artist_name,
    artistIdStr: t.artist_idstr,
    albumId: t.album_id,
    albumName: t.album_name,
    albumImage: t.album_image,
    image: t.image || t.album_image,
    licenseCcUrl: t.license_ccurl,
    position: t.position !== null && t.position > 0 ? t.position : null,
    releaseDate: /^\d{4}-\d{2}-\d{2}$/.test(t.releasedate) ? t.releasedate : null,
    audio: t.audio,
    audioDownload: t.audiodownload,
    audioDownloadAllowed: t.audiodownload_allowed && t.audiodownload.length > 0,
    shareUrl: t.shareurl,
    genres: t.musicinfo?.tags.genres ?? [],
    lyrics: t.lyrics.trim(),
    lyricsLang: /^[a-z]{2}$/i.test(t.musicinfo?.lang ?? '') ? t.musicinfo!.lang.toLowerCase() : '',
  };
}

/** `YYYY-MM-DD` - существующая календарная дата (отсекает 0000-00-00, 2020-02-30). */
export function isValidCalendarDate(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  if (year < 1) return false;
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  return (
    date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
  );
}

export interface JamendoLicense {
  /** короткий код: «CC BY-NC-ND 3.0», «CC0 1.0» */
  code: string;
  /** канонический https-URL лицензии */
  url: string;
}

// проверяются только путь адреса: хост и протокол уже проверены через WHATWG URL
const CC_LICENSE_RE = /^\/licenses\/(by(?:-nc)?(?:-nd|-sa)?)\/(\d\.\d)(?:\/|$)/i;
const CC_ZERO_RE = /^\/publicdomain\/zero\/(\d\.\d)(?:\/|$)/i;
const CC_HOSTS = new Set(['creativecommons.org', 'www.creativecommons.org']);

/** Адрес лицензии: валидный http(s) URL на хосте creativecommons.org (без userinfo), иначе null. */
function parseCcUrl(value: string): URL | null {
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  if (url.username !== '' || url.password !== '') return null;
  return CC_HOSTS.has(url.hostname) ? url : null;
}

/**
 * Распознаёт Creative Commons по license_ccurl; всё остальное (пусто, чужие лицензии, чужие хосты
 * с «creativecommons.org» в пути или в query) - null.
 */
export function parseCcLicense(value: string): JamendoLicense | null {
  const url = parseCcUrl(value);
  if (!url) return null;
  const zero = CC_ZERO_RE.exec(url.pathname);
  if (zero) {
    return {
      code: `CC0 ${zero[1]}`,
      url: `https://creativecommons.org/publicdomain/zero/${zero[1]}/`,
    };
  }
  const match = CC_LICENSE_RE.exec(url.pathname);
  if (!match) return null;
  const type = match[1]!.toLowerCase();
  return {
    code: `CC ${type.toUpperCase()} ${match[2]}`,
    url: `https://creativecommons.org/licenses/${type}/${match[2]}/`,
  };
}

/** Строка атрибуции: «Артист — Трек, Jamendo, CC BY-SA 3.0 (ссылка). Источник: …». */
export function buildAttribution(track: JamendoTrack, license: JamendoLicense): string {
  const source = track.shareUrl || `https://www.jamendo.com/track/${track.id}`;
  return `${track.artistName} — ${track.name}, Jamendo, ${license.code} (${license.url}). Источник: ${source}`;
}

export interface TracksQuery {
  /** теги через AND (`rock`, `rock+pop`) */
  tags?: string;
  /** теги через OR */
  fuzzytags?: string;
  /** точные id треков (для выборки по id) */
  ids?: string[];
  /** название трека (`name`) */
  name?: string;
  /** имя артиста (`artist_name`) */
  artistName?: string;
  /** свободный поиск (`search`) */
  search?: string;
  /** id артистов Jamendo (`artist_id`) */
  artistIds?: string[];
  limit: number;
  offset: number;
  order?: string;
  /** размер картинки: 25…600 (по умолчанию 500) */
  imageSize?: number;
  /** список include через пробел; '' - без include (по умолчанию musicinfo licenses lyrics) */
  include?: string;
}

/** Запись с картинкой (артист, альбом, трек): id и URL картинки. */
export interface JamendoImageRecord {
  id: string;
  image: string;
}

const imageRecordSchema = z.object({
  id: text,
  image: text,
  album_image: text,
});

/** Разбор элемента `/artists`, `/albums` или `/tracks`: id и картинка (для треков - album_image как запасная). */
export function parseJamendoImageRecord(raw: unknown): JamendoImageRecord | null {
  const parsed = imageRecordSchema.safeParse(raw);
  if (!parsed.success || !parsed.data.id) return null;
  return { id: parsed.data.id, image: parsed.data.image || parsed.data.album_image };
}

export interface TracksPage {
  /** «сырые» элементы results; разбор - parseJamendoTrack */
  results: unknown[];
  resultsCount: number;
}

export interface JamendoClientOptions {
  clientId: string;
  baseUrl?: string;
  fetch?: typeof fetch;
  /** минимальная пауза между запросами, мс */
  minIntervalMs?: number;
  /** сколько раз повторять запрос при 429 / 5xx / сетевой ошибке */
  maxRetries?: number;
  /** база экспоненциальной паузы между повторами, мс (base * 2^попытка) */
  backoffBaseMs?: number;
  timeoutMs?: number;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  random?: () => number;
}

const MAX_RETRY_AFTER_MS = 60_000;

export class JamendoClient {
  /** сколько HTTP-запросов (включая повторы) отправлено; для отчёта и контроля квоты */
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
  private readonly random: () => number;

  constructor(private readonly options: JamendoClientOptions) {
    this.baseUrl = (options.baseUrl ?? JAMENDO_BASE_URL).replace(/\/+$/, '');
    this.fetchImpl = options.fetch ?? fetch;
    this.minIntervalMs = options.minIntervalMs ?? 600;
    this.maxRetries = options.maxRetries ?? 4;
    this.backoffBaseMs = options.backoffBaseMs ?? 1000;
    this.timeoutMs = options.timeoutMs ?? 15_000;
    this.sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    this.now = options.now ?? Date.now;
    this.random = options.random ?? Math.random;
  }

  /** Страница треков: `GET /tracks/` с include=musicinfo+licenses и audioformat=mp32. */
  async getTracks(query: TracksQuery): Promise<TracksPage> {
    const params = new URLSearchParams({
      format: 'json',
      limit: String(Math.min(Math.max(1, query.limit), JAMENDO_MAX_PAGE_SIZE)),
      offset: String(Math.max(0, query.offset)),
      order: query.order ?? 'popularity_total',
      audioformat: 'mp32',
      audiodlformat: 'mp32',
      imagesize: String(query.imageSize ?? 500),
    });
    // URLSearchParams кодирует пробел как «+», так Jamendo ждёт списки
    const include = query.include ?? 'musicinfo licenses lyrics';
    if (include !== '') params.set('include', include);
    if (query.tags) params.set('tags', query.tags);
    if (query.fuzzytags) params.set('fuzzytags', query.fuzzytags);
    if (query.ids && query.ids.length > 0) params.set('id', query.ids.join(' '));
    if (query.name) params.set('name', query.name);
    if (query.artistName) params.set('artist_name', query.artistName);
    if (query.search) params.set('search', query.search);
    if (query.artistIds && query.artistIds.length > 0) {
      params.set('artist_id', query.artistIds.join(' '));
    }

    return this.page(await this.request('/tracks/', params));
  }

  /** Артисты по id (`/artists`): картинка в поле image нужного размера. */
  async getArtists(ids: string[], imageSize = 300): Promise<unknown[]> {
    return this.byIds('/artists/', ids, imageSize);
  }

  /** Поиск артистов по имени (`/artists?namesearch=`). */
  async searchArtists(name: string, limit = 5, imageSize = 300): Promise<unknown[]> {
    const params = new URLSearchParams({
      format: 'json',
      limit: String(Math.min(Math.max(1, limit), JAMENDO_MAX_PAGE_SIZE)),
      imagesize: String(imageSize),
      namesearch: name,
    });
    return this.page(await this.request('/artists/', params)).results;
  }

  /** Альбомы по id (`/albums`). */
  async getAlbums(ids: string[], imageSize = 200): Promise<unknown[]> {
    return this.byIds('/albums/', ids, imageSize);
  }

  private async byIds(path: string, ids: string[], imageSize: number): Promise<unknown[]> {
    if (ids.length === 0) return [];
    const params = new URLSearchParams({
      format: 'json',
      limit: String(Math.min(ids.length, JAMENDO_MAX_PAGE_SIZE)),
      imagesize: String(imageSize),
      id: ids.join(' '),
    });
    return this.page(await this.request(path, params)).results;
  }

  private page(body: Record<string, unknown>): TracksPage {
    const results = Array.isArray(body.results) ? (body.results as unknown[]) : [];
    const headers = (body.headers ?? {}) as { results_count?: unknown };
    return { results, resultsCount: Number(headers.results_count ?? results.length) };
  }

  private async throttle(): Promise<void> {
    const wait = this.lastRequestAt + this.minIntervalMs - this.now();
    if (wait > 0) await this.sleep(wait);
    this.lastRequestAt = this.now();
  }

  private backoffMs(attempt: number, retryAfter: string | null): number {
    const seconds = retryAfter === null ? NaN : Number(retryAfter);
    if (Number.isFinite(seconds) && seconds >= 0) {
      return Math.min(seconds * 1000, MAX_RETRY_AFTER_MS);
    }
    const exp = this.backoffBaseMs * 2 ** attempt;
    return Math.min(exp + this.random() * (this.backoffBaseMs / 2), MAX_RETRY_AFTER_MS);
  }

  private async request(path: string, params: URLSearchParams): Promise<Record<string, unknown>> {
    // client_id добавляется последним и живёт только внутри этого метода
    const url = `${this.baseUrl}${path}?client_id=${encodeURIComponent(this.options.clientId)}&${params}`;

    for (let attempt = 0; ; attempt++) {
      await this.throttle();
      this.requests += 1;

      let response: Response | undefined;
      let networkFailure = false;
      try {
        response = await this.fetchImpl(url, {
          headers: { Accept: 'application/json' },
          signal: AbortSignal.timeout(this.timeoutMs),
        });
      } catch {
        // таймаут, DNS, обрыв: подробности не сохраняем (в тексте ошибки мог бы оказаться URL с ключом)
        networkFailure = true;
      }

      const retryable =
        networkFailure ||
        response!.status === 429 ||
        (response!.status >= 500 && response!.status <= 599);
      if (retryable) {
        if (attempt >= this.maxRetries) {
          if (!networkFailure && response!.status === 429) {
            throw new JamendoError('rate_limited', 'Jamendo: превышен лимит запросов (429)', 429);
          }
          throw new JamendoError(
            'unavailable',
            networkFailure
              ? 'Jamendo недоступен: сетевая ошибка или таймаут'
              : `Jamendo недоступен: HTTP ${response!.status}`,
            response?.status,
          );
        }
        await this.sleep(this.backoffMs(attempt, response?.headers.get('retry-after') ?? null));
        continue;
      }

      const res = response!;
      if (res.status === 401 || res.status === 403) {
        throw new JamendoError(
          'auth',
          'Jamendo отклонил запрос: проверьте JAMENDO_CLIENT_ID',
          res.status,
        );
      }
      if (!res.ok) {
        throw new JamendoError('api', `Jamendo вернул HTTP ${res.status}`, res.status);
      }

      let body: unknown;
      try {
        body = await res.json();
      } catch {
        throw new JamendoError(
          'bad_response',
          'Jamendo вернул ответ не в формате JSON',
          res.status,
        );
      }
      if (typeof body !== 'object' || body === null) {
        throw new JamendoError('bad_response', 'Jamendo вернул неожиданный ответ', res.status);
      }
      return this.checkApiStatus(body as Record<string, unknown>);
    }
  }

  /** Jamendo отвечает HTTP 200 и при ошибке: смотрим headers.status / headers.code. */
  private checkApiStatus(body: Record<string, unknown>): Record<string, unknown> {
    const headers = body.headers as
      { status?: unknown; code?: unknown; error_message?: unknown } | undefined;
    if (!headers || typeof headers !== 'object') {
      throw new JamendoError('bad_response', 'В ответе Jamendo нет блока headers');
    }
    const failed = headers.status === 'failed' || (Number(headers.code) || 0) !== 0;
    if (!failed) return body;

    const message = typeof headers.error_message === 'string' ? headers.error_message : '';
    // сообщение Jamendo показываем, предварительно вырезав всё, похожее на наш ключ
    const safe = (
      this.options.clientId ? message.split(this.options.clientId).join('***') : message
    ).slice(0, 200);
    if (/client[_ ]?id|credential|unauthori[sz]ed|forbidden|api key/i.test(message)) {
      throw new JamendoError('auth', `Jamendo отклонил ключ: ${safe}`);
    }
    if (/rate|limit|quota|too many/i.test(message)) {
      throw new JamendoError('rate_limited', `Jamendo: лимит запросов: ${safe}`);
    }
    throw new JamendoError(
      'api',
      `Jamendo вернул ошибку: ${safe || `код ${String(headers.code)}`}`,
    );
  }
}
