import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import type { TrackDto } from '@volna/shared';
import { useAuth } from '../auth/useAuth';
import { playCatalogTracks } from '../catalog/playback';
import { artistLine } from '../catalog/playerTrack';
import { homeQuery } from '../catalog/queries';
import { AlbumCard } from '../components/catalog/AlbumCard';
import { ArtistCard } from '../components/catalog/ArtistCard';
import { CatalogTrackList } from '../components/catalog/CatalogTrackList';
import { GenreTile } from '../components/catalog/GenreTile';
import { FeaturedCarousel, pickReleases } from '../components/catalog/FeaturedCarousel';
import { QueryError, Skeleton } from '../components/catalog/QueryState';
import { Shelf, ShelfItem } from '../components/catalog/Shelf';
import { Cover } from '../components/player/parts';
import { usePageTitle } from '../lib/usePageTitle';
import { historyQuery } from '../library/queries';
import { WaveHero } from '../wave/WaveHero';
import { thumbOf } from '../lib/thumb';

/** Сколько треков показываем в каждом блоке-списке (очередь запускается из показанных). */
const TRACKS_SHOWN = 8;
/** Плиток в сетке «Недавно слушали». */
const RECENT_SHOWN = 6;

/** Приветствие по времени суток. */
export function greeting(hour: number): string {
  if (hour >= 5 && hour < 12) return 'Доброе утро';
  if (hour >= 12 && hour < 18) return 'Добрый день';
  if (hour >= 18 && hour < 23) return 'Добрый вечер';
  return 'Доброй ночи';
}

function RecentGrid() {
  const { isAuthed } = useAuth();
  const history = useInfiniteQuery({ ...historyQuery(), enabled: isAuthed });
  if (!isAuthed || !history.data) return null;

  const seen = new Set<number>();
  const tracks: TrackDto[] = [];
  for (const item of history.data.pages.flatMap((p) => p.items)) {
    if (seen.has(item.track.id)) continue;
    seen.add(item.track.id);
    tracks.push(item.track);
    if (tracks.length === RECENT_SHOWN) break;
  }
  if (tracks.length === 0) return null;

  return (
    <section aria-labelledby="home-recent" className="home__recent">
      <h2 id="home-recent" className="shelf__title">
        Недавно слушали
      </h2>
      <ul className="recent-grid stagger">
        {tracks.map((t, i) => (
          <li key={t.id}>
            <button
              type="button"
              className="recent-tile"
              aria-label={`Послушать снова: ${t.title} — ${artistLine(t)}`}
              onClick={() => playCatalogTracks(tracks, i, 'history')}
            >
              <Cover url={thumbOf(t)} className="recent-tile__cover" />
              <span className="recent-tile__title">{t.title}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function HomePage() {
  usePageTitle('Главная');
  const { user } = useAuth();
  const home = useQuery(homeQuery());
  const data = home.data;

  const empty =
    data &&
    data.newTracks.length === 0 &&
    data.newAlbums.length === 0 &&
    data.popularTracks.length === 0 &&
    data.genres.length === 0 &&
    data.popularArtists.length === 0;

  // новинки разных артистов вынесены в карусель и в список ниже не повторяются
  const releases = data ? pickReleases(data.newTracks) : [];
  const newRest = data
    ? data.newTracks.filter((t) => !releases.includes(t)).slice(0, TRACKS_SHOWN)
    : [];
  const hello = greeting(new Date().getHours());
  const name = user?.displayName;

  return (
    <div className="home">
      <h1 className="home__title">
        <span className="home__eyebrow">Главная</span>
        <span className="home__greeting">{name ? `${hello}, ${name}` : hello}</span>
      </h1>

      <WaveHero />

      {home.isPending && (
        <>
          <Skeleton kind="hero" count={1} label="Загружаем главную…" />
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
          {newRest.length === 0 && releases.length > 0 && (
            // в маленьком каталоге все новинки ушли в карусель: заголовок раздела остаётся для чтения с экрана
            <h2 className="visually-hidden">Новые треки</h2>
          )}
          <FeaturedCarousel tracks={releases} />

          <RecentGrid />

          <div className="home__tracks">
            {newRest.length > 0 && (
              <section aria-labelledby="home-new-tracks">
                <h2 id="home-new-tracks" className="shelf__title">
                  Новые треки
                </h2>
                <CatalogTrackList tracks={newRest} context="home" label="Новые треки" />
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
                  ranked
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
            <Shelf title="Жанры" variant="grid">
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
