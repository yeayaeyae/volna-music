import type { TrackArtistDto } from '@volna/shared';
import { Fragment } from 'react';
import { Link } from 'react-router';

/** Исполнители трека через запятую, каждый — ссылка на страницу артиста. */
export function ArtistLinks({
  artists,
}: {
  artists: Pick<TrackArtistDto, 'id' | 'name' | 'slug'>[];
}) {
  return (
    <>
      {artists.map((a, i) => (
        <Fragment key={a.id}>
          {i > 0 && ', '}
          <Link to={`/artist/${encodeURIComponent(a.slug)}`}>{a.name}</Link>
        </Fragment>
      ))}
    </>
  );
}
