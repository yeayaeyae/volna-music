import { HOME_BLOCK_SIZE, type HomeDto } from '@volna/shared';
import { selectAlbumIds } from './albums.service.js';
import { selectArtistIds } from './artists.service.js';
import { loadAlbums, loadArtists, loadGenres, loadTracks } from './catalog-mapper.js';
import { selectTrackIds } from './tracks.service.js';

/** Витрина главной: фиксированное число запросов (5 выборок id/жанров + 4 пачки гидрации). */
export async function getHome(): Promise<HomeDto> {
  const size = HOME_BLOCK_SIZE;
  const [newTracks, newAlbums, popularTracks, genres, popularArtists] = await Promise.all([
    selectTrackIds({}, 'new', size).then(loadTracks),
    selectAlbumIds({}, 'new', size).then(loadAlbums),
    selectTrackIds({}, 'popular', size).then(loadTracks),
    loadGenres('popular', size),
    selectArtistIds('popular', size).then((ids) => loadArtists(ids)),
  ]);
  return { newTracks, newAlbums, popularTracks, genres, popularArtists };
}
