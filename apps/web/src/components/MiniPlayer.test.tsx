import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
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

afterEach(() => {
  vi.restoreAllMocks();
  act(() => usePlayerStore.setState({ queue: [], index: -1, isPlaying: false }));
});

describe('MiniPlayer', () => {
  it('без трека: подсказка и отключённые кнопки с aria-label', () => {
    render(<Harness />);
    expect(screen.getByText('Ничего не играет')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Воспроизвести' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Следующий трек' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Предыдущий трек' })).toBeDisabled();
  });

  it('показывает текущий трек, пробел переключает play/pause', () => {
    const toggle = vi.fn();
    act(() =>
      usePlayerStore.setState({
        queue: [
          { id: '1', title: 'Песня', artist: 'Группа', source: 'remote', getSrc: async () => '' },
        ],
        index: 0,
        toggle,
      }),
    );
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

  it('клик по треку открывает полноэкранный плеер, Escape закрывает', () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: /Открыть плеер/ }));
    expect(screen.getByRole('dialog', { name: 'Плеер' })).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});
