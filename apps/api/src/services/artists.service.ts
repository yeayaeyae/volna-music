import {
  ARTIST_TOP_TRACKS,
  type ArtistDetailDto,
  type ArtistDto,
  type ArtistSort,
} from '@volna/shared';
import { HttpError } from '../middleware/errors.js';
import { Artist, Follow } from '../models/index.js';
import { selectAlbumIds } from './albums.service.js';
import { loadAlbums, loadArtists, loadTracks } from './catalog-mapper.js';
import { artistVisible, offsetOf, selectIds, selectTotal, trackVisible } from './catalog-sql.js';
import { selectTrackIds } from './tracks.service.js';

const ORDER_BY: Record<ArtistSort, string> = {
  popular: 'COALESCE(SUM(t.play_count), 0) DESC, ar.id DESC',
  name: 'lower(ar.name) ASC, ar.id ASC',
};

/** id видимых артистов страницы: внутреннее соединение с видимыми треками (любая роль). */
export function selectArtistIds(sort: ArtistSort, limit: number, offset = 0): Promise<number[]> {
  return selectIds(
    `SELECT ar.id
       FROM artists ar
       JOIN track_artists ta ON ta.artist_id = ar.id
       JOIN tracks t ON t.id = ta.track_id AND ${trackVisible('t')}
      WHERE ar.deleted_at IS NULL
      GROUP BY ar.id
      ORDER BY ${ORDER_BY[sort]}
      LIMIT :limit OFFSET :offset`,
    { limit, offset },
  );
}

export async function listArtists(
  sort: ArtistSort,
  page: number,
  limit: number,
): Promise<{ items: ArtistDto[]; total: number }> {
  const [ids, total] = await Promise.all([
    selectArtistIds(sort, limit, offsetOf(page, limit)),
    selectTotal(`SELECT count(*)::int AS total FROM artists ar WHERE ${artistVisible('ar')}`),
  ]);
  return { items: await loadArtists(ids), total };
}

export async function getArtist(slug: string): Promise<ArtistDetailDto> {
  // paranoid-модель сама скрывает мягко удалённых
  const artist = await Artist.findOne({ where: { slug }, attributes: ['id'] });
  if (!artist) throw new HttpError(404, 'NOT_FOUND', 'Артист не найден');

  const [[dto], followersCount, topIds, albumIds] = await Promise.all([
    loadArtists([artist.id], false),
    Follow.count({ where: { artistId: artist.id } }),
    selectTrackIds({ artist: slug }, 'popular', ARTIST_TOP_TRACKS),
    selectAlbumIds({ artist: slug }, 'release', 1000),
  ]);
  if (!dto) throw new HttpError(404, 'NOT_FOUND', 'Артист не найден');

  const [topTracks, albums] = await Promise.all([loadTracks(topIds), loadAlbums(albumIds)]);
  return { ...dto, followersCount, topTracks, albums };
}
