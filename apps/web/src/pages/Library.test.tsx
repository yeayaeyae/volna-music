import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { toRemoteTrack } from '../catalog/playerTrack';
import { usePlayerStore } from '../player/playerStore';
import {
  fail,
  makeHistoryItem,
  makePlaylistDetail,
  makePlaylistDto,
  makeTrackDto,
  mockFetch,
  ok,
  setAuthed,
  setGuest,
} from '../test/helpers';
import { useToastStore } from '../toast/toastStore';

function LocationProbe() {
  const loc = useLocation();
  return (
    <output data-testid="location">
      {loc.pathname + loc.search} {JSON.stringify(loc.state)}
    </output>
  );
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
const noContent = () => new Response(null, { status: 204 });
const page = (total: number) => ({ page: 1, limit: 20, total });
const CHECK = 'POST /api/me/likes/tracks/check';

function collectionDto(tracks: number, playlists: number) {
  const block = (total: number) => ({ total, items: [] });
  return {
    tracks: block(tracks),
    albums: block(0),
    artists: block(0),
    playlists: block(playlists),
    savedPlaylists: block(0),
  };
}

beforeEach(() => {
  setAuthed();
  useToastStore.setState({ toasts: [] });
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
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('Моя коллекция', () => {
  const baseRoutes = () => ({
    'GET /api/health': health,
    'GET /api/me/collection': () => ok(collectionDto(2, 1)),
    'GET /api/me/likes/tracks?page=1&limit=20': () =>
      ok([makeTrackDto(1), makeTrackDto(2)], page(2)),
    [CHECK]: () => ok({ '1': true, '2': true }),
  });

  it('гость видит приглашение войти', () => {
    setGuest();
    mockFetch({ 'GET /api/health': health });
    renderAt('/collection');
    expect(screen.getByRole('heading', { name: 'Моя коллекция: нужен вход' })).toBeInTheDocument();
    expect(screen.queryByRole('tab')).not.toBeInTheDocument();
  });

  it('вкладки: «Треки» по умолчанию, счётчики из /me/collection, сердечки уже нажаты', async () => {
    const api = mockFetch(baseRoutes());
    renderAt('/collection');

    expect(await screen.findByRole('tab', { name: /Треки/ })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await screen.findByRole('button', { name: 'Воспроизвести: Трек 1 — Волна' });
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Нравится: Трек 1' })).toHaveAttribute(
        'aria-pressed',
        'true',
      ),
    );
    await waitFor(() =>
      expect(screen.getByRole('tab', { name: /Плейлисты/ })).toHaveTextContent('1'),
    );
    expect(api.calls.find((c) => c.path === '/api/me/likes/tracks/check')?.body).toEqual({
      ids: [1, 2],
    });
  });

  it('снятие лайка в коллекции сразу меняет сердечко и шлёт DELETE', async () => {
    const api = mockFetch({
      ...baseRoutes(),
      'DELETE /api/me/likes/tracks/1': noContent,
    });
    renderAt('/collection');
    const heart = await screen.findByRole('button', { name: 'Нравится: Трек 1' });
    await waitFor(() => expect(heart).toHaveAttribute('aria-pressed', 'true'));
    fireEvent.click(heart);
    await waitFor(() => expect(heart).toHaveAttribute('aria-pressed', 'false'));
    await waitFor(() => expect(api.count('DELETE /api/me/likes/tracks/1')).toBe(1));
  });

  it('стрелки переключают вкладки (ARIA tabs), адрес хранит выбранную', async () => {
    mockFetch({
      ...baseRoutes(),
      'GET /api/me/playlists?page=1&limit=20': () =>
        ok([makePlaylistDto(7, { title: 'Для бега', trackCount: 3, isPublic: true })], page(1)),
      'GET /api/me/history?page=1&limit=20': () =>
        ok([makeHistoryItem(910, 1, { repeatCount: 3 }), makeHistoryItem(909, 2)], page(2)),
    });
    renderAt('/collection');
    const tracksTab = await screen.findByRole('tab', { name: /Треки/ });
    tracksTab.focus();

    fireEvent.keyDown(tracksTab, { key: 'ArrowRight' });
    const playlistsTab = screen.getByRole('tab', { name: /Плейлисты/ });
    expect(playlistsTab).toHaveAttribute('aria-selected', 'true');
    expect(playlistsTab).toHaveFocus();
    expect(screen.getByTestId('location')).toHaveTextContent('/collection?tab=playlists');
    // ссылка есть и в списке страницы, и в блоке «Мои плейлисты» сайдбара
    const links = await screen.findAllByRole('link', { name: 'Для бега' });
    for (const link of links) expect(link).toHaveAttribute('href', '/playlist/7');

    fireEvent.keyDown(playlistsTab, { key: 'ArrowRight' });
    expect(screen.getByRole('tab', { name: 'История' })).toHaveAttribute('aria-selected', 'true');
    expect(await screen.findByText('Подряд прослушано раз: 3')).toBeInTheDocument();
    // история: один и тот же трек может встретиться дважды, строки не склеиваются
    expect(screen.getAllByRole('listitem').length).toBeGreaterThanOrEqual(2);
  });

  it('пустая вкладка «Треки» подсказывает, что делать', async () => {
    mockFetch({
      ...baseRoutes(),
      'GET /api/me/likes/tracks?page=1&limit=20': () => ok([], page(0)),
    });
    renderAt('/collection');
    expect(await screen.findByText('Здесь пока пусто')).toBeInTheDocument();
  });

  it('«Новый плейлист» создаёт плейлист и открывает его', async () => {
    const api = mockFetch({
      ...baseRoutes(),
      'GET /api/me/playlists?page=1&limit=20': () => ok([], page(0)),
      'POST /api/playlists': () => ok(makePlaylistDto(30, { title: 'Утро' }), undefined, 201),
      'GET /api/playlists/30': () => ok(makePlaylistDetail(30, [], { title: 'Утро' })),
    });
    renderAt('/collection?tab=playlists');
    fireEvent.click(await screen.findByRole('button', { name: 'Новый плейлист' }));
    const dialog = await screen.findByRole('dialog', { name: 'Новый плейлист' });
    fireEvent.change(within(dialog).getByLabelText('Название'), { target: { value: 'Утро' } });
    fireEvent.click(within(dialog).getByLabelText(/Публичный плейлист/));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Создать' }));

    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/playlist/30'));
    expect(api.calls.find((c) => c.method === 'POST' && c.path === '/api/playlists')?.body).toEqual(
      {
        title: 'Утро',
        description: null,
        isPublic: true,
      },
    );
    expect(await screen.findByRole('heading', { level: 1, name: 'Утро' })).toBeInTheDocument();
  });
});

describe('страница плейлиста', () => {
  const PL = 'GET /api/playlists/12';
  const routes = () => ({
    'GET /api/health': health,
    [CHECK]: () => ok({ '1': false, '2': false, '3': false }),
  });
  const titles = () =>
    screen
      .getAllByRole('button', { name: /^(Воспроизвести|Пауза): / })
      .map((b) => b.getAttribute('aria-label')?.match(/Трек \d/)?.[0]);

  it('владелец: переставляет кнопками, оптимистично, и шлёт PUT order с entryIds', async () => {
    const api = mockFetch({
      ...routes(),
      [PL]: () =>
        ok(makePlaylistDetail(12, [1, 2, 3], { title: 'Для бега', description: 'Быстро' })),
      'PUT /api/playlists/12/tracks/order': noContent,
    });
    renderAt('/playlist/12');
    expect(await screen.findByRole('heading', { level: 1, name: 'Для бега' })).toBeInTheDocument();
    expect(screen.getByText('Быстро')).toBeInTheDocument();
    expect(titles()).toEqual(['Трек 1', 'Трек 2', 'Трек 3']);
    expect(screen.getByRole('button', { name: 'Выше: Трек 1' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Ниже: Трек 3' })).toBeDisabled();

    const down = screen.getByRole('button', { name: 'Ниже: Трек 1' });
    down.focus();
    fireEvent.click(down);

    await waitFor(() => expect(titles()).toEqual(['Трек 2', 'Трек 1', 'Трек 3']));
    await waitFor(() => expect(api.count('PUT /api/playlists/12/tracks/order')).toBe(1));
    expect(api.calls.find((c) => c.path === '/api/playlists/12/tracks/order')?.body).toEqual({
      entryIds: [302, 301, 303],
    });
    // фокус остался на той же кнопке перемещения того же трека
    expect(screen.getByRole('button', { name: 'Ниже: Трек 1' })).toHaveFocus();
  });

  it('ошибка перестановки возвращает прежний порядок', async () => {
    mockFetch({
      ...routes(),
      [PL]: () => ok(makePlaylistDetail(12, [1, 2, 3])),
      'PUT /api/playlists/12/tracks/order': () => fail(500, 'INTERNAL', 'Сбой'),
    });
    renderAt('/playlist/12');
    fireEvent.click(await screen.findByRole('button', { name: 'Ниже: Трек 1' }));
    await waitFor(() =>
      expect(useToastStore.getState().toasts.map((t) => t.kind)).toContain('error'),
    );
    expect(titles()).toEqual(['Трек 1', 'Трек 2', 'Трек 3']);
  });

  it('409 PLAYLIST_CHANGED: плейлист перечитывается', async () => {
    let reads = 0;
    mockFetch({
      ...routes(),
      [PL]: () => {
        reads += 1;
        return ok(makePlaylistDetail(12, reads === 1 ? [1, 2, 3] : [1, 2, 3, 4]));
      },
      'PUT /api/playlists/12/tracks/order': () => fail(409, 'PLAYLIST_CHANGED', 'Изменён'),
    });
    renderAt('/playlist/12');
    fireEvent.click(await screen.findByRole('button', { name: 'Ниже: Трек 1' }));
    await waitFor(() => expect(reads).toBe(2));
    await waitFor(() => expect(titles()).toHaveLength(4));
  });

  it('удаление трека: DELETE по entryId, строка исчезает, фокус на заголовке', async () => {
    const api = mockFetch({
      ...routes(),
      [PL]: () => ok(makePlaylistDetail(12, [1, 2, 3])),
      'DELETE /api/playlists/12/tracks/302': noContent,
    });
    renderAt('/playlist/12');
    fireEvent.click(await screen.findByRole('button', { name: 'Убрать из плейлиста: Трек 2' }));
    await waitFor(() => expect(titles()).toEqual(['Трек 1', 'Трек 3']));
    await waitFor(() => expect(api.count('DELETE /api/playlists/12/tracks/302')).toBe(1));
    expect(screen.getByRole('heading', { level: 1 })).toHaveFocus();
  });

  it('удаление плейлиста требует подтверждения и ведёт в коллекцию', async () => {
    const api = mockFetch({
      ...routes(),
      [PL]: () => ok(makePlaylistDetail(12, [1])),
      'DELETE /api/playlists/12': noContent,
      'GET /api/me/collection': () => ok(collectionDto(0, 0)),
      'GET /api/me/playlists?page=1&limit=20': () => ok([], page(0)),
    });
    renderAt('/playlist/12');
    fireEvent.click(await screen.findByRole('button', { name: 'Удалить' }));
    const dialog = await screen.findByRole('alertdialog', { name: 'Удалить плейлист?' });
    expect(api.count('DELETE /api/playlists/12')).toBe(0);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Удалить' }));

    await waitFor(() =>
      expect(screen.getByTestId('location')).toHaveTextContent('/collection?tab=playlists'),
    );
    expect(api.count('DELETE /api/playlists/12')).toBe(1);
  });

  it('редактирование: PATCH меняет заголовок и публичность', async () => {
    const api = mockFetch({
      ...routes(),
      [PL]: () => ok(makePlaylistDetail(12, [1], { title: 'Старое' })),
      'PATCH /api/playlists/12': () =>
        ok(makePlaylistDto(12, { title: 'Новое', isPublic: true, trackCount: 1 })),
    });
    renderAt('/playlist/12');
    fireEvent.click(await screen.findByRole('button', { name: 'Изменить' }));
    const dialog = await screen.findByRole('dialog', { name: 'Изменить плейлист' });
    const title = within(dialog).getByLabelText('Название');
    expect(title).toHaveValue('Старое');
    expect(title).toHaveFocus();
    fireEvent.change(title, { target: { value: 'Новое' } });
    fireEvent.click(within(dialog).getByLabelText(/Публичный плейлист/));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Сохранить' }));

    expect(await screen.findByRole('heading', { level: 1, name: 'Новое' })).toBeInTheDocument();
    expect(api.calls.find((c) => c.method === 'PATCH')?.body).toEqual({
      title: 'Новое',
      description: null,
      isPublic: true,
    });
    // треки не потерялись после обновления из PATCH
    expect(titles()).toEqual(['Трек 1']);
  });

  it('чужой публичный плейлист: без кнопок правки и перестановки; «Слушать» запускает источник playlist', async () => {
    mockFetch({
      ...routes(),
      [PL]: () =>
        ok(
          makePlaylistDetail(12, [1, 2], {
            isPublic: true,
            owner: { id: 99, username: 'boris', displayName: 'Борис', avatarUrl: null },
          }),
        ),
    });
    renderAt('/playlist/12');
    await screen.findByRole('heading', { level: 1 });
    expect(screen.queryByRole('button', { name: 'Изменить' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Выше:/ })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Слушать' }));
    const state = usePlayerStore.getState();
    expect(state.queue.map((t) => t.id)).toEqual(['remote:1', 'remote:2']);
    expect(state.queue[0]?.remote?.context).toBe('playlist');
  });

  it('гость видит публичный плейлист, сердечко открывает диалог входа', async () => {
    setGuest();
    mockFetch({
      'GET /api/health': health,
      [PL]: () =>
        ok(
          makePlaylistDetail(12, [1], {
            isPublic: true,
            owner: { id: 99, username: 'boris', displayName: 'Борис', avatarUrl: null },
          }),
        ),
    });
    renderAt('/playlist/12');
    fireEvent.click(await screen.findByRole('button', { name: 'Нравится: Трек 1' }));
    expect(
      await screen.findByRole('dialog', { name: 'Войдите, чтобы сохранять музыку' }),
    ).toBeInTheDocument();
  });

  it('чужой приватный (404): страница «не найдено»', async () => {
    mockFetch({ 'GET /api/health': health, [PL]: () => fail(404, 'NOT_FOUND', 'Нет') });
    renderAt('/playlist/12');
    expect(await screen.findByRole('heading', { name: 'Плейлист не найден' })).toBeInTheDocument();
  });
});

describe('сердечко в плеере', () => {
  it('мини-плеер: сердечко текущего трека каталога, состояние берётся из check', async () => {
    const api = mockFetch({
      'GET /api/health': health,
      'GET /api/me/collection': () => ok(collectionDto(0, 0)),
      'GET /api/me/likes/tracks?page=1&limit=20': () => ok([], page(0)),
      [CHECK]: () => ok({ '7': true }),
      'DELETE /api/me/likes/tracks/7': noContent,
    });
    // в плеере играет трек каталога
    act(() =>
      usePlayerStore.setState({
        queue: [toRemoteTrack(makeTrackDto(7, { title: 'Летать' }), 'album')],
        index: 0,
      }),
    );
    renderAt('/collection');
    // сердечко лежит в раскрытой карточке острова
    fireEvent.click(await screen.findByRole('button', { name: /Развернуть плеер/ }));
    const heart = await screen.findByRole('button', { name: 'Нравится: Летать' });
    await waitFor(() => expect(heart).toHaveAttribute('aria-pressed', 'true'));
    expect(api.calls.some((c) => c.path === '/api/me/likes/tracks/check')).toBe(true);
    fireEvent.click(heart);
    await waitFor(() => expect(heart).toHaveAttribute('aria-pressed', 'false'));
  });
});
