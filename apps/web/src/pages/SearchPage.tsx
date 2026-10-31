import { keepPreviousData, useQueries, useQuery } from '@tanstack/react-query';
import { SEARCH_MAX_QUERY_LENGTH } from '@volna/shared';
import { Play, Search as SearchIcon, X } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router';
import type { AlbumDto, ArtistDto } from '@volna/shared';
import { ApiRequestError } from '../api/requestError';
import { getGenreTracks, searchCatalog } from '../catalog/api';
import { genresQuery } from '../catalog/queries';
import { GenreCard } from '../components/catalog/GenreCard';
import { Link } from '../components/TransitionLink';
import { ArtistAvatar } from '../components/catalog/ArtistCard';
import { Cover } from '../components/player/parts';
import { playAlbumById } from '../catalog/playAlbum';
import { AlbumCard } from '../components/catalog/AlbumCard';
import { ArtistCard } from '../components/catalog/ArtistCard';
import { CatalogTrackList } from '../components/catalog/CatalogTrackList';
import { QueryError, Skeleton } from '../components/catalog/QueryState';
import { Shelf, ShelfItem } from '../components/catalog/Shelf';
import { usePageTitle } from '../lib/usePageTitle';
import { thumbOf } from '../lib/thumb';

/** Пауза после последнего нажатия клавиши, после которой запрос попадает в адресную строку и уходит на сервер. */
export const SEARCH_DEBOUNCE_MS = 300;

/** Сообщение сервера о плохом запросе (400): берём текст поля `q`, а не общее «Проверьте введённые данные». */
function badQueryMessage(error: unknown): string | null {
  if (!(error instanceof ApiRequestError) || error.status !== 400) return null;
  return error.details[0]?.message ?? error.message;
}

const norm = (s: string) => s.toLowerCase().replace(/ё/g, 'е').trim();

type Best = { kind: 'artist'; artist: ArtistDto } | { kind: 'album'; album: AlbumDto };

/**
 * «Лучший результат»: артист или альбом, чьё название начинается с запроса (артисты в приоритете);
 * иначе первый артист из выдачи (сервер уже ранжирует с учётом опечаток и транслита). Треки сюда
 * не попадают: они и так первыми идут списком ниже.
 */
export function pickBest(query: string, artists: ArtistDto[], albums: AlbumDto[]): Best | null {
  const q = norm(query);
  const a = artists.find((x) => norm(x.name).startsWith(q));
  if (a) return { kind: 'artist', artist: a };
  const al = albums.find((x) => norm(x.title).startsWith(q));
  if (al) return { kind: 'album', album: al };
  const first = artists[0];
  return first ? { kind: 'artist', artist: first } : null;
}

function BestResult({ best }: { best: Best }) {
  if (best.kind === 'artist') {
    const a = best.artist;
    const to = `/artist/${encodeURIComponent(a.slug)}`;
    return (
      <section className="best" aria-labelledby="search-best">
        <h2 id="search-best" className="shelf__title">
          Лучший результат
        </h2>
        <Link to={to} className="best__card best__card--artist">
          <ArtistAvatar artist={a} className="best__art" />
          <span className="best__name">{a.name}</span>
          <span className="best__kind">Артист</span>
        </Link>
      </section>
    );
  }
  const al = best.album;
  return (
    <section className="best" aria-labelledby="search-best">
      <h2 id="search-best" className="shelf__title">
        Лучший результат
      </h2>
      <div className="best__card">
        <Link to={`/album/${al.id}`} className="best__link">
          <Cover url={thumbOf(al)} className="best__art" />
          <span className="best__name">{al.title}</span>
          <span className="best__kind">Альбом · {al.artist.name}</span>
        </Link>
        <button
          type="button"
          className="play-btn best__play"
          aria-label={`Слушать лучший результат: ${al.title}`}
          onClick={() => void playAlbumById(al.id)}
        >
          <Play size={22} fill="currentColor" aria-hidden="true" />
        </button>
      </div>
    </section>
  );
}

/** Обложки для плиток жанров: по одному лёгкому запросу на жанр (6 популярных треков), кэш на 5 минут. */
const GENRE_COVERS_LIMIT = 6;

function GenreBrowse() {
  const genres = useQuery(genresQuery());
  const list = genres.data ?? [];
  const covers = useQueries({
    queries: list.map((g) => ({
      queryKey: ['genre-covers', g.slug],
      queryFn: () => getGenreTracks(g.slug, 'popular', 1, GENRE_COVERS_LIMIT),
      staleTime: 5 * 60_000,
      retry: false,
    })),
  });
  if (list.length === 0) return null;
  return (
    <section className="shelf shelf--grid" aria-labelledby="search-genres">
      <h2 id="search-genres" className="shelf__title">
        Обзор по жанрам
      </h2>
      <ul className="genre-grid stagger">
        {list.map((g, i) => {
          const urls = [
            ...new Set(
              (covers[i]?.data?.items ?? []).map((t) => thumbOf(t)).filter((u): u is string => !!u),
            ),
          ];
          return (
            <li key={g.id} className={i < 2 ? 'genre-grid__wide' : undefined}>
              <GenreCard genre={g} covers={urls} index={i} large={i < 2} />
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export function SearchPage() {
  const [params, setParams] = useSearchParams();
  const urlQ = params.get('q') ?? '';
  usePageTitle(urlQ.trim() ? `Поиск: ${urlQ.trim()}` : 'Поиск');
  // пока пользователь печатает, показываем его ввод; после записи в URL снова доверяем адресу (кнопка «Назад»)
  const [draft, setDraft] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const inputRef = useRef<HTMLInputElement>(null);
  const value = draft ?? urlQ;

  useEffect(() => () => clearTimeout(timer.current), []);

  const commit = (text: string) => {
    clearTimeout(timer.current);
    setParams(text.trim() ? { q: text } : {}, { replace: true });
    setDraft(null);
  };

  const onChange = (text: string) => {
    setDraft(text);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => commit(text), SEARCH_DEBOUNCE_MS);
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    commit(value);
  };

  const query = urlQ.trim();
  const tooLong = [...query].length > SEARCH_MAX_QUERY_LENGTH;
  const enabled = query.length > 0 && !tooLong;

  const search = useQuery({
    queryKey: ['search', query],
    queryFn: ({ signal }) => searchCatalog(query, signal),
    enabled,
    placeholderData: keepPreviousData,
    staleTime: 30_000,
    // 4xx — ошибка запроса, повтор не поможет
    retry: (count, error) => !(error instanceof ApiRequestError && error.status < 500) && count < 1,
  });

  const data = enabled ? search.data : undefined;
  const tracks = data?.tracks ?? [];
  const albums = data?.albums ?? [];
  const artists = data?.artists ?? [];
  // артист из «Лучшего результата» в блоке «Артисты» не повторяется
  const best = data ? pickBest(query, artists, albums) : null;
  const otherArtists =
    best?.kind === 'artist' ? artists.filter((a) => a.id !== best.artist.id) : artists;
  const found = tracks.length + albums.length + artists.length;
  const badMessage = tooLong
    ? `Запрос не длиннее ${SEARCH_MAX_QUERY_LENGTH} символов`
    : search.isError
      ? badQueryMessage(search.error)
      : null;

  return (
    <section className="search-page">
      <h1>Поиск</h1>

      <form className="search-box" role="search" onSubmit={onSubmit}>
        <div className="search-field search-field--wide">
          <SearchIcon size={18} aria-hidden="true" />
          <input
            ref={inputRef}
            type="search"
            aria-label="Поиск по каталогу"
            name="q"
            value={value}
            placeholder="Треки, альбомы, артисты"
            autoComplete="off"
            enterKeyHint="search"
            autoFocus={urlQ === ''}
            onChange={(e) => onChange(e.target.value)}
          />
          {value && (
            <button
              type="button"
              className="icon-btn search-field__clear"
              aria-label="Очистить поиск"
              onClick={() => {
                commit('');
                // кнопка исчезает вместе с текстом: возвращаем фокус в поле, чтобы не потерять место
                inputRef.current?.focus();
              }}
            >
              <X size={16} aria-hidden="true" />
            </button>
          )}
        </div>
      </form>

      {query === '' && <p className="muted">Введите название трека, альбома или имя артиста.</p>}
      {query === '' && <GenreBrowse />}

      {badMessage && (
        <p className="hint hint--error" role="alert">
          {badMessage}
        </p>
      )}

      {enabled && search.isPending && <Skeleton kind="rows" count={5} label="Ищем…" />}

      {enabled && search.isError && !badMessage && (
        <QueryError
          error={search.error}
          onRetry={() => void search.refetch()}
          title="Поиск не удался"
        />
      )}

      {data && (
        <>
          <p className="visually-hidden" role="status">
            {found === 0
              ? 'Ничего не найдено'
              : `Найдено: треков ${tracks.length}, альбомов ${albums.length}, артистов ${artists.length}`}
          </p>

          {found === 0 && (
            <div className="empty">
              <h2>Ничего не найдено</h2>
              <p>
                По запросу «{query}» ничего нет. Проверьте написание или попробуйте другое слово.
              </p>
            </div>
          )}

          {best && <BestResult best={best} />}

          {tracks.length > 0 && (
            <section aria-labelledby="search-tracks">
              <h2 id="search-tracks" className="shelf__title">
                Треки
              </h2>
              <CatalogTrackList tracks={tracks} context="search" label="Найденные треки" />
            </section>
          )}

          {albums.length > 0 && (
            <Shelf title="Альбомы">
              {albums.map((a) => (
                <ShelfItem key={a.id}>
                  <AlbumCard album={a} />
                </ShelfItem>
              ))}
            </Shelf>
          )}

          {otherArtists.length > 0 && (
            <Shelf title="Артисты">
              {otherArtists.map((a) => (
                <ShelfItem key={a.id}>
                  <ArtistCard artist={a} />
                </ShelfItem>
              ))}
            </Shelf>
          )}
        </>
      )}
    </section>
  );
}
