import { queryOptions } from '@tanstack/react-query';
import { getAlbum, getArtist, getGenres, getHome } from './api';

// Ключи и функции запросов в одном месте: страницы и «играть альбом» из карточки делят кэш.
export const homeQuery = () =>
  queryOptions({ queryKey: ['home'], queryFn: ({ signal }) => getHome(signal), staleTime: 60_000 });

export const albumQuery = (id: string | number) =>
  queryOptions({ queryKey: ['album', String(id)], queryFn: () => getAlbum(id), staleTime: 60_000 });

export const artistQuery = (slug: string) =>
  queryOptions({ queryKey: ['artist', slug], queryFn: () => getArtist(slug), staleTime: 60_000 });

export const genresQuery = () =>
  queryOptions({ queryKey: ['genres'], queryFn: getGenres, staleTime: 5 * 60_000 });
