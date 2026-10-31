import type {
  AlbumDetailDto,
  ArtistDetailDto,
  GenreDto,
  HomeDto,
  PageMeta,
  SearchResultDto,
  TrackDto,
  TrackSort,
} from '@volna/shared';
import { apiRequest } from '../api/client';

// Публичный каталог: токен не нужен (auth: false), ответы кэшируются сервером на минуту.

export interface Page<T> {
  items: T[];
  meta: PageMeta;
}

export async function getHome(signal?: AbortSignal): Promise<HomeDto> {
  const { data } = await apiRequest<HomeDto>('/home', { auth: false, ...(signal && { signal }) });
  return data;
}

export async function searchCatalog(q: string, signal?: AbortSignal): Promise<SearchResultDto> {
  const { data } = await apiRequest<SearchResultDto>(
    `/search?${new URLSearchParams({ q, type: 'track,album,artist', limit: '20' })}`,
    { auth: false, ...(signal && { signal }) },
  );
  return data;
}

export async function getArtist(slug: string): Promise<ArtistDetailDto> {
  const { data } = await apiRequest<ArtistDetailDto>(`/artists/${encodeURIComponent(slug)}`, {
    auth: false,
  });
  return data;
}

export async function getAlbum(id: number | string): Promise<AlbumDetailDto> {
  const { data } = await apiRequest<AlbumDetailDto>(`/albums/${encodeURIComponent(String(id))}`, {
    auth: false,
  });
  return data;
}

export async function getGenres(): Promise<GenreDto[]> {
  const { data } = await apiRequest<GenreDto[]>('/genres', { auth: false });
  return data;
}

export const GENRE_PAGE_SIZE = 20;

export async function getGenreTracks(
  slug: string,
  sort: TrackSort,
  page: number,
  limit: number = GENRE_PAGE_SIZE,
): Promise<Page<TrackDto>> {
  const qs = new URLSearchParams({ sort, page: String(page), limit: String(limit) });
  const { data, meta } = await apiRequest<TrackDto[], PageMeta>(
    `/genres/${encodeURIComponent(slug)}/tracks?${qs}`,
    { auth: false },
  );
  return {
    items: data,
    meta: meta ?? { page, limit, total: data.length },
  };
}

/** Страница общего списка треков (`GET /tracks`): источник для «Моей волны». */
export async function getTracksPage(
  sort: TrackSort,
  page: number,
  limit: number,
): Promise<Page<TrackDto>> {
  const qs = new URLSearchParams({ sort, page: String(page), limit: String(limit) });
  const { data, meta } = await apiRequest<TrackDto[], PageMeta>(`/tracks?${qs}`, { auth: false });
  return { items: data, meta: meta ?? { page, limit, total: data.length } };
}

export const ARTIST_TRACKS_PAGE_SIZE = 20;

/** Все треки артиста (`GET /tracks?artist=<slug>`), по популярности — как «Популярные треки» на его странице. */
export async function getArtistTracks(slug: string, page: number): Promise<Page<TrackDto>> {
  const qs = new URLSearchParams({
    artist: slug,
    sort: 'popular',
    page: String(page),
    limit: String(ARTIST_TRACKS_PAGE_SIZE),
  });
  const { data, meta } = await apiRequest<TrackDto[], PageMeta>(`/tracks?${qs}`, { auth: false });
  return {
    items: data,
    meta: meta ?? { page, limit: ARTIST_TRACKS_PAGE_SIZE, total: data.length },
  };
}

/** Пачка треков по id (до 50 за запрос), порядок как в запросе, невидимые пропущены. */
export async function getTracksByIds(ids: number[]): Promise<TrackDto[]> {
  const out: TrackDto[] = [];
  for (let i = 0; i < ids.length; i += 50) {
    const { data } = await apiRequest<TrackDto[]>(`/tracks?ids=${ids.slice(i, i + 50).join(',')}`, {
      auth: false,
    });
    out.push(...data);
  }
  return out;
}
