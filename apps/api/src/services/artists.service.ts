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
import { artistVisible, offsetOf, select, selectIds, selectTotal, trackVisible } from './catalog-sql.js';
import { deezerLiveArtistTracks } from './deezer-live.service.js';
import { audiusLiveArtistTracks } from './audius-live.service.js';
import { liveArtistTracks } from './jamendo-live.service.js';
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

/** Артист Jamendo с < 10 видимыми треками: догружаем его популярное (таймаут, кэш и лимит внутри). */
async function topUpFromJamendo(artistId: number): Promise<void> {
  const [row] = await select<{ external_id: string | null; source: string; n: number }>(
    `SELECT ar.external_id, ar.source,
            (SELECT count(*)::int FROM track_artists ta JOIN tracks t ON t.id = ta.track_id
              WHERE ta.artist_id = ar.id AND ${trackVisible('t')}) AS n
       FROM artists ar WHERE ar.id = :id AND ar.source IN ('jamendo', 'audius', 'deezer')`,
    { id: artistId },
  );
  if (!row?.external_id || row.n >= ARTIST_LIVE_THRESHOLD) return;
  if (row.source === 'audius') await audiusLiveArtistTracks(row.external_id);
  else if (row.source === 'deezer') await deezerLiveArtistTracks(row.external_id);
  else await liveArtistTracks(row.external_id);
}

export const ARTIST_LIVE_THRESHOLD = 10;

export async function getArtist(slug: string): Promise<ArtistDetailDto> {
  // paranoid-модель сама скрывает мягко удалённых
  const artist = await Artist.findOne({ where: { slug }, attributes: ['id'] });
  if (!artist) throw new HttpError(404, 'NOT_FOUND', 'Артист не найден');
  await topUpFromJamendo(artist.id);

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
