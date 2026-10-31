import net from 'node:net';
import {
  IMPORT_FIELD_MAX,
  IMPORT_MAX_ITEMS,
  type ImportItem,
  type ImportLinkMeta,
  type ImportLinkResult,
} from '@volna/shared';
import { env } from '../config/env.js';
import { HttpError } from '../middleware/errors.js';

/**
 * Импорт плейлиста или альбома по ссылке (docs/API.md, Import, link).
 * Защита от SSRF: пользовательская ссылка только разбирается (`new URL`) и сверяется со списком
 * известных хостов; сетевые запросы идут лишь на фиксированные хосты API (api.deezer.com,
 * api.spotify.com, accounts.spotify.com) и на короткие ссылки Deezer; редиректы никогда не
 * выполняются автоматически - `Location` проверяется по тому же списку вручную.
 */

const DEEZER_HOSTS = new Set(['deezer.com', 'www.deezer.com']);
const DEEZER_SHORT_HOSTS = new Set(['link.deezer.com', 'deezer.page.link']);
const SPOTIFY_HOSTS = new Set(['open.spotify.com']);

const REQUEST_TIMEOUT_MS = 8_000;
const TOTAL_BUDGET_MS = 30_000;
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
const MAX_REDIRECTS = 3;
const DEEZER_PAGE = 100;
const SPOTIFY_PAGE = 100;
const SPOTIFY_ALBUM_PAGE = 50;

const UNSUPPORTED_MESSAGE =
  'Эта площадка не поддерживается. Скопируйте список текстом или выгрузите CSV через TuneMyMusic и загрузите файл.';
const NOT_CONFIGURED_MESSAGE =
  'Импорт по ссылке Spotify не настроен на сервере. Выгрузите плейлист в CSV через Exportify (exportify.net) и загрузите файл.';

const unsupported = () => new HttpError(422, 'SOURCE_UNSUPPORTED', UNSUPPORTED_MESSAGE);
const notFound = () =>
  new HttpError(422, 'SOURCE_NOT_FOUND', 'Плейлист или альбом не найден либо закрыт для чтения');
const unavailable = () =>
  new HttpError(502, 'SOURCE_UNAVAILABLE', 'Площадка сейчас недоступна, попробуйте позже');

export interface LinkDeps {
  fetch?: typeof fetch;
}

let linkDeps: LinkDeps = {};

/** Подмена fetch (тесты). Вызов без аргумента возвращает глобальный fetch. */
export function setImportLinkDeps(next: LinkDeps = {}): void {
  linkDeps = next;
  spotifyToken = null;
}

const doFetch: typeof fetch = (input, init) => (linkDeps.fetch ?? fetch)(input, init);

type Platform = 'deezer' | 'deezer-short' | 'spotify';

/** Ссылка пользователя -> площадка. Всё, что не из белого списка, - SOURCE_UNSUPPORTED. */
export function classifyUrl(raw: string): { url: URL; platform: Platform } {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw unsupported();
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw unsupported();
  if (url.username !== '' || url.password !== '') throw unsupported();
  if (url.port !== '') throw unsupported();
  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  if (net.isIP(host) !== 0 || host === 'localhost') throw unsupported();
  if (DEEZER_HOSTS.has(host)) return { url, platform: 'deezer' };
  if (DEEZER_SHORT_HOSTS.has(host)) return { url, platform: 'deezer-short' };
  if (SPOTIFY_HOSTS.has(host)) return { url, platform: 'spotify' };
  // Яндекс Музыка и любые другие хосты (неофициальные API Яндекса не используем)
  throw unsupported();
}

interface Target {
  kind: 'playlist' | 'album';
  id: string;
}

function deezerTarget(url: URL): Target | null {
  const m = /^\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?(playlist|album)\/(\d{1,15})\/?$/i.exec(url.pathname);
  return m ? { kind: m[1]!.toLowerCase() as Target['kind'], id: m[2]! } : null;
}

function spotifyTarget(url: URL): Target | null {
  const m = /^\/(?:intl-[a-z]{2}(?:-[a-z]{2})?\/)?(playlist|album)\/([A-Za-z0-9]{22})\/?$/.exec(
    url.pathname,
  );
  return m ? { kind: m[1] as Target['kind'], id: m[2]! } : null;
}

interface Budget {
  deadline: number;
}

async function request(
  url: string,
  init: RequestInit,
  budget: Budget,
  allowedHosts: ReadonlySet<string>,
): Promise<Response> {
  const host = new URL(url).hostname;
  // защита от ошибки в коде: запросы только на заранее известные хосты
  if (!allowedHosts.has(host)) throw unsupported();
  const left = budget.deadline - Date.now();
  if (left <= 0) throw unavailable();
  try {
    return await doFetch(url, {
      ...init,
      redirect: 'manual',
      signal: AbortSignal.timeout(Math.min(REQUEST_TIMEOUT_MS, left)),
    });
  } catch {
    throw unavailable();
  }
}

async function readJson(response: Response): Promise<unknown> {
  const declared = Number(response.headers.get('content-length') ?? 0);
  if (declared > MAX_RESPONSE_BYTES) throw unavailable();
  const text = await response.text();
  if (text.length > MAX_RESPONSE_BYTES) throw unavailable();
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw unavailable();
  }
}

const obj = (value: unknown): Record<string, unknown> =>
  typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
const str = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

function toItem(artist: unknown, title: unknown, album?: unknown): ImportItem | null {
  const a = str(artist).slice(0, IMPORT_FIELD_MAX);
  const t = str(title).slice(0, IMPORT_FIELD_MAX);
  if (!a || !t) return null;
  const al = str(album).slice(0, IMPORT_FIELD_MAX);
  return { artist: a, title: t, ...(al && { album: al }) };
}

// ---------- короткие ссылки Deezer ----------

async function resolveDeezerShort(start: URL, budget: Budget): Promise<URL> {
  let current = start;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const { platform } = classifyUrl(current.toString());
    if (platform === 'deezer') return current;
    if (platform !== 'deezer-short') throw unsupported();
    const response = await request(
      current.toString(),
      { method: 'GET', headers: { Accept: 'text/html' } },
      budget,
      DEEZER_SHORT_HOSTS,
    );
    const location = response.headers.get('location');
    void response.body?.cancel().catch(() => undefined);
    if (response.status < 300 || response.status >= 400 || !location) throw notFound();
    try {
      current = new URL(location, current);
    } catch {
      throw unsupported();
    }
    // https-страница диплинка deezer.page.link может нести настоящую ссылку в ?link=
    const inner = current.searchParams.get('link');
    if (inner && DEEZER_SHORT_HOSTS.has(current.hostname)) {
      try {
        current = new URL(inner);
      } catch {
        throw unsupported();
      }
    }
  }
  throw unsupported();
}

// ---------- Deezer ----------

const DEEZER_API = new Set(['api.deezer.com']);

async function deezerJson(path: string, budget: Budget): Promise<Record<string, unknown>> {
  const response = await request(
    `https://api.deezer.com${path}`,
    { method: 'GET', headers: { Accept: 'application/json' } },
    budget,
    DEEZER_API,
  );
  if (response.status >= 300 && response.status < 400) throw unavailable();
  if (response.status === 404) throw notFound();
  if (!response.ok) throw unavailable();
  const body = obj(await readJson(response));
  const error = obj(body.error);
  if (Object.keys(error).length > 0) {
    const code = Number(error.code);
    // 800 - нет данных, 403/200 - нет прав (закрытый плейлист)
    if (code === 800 || code === 403 || code === 200) throw notFound();
    throw unavailable();
  }
  return body;
}

async function fetchDeezer(target: Target, budget: Budget): Promise<Collected> {
  const base = `/${target.kind}/${target.id}`;
  const meta = await deezerJson(base, budget);
  if (target.kind === 'playlist' && meta.public === false) throw notFound();
  const name = str(meta.title) || (target.kind === 'album' ? 'Альбом Deezer' : 'Плейлист Deezer');
  const albumTitle = target.kind === 'album' ? str(meta.title) : '';

  const items: ImportItem[] = [];
  let truncated = false;
  for (let index = 0; ; index += DEEZER_PAGE) {
    const page = await deezerJson(`${base}/tracks?index=${index}&limit=${DEEZER_PAGE}`, budget);
    const data = Array.isArray(page.data) ? page.data : [];
    for (const raw of data) {
      const track = obj(raw);
      const item = toItem(
        obj(track.artist).name,
        track.title,
        albumTitle || obj(track.album).title,
      );
      if (!item) continue;
      if (items.length >= IMPORT_MAX_ITEMS) {
        truncated = true;
        break;
      }
      items.push(item);
    }
    if (truncated || data.length === 0 || !page.next) break;
  }
  return { name, items, truncated };
}

// ---------- Spotify ----------

const SPOTIFY_API = new Set(['api.spotify.com']);
const SPOTIFY_ACCOUNTS = new Set(['accounts.spotify.com']);

let spotifyToken: { value: string; expiresAt: number } | null = null;

async function getSpotifyToken(budget: Budget, force = false): Promise<string> {
  if (!force && spotifyToken && spotifyToken.expiresAt > Date.now() + 30_000) {
    return spotifyToken.value;
  }
  const basic = Buffer.from(`${env.SPOTIFY_CLIENT_ID}:${env.SPOTIFY_CLIENT_SECRET}`).toString(
    'base64',
  );
  const response = await request(
    'https://accounts.spotify.com/api/token',
    {
      method: 'POST',
      headers: {
        Authorization: `Basic ${basic}`,
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
      },
      body: 'grant_type=client_credentials',
    },
    budget,
    SPOTIFY_ACCOUNTS,
  );
  // неверные ключи - это наша настройка, пользователю "не настроено"
  if (response.status === 400 || response.status === 401) {
    throw new HttpError(422, 'SOURCE_NOT_CONFIGURED', NOT_CONFIGURED_MESSAGE);
  }
  if (!response.ok) throw unavailable();
  const body = obj(await readJson(response));
  const value = str(body.access_token);
  if (!value) throw unavailable();
  spotifyToken = { value, expiresAt: Date.now() + (Number(body.expires_in) || 3600) * 1000 };
  return value;
}

async function spotifyJson(path: string, budget: Budget): Promise<Record<string, unknown>> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const token = await getSpotifyToken(budget, attempt > 0);
    const response = await request(
      `https://api.spotify.com/v1${path}`,
      { method: 'GET', headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' } },
      budget,
      SPOTIFY_API,
    );
    if (response.status === 401 && attempt === 0) continue; // токен протух
    if (response.status === 404 || response.status === 403 || response.status === 400) {
      throw notFound();
    }
    if (!response.ok) throw unavailable();
    return obj(await readJson(response));
  }
  throw unavailable();
}

async function fetchSpotify(target: Target, budget: Budget): Promise<Collected> {
  const base = `/${target.kind}s/${target.id}`;
  const meta = await spotifyJson(`${base}?fields=name`, budget);
  const name = str(meta.name) || (target.kind === 'album' ? 'Альбом Spotify' : 'Плейлист Spotify');
  const albumTitle = target.kind === 'album' ? str(meta.name) : '';

  const items: ImportItem[] = [];
  let truncated = false;
  const pageSize = target.kind === 'album' ? SPOTIFY_ALBUM_PAGE : SPOTIFY_PAGE;
  for (let offset = 0; ; offset += pageSize) {
    const query =
      target.kind === 'album'
        ? `limit=${pageSize}&offset=${offset}`
        : `limit=${pageSize}&offset=${offset}&fields=items(track(name,artists(name),album(name))),next`;
    const page = await spotifyJson(`${base}/tracks?${query}`, budget);
    const rows = Array.isArray(page.items) ? page.items : [];
    for (const row of rows) {
      const track = target.kind === 'album' ? obj(row) : obj(obj(row).track);
      const artists = Array.isArray(track.artists)
        ? track.artists.map((a) => str(obj(a).name)).filter(Boolean)
        : [];
      const item = toItem(artists.join(', '), track.name, albumTitle || obj(track.album).name);
      if (!item) continue;
      if (items.length >= IMPORT_MAX_ITEMS) {
        truncated = true;
        break;
      }
      items.push(item);
    }
    if (truncated || rows.length === 0 || !page.next) break;
  }
  return { name, items, truncated };
}

// ---------- вход ----------

interface Collected {
  name: string;
  items: ImportItem[];
  truncated: boolean;
}

export async function importFromLink(
  rawUrl: string,
): Promise<{ result: ImportLinkResult; meta: ImportLinkMeta }> {
  const { url, platform } = classifyUrl(rawUrl);
  const budget: Budget = { deadline: Date.now() + TOTAL_BUDGET_MS };

  if (platform === 'spotify') {
    if (!env.SPOTIFY_CLIENT_ID || !env.SPOTIFY_CLIENT_SECRET) {
      throw new HttpError(422, 'SOURCE_NOT_CONFIGURED', NOT_CONFIGURED_MESSAGE);
    }
    const target = spotifyTarget(url);
    if (!target) throw notFound();
    const collected = await fetchSpotify(target, budget);
    return pack(collected, 'spotify', target.kind);
  }

  const resolved = platform === 'deezer-short' ? await resolveDeezerShort(url, budget) : url;
  const target = deezerTarget(resolved);
  if (!target) throw notFound();
  const collected = await fetchDeezer(target, budget);
  return pack(collected, 'deezer', target.kind);
}

function pack(
  collected: Collected,
  source: ImportLinkMeta['source'],
  kind: ImportLinkMeta['kind'],
): { result: ImportLinkResult; meta: ImportLinkMeta } {
  return {
    result: { name: collected.name, items: collected.items },
    meta: { source, kind, total: collected.items.length, truncated: collected.truncated },
  };
}
