import type { Sequelize } from 'sequelize';
import { env } from '../config/env.js';
import { sequelize as defaultSequelize } from '../db/sequelize.js';
import { AudiusClient, parseAudiusTrack } from '../integrations/audius.js';
import { importAudiusRecords } from '../integrations/audius-import.js';
import type { LiveOutcome } from './jamendo-live.service.js';

/** Живая догрузка каталога из Audius (docs/API.md, GET /search и GET /artists/:slug). */

export const AUDIUS_LIVE_TIMEOUT_MS = 2500;
export const AUDIUS_CACHE_TTL_MS = 60 * 60 * 1000;
export const AUDIUS_MAX_PER_MINUTE = 60;
export const AUDIUS_MIN_QUERY_LENGTH = 2;
const TRACKS_LIMIT = 20;
const USERS_LIMIT = 5;
const USERS_WITH_TRACKS = 2;
const USER_TRACKS_LIMIT = 10;
export const AUDIUS_ARTIST_TRACKS_LIMIT = 30;
const CACHE_MAX_ENTRIES = 1000;

export interface AudiusLiveDeps {
  client: AudiusClient;
  sequelize: Sequelize;
  now?: () => number;
  timeoutMs?: number;
  maxPerMinute?: number;
  log?: (message: string) => void;
}

let override: AudiusLiveDeps | null = null;
let defaults: AudiusLiveDeps | null = null;
const cache = new Map<string, { at: number; job: Promise<number> }>();
const calls: number[] = [];

/** Подмена зависимостей (тесты); null - вернуть настройки из env. Кэш и лимит сбрасываются. */
export function configureAudiusLive(deps: AudiusLiveDeps | null): void {
  override = deps;
  cache.clear();
  calls.length = 0;
}

/** Ждёт все фоновые задачи (тесты). */
export async function settleAudiusLive(): Promise<void> {
  await Promise.allSettled([...cache.values()].map((e) => e.job));
}

function deps(): AudiusLiveDeps | null {
  if (override) return override;
  if (!env.AUDIUS_LIVE) return null;
  defaults ??= {
    // повторов нет: время ограничено 2,5 с; лимит считаем сами
    client: new AudiusClient({ minIntervalMs: 0, maxRetries: 0, timeoutMs: AUDIUS_LIVE_TIMEOUT_MS }),
    sequelize: defaultSequelize,
    log: (message) => console.log(message),
  };
  return defaults;
}

export const isAudiusLiveEnabled = (): boolean => deps() !== null;

const normalize = (q: string) => q.trim().toLowerCase().replace(/\s+/g, ' ');
const errText = (e: unknown) => (e instanceof Error ? e.message : 'ошибка');

function reserve(d: AudiusLiveDeps, count: number): boolean {
  const now = (d.now ?? Date.now)();
  while (calls.length > 0 && calls[0]! <= now - 60_000) calls.shift();
  if (calls.length + count > (d.maxPerMinute ?? AUDIUS_MAX_PER_MINUTE)) return false;
  for (let i = 0; i < count; i++) calls.push(now);
  return true;
}

async function withDeadline(d: AudiusLiveDeps, job: Promise<number>): Promise<number> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<number>((resolve) => {
    timer = setTimeout(() => resolve(0), d.timeoutMs ?? AUDIUS_LIVE_TIMEOUT_MS);
  });
  try {
    return await Promise.race([job, timeout]);
  } catch (e) {
    d.log?.(`Audius live: ${errText(e)}`);
    return 0;
  } finally {
    clearTimeout(timer);
  }
}

async function run(
  d: AudiusLiveDeps,
  key: string,
  cost: number,
  start: () => Promise<number>,
): Promise<LiveOutcome> {
  const now = (d.now ?? Date.now)();
  const cached = cache.get(key);
  if (cached && now - cached.at < AUDIUS_CACHE_TTL_MS) {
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

async function importRaws(d: AudiusLiveDeps, raws: unknown[]): Promise<number> {
  const saved = await importAudiusRecords(raws, {
    sequelize: d.sequelize,
    ...(d.log ? { log: d.log } : {}),
  });
  return saved.filter((s) => s.inserted).length;
}

/** Догрузка по поисковому запросу. Не бросает ошибок. */
export async function audiusLiveSearch(rawQuery: string): Promise<LiveOutcome> {
  const d = deps();
  const q = normalize(rawQuery);
  if (!d || [...q].length < AUDIUS_MIN_QUERY_LENGTH) return { queried: false, imported: 0 };
  return run(d, `q:${q}`, 2 + USERS_WITH_TRACKS, async () => {
    const [tracks, users] = await Promise.all([
      d.client.searchTracks(q, TRACKS_LIMIT),
      d.client.searchUsers(q, USERS_LIMIT).catch(() => [] as unknown[]),
    ]);
    const raws = [...tracks];
    const userIds = users
      .map((u) => (u as { id?: unknown })?.id)
      .filter((id): id is string | number => typeof id === 'string' || typeof id === 'number')
      .slice(0, USERS_WITH_TRACKS);
    const more = await Promise.all(
      userIds.map((id) => d.client.userTracks(String(id), USER_TRACKS_LIMIT).catch(() => [])),
    );
    for (const list of more) raws.push(...list);
    return importRaws(d, raws);
  });
}

/** Догрузка треков артиста Audius (external_id = id пользователя). Не бросает ошибок. */
export async function audiusLiveArtistTracks(externalId: string): Promise<LiveOutcome> {
  const d = deps();
  if (!d || !externalId) return { queried: false, imported: 0 };
  return run(d, `artist:${externalId}`, 1, async () =>
    importRaws(d, await d.client.userTracks(externalId, AUDIUS_ARTIST_TRACKS_LIMIT)),
  );
}

/** Поиск одного трека для переноса музыки: подходящие к импорту кандидаты (без записи в БД). */
export async function audiusFindCandidates(
  client: AudiusClient,
  query: string,
  limit = 5,
): Promise<Array<{ raw: unknown; title: string; artist: string }>> {
  const out: Array<{ raw: unknown; title: string; artist: string }> = [];
  for (const raw of await client.searchTracks(query, limit)) {
    const t = parseAudiusTrack(raw);
    if (t) out.push({ raw, title: t.title, artist: t.artistName });
  }
  return out;
}
