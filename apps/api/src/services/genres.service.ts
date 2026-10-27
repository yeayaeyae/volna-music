import type { GenreDto, TrackDto, TrackSort } from '@volna/shared';
import { HttpError } from '../middleware/errors.js';
import { Genre } from '../models/index.js';
import { loadGenres } from './catalog-mapper.js';
import { listTracks } from './tracks.service.js';

/** Жанры, в которых есть видимые треки, по алфавиту. */
export function listGenres(): Promise<GenreDto[]> {
  return loadGenres('name');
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
