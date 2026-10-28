import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { Link, MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mockFetch, ok, setGuest } from '../test/helpers';
import { Layout } from './Layout';

/** matchMedia с управляемым результатом для запроса шторки (721–899 px). */
function mockMedia(drawer: boolean) {
  vi.stubGlobal(
    'matchMedia',
    vi.fn((query: string) => ({
      matches: query.includes('max-width: 899px') ? drawer : false,
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })),
  );
}

function renderLayout() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/']}>
        <Routes>
          <Route element={<Layout />}>
            <Route index element={<p>Домашняя</p>} />
            <Route
              path="search"
              element={
                <>
                  <p>Страница поиска</p>
                  <Link to="/search?q=abc">Уточнить запрос</Link>
                </>
              }
            />
            <Route path="settings" element={<p>Страница настроек</p>} />
          </Route>
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  setGuest();
  localStorage.clear();
  mockFetch({
    'GET /api/health': () => ok({ status: 'ok', db: 'up', storage: 'up', uptimeSec: 1 }),
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('сайдбар на десктопе', () => {
  it('кнопка сворачивает панель до иконок с подсказками и разворачивает обратно', () => {
    mockMedia(false);
    const { container } = renderLayout();
    const toggle = screen.getByRole('button', { name: 'Свернуть панель' });
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(toggle).toHaveAttribute('aria-controls', 'sidebar');
    expect(container.querySelector('.app')).not.toHaveClass('app--collapsed');

    fireEvent.click(toggle);
    const expand = screen.getByRole('button', { name: 'Развернуть панель' });
    expect(expand).toHaveAttribute('aria-expanded', 'false');
    expect(container.querySelector('.app')).toHaveClass('app--collapsed');
    // имена ссылок сохраняются, добавляется подсказка
    expect(screen.getByRole('link', { name: 'Поиск' })).toHaveAttribute('title', 'Поиск');

    fireEvent.click(expand);
    expect(container.querySelector('.app')).not.toHaveClass('app--collapsed');
  });

  it('свёрнутость не сохраняется между перезагрузками', () => {
    mockMedia(false);
    const first = renderLayout();
    fireEvent.click(screen.getByRole('button', { name: 'Свернуть панель' }));
    expect(first.container.querySelector('.app')).toHaveClass('app--collapsed');
    expect(localStorage.length).toBe(0);
    first.unmount();

    const second = renderLayout();
    expect(second.container.querySelector('.app')).not.toHaveClass('app--collapsed');
  });

  it('смена раздела снова разворачивает панель', () => {
    mockMedia(false);
    const { container } = renderLayout();
    fireEvent.click(screen.getByRole('button', { name: 'Свернуть панель' }));
    expect(container.querySelector('.app')).toHaveClass('app--collapsed');

    fireEvent.click(screen.getByRole('link', { name: 'Поиск' }));
    expect(screen.getByText('Страница поиска')).toBeInTheDocument();
    expect(container.querySelector('.app')).not.toHaveClass('app--collapsed');
  });

  it('смена query внутри того же раздела не разворачивает панель', () => {
    mockMedia(false);
    const { container } = renderLayout();
    fireEvent.click(screen.getByRole('link', { name: 'Поиск' }));
    fireEvent.click(screen.getByRole('button', { name: 'Свернуть панель' }));
    expect(container.querySelector('.app')).toHaveClass('app--collapsed');

    fireEvent.click(screen.getByRole('link', { name: 'Уточнить запрос' }));
    expect(container.querySelector('.app')).toHaveClass('app--collapsed');
  });
});

describe('шторка на узком экране', () => {
  it('бургер открывает модальное меню, Escape закрывает и возвращает фокус', () => {
    mockMedia(true);
    renderLayout();
    expect(screen.queryByRole('dialog', { name: 'Меню' })).not.toBeInTheDocument();
    const burger = screen.getByRole('button', { name: 'Открыть меню' });
    expect(burger).toHaveAttribute('aria-expanded', 'false');
    burger.focus();

    fireEvent.click(burger);
    const dialog = screen.getByRole('dialog', { name: 'Меню' });
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(dialog.querySelector('nav[aria-label="Основная навигация"]')).not.toBeNull();
    expect(screen.getByRole('button', { name: 'Закрыть меню' })).toHaveFocus();

    act(() => {
      fireEvent.keyDown(window, { key: 'Escape' });
    });
    expect(screen.queryByRole('dialog', { name: 'Меню' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Открыть меню' })).toHaveFocus();
  });

  it('закрывается кликом по затемнению и при переходе на другую страницу', () => {
    mockMedia(true);
    renderLayout();

    fireEvent.click(screen.getByRole('button', { name: 'Открыть меню' }));
    fireEvent.click(document.querySelector('.drawer-backdrop')!);
    expect(screen.queryByRole('dialog', { name: 'Меню' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Открыть меню' }));
    fireEvent.click(screen.getByRole('link', { name: 'Поиск' }));
    expect(screen.getByText('Страница поиска')).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: 'Меню' })).not.toBeInTheDocument();
  });

  it('закрывается после клика по текущему разделу, когда маршрут не меняется', () => {
    mockMedia(true);
    renderLayout();
    fireEvent.click(screen.getByRole('button', { name: 'Открыть меню' }));
    fireEvent.click(screen.getByRole('link', { name: 'Главная' }));
    expect(screen.queryByRole('dialog', { name: 'Меню' })).not.toBeInTheDocument();
  });
});
