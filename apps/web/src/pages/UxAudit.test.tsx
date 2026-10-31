import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { clearRecentCache, getRecent, rememberRecent } from '../catalog/recent';
import { isSameOrigin } from '../lib/dominantColor';
import { thumbOf } from '../lib/thumb';
import {
  makeAlbumDto,
  makeArtistDto,
  makeTrackDto,
  mockFetch,
  ok,
  setGuest,
} from '../test/helpers';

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

const health = () => ok({ status: 'ok', db: 'up', storage: 'up', uptimeSec: 1 });

beforeEach(() => {
  setGuest();
  localStorage.clear();
  clearRecentCache();
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('аудит UX', () => {
  it('поиск: артист из «Лучшего результата» не повторяется в «Артистах»', async () => {
    const volna = makeArtistDto(1, { name: 'Волна', slug: 'volna' });
    mockFetch({
      'GET /api/search?q=%D0%B2%D0%BE%D0%BB%D0%BD&type=track%2Calbum%2Cartist&limit=20': () =>
        ok({ tracks: [], albums: [], artists: [volna] }),
      'GET /api/health': health,
    });
    renderAt('/search?q=волн');
    expect(await screen.findByRole('heading', { name: 'Лучший результат' })).toBeInTheDocument();
    // единственный артист уже показан как лучший результат: блока «Артисты» нет
    expect(screen.queryByRole('heading', { name: 'Артисты' })).not.toBeInTheDocument();
  });

  it('поиск: остальные артисты остаются в «Артистах»', async () => {
    const volna = makeArtistDto(1, { name: 'Волна', slug: 'volna' });
    const other = makeArtistDto(2, { name: 'Море', slug: 'more' });
    mockFetch({
      'GET /api/search?q=%D0%B2%D0%BE%D0%BB%D0%BD&type=track%2Calbum%2Cartist&limit=20': () =>
        ok({ tracks: [], albums: [], artists: [volna, other] }),
      'GET /api/health': health,
    });
    renderAt('/search?q=волн');
    const heading = await screen.findByRole('heading', { name: 'Артисты' });
    const section = heading.closest('section')!;
    expect(section).toHaveTextContent('Море');
    expect(section).not.toHaveTextContent('Волна');
  });

  it('артист: «0 подписчиков» не показывается, 10 и больше показывается', async () => {
    const base = {
      ...makeArtistDto(1, { name: 'Волна', slug: 'volna', trackCount: 3 }),
      topTracks: [makeTrackDto(1)],
      albums: [makeAlbumDto(4)],
    };
    mockFetch({
      'GET /api/artists/volna': () => ok({ ...base, followersCount: 0 }),
      'GET /api/health': health,
    });
    const first = renderAt('/artist/volna');
    expect(await screen.findByText('3 трека')).toBeInTheDocument();
    expect(screen.queryByText(/подписчик/)).not.toBeInTheDocument();
    first.unmount();

    mockFetch({
      'GET /api/artists/volna': () => ok({ ...base, followersCount: 12 }),
      'GET /api/health': health,
    });
    renderAt('/artist/volna');
    expect(await screen.findByText('12 подписчиков')).toBeInTheDocument();
  });

  it('кнопка «Войти» в шапке скрыта на /login и /register, на остальных страницах видна', async () => {
    mockFetch({ 'GET /api/health': health, 'GET /api/auth/yandex/url': () => ok({ url: 'x' }) });
    const login = renderAt('/login');
    await screen.findByRole('heading', { name: /Вход/ });
    expect(screen.queryByRole('link', { name: 'Войти' })).not.toBeInTheDocument();
    login.unmount();

    mockFetch({ 'GET /api/health': health });
    renderAt('/no-such-page');
    expect(await screen.findByRole('link', { name: 'Войти' })).toBeInTheDocument();
  });

  it('навигация: «Перенос» вместо «Оформление», шестерёнка ведёт на /settings, /import существует', async () => {
    mockFetch({ 'GET /api/health': health });
    renderAt('/import');
    const nav = screen.getByRole('navigation', { name: 'Основная навигация' });
    expect(nav).toHaveTextContent('Перенос');
    expect(nav).not.toHaveTextContent('Оформление');
    expect(screen.getByRole('link', { name: 'Оформление' })).toHaveAttribute('href', '/settings');
    expect(await screen.findByRole('heading', { name: /Перенос музыки/ })).toBeInTheDocument();
  });

  it('сайдбар гостя: «Недавно слушали» из localStorage', async () => {
    rememberRecent(makeTrackDto(5, { title: 'Старая песня' }));
    mockFetch({ 'GET /api/health': health });
    renderAt('/import');
    await waitFor(() => expect(screen.getByText('Недавно слушали')).toBeInTheDocument());
    expect(screen.getByRole('button', { name: /Старая песня/ })).toBeInTheDocument();
  });
});

describe('помощники', () => {
  it('recent: повтор поднимается наверх, максимум 8, переживает перезагрузку кэша', () => {
    for (let i = 1; i <= 10; i++) rememberRecent(makeTrackDto(i));
    rememberRecent(makeTrackDto(5));
    expect(getRecent()).toHaveLength(8);
    expect(getRecent()[0]?.id).toBe(5);
    clearRecentCache();
    expect(getRecent()[0]?.id).toBe(5);
  });

  it('thumbOf: превью, иначе полная обложка', () => {
    expect(thumbOf({ coverUrl: '/a.jpg', coverThumbUrl: '/a-s.webp' })).toBe('/a-s.webp');
    expect(thumbOf({ coverUrl: '/a.jpg' })).toBe('/a.jpg');
    expect(thumbOf({ coverUrl: null, coverThumbUrl: null })).toBeUndefined();
  });

  it('isSameOrigin: цвет считаем только для своих картинок', () => {
    expect(isSameOrigin('/media/covers/a.jpg')).toBe(true);
    expect(isSameOrigin(`${window.location.origin}/media/a.jpg`)).toBe(true);
    expect(isSameOrigin('https://cdn.example.com/a.jpg')).toBe(false);
    expect(isSameOrigin('//cdn.example.com/a.jpg')).toBe(false);
  });
});
