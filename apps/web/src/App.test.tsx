import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from './App';
import {
  fail,
  makeAlbumDto,
  makeArtistDto,
  makeGenreDto,
  makeTrackDto,
  mockFetch,
  ok,
  setGuest,
} from './test/helpers';

function renderAt(path: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <App />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const health = { status: 'degraded', db: 'up', storage: 'down', uptimeSec: 1 };
const home = {
  newTracks: [makeTrackDto(1, { title: 'Новая песня' })],
  newAlbums: [makeAlbumDto(4, { title: 'Свежий альбом' })],
  popularTracks: [makeTrackDto(2, { title: 'Хит сезона' })],
  genres: [makeGenreDto(1, { slug: 'rock', name: 'Рок' })],
  popularArtists: [makeArtistDto(1, { name: 'Группа Волна', slug: 'volna' })],
};

beforeEach(() => setGuest());
afterEach(() => vi.unstubAllGlobals());

describe('App', () => {
  it('/status: статусы API, базы и хранилища', async () => {
    mockFetch({ 'GET /api/health': () => ok({ ...health, status: 'ok', storage: 'up' }) });
    renderAt('/status');
    expect(await screen.findByText('База данных')).toBeInTheDocument();
    expect(screen.getAllByText(': работает')).toHaveLength(3);
    expect(screen.getByRole('navigation', { name: 'Основная навигация' })).toBeInTheDocument();
  });

  it('/status: 503 с телом (нет хранилища) показывает статусы, а не «API недоступен»', async () => {
    mockFetch({
      'GET /api/health': () => new Response(JSON.stringify({ data: health }), { status: 503 }),
    });
    renderAt('/status');
    expect(await screen.findByText('Хранилище аудио')).toBeInTheDocument();
    expect(screen.getByText(': недоступно')).toBeInTheDocument();
    expect(screen.getAllByText(': работает')).toHaveLength(2);
    expect(screen.queryByText(/API недоступен/)).not.toBeInTheDocument();
  });

  it('/status: сеть недоступна → «API недоступен»', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
    renderAt('/status');
    expect(await screen.findByText(/API недоступен/)).toBeInTheDocument();
    // подсказка про локальный запуск: `npm run local`, а не устаревшее `npm run dev:api`; в самом alert команд нет
    expect(screen.getByText('npm run local')).toBeInTheDocument();
    expect(screen.queryByText(/dev:api/)).not.toBeInTheDocument();
    expect(screen.getByRole('alert')).not.toHaveTextContent('npm run');
  });

  it('главная показывает полки из /api/home и не содержит блока состояния сервиса', async () => {
    mockFetch({
      'GET /api/home': () => ok(home),
      'GET /api/health': () => ok({ ...health, status: 'ok', storage: 'up' }),
    });
    renderAt('/');
    expect(await screen.findByText('Новая песня')).toBeInTheDocument();
    expect(screen.getByText('Хит сезона')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Новые альбомы' })).toBeInTheDocument();
    expect(screen.getByText('Свежий альбом')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Рок/ })).toHaveAttribute('href', '/genre/rock');
    expect(screen.getByRole('link', { name: 'Группа Волна' })).toHaveAttribute(
      'href',
      '/artist/volna',
    );
    expect(screen.queryByRole('heading', { name: 'Состояние сервиса' })).not.toBeInTheDocument();
    // пока всё работает, индикатора «Сервис работает» нет
    await waitFor(() => expect(screen.queryByText('Сервис работает')).not.toBeInTheDocument());
    expect(screen.queryByRole('link', { name: /Сервис/ })).not.toBeInTheDocument();
  });

  it('при сбое сервисов показывается плашка со ссылкой на /status', async () => {
    mockFetch({
      'GET /api/home': () => ok(home),
      'GET /api/health': () => ok({ ...health, status: 'degraded', storage: 'down' }),
    });
    renderAt('/');
    expect(
      await screen.findByRole('link', { name: /Часть сервисов недоступна/ }),
    ).toHaveAttribute('href', '/status');
  });

  it('неизвестный адрес: «Такой страницы нет» и кнопка «На главную»', async () => {
    mockFetch({ 'GET /api/health': () => ok(health) });
    renderAt('/no-such-page');
    expect(await screen.findByRole('heading', { name: 'Такой страницы нет' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'На главную' })).toHaveAttribute('href', '/');
  });

  it('главная: ошибка с кнопкой «Повторить»', async () => {
    let fails = true;
    mockFetch({
      'GET /api/home': () => (fails ? fail(500, 'INTERNAL', 'Сбой') : ok(home)),
      'GET /api/health': () => ok(health),
    });
    renderAt('/');
    expect(await screen.findByRole('alert')).toHaveTextContent('Не удалось загрузить главную');
    fails = false;
    fireEvent.click(screen.getByRole('button', { name: /Повторить/ }));
    expect(await screen.findByText('Новая песня')).toBeInTheDocument();
  });

  it('главная: пустой каталог', async () => {
    mockFetch({
      'GET /api/home': () =>
        ok({ newTracks: [], newAlbums: [], popularTracks: [], genres: [], popularArtists: [] }),
      'GET /api/health': () => ok(health),
    });
    renderAt('/');
    expect(await screen.findByText(/В каталоге пока пусто/)).toBeInTheDocument();
  });
});
