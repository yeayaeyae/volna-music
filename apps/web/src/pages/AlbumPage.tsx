import { useQuery } from '@tanstack/react-query';
import type { AlbumTypeDto } from '@volna/shared';
import { Play, Shuffle } from 'lucide-react';
import { useParams } from 'react-router';
import { Link } from '../components/TransitionLink';
import { ApiRequestError } from '../api/requestError';
import { playCatalogTracks } from '../catalog/playback';
import { albumQuery } from '../catalog/queries';
import { CatalogTrackList } from '../components/catalog/CatalogTrackList';
import { PageHero } from '../components/catalog/PageHero';
import { EntityError, isMissingEntity } from '../components/catalog/NotFound';
import { Skeleton } from '../components/catalog/QueryState';
import { Cover } from '../components/player/parts';
import { countLabel, formatTotalDuration } from '../lib/format';
import { Linkified } from '../lib/Linkified';
import { licenseUrl } from '../lib/license';
import { usePageTitle } from '../lib/usePageTitle';

function licenseGroups(tracks: { license?: string | undefined }[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const t of tracks) if (t.license) m.set(t.license, (m.get(t.license) ?? 0) + 1);
  return m;
}

const TYPE_LABEL: Record<AlbumTypeDto, string> = { album: 'Альбом', single: 'Сингл', ep: 'EP' };

export function AlbumPage() {
  const { id = '' } = useParams();
  const album = useQuery({
    ...albumQuery(id),
    retry: (count, error) => !(error instanceof ApiRequestError && error.status < 500) && count < 1,
  });

  usePageTitle(
    album.data?.title ??
      (album.isError && isMissingEntity(album.error) ? 'Альбом не найден' : 'Альбом'),
  );

  if (album.isPending) return <Skeleton kind="rows" count={6} label="Загружаем альбом…" />;
  if (album.isError) {
    return (
      <EntityError
        error={album.error}
        onRetry={() => void album.refetch()}
        notFoundTitle="Альбом не найден"
      />
    );
  }

  const a = album.data;
  const totalSec = a.tracks.reduce((sum, t) => sum + (t.durationSec ?? 0), 0);
  const year = a.releaseDate?.slice(0, 4);
  const licensed = a.tracks.filter((t) => t.license || t.attribution);
  const groups = [...licenseGroups(a.tracks)];
  const licenses = [...new Set(a.tracks.map((t) => t.license).filter(Boolean))];

  return (
    <article className="entity">
      <PageHero coverUrl={a.coverUrl} className="hero--album">
        <Cover url={a.coverUrl ?? undefined} className="cover--hero" size={600} eager />
        <div className="entity__info">
          <p className="entity__kind">{TYPE_LABEL[a.type]}</p>
          <h1>{a.title}</h1>
          <p className="entity__meta">
            <Link to={`/artist/${encodeURIComponent(a.artist.slug)}`}>{a.artist.name}</Link>
            {year && <span className="muted"> · {year}</span>}
          </p>
          <p className="muted entity__meta">
            {countLabel(a.tracks.length, ['трек', 'трека', 'треков'])}
            {totalSec > 0 && ` · ${formatTotalDuration(totalSec)}`}
          </p>
          <div className="toolbar">
            <button
              type="button"
              className="play-btn play-btn--large hero__play"
              aria-label="Слушать"
              disabled={a.tracks.length === 0}
              onClick={() => playCatalogTracks(a.tracks, 0, 'album')}
            >
              <Play size={30} fill="currentColor" aria-hidden="true" />
            </button>
            <button
              type="button"
              className="btn btn--secondary"
              disabled={a.tracks.length === 0}
              onClick={() => playCatalogTracks(a.tracks, 0, 'album', { shuffle: true })}
            >
              <Shuffle size={18} aria-hidden="true" /> Перемешать
            </button>
          </div>
        </div>
      </PageHero>

      <CatalogTrackList
        tracks={a.tracks}
        context="album"
        numbered
        hideAlbum
        label="Треки альбома"
      />

      {groups.length > 0 && (
        <ul className="license-groups" aria-label="Лицензии треков">
          {groups.map(([code, n]) => {
            const url = licenseUrl(code);
            return (
              <li key={code}>
                {url ? (
                  <a href={url} target="_blank" rel="noopener noreferrer">
                    {code}
                  </a>
                ) : (
                  code
                )}{' '}
                — {countLabel(n, ['трек', 'трека', 'треков'])}
              </li>
            );
          })}
        </ul>
      )}

      {licensed.length > 0 && (
        <details className="license-box">
          <summary>
            Лицензия и авторство{licenses.length > 0 ? `: ${licenses.join(', ')}` : ''}
          </summary>
          <ul>
            {licensed.map((t) => (
              <li key={t.id}>
                <strong>{t.title}</strong>
                {t.license && ` — ${t.license}`}
                {t.attribution && (
                  <>
                    . <Linkified text={t.attribution} />
                  </>
                )}
              </li>
            ))}
          </ul>
        </details>
      )}
    </article>
  );
}
