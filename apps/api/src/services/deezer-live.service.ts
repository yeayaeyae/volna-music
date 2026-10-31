import type { Sequelize } from 'sequelize';
import { env } from '../config/env.js';
import { sequelize as defaultSequelize } from '../db/sequelize.js';
import { DeezerClient, parseDeezerTrack } from '../integrations/deezer.js';
import { importDeezerRecords } from '../integrations/deezer-import.js';
import type { LiveOutcome } from './jamendo-live.service.js';

/**
 * Живая догрузка каталога из Deezer (docs/API.md, GET /search и GET /artists/:slug), превью 30 с,
 * и свежее превью для стрима. Механика как у Audius: таймаут 2,5 с, кэш, лимит запросов в минуту.
 */

export const DEEZER_LIVE_TIMEOUT_MS = 2500;
export const DEEZER_CACHE_TTL_MS = 60 * 60 * 1000;
export const DEEZER_MAX_PER_MINUTE = 60;
export const DEEZER_MIN_QUERY_LENGTH = 2;
const TRACKS_LIMIT = 25;
export const DEEZER_ARTIST_TRACKS_LIMIT = 30;
const CACHE_MAX_ENTRIES = 1000;
export const DEEZER_PREVIEW_TTL_MS = 10 * 60 * 1000;

export interface DeezerLiveDeps {
  client: DeezerClient;
  sequelize: Sequelize;
  now?: () => number;
  timeoutMs?: number;
  maxPerMinute?: number;
  log?: (message: string) => void;
}

let override: DeezerLiveDeps | null = null;
let defaults: DeezerLiveDeps | null = null;
let previewClient: DeezerClient | null = null;
const cache = new Map<string, { at: number; job: Promise<number> }>();
const previews = new Map<string, { at: number; url: string | null }>();
const calls: number[] = [];

/** Подмена зависимостей (тесты); null - вернуть настройки из env. Кэши и лимит сбрасываются. */
export function configureDeezerLive(deps: DeezerLiveDeps | null): void {
  override = deps;
  cache.clear();
  previews.clear();
  calls.length = 0;
}

/** Ждёт все фоновые задачи (тесты). */
export async function settleDeezerLive(): Promise<void> {
  await Promise.allSettled([...cache.values()].map((e) => e.job));
}

function deps(): DeezerLiveDeps | null {
  if (override) return override;
  if (!env.DEEZER_LIVE) return null;
  defaults ??= {
    // повторов нет: время ограничено 2,5 с; лимит считаем сами
    client: new DeezerClient({ minIntervalMs: 0, maxRetries: 0, timeoutMs: DEEZER_LIVE_TIMEOUT_MS }),
    sequelize: defaultSequelize,
    log: (message) => console.log(message),
  };
  return defaults;
}

export const isDeezerLiveEnabled = (): boolean => deps() !== null;

const normalize = (q: string) => q.trim().toLowerCase().replace(/\s+/g, ' ');
const errText = (e: unknown) => (e instanceof Error ? e.message : 'ошибка');

function reserve(d: DeezerLiveDeps, count: number): boolean {
  const now = (d.now ?? Date.now)();
  while (calls.length > 0 && calls[0]! <= now - 60_000) calls.shift();
  if (calls.length + count > (d.maxPerMinute ?? DEEZER_MAX_PER_MINUTE)) return false;
  for (let i = 0; i < count; i++) calls.push(now);
  return true;
}

async function withDeadline(d: DeezerLiveDeps, job: Promise<number>): Promise<number> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<number>((resolve) => {
    timer = setTimeout(() => resolve(0), d.timeoutMs ?? DEEZER_LIVE_TIMEOUT_MS);
  });
  try {
    return await Promise.race([job, timeout]);
  } catch (e) {
    d.log?.(`Deezer live: ${errText(e)}`);
    return 0;
  } finally {
    clearTimeout(timer);
  }
}

async function run(
  d: DeezerLiveDeps,
  key: string,
  cost: number,
  start: () => Promise<number>,
): Promise<LiveOutcome> {
  const now = (d.now ?? Date.now)();
  const cached = cache.get(key);
  if (cached && now - cached.at < DEEZER_CACHE_TTL_MS) {
    await withDeadline(d, cached.job);
    return { queried: false, imported: 0 };
  }
  if (!reserve(d, cost)) return { queried: false, imported: 0 };
  const job = start();
  if (cache.size >= CACHE_MAX_ENTRIES) cache.delete(cache.keys().next().value as string);
  const entry = { at: now, job };
  cache.set(key, entry);
  job.catch(() => {
    // неудача в кэше не остаётся
    if (cache.get(key) === entry) cache.delete(key);
  });
  return { queried: true, imported: await withDeadline(d, job) };
}

async function importRaws(d: DeezerLiveDeps, raws: unknown[]): Promise<number> {
  const saved = await importDeezerRecords(raws, {
    sequelize: d.sequelize,
    ...(d.log ? { log: d.log } : {}),
  });
  return saved.filter((s) => s.inserted).length;
}

/** Догрузка по поисковому запросу. Не бросает ошибок. */
export async function deezerLiveSearch(rawQuery: string): Promise<LiveOutcome> {
  const d = deps();
  const q = normalize(rawQuery);
  if (!d || [...q].length < DEEZER_MIN_QUERY_LENGTH) return { queried: false, imported: 0 };
  return run(d, `q:${q}`, 1, async () => importRaws(d, await d.client.searchTracks(q, TRACKS_LIMIT)));
}

/** Догрузка топа артиста Deezer (external_id = id артиста). Не бросает ошибок. */
export async function deezerLiveArtistTracks(externalId: string): Promise<LiveOutcome> {
  const d = deps();
  if (!d || !externalId) return { queried: false, imported: 0 };
  return run(d, `artist:${externalId}`, 1, async () =>
    importRaws(d, await d.client.artistTop(externalId, DEEZER_ARTIST_TRACKS_LIMIT)),
  );
}

/** Поиск одного трека для переноса музыки: кандидаты без записи в БД. */
export async function deezerFindCandidates(
  client: DeezerClient,
  query: string,
  limit = 5,
): Promise<Array<{ raw: unknown; title: string; artist: string }>> {
  const out: Array<{ raw: unknown; title: string; artist: string }> = [];
  for (const raw of await client.searchTracks(query, limit)) {
    const t = parseDeezerTrack(raw);
    if (t) out.push({ raw, title: t.title, artist: t.artistName });
  }
  return out;
}

/**
 * Свежая подписанная ссылка на превью трека Deezer (кэш 10 минут; превью протухает).
 * null - нет превью или Deezer недоступен.
 */
export async function getDeezerPreviewUrl(externalId: string): Promise<string | null> {
  const now = (override?.now ?? Date.now)();
  const hit = previews.get(externalId);
  if (hit && now - hit.at < DEEZER_PREVIEW_TTL_MS) return hit.url;
  const client =
    override?.client ??
    (previewClient ??= new DeezerClient({ minIntervalMs: 0, maxRetries: 1, backoffBaseMs: 300 }));
  try {
    const raw = (await client.track(externalId)) as { preview?: unknown };
    const url =
      typeof raw.preview === 'string' && /^https:\/\//i.test(raw.preview) ? raw.preview : null;
    if (url) {
      if (previews.size >= CACHE_MAX_ENTRIES) previews.delete(previews.keys().next().value as string);
      previews.set(externalId, { at: now, url });
    }
    return url;
  } catch {
    return null;
  }
}
