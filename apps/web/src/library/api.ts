import {
  LIKES_CHECK_MAX_IDS,
  type ApiError,
  type CollectionDto,
  type CreatePlaylistInput,
  type HistoryItemDto,
  type LikesCheckDto,
  type PageMeta,
  type PlaylistDetailDto,
  type PlaylistDto,
  type PlaylistEntryDto,
  type TrackDto,
  type UpdatePlaylistInput,
} from '@volna/shared';
import { apiFetch, apiRequest, ApiRequestError } from '../api/client';
import type { Page } from '../catalog/api';

export const LIBRARY_PAGE_SIZE = 20;

/** Запрос без тела в ответе (204): ошибки разбираются в ApiRequestError, как в apiRequest. */
async function apiNoContent(path: string, init: Parameters<typeof apiFetch>[1] = {}) {
  let res: Response;
  try {
    res = await apiFetch(path, init);
  } catch {
    throw new ApiRequestError(0, 'NETWORK', 'Сервер недоступен');
  }
  if (res.ok) return;
  const body = (await res.json().catch(() => null)) as ApiError | null;
  if (body?.error) {
    throw new ApiRequestError(res.status, body.error.code, body.error.message, {
      details: body.error.details,
    });
  }
  throw new ApiRequestError(
    res.status,
    res.status >= 500 ? 'INTERNAL' : 'NETWORK',
    'Сервер вернул неожиданный ответ',
  );
}

async function getPage<T>(path: string, page: number): Promise<Page<T>> {
  const qs = new URLSearchParams({ page: String(page), limit: String(LIBRARY_PAGE_SIZE) });
  const { data, meta } = await apiRequest<T[], PageMeta>(`${path}?${qs}`);
  return { items: data, meta: meta ?? { page, limit: LIBRARY_PAGE_SIZE, total: data.length } };
}

// ---------- лайки треков ----------

export const likeTrack = (id: number) => apiNoContent(`/me/likes/tracks/${id}`, { method: 'PUT' });
export const unlikeTrack = (id: number) =>
  apiNoContent(`/me/likes/tracks/${id}`, { method: 'DELETE' });

export const getLikedTracks = (page: number) => getPage<TrackDto>('/me/likes/tracks', page);

/** Какие из id лайкнуты. Большие списки режутся на пачки по 100 (лимит API). */
export async function checkLikedTracks(ids: number[]): Promise<Record<number, boolean>> {
  const unique = [...new Set(ids)];
  const out: Record<number, boolean> = {};
  for (let i = 0; i < unique.length; i += LIKES_CHECK_MAX_IDS) {
    const { data } = await apiRequest<LikesCheckDto>('/me/likes/tracks/check', {
      method: 'POST',
      json: { ids: unique.slice(i, i + LIKES_CHECK_MAX_IDS) },
    });
    for (const id of unique.slice(i, i + LIKES_CHECK_MAX_IDS)) out[id] = data[String(id)] === true;
  }
  return out;
}

// ---------- коллекция и история ----------

export async function getCollection(): Promise<CollectionDto> {
  const { data } = await apiRequest<CollectionDto>('/me/collection');
  return data;
}

export const getHistory = (page: number) => getPage<HistoryItemDto>('/me/history', page);

// ---------- плейлисты ----------

export const getMyPlaylists = (page: number) => getPage<PlaylistDto>('/me/playlists', page);

export async function createPlaylist(input: CreatePlaylistInput): Promise<PlaylistDto> {
  const { data } = await apiRequest<PlaylistDto>('/playlists', { method: 'POST', json: input });
  return data;
}

export async function getPlaylist(id: number | string): Promise<PlaylistDetailDto> {
  const { data } = await apiRequest<PlaylistDetailDto>(
    `/playlists/${encodeURIComponent(String(id))}`,
  );
  return data;
}

export async function updatePlaylist(id: number, patch: UpdatePlaylistInput): Promise<PlaylistDto> {
  const { data } = await apiRequest<PlaylistDto>(`/playlists/${id}`, {
    method: 'PATCH',
    json: patch,
  });
  return data;
}

export const deletePlaylist = (id: number) =>
  apiNoContent(`/playlists/${id}`, { method: 'DELETE' });

/** `created: false` — трек уже был в плейлисте (сервер ответил 200 с существующей записью). */
export async function addTrackToPlaylist(
  playlistId: number,
  trackId: number,
): Promise<{ entry: PlaylistEntryDto; created: boolean }> {
  const { data, status } = await apiRequest<PlaylistEntryDto>(`/playlists/${playlistId}/tracks`, {
    method: 'POST',
    json: { trackId },
  });
  return { entry: data, created: status === 201 };
}

export const removePlaylistEntry = (playlistId: number, entryId: number) =>
  apiNoContent(`/playlists/${playlistId}/tracks/${entryId}`, { method: 'DELETE' });

export const reorderPlaylist = (playlistId: number, entryIds: number[]) =>
  apiNoContent(`/playlists/${playlistId}/tracks/order`, { method: 'PUT', json: { entryIds } });
