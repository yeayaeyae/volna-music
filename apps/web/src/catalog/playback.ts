import type { TrackDto } from '@volna/shared';
import { useAuthStore } from '../auth/authStore';
import { showLoginPrompt } from '../player/loginPrompt';
import { usePlayerStore } from '../player/playerStore';
import type { PlayContext } from '../player/types';
import { toRemoteTrack } from './playerTrack';

/**
 * Запускает очередь из треков каталога. Гость звук каталога получить не может (stream-url требует входа),
 * поэтому ему показывается приглашение войти, а текущая очередь (например, из «Моих файлов») не трогается.
 */
export function playCatalogTracks(
  tracks: TrackDto[],
  startIndex: number,
  context: PlayContext,
  opts?: { shuffle?: boolean },
): void {
  if (tracks.length === 0) return;
  if (useAuthStore.getState().status === 'guest') {
    showLoginPrompt();
    return;
  }
  usePlayerStore.getState().playQueue(
    tracks.map((t) => toRemoteTrack(t, context)),
    startIndex,
    opts,
  );
}
