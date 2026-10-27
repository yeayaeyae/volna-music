// Исправления QA недели 3: фокус и размер кнопки очистки поиска, заголовки вкладок, «Показать все» у артиста.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { usePlayerStore } from '../player/playerStore';
import { useLoginPrompt } from '../player/loginPrompt';
import {
  fail,
  makeAlbumDto,
  makeArtistDto,
  makeGenreDto,
  makeTrackDto,
  mockFetch,
  ok,
  setAuthed,
  setGuest,
} from '../test/helpers';

function LocationProbe() {
  const loc = useLocation();
  return <output data-testid="location">{loc.pathname + loc.search}</output>;
}

function renderAt(path: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <App />
        <LocationProbe />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const health = () => ok({ status: 'ok', db: 'up', storage: 'up', uptimeSec: 1 });
const SEARCH = 'type=track%2Calbum%2Cartist&limit=20';

beforeEach(() => {
  setGuest();
  useLoginPrompt.getState().hide();
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation((() =>
    Promise.resolve()) as never);
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});
  usePlayerStore.setState({
    queue: [],
    unshuffled: null,
    shuffle: false,
    index: -1,
    isPlaying: false,
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('поиск: кнопка очистки (W3F-01, W3F-04)', () => {
  it('«Очистить поиск» сбрасывает запрос и возвращает фокус в поле ввода', async () => {
    mockFetch({
      [`GET /api/search?q=zzz&${SEARCH}`]: () => ok({ tracks: [], albums: [], artists: [] }),
      'GET /api/health': health,
    });
    renderAt('/search?q=zzz');
    const clear = await screen.findByRole('button', { name: 'Очистить поиск' });
    clear.focus();
    fireEvent.click(clear);

    expect(screen.getByRole('searchbox')).toHaveFocus();
    expect(screen.getByRole('searchbox')).toHaveValue('');
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent(/^\/search$/));
    expect(screen.queryByRole('button', { name: 'Очистить поиск' })).not.toBeInTheDocument();
  });

  it('кнопка не «мини»: без icon-btn--sm (там 2rem), размер задаёт --touch = 44 px', async () => {
    mockFetch({ [`GET /api/search?q=a&${SEARCH}`]: () => ok({}), 'GET /api/health': health });
    renderAt('/search?q=a');
    const clear = await screen.findByRole('button', { name: 'Очистить поиск' });
    expect(clear).toHaveClass('icon-btn', 'search-field__clear');
    expect(clear).not.toHaveClass('icon-btn--sm');
  });
});

describe('заголовок вкладки (W3F-02)', () => {
  it('поиск: «Поиск — Volna» и «Поиск: <запрос> — Volna»', async () => {
    mockFetch({
      [`GET /api/search?q=%D0%BB%D0%B5%D1%82&${SEARCH}`]: () => ok({}),
      'GET /api/health': health,
    });
    const first = renderAt('/search');
    await waitFor(() => expect(document.title).toBe('Поиск — Volna'));
    first.unmount();
    renderAt('/search?q=лет');
    await waitFor(() => expect(document.title).toBe('Поиск: лет — Volna'));
  });

  it('у каждой страницы свой: артист, альбом и жанр — по имени; 404 — «не найден»', async () => {
    mockFetch({
      'GET /api/artists/volna': () =>
        ok({
          ...makeArtistDto(1, { name: 'Волна', slug: 'volna' }),
          followersCount: 0,
          topTracks: [],
          albums: [],
        }),
      'GET /api/albums/4': () => ok({ ...makeAlbumDto(4, { title: 'Лето' }), tracks: [] }),
      'GET /api/albums/99': () => fail(404, 'NOT_FOUND', 'Нет'),
      'GET /api/genres': () => ok([makeGenreDto(1, { slug: 'rock', name: 'Рок' })]),
      'GET /api/genres/rock/tracks?sort=new&page=1&limit=20': () =>
        ok([], { page: 1, limit: 20, total: 0 }),
      'GET /api/home': () =>
        ok({ newTracks: [], newAlbums: [], popularTracks: [], genres: [], popularArtists: [] }),
      'GET /api/health': health,
    });
    for (const [path, expected] of [
      ['/artist/volna', 'Волна — Volna'],
      ['/album/4', 'Лето — Volna'],
      ['/genre/rock', 'Рок — Volna'],
      ['/album/99', 'Альбом не найден — Volna'],
      ['/status', 'Состояние сервиса — Volna'],
      ['/', 'Главная — Volna'],
      ['/login', 'Вход — Volna'],
      ['/no-such-page', 'Страница не найдена — Volna'],
    ] as const) {
      const view = renderAt(path);
      await waitFor(() => expect(document.title, path).toBe(expected));
      view.unmount();
    }
  });
});

describe('страница артиста: «Показать все» (W3F-05)', () => {
  const top = Array.from({ length: 10 }, (_, i) => makeTrackDto(100 + i, { title: `Топ ${i}` }));
  const artist = (trackCount: number) => ({
    ...makeArtistDto(1, { name: 'Волна', slug: 'volna', trackCount }),
    followersCount: 0,
    topTracks: top,
    albums: [],
  });
  const listUrl = (page: number) =>
    `GET /api/tracks?artist=volna&sort=popular&page=${page}&limit=20`;
  const tracks = (from: number, n: number) =>
    Array.from({ length: n }, (_, i) => makeTrackDto(from + i, { title: `Трек ${from + i}` }));

  it('кнопка подгружает все треки постранично; «Слушать» играет весь список', async () => {
    const api = mockFetch({
      'GET /api/artists/volna': () => ok(artist(37)),
      [listUrl(1)]: () => ok(tracks(1, 20), { page: 1, limit: 20, total: 37 }),
      [listUrl(2)]: () => ok(tracks(21, 17), { page: 2, limit: 20, total: 37 }),
      'GET /api/health': health,
    });
    setAuthed();
    renderAt('/artist/volna');
    const more = await screen.findByRole('button', { name: /Показать все/ });
    expect(api.count(listUrl(1))).toBe(0);

    fireEvent.click(more);
    expect(await screen.findByRole('heading', { name: 'Все треки' })).toBeInTheDocument();
    expect(await screen.findByText('Трек 20')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Показать все/ })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Показать ещё' }));
    expect(await screen.findByText('Трек 37')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Показать ещё' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Слушать' }));
    expect(usePlayerStore.getState().queue).toHaveLength(37);
  });

  it('если все треки уже в топе, кнопки нет', async () => {
    mockFetch({ 'GET /api/artists/volna': () => ok(artist(10)), 'GET /api/health': health });
    renderAt('/artist/volna');
    await screen.findByText('Топ 9');
    expect(screen.queryByRole('button', { name: /Показать все/ })).not.toBeInTheDocument();
  });

  it('ошибка загрузки: сообщение, повтор той же кнопкой', async () => {
    let broken = true;
    mockFetch({
      'GET /api/artists/volna': () => ok(artist(12)),
      [listUrl(1)]: () =>
        broken
          ? fail(400, 'VALIDATION_ERROR', 'Сбой')
          : ok(
              Array.from({ length: 12 }, (_, i) => makeTrackDto(i + 1, { title: `Все ${i + 1}` })),
              { page: 1, limit: 20, total: 12 },
            ),
      'GET /api/health': health,
    });
    renderAt('/artist/volna');
    fireEvent.click(await screen.findByRole('button', { name: /Показать все/ }));
    expect(await screen.findByText(/Не удалось загрузить все треки/)).toBeInTheDocument();

    broken = false;
    fireEvent.click(await screen.findByRole('button', { name: /Показать все/ }));
    expect(await screen.findByText('Все 12')).toBeInTheDocument();
  });
});
