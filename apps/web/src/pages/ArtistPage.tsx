import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { Play, Shuffle } from 'lucide-react';
import { useState } from 'react';
import { useParams } from 'react-router';
import { ApiRequestError } from '../api/requestError';
import { getArtistTracks } from '../catalog/api';
import { playCatalogTracks } from '../catalog/playback';
import { artistQuery } from '../catalog/queries';
import { AlbumCard } from '../components/catalog/AlbumCard';
import { ArtistAvatar } from '../components/catalog/ArtistCard';
import { CatalogTrackList } from '../components/catalog/CatalogTrackList';
import { PageHero } from '../components/catalog/PageHero';
import { EntityError, isMissingEntity } from '../components/catalog/NotFound';
import { Skeleton } from '../components/catalog/QueryState';
import { Shelf, ShelfItem } from '../components/catalog/Shelf';
import { countLabel } from '../lib/format';
import { usePageTitle } from '../lib/usePageTitle';

const noRetryOnClientError = (count: number, error: unknown) =>
  !(error instanceof ApiRequestError && error.status < 500) && count < 1;

/** Счётчик подписчиков показываем, только когда он что-то говорит (0 и 3 выглядят пусто). */
export const FOLLOWERS_MIN_SHOWN = 10;

export function ArtistPage() {
  const { slug = '' } = useParams();
  // «Показать все» подгружает полный список через GET /tracks?artist=<slug>; до нажатия обходимся topTracks
  const [showAll, setShowAll] = useState(false);
  const artist = useQuery({ ...artistQuery(slug), retry: noRetryOnClientError });
  const allTracks = useInfiniteQuery({
    queryKey: ['artist-tracks', slug],
    queryFn: ({ pageParam }) => getArtistTracks(slug, pageParam),
    initialPageParam: 1,
    getNextPageParam: (last) =>
      last.meta.page * last.meta.limit < last.meta.total ? last.meta.page + 1 : undefined,
    enabled: showAll && artist.isSuccess,
    retry: noRetryOnClientError,
  });

  usePageTitle(
    artist.data?.name ??
      (artist.isError && isMissingEntity(artist.error) ? 'Артист не найден' : 'Артист'),
  );

  if (artist.isPending) return <Skeleton kind="rows" count={5} label="Загружаем артиста…" />;
  if (artist.isError) {
    return (
      <EntityError
        error={artist.error}
        onRetry={() => void artist.refetch()}
        notFoundTitle="Артист не найден"
      />
    );
  }

  const a = artist.data;
  const loadedAll = allTracks.data?.pages.flatMap((p) => p.items);
  const tracks = loadedAll ?? a.topTracks;
  // в topTracks лишь лучшие треки: если у артиста их больше, остальные доступны по кнопке
  const hasMore = !loadedAll && a.trackCount > a.topTracks.length;

  return (
    <article className="entity">
      <PageHero coverUrl={a.avatarUrl} className="hero--artist">
        <ArtistAvatar artist={a} className="artist-avatar--hero" eager />
        <div className="entity__info">
          <p className="entity__kind">Артист</p>
          <h1>{a.name}</h1>
          <p className="muted entity__meta">
            {a.followersCount >= FOLLOWERS_MIN_SHOWN && (
              <>
                <span>
                  {countLabel(a.followersCount, ['подписчик', 'подписчика', 'подписчиков'])}
                </span>
                {' · '}
              </>
            )}
            <span>{countLabel(a.trackCount, ['трек', 'трека', 'треков'])}</span>
          </p>
          {a.bio && <p className="entity__bio">{a.bio}</p>}
          <div className="toolbar">
            <button
              type="button"
              className="play-btn play-btn--large hero__play"
              aria-label="Слушать"
              disabled={tracks.length === 0}
              onClick={() => playCatalogTracks(tracks, 0, 'artist')}
            >
              <Play size={30} fill="currentColor" aria-hidden="true" />
            </button>
            <button
              type="button"
              className="btn btn--secondary"
              disabled={tracks.length === 0}
              onClick={() => playCatalogTracks(tracks, 0, 'artist', { shuffle: true })}
            >
              <Shuffle size={18} aria-hidden="true" /> Перемешать
            </button>
          </div>
        </div>
      </PageHero>

      {tracks.length > 0 && (
        <section aria-labelledby="artist-top">
          <h2 id="artist-top" className="shelf__title">
            {loadedAll ? 'Все треки' : 'Популярные треки'}
          </h2>
          <CatalogTrackList
            tracks={tracks}
            ranked
            context="artist"
            label={loadedAll ? 'Все треки артиста' : 'Популярные треки'}
          />
          {hasMore && (
            <div className="toolbar toolbar--center">
              <button
                type="button"
                className="btn btn--secondary"
                disabled={showAll && !allTracks.isError}
                onClick={() => {
                  setShowAll(true);
                  if (allTracks.isError) void allTracks.refetch();
                }}
              >
                {showAll && !allTracks.isError ? 'Загружаем…' : `Показать все (${a.trackCount})`}
              </button>
            </div>
          )}
          {loadedAll && allTracks.hasNextPage && (
            <div className="toolbar toolbar--center">
              <button
                type="button"
                className="btn btn--secondary"
                disabled={allTracks.isFetchingNextPage}
                onClick={() => void allTracks.fetchNextPage()}
              >
                {allTracks.isFetchingNextPage ? 'Загружаем…' : 'Показать ещё'}
              </button>
            </div>
          )}
          {allTracks.isError && (
            <p className="hint hint--error" role="alert">
              Не удалось загрузить все треки. Нажмите кнопку, чтобы повторить.
            </p>
          )}
        </section>
      )}

      {a.albums.length > 0 && (
        <Shelf title="Альбомы">
          {a.albums.map((al) => (
            <ShelfItem key={al.id}>
              <AlbumCard album={al} />
            </ShelfItem>
          ))}
        </Shelf>
      )}

      {tracks.length === 0 && a.albums.length === 0 && (
        <p className="muted">У этого артиста пока нет опубликованных треков.</p>
      )}
    </article>
  );
}
