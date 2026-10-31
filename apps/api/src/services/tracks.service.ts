import type { TrackDto, TrackSort } from '@volna/shared';
import { HttpError } from '../middleware/errors.js';
import { loadTracks } from './catalog-mapper.js';
import {
  offsetOf,
  select,
  selectIds,
  selectTotal,
  trackVisible,
  type Replacements,
} from './catalog-sql.js';

export interface TrackFilter {
  genre?: string;
  /** slug артиста (любая роль) */
  artist?: string;
  album?: number;
}

/** `album` - порядок страницы альбома (внутренний, наружу не отдаётся). */
export type TrackOrder = TrackSort | 'album';

const ORDER_BY: Record<TrackOrder, string> = {
  new: 'COALESCE(t.published_at, t.created_at) DESC, t.id DESC',
  popular: 't.play_count DESC, t.id DESC',
  title: 'lower(t.title) ASC, t.id ASC',
  album: 't.track_number ASC NULLS LAST, t.id ASC',
};

function whereOf(filter: TrackFilter): { where: string; replacements: Replacements } {
  const conditions = [trackVisible('t')];
  const replacements: Replacements = {};
  if (filter.genre !== undefined) {
    conditions.push(`EXISTS (
      SELECT 1 FROM track_genres fg JOIN genres fgg ON fgg.id = fg.genre_id
      WHERE fg.track_id = t.id AND fgg.slug = :genre
    )`);
    replacements.genre = filter.genre;
  }
  if (filter.artist !== undefined) {
    conditions.push(`EXISTS (
      SELECT 1 FROM track_artists fa JOIN artists far ON far.id = fa.artist_id
      WHERE fa.track_id = t.id AND far.slug = :artist AND far.deleted_at IS NULL
    )`);
    replacements.artist = filter.artist;
  }
  if (filter.album !== undefined) {
    conditions.push('t.album_id = :album');
    replacements.album = filter.album;
  }
  return { where: conditions.join(' AND '), replacements };
}

/** id видимых треков страницы (1 запрос). */
export function selectTrackIds(
  filter: TrackFilter,
  order: TrackOrder,
  limit: number,
  offset = 0,
): Promise<number[]> {
  const { where, replacements } = whereOf(filter);
  return selectIds(
    `SELECT t.id FROM tracks t WHERE ${where} ORDER BY ${ORDER_BY[order]} LIMIT :limit OFFSET :offset`,
    { ...replacements, limit, offset },
  );
}

export function countTracks(filter: TrackFilter): Promise<number> {
  const { where, replacements } = whereOf(filter);
  return selectTotal(`SELECT count(*)::int AS total FROM tracks t WHERE ${where}`, replacements);
}

export async function listTracks(
  filter: TrackFilter,
  sort: TrackSort,
  page: number,
  limit: number,
): Promise<{ items: TrackDto[]; total: number }> {
  const [ids, total] = await Promise.all([
    selectTrackIds(filter, sort, limit, offsetOf(page, limit)),
    countTracks(filter),
  ]);
  return { items: await loadTracks(ids), total };
}

/** Треки по списку id: порядок как в запросе, невидимые и несуществующие пропускаются. */
export async function listTracksByIds(ids: number[]): Promise<TrackDto[]> {
  const visible = new Set(
    await selectIds(`SELECT t.id FROM tracks t WHERE t.id IN (:ids) AND ${trackVisible('t')}`, {
      ids,
    }),
  );
  return loadTracks([...new Set(ids)].filter((id) => visible.has(id)));
}

export interface PlayableTrack {
  id: number;
  audioKey: string | null;
  audioUrl: string | null;
  source: string;
  /** id во внешнем источнике (у deezer - id трека для свежего превью) */
  externalId: string | null;
  durationSec: number | null;
}

/**
 * Трек для воспроизведения (stream-url, stream, listen): те же правила видимости, что у каталога
 * (`trackVisible`). Невидимый трек - 404, как будто его нет.
 */
export async function findPlayableTrack(id: number): Promise<PlayableTrack> {
  const rows = await select<{
    id: number;
    audio_key: string | null;
    audio_url: string | null;
    source: string;
    external_id: string | null;
    duration_sec: number | null;
  }>(
    `SELECT t.id, t.audio_key, t.audio_url, t.source, t.external_id, t.duration_sec
       FROM tracks t WHERE t.id = :id AND ${trackVisible('t')}`,
    { id },
  );
  const row = rows[0];
  if (!row) throw new HttpError(404, 'NOT_FOUND', 'Трек не найден');
  return {
    id: row.id,
    audioKey: row.audio_key,
    audioUrl: row.audio_url,
    source: row.source,
    externalId: row.external_id,
    durationSec: row.duration_sec,
  };
}

export async function getTrack(id: number): Promise<TrackDto> {
  const ids = await selectIds(
    `SELECT t.id FROM tracks t WHERE t.id = :id AND ${trackVisible('t')}`,
    {
      id,
    },
  );
  const [track] = await loadTracks(ids);
  if (!track) throw new HttpError(404, 'NOT_FOUND', 'Трек не найден');
  return track;
}
