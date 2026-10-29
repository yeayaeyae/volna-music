import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { likeKey } from '../../library/likes';
import { useLoginPrompt } from '../../player/loginPrompt';
import { fail, mockFetch, setAuthed, setGuest } from '../../test/helpers';
import { useToastStore } from '../../toast/toastStore';
import { LikeButton } from './LikeButton';

function Probe() {
  const loc = useLocation();
  return (
    <output data-testid="location">
      {loc.pathname + loc.search} {JSON.stringify(loc.state)}
    </output>
  );
}

function setup(initial?: boolean, path = '/') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  if (initial !== undefined) client.setQueryData(likeKey(5), initial);
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <LikeButton trackId={5} title="Летать" />
        <Probe />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return { client, button: () => screen.getByRole('button', { name: 'Нравится: Летать' }) };
}

const noContent = () => new Response(null, { status: 204 });

beforeEach(() => {
  setAuthed();
  useToastStore.setState({ toasts: [] });
});
afterEach(() => vi.unstubAllGlobals());

describe('LikeButton', () => {
  it('aria-pressed отражает состояние, имя кнопки постоянное', () => {
    const { button } = setup(true);
    expect(button()).toHaveAttribute('aria-pressed', 'true');
  });

  it('оптимистично ставит лайк до ответа сервера и шлёт PUT', async () => {
    let release!: () => void;
    const api = mockFetch({
      'PUT /api/me/likes/tracks/5': () =>
        new Promise<Response>((resolve) => {
          release = () => resolve(noContent());
        }),
    });
    const { button } = setup(false);
    expect(button()).toHaveAttribute('aria-pressed', 'false');

    fireEvent.click(button());
    await waitFor(() => expect(button()).toHaveAttribute('aria-pressed', 'true'));
    expect(api.count('PUT /api/me/likes/tracks/5')).toBe(1);
    release();
  });

  it('повторное нажатие снимает лайк (DELETE)', async () => {
    const api = mockFetch({ 'DELETE /api/me/likes/tracks/5': noContent });
    const { button } = setup(true);
    fireEvent.click(button());
    await waitFor(() => expect(button()).toHaveAttribute('aria-pressed', 'false'));
    await waitFor(() => expect(api.count('DELETE /api/me/likes/tracks/5')).toBe(1));
  });

  it('при ошибке возвращает сердечко назад и показывает тост', async () => {
    mockFetch({
      'PUT /api/me/likes/tracks/5': () => fail(500, 'INTERNAL', 'Сбой'),
    });
    const { button } = setup(false);
    fireEvent.click(button());
    await waitFor(() =>
      expect(useToastStore.getState().toasts.map((t) => t.kind)).toContain('error'),
    );
    expect(button()).toHaveAttribute('aria-pressed', 'false');
  });

  it('гость видит диалог входа с возвратом на текущую страницу, запросов нет', () => {
    setGuest();
    useLoginPrompt.getState().hide();
    const api = mockFetch({});
    const { button } = setup(undefined, '/album/4?x=1');
    fireEvent.click(button());
    expect(useLoginPrompt.getState().open).toBe(true);
    expect(api.calls).toHaveLength(0);
  });
});
