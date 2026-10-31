import type { TrackDto } from '@volna/shared';
import { usePlayerStore } from '../player/playerStore';
import type { PlayContext } from '../player/types';
import { rememberRecent } from './recent';
import { toRemoteTrack } from './playerTrack';

/**
 * Запускает очередь из треков каталога. Гости слушают без входа.
 */
export function playCatalogTracks(
  tracks: TrackDto[],
  startIndex: number,
  context: PlayContext,
  opts?: { shuffle?: boolean },
): void {
  if (tracks.length === 0) return;
  const started = tracks[startIndex];
  if (started) rememberRecent(started);
  usePlayerStore.getState().playQueue(
    tracks.map((t) => toRemoteTrack(t, context)),
    startIndex,
    opts,
  );
}
