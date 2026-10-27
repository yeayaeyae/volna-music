import {
  COLLECTION_PREVIEW_SIZE,
  type AlbumDto,
  type ArtistDto,
  type CollectionDto,
  type PlaylistDto,
  type TrackDto,
} from '@volna/shared';
import { listLikes } from './likes.service.js';
import { listOwnPlaylists } from './playlists.service.js';

/** Сводка коллекции: счётчики и первые элементы каждого блока. */
export async function getCollection(userId: number): Promise<CollectionDto> {
  const n = COLLECTION_PREVIEW_SIZE;
  const [tracks, albums, artists, playlists, savedPlaylists] = await Promise.all([
    listLikes<TrackDto>('tracks', userId, 1, n),
    listLikes<AlbumDto>('albums', userId, 1, n),
    listLikes<ArtistDto>('artists', userId, 1, n),
    listOwnPlaylists(userId, 1, n),
    listLikes<PlaylistDto>('playlists', userId, 1, n),
  ]);
  return { tracks, albums, artists, playlists, savedPlaylists };
}
