import type { ArtistDto } from '@volna/shared';
import { User } from 'lucide-react';
import { useState } from 'react';
import { Link } from '../TransitionLink';
import { countLabel } from '../../lib/format';

export function ArtistAvatar({
  artist,
  className = '',
}: {
  artist: Pick<ArtistDto, 'name' | 'avatarUrl'>;
  className?: string;
}) {
  const [failed, setFailed] = useState(false);
  return (
    <span className={`artist-avatar ${className}`} aria-hidden="true">
      {artist.avatarUrl && !failed ? (
        <img
          src={artist.avatarUrl}
          alt=""
          referrerPolicy="no-referrer"
          draggable={false}
          onError={() => setFailed(true)}
        />
      ) : (
        <User className="artist-avatar__placeholder" />
      )}
    </span>
  );
}

export function ArtistCard({ artist }: { artist: ArtistDto }) {
  const to = `/artist/${encodeURIComponent(artist.slug)}`;
  return (
    <article className="card-item card-item--artist">
      <Link to={to} tabIndex={-1} aria-hidden="true" className="card-item__art-link">
        <ArtistAvatar artist={artist} />
      </Link>
      <Link to={to} className="card-item__title">
        {artist.name}
      </Link>
      <div className="card-item__sub">
        {countLabel(artist.trackCount, ['трек', 'трека', 'треков'])}
      </div>
    </article>
  );
}
