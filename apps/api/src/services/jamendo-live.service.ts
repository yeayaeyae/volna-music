import { QueryTypes, type Sequelize } from 'sequelize';
import { env } from '../config/env.js';
import { syncArtistAvatars } from '../integrations/jamendo-enrich.js';
import { importJamendoRecords } from '../integrations/jamendo-import.js';
import { JamendoClient, parseJamendoImageRecord } from '../integrations/jamendo.js';
import { sequelize as defaultSequelize } from '../db/sequelize.js';
import { getStorage } from '../media/storage.js';
import type { Storage } from '../media/storage-types.js';

/** Живая догрузка каталога из Jamendo (docs/API.md, GET /search и GET /artists/:slug). */

export const LIVE_TIMEOUT_MS = 2500;
export const LIVE_CACHE_TTL_MS = 60 * 60 * 1000;
export const LIVE_MAX_PER_MINUTE = 60;
export const LIVE_MIN_QUERY_LENGTH = 2;
export const LIVE_TRACKS_LIMIT = 20;
export const LIVE_ARTISTS_LIMIT = 5;
export const LIVE_ARTIST_TRACKS_LIMIT = 30;
const CACHE_MAX_ENTRIES = 1000;

export interface LiveDeps {
  client: JamendoClient;
  sequelize: Sequelize;
  storage: Storage;
  fetch?: typeof fetch;
  now?: () => number;
  timeoutMs?: number;
  maxPerMinute?: number;
  /** потолок jamendo-треков в каталоге (по умолчанию JAMENDO_MAX_TRACKS) */
  maxTracks?: number;
  log?: (message: string) => void;
}

export interface LiveOutcome {
  queried: boolean;
  imported: number;
  /** каталог достиг JAMENDO_MAX_TRACKS: новое не импортируется */
  capped?: boolean;
}

let override: LiveDeps | null = null;
let defaults: LiveDeps | null = null;

/** Подмена зависимостей (тесты); null - вернуть настройки из env. Состояние кэша и лимита сбрасывается. */
export function configureJamendoLive(deps: LiveDeps | null): void {
  override = deps;
  resetJamendoLive();
}

/** Ждёт все фоновые задачи догрузки (тесты, остановка). */
export async function settleJamendoLive(): Promise<void> {
  await Promise.allSettled([...cache.values()].map((e) => e.job));
}

export function resetJamendoLive(): void {
  cache.clear();
  calls.length = 0;
  lastCapLog = Number.NEGATIVE_INFINITY;
  avatarsRunning = false;
}

function deps(): LiveDeps | null {
  if (override) return override;
  if (!env.JAMENDO_CLIENT_ID || !env.JAMENDO_LIVE) return null;
  defaults ??= {
    // пауза между запросами не нужна (лимит считаем сами), повторов нет: время ограничено 2,5 с
    client: new JamendoClient({
      clientId: env.JAMENDO_CLIENT_ID,
      minIntervalMs: 0,
      maxRetries: 0,
      timeoutMs: LIVE_TIMEOUT_MS,
    }),
    sequelize: defaultSequelize,
    storage: getStorage(),
    log: (message) => console.log(message),
  };
  return defaults;
}

export const isLiveEnabled = (): boolean => deps() !== null;

/** Нормализация запроса для кэша: trim, нижний регистр, схлопнутые пробелы. */
export function normalizeQuery(q: string): string {
  return q.trim().toLowerCase().replace(/\s+/g, ' ');
}

interface CacheEntry {
  at: number;
  job: Promise<number>;
  failed: boolean;
}
const cache = new Map<string, CacheEntry>();
/** метки времени обращений к Jamendo (скользящая минута) */
const calls: number[] = [];
let avatarsRunning = false;
let lastCapLog = Number.NEGATIVE_INFINITY;

/** true, если jamendo-треков уже не меньше потолка (лог - раз в час). */
async function capReached(d: LiveDeps): Promise<boolean> {
  const max = d.maxTracks ?? env.JAMENDO_MAX_TRACKS;
  const [row] = await d.sequelize.query<{ n: string }>(
    `SELECT count(*) AS n FROM tracks WHERE source = 'jamendo'`,
    { type: QueryTypes.SELECT },
  );
  const have = Number(row?.n ?? 0);
  if (have < max) return false;
  const now = (d.now ?? Date.now)();
  if (now - lastCapLog >= LIVE_CACHE_TTL_MS) {
    lastCapLog = now;
    d.log?.(`Jamendo live: достигнут потолок JAMENDO_MAX_TRACKS (${have}/${max}), догрузка отключена`);
  }
  return true;
}

function reserve(d: LiveDeps, count: number): boolean {
  const now = (d.now ?? Date.now)();
  while (calls.length > 0 && calls[0]! <= now - 60_000) calls.shift();
  if (calls.length + count > (d.maxPerMinute ?? LIVE_MAX_PER_MINUTE)) return false;
  for (let i = 0; i < count; i++) calls.push(now);
  return true;
}

function remember(d: LiveDeps, key: string, job: Promise<number>): void {
  const now = (d.now ?? Date.now)();
  if (cache.size >= CACHE_MAX_ENTRIES) {
    for (const [k, v] of cache) {
      if (now - v.at > LIVE_CACHE_TTL_MS) cache.delete(k);
    }
    if (cache.size >= CACHE_MAX_ENTRIES) cache.delete(cache.keys().next().value as string);
  }
  const entry: CacheEntry = { at: now, job, failed: false };
  cache.set(key, entry);
  job.catch(() => {
    // неудача в кэше не остаётся: следующий запрос попробует снова
    entry.failed = true;
    if (cache.get(key) === entry) cache.delete(key);
  });
}

const errText = (e: unknown) => (e instanceof Error ? e.message : 'ошибка');

/** Фото новых артистов: в фоне, одним проходом за раз. */
function syncAvatarsLater(d: LiveDeps): void {
  if (avatarsRunning) return;
  avatarsRunning = true;
  void syncArtistAvatars({
    client: d.client,
    sequelize: d.sequelize,
    storage: d.storage,
    ...(d.fetch ? { fetch: d.fetch } : {}),
    ...(d.log ? { log: d.log } : {}),
  })
    .catch((e) => d.log?.(`Jamendo live: фото артистов не обновлены (${errText(e)})`))
    .finally(() => {
      avatarsRunning = false;
    });
}

async function importRaws(d: LiveDeps, raws: unknown[]): Promise<number> {
  const saved = await importJamendoRecords(raws, {
    sequelize: d.sequelize,
    storage: d.storage,
    ...(d.fetch ? { fetch: d.fetch } : {}),
    ...(d.log ? { log: d.log } : {}),
  });
  const inserted = saved.filter((s) => s.inserted).length;
  if (inserted > 0) syncAvatarsLater(d);
  return inserted;
}

/** Ждёт работу не дольше таймаута; по таймауту работа продолжается в фоне. */
async function withDeadline(d: LiveDeps, job: Promise<number>): Promise<number> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<number>((resolve) => {
    timer = setTimeout(() => resolve(0), d.timeoutMs ?? LIVE_TIMEOUT_MS);
  });
  try {
    return await Promise.race([job, timeout]);
  } catch (e) {
    d.log?.(`Jamendo live: ${errText(e)}`);
    return 0;
  } finally {
    clearTimeout(timer);
  }
}

async function run(
  d: LiveDeps,
  key: string,
  cost: number,
  start: () => Promise<number>,
): Promise<LiveOutcome> {
  if (await capReached(d)) return { queried: false, imported: 0, capped: true };
  const now = (d.now ?? Date.now)();
  const cached = cache.get(key);
  if (cached && now - cached.at < LIVE_CACHE_TTL_MS) {
    // тот же запрос ещё досчитывается в фоне - дождёмся его в пределах таймаута
    return { queried: false, imported: await withDeadline(d, cached.job).then(() => 0) };
  }
  if (!reserve(d, cost)) return { queried: false, imported: 0 };
  const job = start();
  remember(d, key, job);
  return { queried: true, imported: await withDeadline(d, job) };
}

/** Догрузка по поисковому запросу. Не бросает ошибок. */
export async function liveSearch(rawQuery: string): Promise<LiveOutcome> {
  const d = deps();
  const q = normalizeQuery(rawQuery);
  if (!d || [...q].length < LIVE_MIN_QUERY_LENGTH) return { queried: false, imported: 0 };
  return run(d, `q:${q}`, 3, async () => {
    const [tracksPage, artistRaws] = await Promise.all([
      d.client.getTracks({
        search: q,
        limit: LIVE_TRACKS_LIMIT,
        offset: 0,
        include: 'musicinfo licenses',
      }),
      d.client.searchArtists(q, LIVE_ARTISTS_LIMIT).catch(() => [] as unknown[]),
    ]);
    const raws = [...tracksPage.results];
    // артист без треков в каталоге не виден: берём популярное найденных артистов
    const artistIds = artistRaws
      .map((r) => parseJamendoImageRecord(r)?.id)
      .filter((id): id is string => Boolean(id));
    if (artistIds.length > 0) {
      const more = await d.client
        .getTracks({
          artistIds,
          limit: LIVE_TRACKS_LIMIT,
          offset: 0,
          include: 'musicinfo licenses',
        })
        .catch(() => null);
      if (more) raws.push(...more.results);
    }
    return importRaws(d, raws);
  });
}

/** Догрузка популярных треков артиста Jamendo (по его external_id). Не бросает ошибок. */
export async function liveArtistTracks(externalId: string): Promise<LiveOutcome> {
  const d = deps();
  if (!d || !externalId) return { queried: false, imported: 0 };
  return run(d, `artist:${externalId}`, 1, async () => {
    const page = await d.client.getTracks({
      artistIds: [externalId],
      limit: LIVE_ARTIST_TRACKS_LIMIT,
      offset: 0,
      include: 'musicinfo licenses',
    });
    return importRaws(d, page.results);
  });
}
