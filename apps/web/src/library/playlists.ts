import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  createPlaylistSchema,
  type CreatePlaylistInput,
  type PlaylistDetailDto,
  type PlaylistDto,
  type UpdatePlaylistInput,
} from '@volna/shared';
import { errorMessage, isApiError } from '../api/errors';
import { pushToast } from '../toast/toastStore';
import {
  addTrackToPlaylist,
  createPlaylist,
  deletePlaylist,
  removePlaylistEntry,
  reorderPlaylist,
  updatePlaylist,
} from './api';

export interface PlaylistFormValues {
  title: string;
  description: string;
  isPublic: boolean;
}

/**
 * Проверка формы схемой из packages/shared (та же, что на сервере).
 * `input` - готовое тело запроса: trim применён, пустое описание = null.
 */
export function parsePlaylistForm(
  v: PlaylistFormValues,
):
  | { ok: true; input: CreatePlaylistInput }
  | { ok: false; errors: { title?: string; description?: string } } {
  const res = createPlaylistSchema.safeParse({
    title: v.title,
    description: v.description,
    isPublic: v.isPublic,
  });
  if (res.success) return { ok: true, input: res.data };
  const errors: { title?: string; description?: string } = {};
  for (const issue of res.error.issues) {
    const field = issue.path[0];
    if (field === 'title' || field === 'description') errors[field] ??= issue.message;
  }
  return { ok: false, errors };
}

function useInvalidateLists() {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: ['my-playlists'] });
    void qc.invalidateQueries({ queryKey: ['collection'] });
  };
}

export function useCreatePlaylist() {
  const invalidate = useInvalidateLists();
  return useMutation({
    mutationFn: (input: CreatePlaylistInput) => createPlaylist(input),
    onSuccess: invalidate,
  });
}

export function useUpdatePlaylist(id: number) {
  const qc = useQueryClient();
  const invalidate = useInvalidateLists();
  return useMutation({
    mutationFn: (patch: UpdatePlaylistInput) => updatePlaylist(id, patch),
    onSuccess: (updated: PlaylistDto) => {
      qc.setQueryData<PlaylistDetailDto>(['playlist', String(id)], (old) =>
        old ? { ...old, ...updated, tracks: old.tracks } : old,
      );
      invalidate();
    },
  });
}

export function useDeletePlaylist(id: number) {
  const qc = useQueryClient();
  const invalidate = useInvalidateLists();
  return useMutation({
    mutationFn: () => deletePlaylist(id),
    onSuccess: () => {
      qc.removeQueries({ queryKey: ['playlist', String(id)] });
      invalidate();
    },
  });
}

/** Добавление трека; результат (`created`) нужен, чтобы отличить «добавлено» от «уже было». */
export function useAddToPlaylist() {
  const qc = useQueryClient();
  const invalidate = useInvalidateLists();
  return useMutation({
    mutationFn: ({ playlistId, trackId }: { playlistId: number; trackId: number }) =>
      addTrackToPlaylist(playlistId, trackId),
    onSuccess: (_res, { playlistId }) => {
      void qc.invalidateQueries({ queryKey: ['playlist', String(playlistId)] });
      invalidate();
    },
  });
}

export function useRemoveEntry(playlistId: number) {
  const qc = useQueryClient();
  const key = ['playlist', String(playlistId)];
  return useMutation({
    scope: { id: `playlist-${playlistId}` },
    mutationFn: (entryId: number) => removePlaylistEntry(playlistId, entryId),
    onMutate: async (entryId) => {
      await qc.cancelQueries({ queryKey: key });
      const previous = qc.getQueryData<PlaylistDetailDto>(key);
      if (previous) {
        qc.setQueryData<PlaylistDetailDto>(key, {
          ...previous,
          trackCount: Math.max(0, previous.trackCount - 1),
          tracks: previous.tracks.filter((e) => e.id !== entryId),
        });
      }
      return { previous };
    },
    onError: (error, _entryId, ctx) => {
      // 404: запись уже убрана (другая вкладка) — список просто перечитаем
      if (ctx?.previous && !isApiError(error, 'NOT_FOUND')) qc.setQueryData(key, ctx.previous);
      else void qc.invalidateQueries({ queryKey: key });
      pushToast(errorMessage(error), 'error');
    },
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ['my-playlists'] });
      void qc.invalidateQueries({ queryKey: ['collection'] });
    },
  });
}

/** Перестановка: порядок меняется сразу, при ошибке откатывается; 409 PLAYLIST_CHANGED — перечитываем. */
export function useReorderPlaylist(playlistId: number) {
  const qc = useQueryClient();
  const key = ['playlist', String(playlistId)];
  return useMutation({
    scope: { id: `playlist-${playlistId}` },
    mutationFn: (entryIds: number[]) => reorderPlaylist(playlistId, entryIds),
    onMutate: async (entryIds) => {
      await qc.cancelQueries({ queryKey: key });
      const previous = qc.getQueryData<PlaylistDetailDto>(key);
      if (previous) {
        const byId = new Map(previous.tracks.map((e) => [e.id, e]));
        const tracks = entryIds.flatMap((id) => byId.get(id) ?? []);
        qc.setQueryData<PlaylistDetailDto>(key, { ...previous, tracks });
      }
      return { previous };
    },
    onError: (error, _ids, ctx) => {
      if (isApiError(error, 'PLAYLIST_CHANGED')) {
        void qc.invalidateQueries({ queryKey: key });
        pushToast('Плейлист изменили в другом месте. Список обновлён, попробуйте ещё раз', 'error');
        return;
      }
      if (ctx?.previous) qc.setQueryData(key, ctx.previous);
      pushToast(errorMessage(error), 'error');
    },
  });
}
