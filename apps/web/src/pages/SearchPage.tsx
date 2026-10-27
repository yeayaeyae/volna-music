import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { SEARCH_MAX_QUERY_LENGTH } from '@volna/shared';
import { Search as SearchIcon, X } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router';
import { ApiRequestError } from '../api/requestError';
import { searchCatalog } from '../catalog/api';
import { AlbumCard } from '../components/catalog/AlbumCard';
import { ArtistCard } from '../components/catalog/ArtistCard';
import { CatalogTrackList } from '../components/catalog/CatalogTrackList';
import { QueryError, Skeleton } from '../components/catalog/QueryState';
import { Shelf, ShelfItem } from '../components/catalog/Shelf';
import { usePageTitle } from '../lib/usePageTitle';

/** Пауза после последнего нажатия клавиши, после которой запрос попадает в адресную строку и уходит на сервер. */
export const SEARCH_DEBOUNCE_MS = 300;

/** Сообщение сервера о плохом запросе (400): берём текст поля `q`, а не общее «Проверьте введённые данные». */
function badQueryMessage(error: unknown): string | null {
  if (!(error instanceof ApiRequestError) || error.status !== 400) return null;
  return error.details[0]?.message ?? error.message;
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

          {artists.length > 0 && (
            <Shelf title="Артисты">
              {artists.map((a) => (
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
