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

/**
 * Один поисковый предикат по текстовой колонке `col` с вектором `vec`:
 *  - fts: websearch_to_tsquery('russian', q) @@ vec (морфология: «песни» -> «песня»);
 *  - trigram: word_similarity(q | translit(q), col) >= порог (префиксы, опечатки, регистр);
 *  - score = max(1 + ts_rank, similarity) + бонус за точное совпадение (+2) / начало названия (+0.5).
 * Значения идут только через replacements (:q, :qAlt, :threshold), SQL-инъекции исключены.
 */
function matcher(col: string, vec: string) {
  return {
    lateral: `CROSS JOIN LATERAL (
      SELECT websearch_to_tsquery('russian', :q) AS tsq,
             GREATEST(word_similarity(:q, ${col}), word_similarity(:qAlt, ${col})) AS sim
    ) m`,
    where: `(${vec} @@ m.tsq OR m.sim >= :threshold)`,
    score: `(GREATEST(
        CASE WHEN ${vec} @@ m.tsq THEN 1 + ts_rank(${vec}, m.tsq) ELSE 0 END,
        CASE WHEN m.sim >= :threshold THEN m.sim ELSE 0 END
      ) + CASE
        WHEN lower(${col}) = lower(:q) OR lower(${col}) = :qAlt THEN 2
        WHEN starts_with(lower(${col}), lower(:q)) OR starts_with(lower(${col}), :qAlt) THEN 0.5
        ELSE 0
      END)`,
  };
}

export function replacementsOf(q: string, limit: number): Replacements {
  const length = [...q].length;
  return {
    q,
    // транслитерация кириллицы в латиницу; без кириллицы - тот же запрос в нижнем регистре
    qAlt: transliterateCyrillic(q) ?? q.toLowerCase(),
    threshold: length < SHORT_QUERY_LENGTH ? SHORT_QUERY_THRESHOLD : TRIGRAM_THRESHOLD,
    limit,
  };
}

export function searchTrackIds(replacements: Replacements): Promise<number[]> {
  const m = matcher('t.title', 't.search_vector');
  return selectIds(
    `SELECT t.id FROM tracks t ${m.lateral}
      WHERE ${trackVisible('t')} AND ${m.where}
      ORDER BY ${m.score} DESC, t.play_count DESC, t.id DESC
      LIMIT :limit`,
    replacements,
  );
}

function searchAlbumIds(replacements: Replacements): Promise<number[]> {
  const m = matcher('al.title', "to_tsvector('russian', al.title)");
  return selectIds(
    `SELECT al.id FROM albums al JOIN artists ar ON ar.id = al.artist_id ${m.lateral}
      WHERE ${albumVisible('al', 'ar')} AND ${m.where}
      ORDER BY ${m.score} DESC, al.id DESC
      LIMIT :limit`,
    replacements,
  );
}

function searchArtistIds(replacements: Replacements): Promise<number[]> {
  const m = matcher('ar.name', "to_tsvector('russian', ar.name)");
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

/**
 * Поиск с живой догрузкой (Audius и, если включён JAMENDO_LIVE, Jamendo): мало локальных треков ->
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
  if (!params.types.includes('track') || (first.tracks?.length ?? 0) >= needed) {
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
