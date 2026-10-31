import type { ImportItem, ImportMatchMeta, ImportMatchResult, TrackDto } from '@volna/shared';
import { env } from '../config/env.js';
import { sequelize } from '../db/sequelize.js';
import {
  AudiusClient,
  AudiusError,
  isImportable,
  parseAudiusTrack,
} from '../integrations/audius.js';
import { genreFor, importAudiusRecords } from '../integrations/audius-import.js';
import { audiusFindCandidates } from './audius-live.service.js';
import {
  DeezerClient,
  DeezerError,
  isDeezerImportable,
  parseDeezerTrack,
} from '../integrations/deezer.js';
import { importDeezerRecords } from '../integrations/deezer-import.js';
import { deezerFindCandidates } from './deezer-live.service.js';
import { isHttpUrl } from '../integrations/jamendo-files.js';
import { importJamendoRecords } from '../integrations/jamendo-import.js';
import {
  JamendoClient,
  JamendoError,
  parseCcLicense,
  parseJamendoTrack,
} from '../integrations/jamendo.js';
import {
  classifyScore,
  cleanTitleForSearch,
  normalizeForMatch,
  primaryArtistName,
  scoreCandidate,
  type CandidateScore,
  type MatchClass,
} from '../lib/match-text.js';
import { transliterateCyrillic } from '../lib/translit.js';
import { getStorage } from '../media/storage.js';
import { loadTracks } from './catalog-mapper.js';
import { select, trackVisible } from './catalog-sql.js';
import { replacementsOf, searchTrackIds } from './search.service.js';

/** Подбор треков каталога по списку «артист - название» (docs/API.md, Import, match). */

/** Сколько запросов в Jamendo разрешено на один вызов match. */
export const JAMENDO_LOOKUP_MAX = 50;
/** То же для Audius (lookupExternal). */
export const AUDIUS_LOOKUP_MAX = 50;
/** Сколько кандидатов отдаётся в ambiguous. */
export const MAX_CANDIDATES = 5;
/** Позиции обрабатываются пачками: ограничивает число параллельных запросов к БД. */
const CHUNK = 10;
const CANDIDATES_BY_TITLE = 15;
const CANDIDATES_BY_ARTIST = 10;

export interface MatchDeps {
  /** подмена клиента Jamendo (тесты); иначе создаётся из JAMENDO_CLIENT_ID */
  jamendoClient?: JamendoClient;
  /** подмена клиента Audius (тесты) */
  audiusClient?: AudiusClient;
  /** подмена клиента Deezer (тесты) */
  deezerClient?: DeezerClient;
  /** подмена fetch для скачивания обложек при импорте (тесты) */
  fetch?: typeof fetch;
}

let deps: MatchDeps = {};

/** Подмена зависимостей (тесты). Вызов без аргумента возвращает значения по умолчанию. */
export function setImportMatchDeps(next: MatchDeps = {}): void {
  deps = next;
}

interface LightTrack {
  id: number;
  title: string;
  play_count: number;
  artists: string[];
}

interface Outcome {
  status: MatchClass;
  /** id выбранного трека (matched) */
  trackId?: number;
  candidateIds: number[];
  score: number;
  source?: 'jamendo-new' | 'audius-new' | 'deezer-new';
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/** Строка для полнотекстового поиска: только буквы/цифры/пробелы (операторы websearch безопасны). */
function searchText(title: string): string {
  return cleanTitleForSearch(title)
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 100);
}

async function candidateIds(item: ImportItem): Promise<number[]> {
  const ids = new Set<number>();
  const q = searchText(item.title);
  if (q !== '') {
    for (const id of await searchTrackIds(replacementsOf(q, CANDIDATES_BY_TITLE))) ids.add(id);
  }
  const artist = normalizeForMatch(primaryArtistName(item.artist));
  if (artist !== '') {
    const title = q || item.title;
    const rows = await select<{ id: number }>(
      `SELECT t.id
         FROM tracks t
         JOIN track_artists ta ON ta.track_id = t.id
         JOIN artists ar ON ar.id = ta.artist_id AND ar.deleted_at IS NULL
        WHERE ${trackVisible('t')}
          AND (similarity(lower(ar.name), :artist) >= 0.45
               OR similarity(lower(ar.name), :artistAlt) >= 0.45)
          AND GREATEST(word_similarity(:title, t.title), word_similarity(:titleAlt, t.title)) >= 0.2
        GROUP BY t.id
        ORDER BY max(GREATEST(word_similarity(:title, t.title), word_similarity(:titleAlt, t.title))) DESC,
                 t.play_count DESC, t.id DESC
        LIMIT :limit`,
      {
        artist,
        artistAlt: transliterateCyrillic(artist) ?? artist,
        title,
        titleAlt: transliterateCyrillic(title) ?? title,
        limit: CANDIDATES_BY_ARTIST,
      },
    );
    for (const row of rows) ids.add(row.id);
  }
  return [...ids];
}

async function loadLight(ids: number[]): Promise<Map<number, LightTrack>> {
  if (ids.length === 0) return new Map();
  const rows = await select<LightTrack>(
    `SELECT t.id, t.title, t.play_count,
            COALESCE(array_agg(a.name) FILTER (WHERE a.id IS NOT NULL), '{}') AS artists
       FROM tracks t
       LEFT JOIN track_artists ta ON ta.track_id = t.id
       LEFT JOIN artists a ON a.id = ta.artist_id AND a.deleted_at IS NULL
      WHERE t.id IN (:ids)
      GROUP BY t.id`,
    { ids },
  );
  return new Map(rows.map((row) => [row.id, row]));
}

interface Scored {
  id: number;
  playCount: number;
  s: CandidateScore;
  cls: MatchClass;
}

/** Решение по одной позиции из оценённых кандидатов. */
function decide(scored: Scored[]): Outcome {
  const sorted = [...scored].sort(
    (a, b) => b.s.score - a.s.score || b.playCount - a.playCount || a.id - b.id,
  );
  const matched = sorted.find((c) => c.cls === 'matched');
  if (matched) {
    return {
      status: 'matched',
      trackId: matched.id,
      candidateIds: [],
      score: round2(matched.s.score),
    };
  }
  const ambiguous = sorted.filter((c) => c.cls === 'ambiguous').slice(0, MAX_CANDIDATES);
  if (ambiguous.length > 0) {
    return {
      status: 'ambiguous',
      candidateIds: ambiguous.map((c) => c.id),
      score: round2(ambiguous[0]!.s.score),
    };
  }
  return { status: 'missing', candidateIds: [], score: round2(sorted[0]?.s.score ?? 0) };
}

const itemKey = (item: ImportItem) =>
  `${normalizeForMatch(item.title)}|${normalizeForMatch(item.artist)}`;

async function matchCatalog(items: ImportItem[]): Promise<Outcome[]> {
  const cache = new Map<string, Outcome>();
  // одинаковые позиции считаются один раз
  const seen = new Set<string>();
  const unique: number[] = [];
  items.forEach((item, index) => {
    const key = itemKey(item);
    if (!seen.has(key)) {
      seen.add(key);
      unique.push(index);
    }
  });

  for (let start = 0; start < unique.length; start += CHUNK) {
    const slice = unique.slice(start, start + CHUNK);
    const perItem = await Promise.all(slice.map((index) => candidateIds(items[index]!)));
    const light = await loadLight([...new Set(perItem.flat())]);
    slice.forEach((index, n) => {
      const item = items[index]!;
      const scored: Scored[] = [];
      for (const id of perItem[n]!) {
        const track = light.get(id);
        if (!track) continue;
        const s = scoreCandidate(item, { title: track.title, artists: track.artists });
        scored.push({ id, playCount: track.play_count, s, cls: classifyScore(s) });
      }
      cache.set(itemKey(item), decide(scored));
    });
  }
  return items.map((item) => ({ ...cache.get(itemKey(item))! }));
}

function jamendoClient(): JamendoClient | null {
  if (deps.jamendoClient) return deps.jamendoClient;
  if (!env.JAMENDO_CLIENT_ID) return null;
  return new JamendoClient({
    clientId: env.JAMENDO_CLIENT_ID,
    minIntervalMs: env.JAMENDO_MIN_INTERVAL_MS,
  });
}

/** Поиск `missing`-позиций в Jamendo (только CC) и точечный импорт найденного. */
async function lookupJamendo(
  client: JamendoClient,
  items: ImportItem[],
  outcomes: Outcome[],
): Promise<void> {
  const done = new Map<string, Outcome | null>();
  const startRequests = client.requests;
  for (let index = 0; index < items.length; index++) {
    if (outcomes[index]!.status !== 'missing') continue;
    const item = items[index]!;
    const key = itemKey(item);
    if (done.has(key)) {
      const earlier = done.get(key);
      if (earlier) outcomes[index] = { ...earlier };
      continue;
    }
    if (client.requests - startRequests >= JAMENDO_LOOKUP_MAX) break;

    let found: Outcome | null = null;
    try {
      const page = await client.getTracks({
        name: cleanTitleForSearch(item.title),
        artistName: primaryArtistName(item.artist),
        limit: MAX_CANDIDATES,
        offset: 0,
        order: 'popularity_total',
      });
      let best: { raw: unknown; s: CandidateScore } | null = null;
      for (const raw of page.results) {
        const track = parseJamendoTrack(raw);
        if (!track || !parseCcLicense(track.licenseCcUrl) || !isHttpUrl(track.audio)) continue;
        const s = scoreCandidate(item, { title: track.name, artists: [track.artistName] });
        if (classifyScore(s) !== 'matched') continue;
        if (!best || s.score > best.s.score) best = { raw, s };
      }
      if (best) {
        const [saved] = await importJamendoRecords([best.raw], {
          sequelize,
          storage: getStorage(),
          ...(deps.fetch ? { fetch: deps.fetch } : {}),
        });
        if (saved) {
          found = {
            status: 'matched',
            trackId: saved.trackId,
            candidateIds: [],
            score: round2(best.s.score),
            source: 'jamendo-new',
          };
        }
      }
    } catch (error) {
      // ключ не принят или лимит Jamendo исчерпан - дальше нет смысла
      if (
        error instanceof JamendoError &&
        (error.kind === 'auth' || error.kind === 'rate_limited')
      ) {
        break;
      }
    }
    done.set(key, found);
    if (found) outcomes[index] = found;
  }
}

/** Подмена клиента Audius в тестах задаётся через MatchDeps.audiusClient. */
function audiusClient(): AudiusClient | null {
  if (deps.audiusClient) return deps.audiusClient;
  if (!env.AUDIUS_LIVE) return null;
  return new AudiusClient({ minIntervalMs: env.AUDIUS_MIN_INTERVAL_MS });
}

/** Поиск `missing`-позиций в Audius и точечный импорт найденного (до 50 запросов). */
async function lookupAudius(
  client: AudiusClient,
  items: ImportItem[],
  outcomes: Outcome[],
): Promise<void> {
  const done = new Map<string, Outcome | null>();
  const startRequests = client.requests;
  for (let index = 0; index < items.length; index++) {
    if (outcomes[index]!.status !== 'missing') continue;
    const item = items[index]!;
    const key = itemKey(item);
    if (done.has(key)) {
      const earlier = done.get(key);
      if (earlier) outcomes[index] = { ...earlier };
      continue;
    }
    if (client.requests - startRequests >= AUDIUS_LOOKUP_MAX) break;
    let found: Outcome | null = null;
    try {
      const query = `${primaryArtistName(item.artist)} ${cleanTitleForSearch(item.title)}`.trim();
      let best: { raw: unknown; s: CandidateScore } | null = null;
      for (const c of await audiusFindCandidates(client, query, MAX_CANDIDATES)) {
        const track = parseAudiusTrack(c.raw);
        if (!track || !isImportable(track) || genreFor(track) === 'skip') continue;
        const s = scoreCandidate(item, { title: track.title, artists: [track.artistName] });
        if (classifyScore(s) !== 'matched') continue;
        if (!best || s.score > best.s.score) best = { raw: c.raw, s };
      }
      if (best) {
        const [saved] = await importAudiusRecords([best.raw], { sequelize });
        if (saved) {
          found = {
            status: 'matched',
            trackId: saved.trackId,
            candidateIds: [],
            score: round2(best.s.score),
            source: 'audius-new',
          };
        }
      }
    } catch (error) {
      if (error instanceof AudiusError && error.kind === 'rate_limited') break;
    }
    done.set(key, found);
    if (found) outcomes[index] = found;
  }
}

function deezerClient(): DeezerClient | null {
  if (deps.deezerClient) return deps.deezerClient;
  if (!env.DEEZER_LIVE) return null;
  return new DeezerClient({ minIntervalMs: env.DEEZER_MIN_INTERVAL_MS });
}

/** Поиск оставшихся `missing` в Deezer (превью 30 с) и точечный импорт (до 50 запросов). */
async function lookupDeezer(
  client: DeezerClient,
  items: ImportItem[],
  outcomes: Outcome[],
): Promise<void> {
  const done = new Map<string, Outcome | null>();
  const startRequests = client.requests;
  for (let index = 0; index < items.length; index++) {
    if (outcomes[index]!.status !== 'missing') continue;
    const item = items[index]!;
    const key = itemKey(item);
    if (done.has(key)) {
      const earlier = done.get(key);
      if (earlier) outcomes[index] = { ...earlier };
      continue;
    }
    if (client.requests - startRequests >= AUDIUS_LOOKUP_MAX) break;
    let found: Outcome | null = null;
    try {
      const query = `${primaryArtistName(item.artist)} ${cleanTitleForSearch(item.title)}`.trim();
      let best: { raw: unknown; s: CandidateScore } | null = null;
      for (const c of await deezerFindCandidates(client, query, MAX_CANDIDATES)) {
        const track = parseDeezerTrack(c.raw);
        if (!track || !isDeezerImportable(track)) continue;
        const s = scoreCandidate(item, { title: track.title, artists: [track.artistName] });
        if (classifyScore(s) !== 'matched') continue;
        if (!best || s.score > best.s.score) best = { raw: c.raw, s };
      }
      if (best) {
        const [saved] = await importDeezerRecords([best.raw], { sequelize });
        if (saved) {
          found = {
            status: 'matched',
            trackId: saved.trackId,
            candidateIds: [],
            score: round2(best.s.score),
            source: 'deezer-new',
          };
        }
      }
    } catch (error) {
      if (error instanceof DeezerError && error.kind === 'rate_limited') break;
    }
    done.set(key, found);
    if (found) outcomes[index] = found;
  }
}

export async function matchItems(
  items: ImportItem[],
  options: { lookupJamendo: boolean; lookupExternal?: boolean },
): Promise<{ results: ImportMatchResult[]; meta: ImportMatchMeta }> {
  const outcomes = await matchCatalog(items);

  const client = options.lookupJamendo ? jamendoClient() : null;
  const startRequests = client?.requests ?? 0;
  if (client) await lookupJamendo(client, items, outcomes);
  const jamendoRequests = client ? client.requests - startRequests : 0;
  const audius = options.lookupExternal ? audiusClient() : null;
  const audiusStart = audius?.requests ?? 0;
  if (audius) await lookupAudius(audius, items, outcomes);
  const deezer = options.lookupExternal ? deezerClient() : null;
  const deezerStart = deezer?.requests ?? 0;
  if (deezer) await lookupDeezer(deezer, items, outcomes);

  const wanted = [
    ...new Set(
      outcomes.flatMap((o) => [...(o.trackId === undefined ? [] : [o.trackId]), ...o.candidateIds]),
    ),
  ];
  const tracks = new Map<number, TrackDto>((await loadTracks(wanted)).map((t) => [t.id, t]));

  const results = outcomes.map((o, index): ImportMatchResult => {
    if (o.status === 'matched') {
      const track = tracks.get(o.trackId!);
      if (track) {
        return {
          index,
          status: 'matched',
          track,
          score: o.score,
          ...(o.source && { source: o.source }),
        };
      }
      return { index, status: 'missing', score: 0 };
    }
    if (o.status === 'ambiguous') {
      const candidates = o.candidateIds.flatMap((id) => {
        const track = tracks.get(id);
        return track ? [track] : [];
      });
      if (candidates.length > 0) return { index, status: 'ambiguous', candidates, score: o.score };
    }
    return { index, status: 'missing', score: o.score };
  });

  const count = (status: string) => results.filter((r) => r.status === status).length;
  return {
    results,
    meta: {
      total: results.length,
      matched: count('matched'),
      ambiguous: count('ambiguous'),
      missing: count('missing'),
      jamendo: { enabled: client !== null, requests: jamendoRequests },
      external: {
        enabled: audius !== null || deezer !== null,
        requests:
          (audius ? audius.requests - audiusStart : 0) +
          (deezer ? deezer.requests - deezerStart : 0),
      },
    },
  };
}
