import { GENRE_MIN_TRACKS, type GenreDto, type TrackDto, type TrackSort } from '@volna/shared';
import { HttpError } from '../middleware/errors.js';
import { Genre } from '../models/index.js';
import { loadGenres } from './catalog-mapper.js';
import { listTracks } from './tracks.service.js';

/**
 * Жанры по русскому названию. По умолчанию без жанров, где меньше GENRE_MIN_TRACKS видимых
 * треков; `all` отдаёт все жанры хотя бы с одним видимым треком.
 */
export function listGenres(all = false): Promise<GenreDto[]> {
  return loadGenres('name', undefined, all ? 1 : GENRE_MIN_TRACKS);
}

/** Треки жанра; несуществующий жанр - 404, существующий пустой - пустой список. */
export async function listGenreTracks(
  slug: string,
  sort: TrackSort,
  page: number,
  limit: number,
): Promise<{ items: TrackDto[]; total: number }> {
  const genre = await Genre.findOne({ where: { slug }, attributes: ['id'] });
  if (!genre) throw new HttpError(404, 'NOT_FOUND', 'Жанр не найден');
  return listTracks({ genre: slug }, sort, page, limit);
}
