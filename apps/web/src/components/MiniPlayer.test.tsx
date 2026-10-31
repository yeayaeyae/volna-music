import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router';
import { MiniPlayer } from './MiniPlayer';
import { usePlayerStore } from '../player/playerStore';
import { usePlayerHotkeys } from '../player/usePlayerHotkeys';

function Harness() {
  usePlayerHotkeys();
  // сердечку и меню плейлиста в плеере нужны кэш запросов и роутер
  return (
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <MiniPlayer />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

const track = {
  id: '1',
  title: 'Песня',
  artist: 'Группа',
  source: 'remote' as const,
  getSrc: async () => '',
};

function withTrack(extra: Record<string, unknown> = {}) {
  act(() => usePlayerStore.setState({ queue: [track], index: 0, ...extra }));
}

afterEach(() => {
  vi.restoreAllMocks();
  act(() => usePlayerStore.setState({ queue: [], index: -1, isPlaying: false }));
});

const capsule = () => screen.getByRole('button', { name: /Развернуть плеер/ });

describe('MiniPlayer (остров)', () => {
  it('без трека: остров скрыт полностью, появляется при первом запуске трека', () => {
    render(<Harness />);
    expect(screen.queryByRole('contentinfo', { name: 'Плеер' })).not.toBeInTheDocument();
    expect(screen.queryByText('Ничего не играет')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Воспроизвести' })).not.toBeInTheDocument();
    act(() => usePlayerStore.setState({ queue: [track], index: 0 }));
    expect(screen.getByRole('contentinfo', { name: 'Плеер' })).toBeInTheDocument();
    expect(screen.getByText('Песня')).toBeInTheDocument();
  });

  it('показывает текущий трек, пробел переключает play/pause', () => {
    const toggle = vi.fn();
    withTrack({ toggle });
    render(<Harness />);
    expect(screen.getByText('Песня')).toBeInTheDocument();
    expect(screen.getByText('Группа')).toBeInTheDocument();

    fireEvent.keyDown(document.body, { code: 'Space', key: ' ' });
    expect(toggle).toHaveBeenCalledTimes(1);

    // в поле ввода пробел не перехватывается
    const input = document.createElement('input');
    document.body.appendChild(input);
    fireEvent.keyDown(input, { code: 'Space', key: ' ' });
    expect(toggle).toHaveBeenCalledTimes(1);
    input.remove();
  });

  it('тап по капсуле раскрывает остров (aria-expanded), фокус уходит в карточку', async () => {
    withTrack();
    render(<Harness />);
    expect(capsule()).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('button', { name: 'Во весь экран' })).not.toBeInTheDocument();

    fireEvent.click(capsule());
    const collapse = await screen.findByRole('button', { name: 'Свернуть мини-плеер' });
    expect(screen.getByRole('button', { name: 'Во весь экран' })).toBeInTheDocument();
    expect(screen.getByRole('slider', { name: 'Перемотка' })).toBeInTheDocument();
    expect(screen.getByRole('slider', { name: 'Громкость' })).toBeInTheDocument();
    expect(collapse).toHaveFocus();
  });

  it('Escape сворачивает остров, фокус возвращается на капсулу', async () => {
    withTrack();
    render(<Harness />);
    fireEvent.click(capsule());
    await screen.findByRole('button', { name: 'Свернуть мини-плеер' });

    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Во весь экран' })).toBeNull());
    expect(capsule()).toHaveAttribute('aria-expanded', 'false');
    expect(capsule()).toHaveFocus();
  });

  it('«Во весь экран» открывает плеер: фокус внутрь, Escape закрывает, фокус на остров', async () => {
    withTrack();
    render(<Harness />);
    fireEvent.click(capsule());
    fireEvent.click(await screen.findByRole('button', { name: 'Во весь экран' }));

    const dialog = await screen.findByRole('dialog', { name: 'Плеер' });
    const close = screen.getByRole('button', { name: 'Свернуть плеер' });
    await waitFor(() => expect(close).toHaveFocus());
    expect(dialog).toHaveAttribute('data-lyrics', 'false');
    // остров под плеером скрыт и свёрнут
    expect(capsule()).toHaveAttribute('aria-expanded', 'false');

    fireEvent.keyDown(window, { key: 'Escape' });
    // плеер сразу скрыт от скринридера (закрывается), затем размонтируется
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(capsule()).toHaveFocus();
    await waitFor(() => expect(document.querySelector('.full-player')).toBeNull(), {
      timeout: 2000,
    });
  });

  it('кнопка «Свернуть плеер» закрывает плеер, остров остаётся свёрнутым', async () => {
    withTrack();
    render(<Harness />);
    fireEvent.click(capsule());
    fireEvent.click(await screen.findByRole('button', { name: 'Во весь экран' }));
    await screen.findByRole('dialog', { name: 'Плеер' });
    fireEvent.click(screen.getByRole('button', { name: 'Свернуть плеер' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(capsule()).toHaveAttribute('aria-expanded', 'false');
  });

  it('у трека без текста кнопка «Текст» неактивна и подписана «Текста нет»', async () => {
    withTrack();
    render(<Harness />);
    fireEvent.click(capsule());
    fireEvent.click(await screen.findByRole('button', { name: 'Во весь экран' }));
    await screen.findByRole('dialog', { name: 'Плеер' });
    const lyrics = screen.getByRole('button', { name: 'Текст: текста нет' });
    expect(lyrics).toBeDisabled();
    expect(lyrics).toHaveTextContent('Текста нет');
  });
});
