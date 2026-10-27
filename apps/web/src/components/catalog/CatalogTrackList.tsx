import type { TrackDto } from '@volna/shared';
import { Link } from 'react-router';
import { artistLine } from '../../catalog/playerTrack';
import { playCatalogTracks } from '../../catalog/playback';
import { selectCurrentTrack, usePlayerStore } from '../../player/playerStore';
import type { PlayContext } from '../../player/types';
import { ArtistLinks } from './ArtistLinks';
import { TrackRow } from './TrackRow';

interface Props {
  tracks: TrackDto[];
  context: PlayContext;
  /** Номера треков в альбоме вместо обложек. */
  numbered?: boolean;
  /** Не показывать альбом (страница самого альбома). */
  hideAlbum?: boolean;
  label?: string;
}

/** Список треков каталога: клик по текущему треку ставит паузу/продолжает, по другому — запускает очередь из списка. */
export function CatalogTrackList({ tracks, context, numbered, hideAlbum, label }: Props) {
  const currentId = usePlayerStore((s) => selectCurrentTrack(s)?.id);
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const toggle = usePlayerStore((s) => s.toggle);

  return (
    <ul className="track-list" aria-label={label}>
      {tracks.map((t, i) => {
        const isCurrent = currentId === `remote:${t.id}`;
        const albumLink =
          t.album && !hideAlbum ? (
            <Link to={`/album/${t.album.id}`}>{t.album.title}</Link>
          ) : undefined;
        return (
          <TrackRow
            key={t.id}
            title={t.title}
            artistText={artistLine(t)}
            subtitle={<ArtistLinks artists={t.artists} />}
            album={albumLink}
            albumInline={albumLink}
            durationSec={t.durationSec}
            coverUrl={t.coverUrl ?? undefined}
            number={numbered ? (t.trackNumber ?? i + 1) : undefined}
            isCurrent={isCurrent}
            isPlaying={isPlaying}
            onPlay={() => (isCurrent ? toggle() : playCatalogTracks(tracks, i, context))}
          />
        );
      })}
    </ul>
  );
}
