import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { TRACK_SORTS, type TrackSort } from '@volna/shared';
import { Play } from 'lucide-react';
import type { CSSProperties } from 'react';
import { useParams, useSearchParams } from 'react-router';
import { genreHue } from '../components/catalog/GenreTile';
import { ApiRequestError } from '../api/requestError';
import { getGenreTracks } from '../catalog/api';
import { playCatalogTracks } from '../catalog/playback';
import { genresQuery } from '../catalog/queries';
import { CatalogTrackList } from '../components/catalog/CatalogTrackList';
import { EntityError, isMissingEntity } from '../components/catalog/NotFound';
import { Skeleton } from '../components/catalog/QueryState';
import { countLabel } from '../lib/format';
import { usePageTitle } from '../lib/usePageTitle';

const SORT_LABEL: Record<TrackSort, string> = {
  new: 'Новые',
  popular: 'Популярные',
  title: 'По названию',
};

function parseSort(value: string | null): TrackSort {
  return (TRACK_SORTS as readonly string[]).includes(value ?? '') ? (value as TrackSort) : 'new';
}

export function GenrePage() {
  const { slug = '' } = useParams();
  const [params, setParams] = useSearchParams();
  const sort = parseSort(params.get('sort'));

  const genres = useQuery(genresQuery());
  const name = genres.data?.find((g) => g.slug === slug)?.name ?? slug;

  const tracks = useInfiniteQuery({
    queryKey: ['genre-tracks', slug, sort],
    queryFn: ({ pageParam }) => getGenreTracks(slug, sort, pageParam),
    initialPageParam: 1,
    getNextPageParam: (last) =>
      last.meta.page * last.meta.limit < last.meta.total ? last.meta.page + 1 : undefined,
    retry: (count, error) => !(error instanceof ApiRequestError && error.status < 500) && count < 1,
  });

  usePageTitle(tracks.isError && isMissingEntity(tracks.error) ? 'Жанр не найден' : name);

  if (tracks.isPending) return <Skeleton kind="rows" count={6} label="Загружаем жанр…" />;
  if (tracks.isError) {
    return (
      <EntityError
        error={tracks.error}
        onRetry={() => void tracks.refetch()}
        notFoundTitle="Жанр не найден"
      />
    );
  }

  const list = tracks.data.pages.flatMap((p) => p.items);
  const total = tracks.data.pages[0]?.meta.total ?? list.length;

  return (
    <section className="entity">
      <header className="genre-hero" style={{ '--hue': genreHue(slug) } as CSSProperties}>
        <p className="entity__kind">Жанр</p>
        <h1>{name}</h1>
        <p className="genre-hero__count">{countLabel(total, ['трек', 'трека', 'треков'])}</p>
      </header>

      <div className="toolbar">
        <button
          type="button"
          className="btn btn--primary"
          disabled={list.length === 0}
          onClick={() => playCatalogTracks(list, 0, 'genre')}
        >
          <Play size={18} aria-hidden="true" /> Слушать
        </button>
        <label className="select-field">
          <span className="visually-hidden">Сортировка</span>
          <select
            value={sort}
            onChange={(e) =>
              setParams(e.target.value === 'new' ? {} : { sort: e.target.value }, { replace: true })
            }
          >
            {TRACK_SORTS.map((s) => (
              <option key={s} value={s}>
                {SORT_LABEL[s]}
              </option>
            ))}
          </select>
        </label>
      </div>

      {list.length === 0 ? (
        <p className="muted">В этом жанре пока нет треков.</p>
      ) : (
        <CatalogTrackList tracks={list} context="genre" label={`Треки жанра ${name}`} />
      )}

      {tracks.hasNextPage && (
        <div className="toolbar toolbar--center">
          <button
            type="button"
            className="btn btn--secondary"
            disabled={tracks.isFetchingNextPage}
            onClick={() => void tracks.fetchNextPage()}
          >
            {tracks.isFetchingNextPage ? 'Загружаем…' : 'Показать ещё'}
          </button>
        </div>
      )}
      {tracks.isFetchNextPageError && (
        <p className="hint hint--error" role="alert">
          Не удалось загрузить следующую страницу. Нажмите «Показать ещё», чтобы повторить.
        </p>
      )}
    </section>
  );
}
