import { skipToken, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { errorMessage } from '../api/errors';
import { useAuthStore } from '../auth/authStore';
import { pushToast } from '../toast/toastStore';
import { checkLikedTracks, likeTrack, unlikeTrack } from './api';

/** Состояние сердечка одного трека в кэше TanStack Query: `true` / `false`, `undefined` — ещё не знаем. */
export const likeKey = (trackId: number) => ['like', trackId] as const;

/**
 * Подгружает состояние сердечек для списка одним запросом `check` (по 100 id).
 * Уже известные (из кэша или после оптимистичного переключения) не запрашиваются. Гостю не нужно.
 */
export function useLikeStates(trackIds: readonly number[]): void {
  const qc = useQueryClient();
  const authed = useAuthStore((s) => s.status === 'authed');

  const missing = authed
    ? [...new Set(trackIds)].filter((id) => qc.getQueryData(likeKey(id)) === undefined)
    : [];
  const key = missing.sort((a, b) => a - b).join(',');

  useEffect(() => {
    if (!key) return;
    const ids = key.split(',').map(Number);
    void qc
      .fetchQuery({
        queryKey: ['likes-check', key],
        gcTime: 0,
        staleTime: 0,
        queryFn: async () => {
          const result = await checkLikedTracks(ids);
          for (const id of ids) {
            // пользователь мог успеть нажать на сердечко, пока шёл запрос: его выбор главнее
            if (qc.getQueryData(likeKey(id)) === undefined) {
              qc.setQueryData(likeKey(id), result[id] === true);
            }
          }
          return result;
        },
      })
      .catch(() => {
        /* сердечки останутся «не нажатыми»; нажатие всё равно работает */
      });
  }, [key, qc]);
}

/** Лайкнут ли трек (по кэшу; `false`, пока ответ не пришёл). */
export function useIsLiked(trackId: number): boolean {
  const { data } = useQuery({
    queryKey: likeKey(trackId),
    queryFn: skipToken,
    staleTime: Infinity,
    gcTime: Infinity,
  });
  return data === true;
}

/**
 * Переключение лайка с оптимистичным обновлением: сердечко меняется сразу,
 * при ошибке возвращается назад и показывается тост. Запросы одного трека идут по очереди.
 */
export function useSetLike(trackId: number) {
  const qc = useQueryClient();
  const mutation = useMutation({
    scope: { id: `like-${trackId}` },
    mutationFn: ({ liked }: { liked: boolean; previous: boolean }) =>
      liked ? likeTrack(trackId) : unlikeTrack(trackId),
    onError: (error, { previous }) => {
      qc.setQueryData(likeKey(trackId), previous);
      pushToast(errorMessage(error), 'error');
    },
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ['collection'] });
      // список «Мои треки» не перерисовываем под руками (трек пропал бы из-под пальца) — обновим при следующем заходе
      void qc.invalidateQueries({ queryKey: ['liked-tracks'], refetchType: 'none' });
    },
  });

  /**
   * Переключает сердечко. Кэш меняется синхронно в самом клике (по актуальному значению кэша,
   * а не по отрисованному), поэтому быстрые клики не теряются; запросы идут по очереди (scope).
   */
  const toggle = (): boolean => {
    const previous = qc.getQueryData<boolean>(likeKey(trackId)) === true;
    const liked = !previous;
    qc.setQueryData(likeKey(trackId), liked);
    mutation.mutate({ liked, previous });
    return liked;
  };
  return { toggle };
}
