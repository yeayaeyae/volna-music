import { render, screen, waitFor } from '@testing-library/react';
import { StrictMode } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useAuthStore } from '../auth/authStore';
import { authResponse, fail, mockFetch, ok, setGuest } from '../test/helpers';
import { YandexCallbackPage } from './YandexCallbackPage';

function renderCallback(search: string, strict = false) {
  const tree = (
    <MemoryRouter initialEntries={[`/auth/yandex/callback${search}`]}>
      <Routes>
        <Route path="/auth/yandex/callback" element={<YandexCallbackPage />} />
        <Route path="/collection" element={<p>Страница коллекции</p>} />
        <Route path="/login" element={<p>Форма входа</p>} />
        <Route path="*" element={<p>Главная страница</p>} />
      </Routes>
    </MemoryRouter>
  );
  return render(strict ? <StrictMode>{tree}</StrictMode> : tree);
}

beforeEach(() => {
  setGuest();
  sessionStorage.clear();
});
afterEach(() => vi.unstubAllGlobals());

describe('YandexCallbackPage', () => {
  it('успех: POST code+state, вход, возврат на страницу из sessionStorage', async () => {
    sessionStorage.setItem('volna:return-to', '/collection');
    const api = mockFetch({
      'POST /api/auth/yandex/callback': () => ok(authResponse('ya-token')),
    });
    renderCallback('?code=CODE1&state=STATE1');

    expect(await screen.findByText('Страница коллекции')).toBeInTheDocument();
    expect(api.calls[0]?.body).toEqual({ code: 'CODE1', state: 'STATE1' });
    expect(useAuthStore.getState()).toMatchObject({ status: 'authed', accessToken: 'ya-token' });
    expect(sessionStorage.getItem('volna:return-to')).toBeNull();
  });

  it('без сохранённой страницы — на главную', async () => {
    mockFetch({ 'POST /api/auth/yandex/callback': () => ok(authResponse()) });
    renderCallback('?code=CODE2&state=STATE2');
    expect(await screen.findByText('Главная страница')).toBeInTheDocument();
  });

  it('StrictMode (двойной эффект) не отправляет одноразовый state дважды', async () => {
    const api = mockFetch({ 'POST /api/auth/yandex/callback': () => ok(authResponse()) });
    renderCallback('?code=CODE3&state=STATE3', true);
    expect(await screen.findByText('Главная страница')).toBeInTheDocument();
    expect(api.count('POST /api/auth/yandex/callback')).toBe(1);
  });

  it('error=access_denied: «Вход отменён», запрос к API не отправляется', () => {
    const api = mockFetch({});
    renderCallback('?error=access_denied&state=STATE4');
    expect(screen.getByRole('heading', { name: 'Вход отменён' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Войти по email' })).toBeInTheDocument();
    expect(api.calls).toHaveLength(0);
    expect(useAuthStore.getState().status).toBe('guest');
  });

  it('другая ошибка Яндекса в адресе: сообщение без запроса к API', () => {
    const api = mockFetch({});
    renderCallback('?error=server_error');
    expect(screen.getByRole('alert')).toHaveTextContent(/Яндекс вернул ошибку/);
    expect(api.calls).toHaveLength(0);
  });

  it('нет code или state: ошибка без запроса к API', () => {
    const api = mockFetch({});
    renderCallback('?code=ONLYCODE');
    expect(screen.getByRole('alert')).toHaveTextContent(/устарела или уже использована/);
    expect(api.calls).toHaveLength(0);
  });

  it('неверный state (400 INVALID_STATE): понятная ошибка и кнопка «Войти по email»', async () => {
    mockFetch({
      'POST /api/auth/yandex/callback': () => fail(400, 'INVALID_STATE', 'state не совпал'),
    });
    renderCallback('?code=CODE5&state=BAD');

    expect(await screen.findByRole('alert')).toHaveTextContent(/устарела или уже использована/);
    expect(screen.getByRole('link', { name: 'Войти по email' })).toHaveAttribute('href', '/login');
    expect(useAuthStore.getState().status).toBe('guest');
  });

  it.each([
    ['YANDEX_AUTH_FAILED', 400, /Яндекс отклонил вход/],
    ['YANDEX_UNAVAILABLE', 502, /Яндекс сейчас недоступен/],
    ['ACCOUNT_CONFLICT', 409, /другому аккаунту Яндекса/],
    ['ACCOUNT_BLOCKED', 403, /заблокирован/],
  ])('%s: текст по коду', async (code, status, re) => {
    mockFetch({ 'POST /api/auth/yandex/callback': () => fail(status, code, 'x') });
    renderCallback(`?code=C-${code}&state=S-${code}`);
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(re));
  });
});
