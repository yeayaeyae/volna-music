import { useLoginPrompt } from '../../player/loginPrompt';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  makePlaylistDetail,
  makePlaylistDto,
  makeTrackDto,
  mockFetch,
  ok,
  setAuthed,
  setGuest,
} from '../../test/helpers';
import { useToastStore } from '../../toast/toastStore';
import { CatalogTrackList } from '../catalog/CatalogTrackList';

function Probe() {
  const loc = useLocation();
  return (
    <output data-testid="location">
      {loc.pathname} {JSON.stringify(loc.state)}
    </output>
  );
}

function setup() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/genre/rock']}>
        <CatalogTrackList
          tracks={[makeTrackDto(1), makeTrackDto(2)]}
          context="genre"
          label="Треки"
        />
        <Probe />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const PLAYLISTS = 'GET /api/me/playlists?page=1&limit=20';
const CHECK = 'POST /api/me/likes/tracks/check';
const entry = () => makePlaylistDetail(7, [1]).tracks[0]!;
const page = (total: number) => ({ page: 1, limit: 20, total });

beforeEach(() => {
  setAuthed();
  useToastStore.setState({ toasts: [] });
});
afterEach(() => vi.unstubAllGlobals());

const toasts = () => useToastStore.getState().toasts.map((t) => t.message);

describe('сердечки списка и меню «Добавить в плейлист»', () => {
  it('список треков одним запросом check узнаёт, какие лайкнуты', async () => {
    const api = mockFetch({ [CHECK]: () => ok({ '1': true, '2': false }) });
    setup();
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Нравится: Трек 1' })).toHaveAttribute(
        'aria-pressed',
        'true',
      ),
    );
    expect(screen.getByRole('button', { name: 'Нравится: Трек 2' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
    expect(api.count(CHECK)).toBe(1);
    expect(api.calls[0]?.body).toEqual({ ids: [1, 2] });
  });

  it('гостю check не отправляется', () => {
    setGuest();
    useLoginPrompt.getState().hide();
    const api = mockFetch({});
    setup();
    expect(api.calls).toHaveLength(0);
  });

  it('выбор плейлиста добавляет трек, окно закрывается, фокус возвращается на кнопку', async () => {
    const api = mockFetch({
      [CHECK]: () => ok({ '1': false, '2': false }),
      [PLAYLISTS]: () => ok([makePlaylistDto(7, { title: 'Для бега', trackCount: 3 })], page(1)),
      'POST /api/playlists/7/tracks': () => ok(entry(), undefined, 201),
    });
    setup();
    const opener = screen.getByRole('button', { name: 'Добавить в плейлист: Трек 1' });
    opener.focus();
    fireEvent.click(opener);

    const dialog = await screen.findByRole('dialog', { name: 'Добавить в плейлист' });
    fireEvent.click(await within(dialog).findByRole('button', { name: /Для бега/ }));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(api.calls.find((c) => c.path === '/api/playlists/7/tracks')?.body).toEqual({
      trackId: 1,
    });
    expect(toasts()).toContain('Добавлено в «Для бега»');
    expect(opener).toHaveFocus();
  });

  it('если трек уже в плейлисте (200), говорит об этом', async () => {
    mockFetch({
      [CHECK]: () => ok({ '1': false, '2': false }),
      [PLAYLISTS]: () => ok([makePlaylistDto(7, { title: 'Для бега' })], page(1)),
      'POST /api/playlists/7/tracks': () => ok(entry(), undefined, 200),
    });
    setup();
    fireEvent.click(screen.getByRole('button', { name: 'Добавить в плейлист: Трек 1' }));
    fireEvent.click(await screen.findByRole('button', { name: /Для бега/ }));
    await waitFor(() => expect(toasts()).toContain('Трек уже есть в «Для бега»'));
  });

  it('«Новый плейлист» создаёт плейлист и добавляет в него трек', async () => {
    const api = mockFetch({
      [CHECK]: () => ok({ '1': false, '2': false }),
      [PLAYLISTS]: () => ok([], page(0)),
      'POST /api/playlists': () => ok(makePlaylistDto(20, { title: 'Ночные' }), undefined, 201),
      'POST /api/playlists/20/tracks': () => ok(entry(), undefined, 201),
    });
    setup();
    fireEvent.click(screen.getByRole('button', { name: 'Добавить в плейлист: Трек 2' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Новый плейлист' }));

    fireEvent.change(screen.getByLabelText('Название'), { target: { value: '  Ночные ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Создать и добавить' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(api.calls.find((c) => c.path === '/api/playlists')?.body).toEqual({
      title: 'Ночные',
      description: null,
      isPublic: false,
    });
    expect(api.calls.find((c) => c.path === '/api/playlists/20/tracks')?.body).toEqual({
      trackId: 2,
    });
  });

  it('пустое название не отправляется', async () => {
    const api = mockFetch({
      [CHECK]: () => ok({ '1': false, '2': false }),
      [PLAYLISTS]: () => ok([], page(0)),
    });
    setup();
    fireEvent.click(screen.getByRole('button', { name: 'Добавить в плейлист: Трек 1' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Новый плейлист' }));
    fireEvent.click(screen.getByRole('button', { name: 'Создать и добавить' }));
    expect(await screen.findByText('Укажите название плейлиста')).toBeInTheDocument();
    expect(api.calls.some((c) => c.path === '/api/playlists')).toBe(false);
  });

  it('гость видит диалог входа, запросов нет', () => {
    setGuest();
    useLoginPrompt.getState().hide();
    const api = mockFetch({});
    setup();
    fireEvent.click(screen.getByRole('button', { name: 'Добавить в плейлист: Трек 1' }));
    expect(useLoginPrompt.getState().open).toBe(true);
    expect(api.calls).toHaveLength(0);
  });
});
