import type { SearchResultDto, SearchType } from '@volna/shared';
import { transliterateCyrillic } from '../lib/translit.js';
import { deezerLiveSearch, isDeezerLiveEnabled } from './deezer-live.service.js';
import { audiusLiveSearch, isAudiusLiveEnabled } from './audius-live.service.js';
import { isLiveEnabled, liveSearch, type LiveOutcome } from './jamendo-live.service.js';
import { loadAlbums, loadArtists, loadTracks } from './catalog-mapper.js';
import {
  albumVisible,
  artistVisible,
  selectIds,
  trackVisible,
  type Replacements,
} from './catalog-sql.js';

/** Порог trigram-сходства (word_similarity) для обычных запросов. */
export const TRIGRAM_THRESHOLD = 0.3;
/** Для запросов короче 3 символов триграмм мало: порог выше, чтобы не шуметь окончаниями слов. */
export const SHORT_QUERY_THRESHOLD = 0.5;
const SHORT_QUERY_LENGTH = 3;

export interface SearchParams {
  q: string;
  types: SearchType[];
  limit: number;
}

const STOP_WORDS = new Set([
  'the', 'a', 'an', 'of', 'and', 'or', 'in', 'on', 'at', 'to', 'for', 'by', 'with', 'is', 'it',
  'и', 'в', 'во', 'на', 'с', 'со', 'к', 'о', 'об', 'по', 'из', 'за', 'у', 'а', 'но', 'я', 'не',
]);

/** Значимые слова запроса (без стоп-слов EN/RU); если все слова стоп-слова - все слова. */
export function significantWords(q: string): string[] {
  const words = q.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const significant = words.filter((w) => !STOP_WORDS.has(w));
  return significant.length > 0 ? significant : words;
}

interface Column {
  col: string;
  vec: string;
}

/**
 * Поисковый предикат по одной или нескольким текстовым колонкам:
 *  - fts: websearch_to_tsquery('russian', qs) @@ vec (морфология: «песни» -> «песня»);
 *  - trigram: word_similarity(qs | translit(qs), col) >= порог (префиксы, опечатки, регистр);
 *  - qs - запрос без стоп-слов («the weeknd» -> «weeknd»), поэтому «the», «of» ничего не матчат;
 *  - score = max(1 + ts_rank, similarity) + бонус за точное совпадение с q или qs (+2) / начало (+0.5).
 * Значения идут только через replacements, SQL-инъекции исключены.
 */
function matcher(cols: Column[], extraLateral = '') {
  const sims = cols.flatMap((c) => [
    `word_similarity(:qs, COALESCE(${c.col}, ''))`,
    `word_similarity(:qsAlt, COALESCE(${c.col}, ''))`,
  ]);
  const fts = cols.map((c) => `${c.vec} @@ m.tsq`).join(' OR ');
  const rank = cols
    .map((c) => `CASE WHEN ${c.vec} @@ m.tsq THEN 1 + ts_rank(${c.vec}, m.tsq) ELSE 0 END`)
    .join(', ');
  const exact = cols
    .map((c) => `lower(COALESCE(${c.col}, '')) IN (lower(:q), lower(:qs), :qAlt)`)
    .join(' OR ');
  const starts = cols
    .map(
      (c) =>
        `starts_with(lower(COALESCE(${c.col}, '')), lower(:qs)) OR starts_with(lower(COALESCE(${c.col}, '')), :qAlt)`,
    )
    .join(' OR ');
  return {
    lateral: `${extraLateral} CROSS JOIN LATERAL (
      SELECT websearch_to_tsquery('russian', :qs) AS tsq, GREATEST(${sims.join(', ')}) AS sim
    ) m`,
    where: `((${fts}) OR m.sim >= :threshold)`,
    score: `(GREATEST(${rank}, CASE WHEN m.sim >= :threshold THEN m.sim ELSE 0 END)
      + CASE WHEN ${exact} THEN 2 WHEN ${starts} THEN 0.5 ELSE 0 END)`,
  };
}

export function replacementsOf(q: string, limit: number): Replacements {
  const qs = significantWords(q).join(' ') || q;
  const length = [...qs].length;
  return {
    q,
    qs,
    // транслитерация кириллицы в латиницу; без кириллицы - тот же запрос в нижнем регистре
    qAlt: transliterateCyrillic(q) ?? q.toLowerCase(),
    qsAlt: transliterateCyrillic(qs) ?? qs.toLowerCase(),
    threshold: length < SHORT_QUERY_LENGTH ? SHORT_QUERY_THRESHOLD : TRIGRAM_THRESHOLD,
    limit,
  };
}

/** Треки ищутся по названию и по имени главного артиста; при равной релевантности Deezer выше. */
export function searchTrackIds(replacements: Replacements): Promise<number[]> {
  const m = matcher(
    [
      { col: 't.title', vec: 't.search_vector' },
      { col: 'tar.name', vec: "to_tsvector('russian', COALESCE(tar.name, ''))" },
    ],
    `LEFT JOIN LATERAL (
        SELECT string_agg(a.name, ' ') AS name FROM track_artists ta
          JOIN artists a ON a.id = ta.artist_id AND a.deleted_at IS NULL
         WHERE ta.track_id = t.id AND ta.role = 'main'
      ) tar ON true`,
  );
  return selectIds(
    `SELECT t.id FROM tracks t ${m.lateral}
      WHERE ${trackVisible('t')} AND ${m.where}
      ORDER BY ${m.score} DESC, (t.source = 'deezer') DESC, t.play_count DESC, t.id DESC
      LIMIT :limit`,
    replacements,
  );
}

function searchAlbumIds(replacements: Replacements): Promise<number[]> {
  const m = matcher([{ col: 'al.title', vec: "to_tsvector('russian', al.title)" }]);
  return selectIds(
    `SELECT al.id FROM albums al JOIN artists ar ON ar.id = al.artist_id ${m.lateral}
      WHERE ${albumVisible('al', 'ar')} AND ${m.where}
      ORDER BY ${m.score} DESC, al.id DESC
      LIMIT :limit`,
    replacements,
  );
}

function searchArtistIds(replacements: Replacements): Promise<number[]> {
  const m = matcher([{ col: 'ar.name', vec: "to_tsvector('russian', ar.name)" }]);
  return selectIds(
    `SELECT ar.id FROM artists ar ${m.lateral}
      WHERE ${artistVisible('ar')} AND ${m.where}
      ORDER BY ${m.score} DESC, ar.id DESC
      LIMIT :limit`,
    replacements,
  );
}

/** Поиск по запрошенным типам; в результате только запрошенные группы (порядок ключей фиксирован). */
export async function search({ q, types, limit }: SearchParams): Promise<SearchResultDto> {
  const replacements = replacementsOf(q, limit);
  const wanted = new Set(types);

  const [tracks, albums, artists] = await Promise.all([
    wanted.has('track') ? searchTrackIds(replacements).then(loadTracks) : undefined,
    wanted.has('album') ? searchAlbumIds(replacements).then(loadAlbums) : undefined,
    wanted.has('artist')
      ? searchArtistIds(replacements).then((ids) => loadArtists(ids))
      : undefined,
  ]);

  return {
    ...(tracks && { tracks }),
    ...(albums && { albums }),
    ...(artists && { artists }),
  };
}

/** Локальных треков меньше этого числа (и не больше limit) - запускается догрузка из Jamendo. */
export const LIVE_TRACKS_THRESHOLD = 10;

/** Есть ли среди локальных треков такой, где все значимые слова запроса есть в названии или артисте. */
export function hasFullMatch(result: SearchResultDto, q: string): boolean {
  const words = significantWords(q);
  const alt = significantWords(transliterateCyrillic(q) ?? q);
  return (result.tracks ?? []).some((t) => {
    const text = `${t.title} ${t.artists.map((a) => a.name).join(' ')}`.toLowerCase();
    return words.every((w) => text.includes(w)) || alt.every((w) => text.includes(w));
  });
}

/**
 * Поиск с живой догрузкой (Audius и, если включён JAMENDO_LIVE, Jamendo): мало локальных треков или нет полного совпадения значимых слов ->
 * спрашиваем источники параллельно (у каждого свой таймаут 2,5 с), импортируем найденное и
 * повторяем локальный поиск. Без включённых источников = обычный поиск.
 */
export async function searchWithLive(params: SearchParams): Promise<{
  result: SearchResultDto;
  jamendo?: LiveOutcome;
  audius?: LiveOutcome;
  deezer?: LiveOutcome;
}> {
  const first = await search(params);
  const jOn = isLiveEnabled();
  const aOn = isAudiusLiveEnabled();
  const dOn = isDeezerLiveEnabled();
  if (!jOn && !aOn && !dOn) return { result: first };
  const idle: LiveOutcome = { queried: false, imported: 0 };
  const needed = Math.min(LIVE_TRACKS_THRESHOLD, params.limit);
  if (!params.types.includes('track') || (first.tracks?.length ?? 0) >= needed && hasFullMatch(first, params.q)) {
    return {
      result: first,
      ...(jOn && { jamendo: idle }),
      ...(aOn && { audius: idle }),
      ...(dOn && { deezer: idle }),
    };
  }
  const [jamendo, audius, deezer] = await Promise.all([
    jOn ? liveSearch(params.q) : Promise.resolve(undefined),
    aOn ? audiusLiveSearch(params.q) : Promise.resolve(undefined),
    dOn ? deezerLiveSearch(params.q) : Promise.resolve(undefined),
  ]);
  const imported = (jamendo?.imported ?? 0) + (audius?.imported ?? 0) + (deezer?.imported ?? 0);
  return {
    result: imported > 0 ? await search(params) : first,
    ...(jamendo && { jamendo }),
    ...(audius && { audius }),
    ...(deezer && { deezer }),
  };
}
