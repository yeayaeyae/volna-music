import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PlayerTrack } from '../../player/types';
import { fail, mockFetch, ok } from '../../test/helpers';
import { LyricsToggle } from './LyricsToggle';

const remoteTrack = (id: number): PlayerTrack => ({
  id: `remote:${id}`,
  title: 'T',
  artist: 'A',
  source: 'remote',
  getSrc: async () => '',
  remote: { trackId: id, context: 'home' },
});

function setup(track: PlayerTrack | undefined, onToggle = vi.fn(), pressed = false) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = (t = track) => (
    <QueryClientProvider client={client}>
      <LyricsToggle track={t} pressed={pressed} onToggle={onToggle} />
    </QueryClientProvider>
  );
  const r = render(view());
  return { ...r, rerenderWith: (t: PlayerTrack | undefined) => r.rerender(view(t)), onToggle };
}

afterEach(() => vi.unstubAllGlobals());

const dto = { format: 'lrc', source: 'demo', lines: [{ startMs: 0, endMs: null, text: 'Привет' }] };

describe('LyricsToggle', () => {
  it('404 - нет текста: кнопка неактивна', async () => {
    mockFetch({ 'GET /api/tracks/7/lyrics': () => fail(404, 'NOT_FOUND', 'Нет') });
    setup(remoteTrack(7));
    const btn = screen.getByRole('button', { name: 'Текст' });
    expect(btn).toBeDisabled();
    await waitFor(() => expect(btn).toHaveAttribute('title', 'Для этого трека нет текста'));
    expect(btn).toBeDisabled();
  });

  it('текст есть: кнопка активна, aria-pressed и клик', async () => {
    mockFetch({ 'GET /api/tracks/8/lyrics': () => ok(dto) });
    const { onToggle } = setup(remoteTrack(8), vi.fn(), true);
    const btn = screen.getByRole('button', { name: 'Текст' });
    await waitFor(() => expect(btn).toBeEnabled());
    expect(btn).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(btn);
    expect(onToggle).toHaveBeenCalledTimes(1);
  });

  it('состояние кэшируется: повторный показ не делает второй запрос', async () => {
    const api = mockFetch({ 'GET /api/tracks/9/lyrics': () => fail(404, 'NOT_FOUND', 'Нет') });
    const { rerenderWith } = setup(remoteTrack(9));
    await waitFor(() => expect(api.count('GET /api/tracks/9/lyrics')).toBe(1));
    rerenderWith(undefined);
    rerenderWith(remoteTrack(9));
    await new Promise((r) => setTimeout(r, 20));
    expect(api.count('GET /api/tracks/9/lyrics')).toBe(1);
  });

  it('локальный трек: текст берётся из getLyrics', async () => {
    const local: PlayerTrack = {
      id: 'local:abc',
      title: 'L',
      artist: 'A',
      source: 'local',
      getSrc: async () => '',
      getLyrics: async () => ({
        format: 'lrc',
        lines: [{ startMs: 0, endMs: null, text: 'Привет' }],
      }),
    };
    setup(local);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Текст' })).toBeEnabled());
  });

  it('локальный трек без текста: кнопка неактивна', async () => {
    const local: PlayerTrack = {
      id: 'local:none',
      title: 'L',
      artist: 'A',
      source: 'local',
      getSrc: async () => '',
      getLyrics: async () => null,
    };
    setup(local);
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Текст' })).toHaveAttribute(
        'title',
        'Для этого трека нет текста',
      ),
    );
  });
});
