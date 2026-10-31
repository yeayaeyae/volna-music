import type { TrackDto } from '@volna/shared';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { useLikeStates } from '../../library/likes';
import { artistLine } from '../../catalog/playerTrack';
import { playCatalogTracks } from '../../catalog/playback';
import { isPreviewTrack, type PreviewFields } from '../../catalog/preview';
import { selectCurrentTrack, usePlayerStore } from '../../player/playerStore';
import type { PlayContext } from '../../player/types';
import { ArtistLinks } from './ArtistLinks';
import { TrackRow } from './TrackRow';
import { thumbOf } from '../../lib/thumb';

interface Props {
  tracks: TrackDto[];
  context: PlayContext;
  /** Номера треков в альбоме вместо обложек. */
  numbered?: boolean;
  /** Не показывать альбом (страница самого альбома). */
  hideAlbum?: boolean;
  /** Цифра места (1, 2, 3…) слева от обложки: чарты, популярные треки. */
  ranked?: boolean;
  label?: string;
  /** Ключи строк, если один трек может встретиться дважды (история, записи плейлиста). По умолчанию id трека. */
  keys?: readonly (string | number)[];
  /** Кнопки справа в строке (удалить из плейлиста, переместить). */
  renderActions?: (track: TrackDto, index: number) => ReactNode;
  rowClassName?: string;
}

/** Список треков каталога: клик по текущему треку ставит паузу/продолжает, по другому — запускает очередь из списка. */
export function CatalogTrackList({
  tracks,
  context,
  numbered,
  hideAlbum,
  ranked,
  label,
  keys,
  renderActions,
  rowClassName,
}: Props) {
  const currentId = usePlayerStore((s) => selectCurrentTrack(s)?.id);
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const toggle = usePlayerStore((s) => s.toggle);
  // сердечки всего списка — одним запросом check
  useLikeStates(tracks.map((t) => t.id));

  return (
    <ul className={`track-list${ranked ? ' track-list--ranked' : ''}`} aria-label={label}>
      {tracks.map((t, i) => {
        const isCurrent = currentId === `remote:${t.id}`;
        const albumLink =
          t.album && !hideAlbum ? (
            <Link to={`/album/${t.album.id}`}>{t.album.title}</Link>
          ) : undefined;
        return (
          <TrackRow
            key={keys?.[i] ?? t.id}
            title={t.title}
            artistText={artistLine(t)}
            subtitle={<ArtistLinks artists={t.artists} />}
            album={albumLink}
            albumInline={albumLink}
            durationSec={t.durationSec}
            coverUrl={thumbOf(t)}
            rank={ranked ? i + 1 : undefined}
            number={numbered ? (t.trackNumber ?? i + 1) : undefined}
            trackId={t.id}
            className={rowClassName}
            preview={isPreviewTrack(t as TrackDto & PreviewFields)}
            actions={renderActions?.(t, i)}
            isCurrent={isCurrent}
            isPlaying={isPlaying}
            onPlay={() => (isCurrent ? toggle() : playCatalogTracks(tracks, i, context))}
          />
        );
      })}
    </ul>
  );
}
