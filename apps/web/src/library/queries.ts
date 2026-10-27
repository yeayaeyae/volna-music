import { infiniteQueryOptions, queryOptions } from '@tanstack/react-query';
import type { Page } from '../catalog/api';
import { getCollection, getHistory, getLikedTracks, getMyPlaylists, getPlaylist } from './api';

const nextPage = (last: Page<unknown>) =>
  last.meta.page * last.meta.limit < last.meta.total ? last.meta.page + 1 : undefined;

export const collectionQuery = () =>
  queryOptions({ queryKey: ['collection'], queryFn: getCollection, staleTime: 30_000 });

export const likedTracksQuery = () =>
  infiniteQueryOptions({
    queryKey: ['liked-tracks'],
    queryFn: ({ pageParam }) => getLikedTracks(pageParam),
    initialPageParam: 1,
    getNextPageParam: nextPage,
  });

export const myPlaylistsQuery = () =>
  infiniteQueryOptions({
    queryKey: ['my-playlists'],
    queryFn: ({ pageParam }) => getMyPlaylists(pageParam),
    initialPageParam: 1,
    getNextPageParam: nextPage,
  });

export const historyQuery = () =>
  infiniteQueryOptions({
    queryKey: ['history'],
    queryFn: ({ pageParam }) => getHistory(pageParam),
    initialPageParam: 1,
    getNextPageParam: nextPage,
  });

export const playlistQuery = (id: string | number) =>
  queryOptions({ queryKey: ['playlist', String(id)], queryFn: () => getPlaylist(id) });
