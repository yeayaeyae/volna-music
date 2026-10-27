import { useAuthStore } from '../auth/authStore';
import { showLoginPrompt } from '../player/loginPrompt';
import { pushToast } from '../toast/toastStore';
import { errorMessage } from '../api/errors';
import { queryClient } from '../queryClient';
import { playCatalogTracks } from './playback';
import { albumQuery } from './queries';

/** «Слушать» на карточке альбома: подгружает список треков (из кэша, если страница уже открывалась). */
export async function playAlbumById(id: number, opts?: { shuffle?: boolean }): Promise<void> {
  if (useAuthStore.getState().status === 'guest') {
    showLoginPrompt();
    return;
  }
  try {
    const album = await queryClient.fetchQuery(albumQuery(id));
    playCatalogTracks(album.tracks, 0, 'album', opts);
  } catch (e) {
    pushToast(errorMessage(e), 'error');
  }
}
