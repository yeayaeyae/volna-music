import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router';
import { App } from './App';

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

afterEach(() => vi.unstubAllGlobals());

describe('App', () => {
  it('показывает статус сервиса из /api/health', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            data: { status: 'degraded', db: 'up', storage: 'down', uptimeSec: 1 },
          }),
        ),
      ),
    );
    renderAt('/');
    expect(await screen.findByText('База данных')).toBeInTheDocument();
    expect(screen.getByRole('navigation', { name: 'Основная навигация' })).toBeInTheDocument();
  });

  it('503 с телом (нет хранилища): показывает статусы из тела, а не «API недоступен»', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            data: { status: 'degraded', db: 'up', storage: 'down', uptimeSec: 1 },
          }),
          { status: 503 },
        ),
      ),
    );
    renderAt('/');
    expect(await screen.findByText('Хранилище аудио')).toBeInTheDocument();
    expect(screen.getByText(': недоступно')).toBeInTheDocument();
    expect(screen.getAllByText(': работает')).toHaveLength(2); // API и база данных
    expect(screen.queryByText(/API недоступен/)).not.toBeInTheDocument();
  });

  it('сообщает, когда API недоступен', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
    renderAt('/');
    expect(await screen.findByText(/API недоступен/)).toBeInTheDocument();
  });
});
