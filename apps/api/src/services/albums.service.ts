import type { AlbumDetailDto, AlbumDto, AlbumSort } from '@volna/shared';
import { HttpError } from '../middleware/errors.js';
import { loadAlbums, loadTracks } from './catalog-mapper.js';
import {
  albumVisible,
  offsetOf,
  selectIds,
  selectTotal,
  type Replacements,
} from './catalog-sql.js';
import { selectTrackIds } from './tracks.service.js';

export interface AlbumFilter {
  /** slug артиста */
  artist?: string;
}

const ORDER_BY: Record<AlbumSort, string> = {
  new: 'al.created_at DESC, al.id DESC',
  release: 'al.release_date DESC NULLS LAST, al.id DESC',
  title: 'lower(al.title) ASC, al.id ASC',
};

function whereOf(filter: AlbumFilter): { where: string; replacements: Replacements } {
  const conditions = [albumVisible('al', 'ar')];
  const replacements: Replacements = {};
  if (filter.artist !== undefined) {
    conditions.push('ar.slug = :artist');
    replacements.artist = filter.artist;
  }
  return { where: conditions.join(' AND '), replacements };
}

const FROM = 'FROM albums al JOIN artists ar ON ar.id = al.artist_id';

export function selectAlbumIds(
  filter: AlbumFilter,
  sort: AlbumSort,
  limit: number,
  offset = 0,
): Promise<number[]> {
  const { where, replacements } = whereOf(filter);
  return selectIds(
    `SELECT al.id ${FROM} WHERE ${where} ORDER BY ${ORDER_BY[sort]} LIMIT :limit OFFSET :offset`,
    { ...replacements, limit, offset },
  );
}

export async function listAlbums(
  filter: AlbumFilter,
  sort: AlbumSort,
  page: number,
  limit: number,
): Promise<{ items: AlbumDto[]; total: number }> {
  const { where, replacements } = whereOf(filter);
  const [ids, total] = await Promise.all([
    selectAlbumIds(filter, sort, limit, offsetOf(page, limit)),
    selectTotal(`SELECT count(*)::int AS total ${FROM} WHERE ${where}`, replacements),
  ]);
  return { items: await loadAlbums(ids), total };
}

export async function getAlbum(id: number): Promise<AlbumDetailDto> {
  const [[album], trackIds] = await Promise.all([
    loadAlbums([id]),
    selectTrackIds({ album: id }, 'album', 1000),
  ]);
  if (!album) throw new HttpError(404, 'NOT_FOUND', 'Альбом не найден');
  return { ...album, tracks: await loadTracks(trackIds) };
}
