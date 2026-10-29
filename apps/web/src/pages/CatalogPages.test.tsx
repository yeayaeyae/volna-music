import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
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
import { SEARCH_DEBOUNCE_MS } from './SearchPage';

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

describe('поиск', () => {
  const result = {
    tracks: [makeTrackDto(1, { title: 'Летать' })],
    albums: [makeAlbumDto(4, { title: 'Лето' })],
    artists: [makeArtistDto(1, { name: 'Волна', slug: 'volna' })],
  };

  it('debounce 300 мс: серия нажатий — один запрос, q попадает в адрес', async () => {
    const api = mockFetch({
      'GET /api/search?q=%D0%BB%D0%B5%D1%82%D0%B0&type=track%2Calbum%2Cartist&limit=20': () =>
        ok(result),
      'GET /api/health': health,
    });
    renderAt('/search');
    const input = screen.getByRole('searchbox', { name: 'Поиск по каталогу' });
    const searches = () => api.calls.filter((c) => c.path.includes('/search'));

    fireEvent.change(input, { target: { value: 'л' } });
    fireEvent.change(input, { target: { value: 'ле' } });
    await new Promise((r) => setTimeout(r, SEARCH_DEBOUNCE_MS / 2));
    fireEvent.change(input, { target: { value: 'лета' } });
    // с последнего нажатия прошло меньше 300 мс: ни адреса, ни запроса
    await new Promise((r) => setTimeout(r, SEARCH_DEBOUNCE_MS / 2));
    expect(searches()).toHaveLength(0);
    expect(screen.getByTestId('location')).toHaveTextContent(/^\/search$/);

    expect(await screen.findByText('Летать')).toBeInTheDocument();
    expect(screen.getByTestId('location')).toHaveTextContent('/search?q=%D0%BB%D0%B5%D1%82%D0%B0');
    expect(searches()).toHaveLength(1);
  });

  it('q из адреса сразу ищется; результаты по группам со ссылками', async () => {
    mockFetch({
      'GET /api/search?q=%D0%BB%D0%B5%D1%82&type=track%2Calbum%2Cartist&limit=20': () => ok(result),
      'GET /api/health': health,
    });
    renderAt('/search?q=лет');
    expect(await screen.findByText('Летать')).toBeInTheDocument();
    expect(screen.getByRole('searchbox')).toHaveValue('лет');
    expect(screen.getByRole('heading', { name: 'Треки' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Альбомы' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Артисты' })).toBeInTheDocument();
    expect(
      screen
        .getAllByRole('link', { name: 'Лето' })
        .some((a) => a.getAttribute('href') === '/album/4'),
    ).toBe(true);
    expect(
      screen
        .getAllByRole('link', { name: 'Волна' })
        .some((a) => a.getAttribute('href') === '/artist/volna'),
    ).toBe(true);
  });

  it('пустой запрос: подсказка, запроса к API нет', () => {
    const api = mockFetch({ 'GET /api/health': health });
    renderAt('/search');
    expect(screen.getByText(/Введите название трека/)).toBeInTheDocument();
    expect(api.calls.filter((c) => c.path.includes('/search'))).toHaveLength(0);
  });

  it('ничего не найдено', async () => {
    mockFetch({
      'GET /api/search?q=zzz&type=track%2Calbum%2Cartist&limit=20': () =>
        ok({ tracks: [], albums: [], artists: [] }),
      'GET /api/health': health,
    });
    renderAt('/search?q=zzz');
    expect(await screen.findByRole('heading', { name: 'Ничего не найдено' })).toBeInTheDocument();
    expect(screen.getByText(/По запросу «zzz» ничего нет/)).toBeInTheDocument();
  });

  it('слишком длинный q: понятный текст без запроса к API', () => {
    const api = mockFetch({ 'GET /api/health': health });
    renderAt(`/search?q=${'а'.repeat(101)}`);
    expect(screen.getByRole('alert')).toHaveTextContent('Запрос не длиннее 100 символов');
    expect(api.calls.filter((c) => c.path.includes('/search'))).toHaveLength(0);
  });

  it('ошибка 400 от сервера показывает сообщение поля q', async () => {
    mockFetch({
      'GET /api/search?q=x&type=track%2Calbum%2Cartist&limit=20': () =>
        fail(400, 'VALIDATION_ERROR', 'Проверьте', {
          details: [{ field: 'q', message: 'Запрос не длиннее 100 символов' }],
        }),
      'GET /api/health': health,
    });
    renderAt('/search?q=x');
    expect(await screen.findByRole('alert')).toHaveTextContent('Запрос не длиннее 100 символов');
  });

  it('ошибка сервера: «Повторить»', async () => {
    let broken = true;
    mockFetch({
      'GET /api/search?q=x&type=track%2Calbum%2Cartist&limit=20': () =>
        broken ? fail(500, 'INTERNAL', 'Сбой') : ok(result),
      'GET /api/health': health,
    });
    renderAt('/search?q=x');
    expect(await screen.findByRole('alert', {}, { timeout: 4000 })).toHaveTextContent(
      'Поиск не удался',
    );
    broken = false;
    fireEvent.click(screen.getByRole('button', { name: /Повторить/ }));
    expect(await screen.findByText('Летать', {}, { timeout: 4000 })).toBeInTheDocument();
  });
});

describe('страница артиста', () => {
  const artist = {
    ...makeArtistDto(1, { name: 'Волна', slug: 'volna', bio: 'Инди-группа', trackCount: 12 }),
    followersCount: 21,
    topTracks: [makeTrackDto(1, { title: 'Топ один' }), makeTrackDto(2, { title: 'Топ два' })],
    albums: [makeAlbumDto(4, { title: 'Лето' })],
  };

  it('шапка, число подписчиков, топ-треки, альбомы, «Слушать»', async () => {
    setAuthed();
    mockFetch({ 'GET /api/artists/volna': () => ok(artist), 'GET /api/health': health });
    renderAt('/artist/volna');
    expect(await screen.findByRole('heading', { level: 1, name: 'Волна' })).toBeInTheDocument();
    expect(screen.getByText('21 подписчик')).toBeInTheDocument();
    expect(screen.getByText('12 треков')).toBeInTheDocument();
    expect(screen.getByText('Инди-группа')).toBeInTheDocument();
    expect(screen.getByText('Топ один')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Альбомы' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Слушать' }));
    const { queue, index } = usePlayerStore.getState();
    expect(queue.map((t) => t.id)).toEqual(['remote:1', 'remote:2']);
    expect(index).toBe(0);
    expect(queue[0]?.remote?.context).toBe('artist');
  });

  it('гость жмёт «Слушать» → очередь запускается без диалога входа', async () => {
    mockFetch({ 'GET /api/artists/volna': () => ok(artist), 'GET /api/health': health });
    renderAt('/artist/volna');
    fireEvent.click(await screen.findByRole('button', { name: 'Слушать' }));

    await waitFor(() => expect(usePlayerStore.getState().queue.length).toBeGreaterThan(0));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('гость жмёт сердечко → диалог входа со ссылкой и возвратом на страницу', async () => {
    mockFetch({ 'GET /api/artists/volna': () => ok(artist), 'GET /api/health': health });
    renderAt('/artist/volna');
    fireEvent.click((await screen.findAllByRole('button', { name: /^Нравится/ }))[0]!);

    const dialog = await screen.findByRole('dialog', { name: 'Войдите, чтобы сохранять музыку' });
    const login = within(dialog).getByRole('link', { name: 'Войти' });
    expect(login).toHaveAttribute('href', '/login');
    fireEvent.click(login);
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/login'));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('404: «Артист не найден»', async () => {
    mockFetch({
      'GET /api/artists/nobody': () => fail(404, 'NOT_FOUND', 'Нет'),
      'GET /api/health': health,
    });
    renderAt('/artist/nobody');
    expect(await screen.findByRole('heading', { name: 'Артист не найден' })).toBeInTheDocument();
  });
});

describe('страница альбома', () => {
  const album = {
    ...makeAlbumDto(4, { title: 'Лето', releaseDate: '2025-06-01', trackCount: 2 }),
    tracks: [
      makeTrackDto(1, {
        title: 'Первый',
        trackNumber: 1,
        durationSec: 120,
        license: 'CC BY 3.0',
        attribution: 'Автор: Волна. Источник: https://example.com/t/1.',
      }),
      makeTrackDto(2, { title: 'Второй', trackNumber: 2, durationSec: 180 }),
    ],
  };

  it('обложка, артист, год, общее время, номера треков, лицензия со ссылкой', async () => {
    setAuthed();
    mockFetch({ 'GET /api/albums/4': () => ok(album), 'GET /api/health': health });
    renderAt('/album/4');
    expect(await screen.findByRole('heading', { level: 1, name: 'Лето' })).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: 'Волна' })[0]).toHaveAttribute(
      'href',
      '/artist/volna',
    );
    expect(screen.getByText(/2025/)).toBeInTheDocument();
    expect(screen.getByText(/2 трека · 5 мин/)).toBeInTheDocument();
    const nums = document.querySelectorAll('.track-row__num');
    expect([...nums].map((n) => n.getAttribute('data-number'))).toEqual(['1', '2']);

    expect(screen.getByText(/Лицензия и авторство: CC BY 3.0/)).toBeInTheDocument();
    const link = screen.getByRole('link', { name: 'https://example.com/t/1' });
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');

    fireEvent.click(within(screen.getByRole('main')).getByRole('button', { name: 'Перемешать' }));
    expect(usePlayerStore.getState().queue).toHaveLength(2);
    expect(usePlayerStore.getState().shuffle).toBe(true);
    expect(usePlayerStore.getState().queue[0]?.remote?.context).toBe('album');
  });

  it('клик по строке трека запускает очередь альбома с этой позиции', async () => {
    setAuthed();
    mockFetch({ 'GET /api/albums/4': () => ok(album), 'GET /api/health': health });
    renderAt('/album/4');
    fireEvent.click(await screen.findByRole('button', { name: /Воспроизвести: Второй/ }));
    expect(usePlayerStore.getState().index).toBe(1);
    expect(usePlayerStore.getState().queue).toHaveLength(2);
  });

  it('несуществующий альбом и плохой id', async () => {
    mockFetch({
      'GET /api/albums/99': () => fail(404, 'NOT_FOUND', 'Нет'),
      'GET /api/albums/abc': () =>
        fail(400, 'VALIDATION_ERROR', 'Проверьте', {
          details: [{ field: 'id', message: 'Идентификатор должен быть целым числом' }],
        }),
      'GET /api/health': health,
    });
    const first = renderAt('/album/99');
    expect(await screen.findByRole('heading', { name: 'Альбом не найден' })).toBeInTheDocument();
    first.unmount();
    renderAt('/album/abc');
    expect(await screen.findByText('Идентификатор должен быть целым числом')).toBeInTheDocument();
  });
});

describe('страница жанра', () => {
  const page = (n: number, total: number) =>
    ok(
      Array.from({ length: n }, (_, i) => makeTrackDto(100 + i, { title: `Жанровый ${i + 1}` })),
      { page: 1, limit: 20, total },
    );

  it('название жанра, «Показать ещё» подгружает следующую страницу, сортировка идёт в запрос и адрес', async () => {
    const api = mockFetch({
      'GET /api/genres': () => ok([makeGenreDto(1, { slug: 'rock', name: 'Рок' })]),
      'GET /api/genres/rock/tracks?sort=new&page=1&limit=20': () => page(20, 25),
      'GET /api/genres/rock/tracks?sort=new&page=2&limit=20': () =>
        ok([makeTrackDto(200, { title: 'Хвост' })], { page: 2, limit: 20, total: 25 }),
      'GET /api/genres/rock/tracks?sort=popular&page=1&limit=20': () => page(3, 3),
      'GET /api/health': health,
    });
    renderAt('/genre/rock');
    expect(await screen.findByRole('heading', { level: 1, name: 'Рок' })).toBeInTheDocument();
    expect(await screen.findByText('Жанровый 20')).toBeInTheDocument();
    expect(screen.getByText('25 треков')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Показать ещё' }));
    expect(await screen.findByText('Хвост')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Показать ещё' })).not.toBeInTheDocument();

    fireEvent.change(screen.getByRole('combobox', { name: 'Сортировка' }), {
      target: { value: 'popular' },
    });
    await waitFor(() =>
      expect(screen.getByTestId('location')).toHaveTextContent('/genre/rock?sort=popular'),
    );
    await waitFor(() =>
      expect(api.count('GET /api/genres/rock/tracks?sort=popular&page=1&limit=20')).toBe(1),
    );
  });

  it('несуществующий жанр', async () => {
    mockFetch({
      'GET /api/genres': () => ok([]),
      'GET /api/genres/zzz/tracks?sort=new&page=1&limit=20': () => fail(404, 'NOT_FOUND', 'Нет'),
      'GET /api/health': health,
    });
    renderAt('/genre/zzz');
    expect(await screen.findByRole('heading', { name: 'Жанр не найден' })).toBeInTheDocument();
  });
});

describe('строка трека и индикатор «играет сейчас»', () => {
  it('текущий трек отмечен aria-current, повторный клик ставит на паузу', async () => {
    setAuthed();
    const t = { ...makeAlbumDto(4), tracks: [makeTrackDto(1, { title: 'Один', trackNumber: 1 })] };
    mockFetch({ 'GET /api/albums/4': () => ok(t), 'GET /api/health': health });
    renderAt('/album/4');
    const play = await screen.findByRole('button', { name: /Воспроизвести: Один/ });
    fireEvent.click(play);
    expect(play).toHaveAttribute('aria-current', 'true');
    expect(document.querySelector('.track-row--current .eq')).not.toBeNull();

    const toggle = vi.fn();
    act(() => usePlayerStore.setState({ toggle }));
    fireEvent.click(play);
    expect(toggle).toHaveBeenCalledTimes(1);
  });
});
