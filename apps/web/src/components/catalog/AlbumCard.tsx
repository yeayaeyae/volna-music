import type { AlbumDto } from '@volna/shared';
import { Play } from 'lucide-react';
import { Link } from '../TransitionLink';
import { playAlbumById } from '../../catalog/playAlbum';
import { Cover } from '../player/parts';
import { thumbOf } from '../../lib/thumb';

/** Карточка альбома: обложка и название ведут на страницу, кнопка на обложке запускает альбом. */
export function AlbumCard({ album }: { album: AlbumDto }) {
  const year = album.releaseDate?.slice(0, 4);
  return (
    <article className="card-item">
      <div className="card-item__art">
        <Link
          to={`/album/${album.id}`}
          className="card-item__art-link"
          tabIndex={-1}
          aria-hidden="true"
        >
          <Cover url={thumbOf(album)} className="cover--card" />
        </Link>
        <button
          type="button"
          className="card-item__play"
          aria-label={`Слушать альбом: ${album.title}`}
          onClick={() => void playAlbumById(album.id)}
        >
          <Play size={22} aria-hidden="true" />
        </button>
      </div>
      <Link to={`/album/${album.id}`} className="card-item__title">
        {album.title}
      </Link>
      <div className="card-item__sub">
        <Link to={`/artist/${encodeURIComponent(album.artist.slug)}`}>{album.artist.name}</Link>
        {year && <span> · {year}</span>}
      </div>
    </article>
  );
}
