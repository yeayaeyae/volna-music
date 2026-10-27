import { useQuery } from '@tanstack/react-query';
import { homeQuery } from '../catalog/queries';
import { AlbumCard } from '../components/catalog/AlbumCard';
import { ArtistCard } from '../components/catalog/ArtistCard';
import { CatalogTrackList } from '../components/catalog/CatalogTrackList';
import { GenreTile } from '../components/catalog/GenreTile';
import { QueryError, Skeleton } from '../components/catalog/QueryState';
import { Shelf, ShelfItem } from '../components/catalog/Shelf';
import { usePageTitle } from '../lib/usePageTitle';

/** Сколько треков показываем в каждом блоке-списке (очередь запускается из показанных). */
const TRACKS_SHOWN = 8;

export function HomePage() {
  usePageTitle('Главная');
  const home = useQuery(homeQuery());
  const data = home.data;

  const empty =
    data &&
    data.newTracks.length === 0 &&
    data.newAlbums.length === 0 &&
    data.popularTracks.length === 0 &&
    data.genres.length === 0 &&
    data.popularArtists.length === 0;

  return (
    <div className="home">
      <h1>Главная</h1>

      {home.isPending && (
        <>
          <Skeleton kind="rows" count={4} label="Загружаем новинки…" />
          <Skeleton kind="cards" count={6} label="Загружаем альбомы…" />
        </>
      )}

      {home.isError && (
        <QueryError
          error={home.error}
          onRetry={() => void home.refetch()}
          title="Не удалось загрузить главную"
        />
      )}

      {empty && (
        <p className="muted">
          В каталоге пока пусто. Загляните позже или послушайте свои файлы в разделе «Мои файлы».
        </p>
      )}

      {data && !empty && (
        <>
          <div className="home__tracks">
            {data.newTracks.length > 0 && (
              <section aria-labelledby="home-new-tracks">
                <h2 id="home-new-tracks" className="shelf__title">
                  Новые треки
                </h2>
                <CatalogTrackList
                  tracks={data.newTracks.slice(0, TRACKS_SHOWN)}
                  context="home"
                  label="Новые треки"
                />
              </section>
            )}
            {data.popularTracks.length > 0 && (
              <section aria-labelledby="home-popular-tracks">
                <h2 id="home-popular-tracks" className="shelf__title">
                  Популярное
                </h2>
                <CatalogTrackList
                  tracks={data.popularTracks.slice(0, TRACKS_SHOWN)}
                  context="home"
                  label="Популярные треки"
                />
              </section>
            )}
          </div>

          {data.newAlbums.length > 0 && (
            <Shelf title="Новые альбомы">
              {data.newAlbums.map((a) => (
                <ShelfItem key={a.id}>
                  <AlbumCard album={a} />
                </ShelfItem>
              ))}
            </Shelf>
          )}

          {data.genres.length > 0 && (
            <Shelf title="Жанры">
              {data.genres.map((g) => (
                <ShelfItem key={g.id}>
                  <GenreTile genre={g} />
                </ShelfItem>
              ))}
            </Shelf>
          )}

          {data.popularArtists.length > 0 && (
            <Shelf title="Популярные артисты">
              {data.popularArtists.map((a) => (
                <ShelfItem key={a.id}>
                  <ArtistCard artist={a} />
                </ShelfItem>
              ))}
            </Shelf>
          )}
        </>
      )}
    </div>
  );
}
