import type { TrackDto } from '@volna/shared';
import { thumbOf } from '../lib/thumb';
import type { PlayContext, PlayerTrack } from '../player/types';
import { getStreamUrl, invalidateStreamUrl, isStreamUrlFresh } from './streamUrl';

export const REMOTE_ID_PREFIX = 'remote:';

/** Подпись исполнителей: главные первыми (сервер уже так отдаёт), через запятую. */
export function artistLine(track: Pick<TrackDto, 'artists'>): string {
  return track.artists.map((a) => a.name).join(', ');
}

/** Трек каталога → трек плеера (звук запрашивается лениво через stream-url). */
export function toRemoteTrack(dto: TrackDto, context: PlayContext): PlayerTrack {
  const main = dto.artists.find((a) => a.role === 'main') ?? dto.artists[0];
  return {
    id: `${REMOTE_ID_PREFIX}${dto.id}`,
    title: dto.title,
    artist: artistLine(dto),
    ...(dto.album && { album: dto.album.title }),
    ...(dto.durationSec != null && { durationSec: dto.durationSec }),
    ...(dto.coverUrl && { coverUrl: dto.coverUrl }),
    ...(thumbOf(dto) && { coverThumbUrl: thumbOf(dto)! }),
    source: 'remote',
    getSrc: () => getStreamUrl(dto.id),
    isSrcFresh: () => isStreamUrlFresh(dto.id),
    invalidateSrc: () => invalidateStreamUrl(dto.id),
    remote: {
      trackId: dto.id,
      context,
      ...(main && { artistSlug: main.slug }),
      ...(dto.album && { albumId: dto.album.id }),
      ...(dto.license && { license: dto.license }),
      ...(dto.attribution && { attribution: dto.attribution }),
      ...(dto.source && { source: dto.source }),
      ...(dto.sourceUrl && { sourceUrl: dto.sourceUrl }),
    },
  };
}
