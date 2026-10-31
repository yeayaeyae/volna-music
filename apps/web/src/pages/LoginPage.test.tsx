import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, type InitialEntry } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GuestOnly } from '../auth/GuestOnly';
import { useAuthStore } from '../auth/authStore';
import {
  fail,
  mockAuthFetch as mockFetch,
  ok,
  authResponse,
  setAuthed,
  setGuest,
} from '../test/helpers';
import { LoginPage } from './LoginPage';

vi.mock('../lib/navigate', () => ({ navigateExternal: vi.fn() }));
import { navigateExternal } from '../lib/navigate';

function renderLogin(entry: InitialEntry = '/login') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[entry]}>
        <Routes>
          <Route
            path="/login"
            element={
              <GuestOnly>
                <LoginPage />
              </GuestOnly>
            }
          />
          <Route path="/register" element={<p>Страница регистрации</p>} />
          <Route path="*" element={<p>Другая страница</p>} />
          <Route path="/collection" element={<p>Страница коллекции</p>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

function fill(email: string, password: string) {
  fireEvent.change(screen.getByLabelText('Email'), { target: { value: email } });
  fireEvent.change(screen.getByLabelText('Пароль'), { target: { value: password } });
}

const submit = () => fireEvent.click(screen.getByRole('button', { name: 'Войти' }));

beforeEach(() => {
  setGuest();
  sessionStorage.clear();
  vi.mocked(navigateExternal).mockClear();
});
afterEach(() => vi.unstubAllGlobals());

describe('LoginPage', () => {
  it('клиентская валидация теми же схемами: запрос не уходит', async () => {
    const api = mockFetch({});
    renderLogin();
    submit();
    expect(await screen.findByText('Введите корректный email')).toBeInTheDocument();
    expect(screen.getByText('Введите пароль')).toBeInTheDocument();
    expect(screen.getByLabelText('Email')).toHaveAttribute('aria-invalid', 'true');
    expect(api.calls).toHaveLength(0);
  });

  it('успех: нормализованный email уходит на сервер, редирект на страницу, откуда пришли', async () => {
    const api = mockFetch({
      'POST /api/auth/login': () => ok(authResponse('tok')),
    });
    renderLogin({ pathname: '/login', state: { from: '/collection' } });
    fill('  Anna@Example.com ', 'abcdef12');
    submit();

    expect(await screen.findByText('Страница коллекции')).toBeInTheDocument();
    expect(api.calls[0]?.body).toEqual({ email: 'anna@example.com', password: 'abcdef12' });
    expect(api.calls[0]?.headers.get('Authorization')).toBeNull();
    expect(useAuthStore.getState()).toMatchObject({ status: 'authed', accessToken: 'tok' });
  });

  it('без исходной страницы после входа попадаем на /', async () => {
    mockFetch({ 'POST /api/auth/login': () => ok(authResponse()) });
    renderLogin();
    fill('anna@example.com', 'abcdef12');
    submit();
    expect(await screen.findByText('Другая страница')).toBeInTheDocument();
  });

  it('неверные данные: сообщение по коду, пароль очищен, email сохранён', async () => {
    mockFetch({
      'POST /api/auth/login': () => fail(401, 'INVALID_CREDENTIALS', 'Неверный email или пароль'),
    });
    renderLogin();
    fill('anna@example.com', 'wrongpass1');
    submit();

    expect(await screen.findByRole('alert')).toHaveTextContent('Неверный email или пароль');
    expect(screen.getByLabelText('Email')).toHaveValue('anna@example.com');
    expect(screen.getByLabelText('Пароль')).toHaveValue('');
    expect(screen.getByLabelText('Пароль')).toHaveFocus();
    expect(useAuthStore.getState().status).toBe('guest');
  });

  it('details сервера показываются у полей', async () => {
    mockFetch({
      'POST /api/auth/login': () =>
        fail(400, 'VALIDATION_ERROR', 'Проверьте введённые данные', {
          details: [
            { field: 'email', message: 'Сервер: email некорректен' },
            { field: 'body', message: 'Тело запроса неверно' },
          ],
        }),
    });
    renderLogin();
    fill('anna@example.com', 'abcdef12');
    submit();

    expect(await screen.findByText('Сервер: email некорректен')).toBeInTheDocument();
    expect(screen.getByLabelText('Email')).toHaveAccessibleDescription('Сервер: email некорректен');
    expect(screen.getByText('Тело запроса неверно')).toBeInTheDocument();
  });

  it('429: сообщение с Retry-After, кнопка заблокирована с обратным отсчётом', async () => {
    const api = mockFetch({
      'POST /api/auth/login': () =>
        fail(429, 'RATE_LIMITED', 'Слишком много попыток', { headers: { 'Retry-After': '2' } }),
    });
    renderLogin();
    fill('anna@example.com', 'abcdef12');
    submit();

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Слишком много попыток. Повторите через 2 с',
    );
    const button = screen.getByRole('button', { name: 'Повторите через 2 с' });
    expect(button).toBeDisabled();

    fireEvent.click(button);
    expect(api.calls).toHaveLength(1);

    // отсчёт идёт, по окончании кнопка снова доступна, а сообщение исчезает
    expect(
      await screen.findByRole('button', { name: 'Повторите через 1 с' }, { timeout: 2500 }),
    ).toBeDisabled();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Войти' })).toBeEnabled(), {
      timeout: 2500,
    });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('403 ACCOUNT_BLOCKED: понятный текст', async () => {
    mockFetch({
      'POST /api/auth/login': () => fail(403, 'ACCOUNT_BLOCKED', 'Аккаунт заблокирован'),
    });
    renderLogin();
    fill('anna@example.com', 'abcdef12');
    submit();
    expect(await screen.findByRole('alert')).toHaveTextContent(/заблокирован администратором/);
  });

  it('вошедшего с /login уводит на /', () => {
    setAuthed();
    renderLogin();
    expect(screen.getByText('Другая страница')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Вход' })).not.toBeInTheDocument();
  });

  it('есть ссылка на регистрацию', () => {
    renderLogin();
    fireEvent.click(screen.getByRole('link', { name: 'Зарегистрироваться' }));
    expect(screen.getByText('Страница регистрации')).toBeInTheDocument();
  });
});

describe('Яндекс ID на странице входа', () => {
  const yandexUrl = 'https://oauth.yandex.ru/authorize?response_type=code&state=abc';

  it('кнопка видна, если вход через Яндекс настроен; нажатие запрашивает url, запоминает страницу и уходит', async () => {
    const api = mockFetch({ 'GET /api/auth/yandex/url': () => ok({ url: yandexUrl }) });
    renderLogin({ pathname: '/login', state: { from: '/collection' } });

    fireEvent.click(await screen.findByRole('button', { name: 'Войти с Яндекс ID' }));

    await waitFor(() => expect(navigateExternal).toHaveBeenCalledWith(yandexUrl));
    expect(api.calls.at(-1)?.headers.get('Authorization')).toBeNull();
    expect(sessionStorage.getItem('volna:return-to')).toBe('/collection');
  });

  it('config.yandexEnabled=false: адрес входа через Яндекс не запрашивается, кнопки нет', async () => {
    const api = mockFetch({
      'GET /api/config': () => ok({ yandexEnabled: false, spotifyImportEnabled: false }),
    });
    renderLogin();
    await waitFor(() => expect(api.count('GET /api/config')).toBe(1));
    await new Promise((r) => setTimeout(r, 20));
    expect(api.count('GET /api/auth/yandex/url')).toBe(0);
    expect(screen.queryByRole('button', { name: /Яндекс/ })).not.toBeInTheDocument();
  });

  it('config.yandexEnabled=true: кнопка есть без предварительной проверки адреса', async () => {
    const api = mockFetch({
      'GET /api/config': () => ok({ yandexEnabled: true, spotifyImportEnabled: false }),
    });
    renderLogin();
    expect(await screen.findByRole('button', { name: 'Войти с Яндекс ID' })).toBeInTheDocument();
    expect(api.count('GET /api/auth/yandex/url')).toBe(0);
  });

  it('503 YANDEX_NOT_CONFIGURED при открытии страницы: кнопки и разделителя «или» нет вовсе', async () => {
    const api = mockFetch({}); // по умолчанию Яндекс не настроен
    renderLogin();
    expect(screen.getByRole('button', { name: 'Войти' })).toBeInTheDocument();
    // проверка выполняется один раз за открытие, после неё ничего не появляется
    await waitFor(() => expect(api.fn).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByRole('button', { name: /Яндекс/ })).not.toBeInTheDocument();
    expect(screen.queryByText('или')).not.toBeInTheDocument();
    expect(screen.queryByText(/пока недоступен/)).not.toBeInTheDocument();
  });

  it('проверка доступности кэшируется: второе открытие страницы не повторяет запрос', async () => {
    const api = mockFetch({ 'GET /api/auth/yandex/url': () => ok({ url: yandexUrl }) });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const tree = (
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={['/login']}>
          <LoginPage />
        </MemoryRouter>
      </QueryClientProvider>
    );
    const first = render(tree);
    await screen.findByRole('button', { name: 'Войти с Яндекс ID' });
    first.unmount();
    render(tree);
    await screen.findByRole('button', { name: 'Войти с Яндекс ID' });
    expect(api.calls.filter((c) => c.path === '/api/auth/yandex/url')).toHaveLength(1);
  });

  it('сеть недоступна при проверке: кнопку оставляем (причина будет видна при нажатии)', async () => {
    mockFetch({
      'GET /api/auth/yandex/url': () => {
        throw new TypeError('Failed to fetch');
      },
    });
    renderLogin();
    expect(await screen.findByRole('button', { name: 'Войти с Яндекс ID' })).toBeInTheDocument();
  });

  it('небезопасный адрес не открывается', async () => {
    mockFetch({ 'GET /api/auth/yandex/url': () => ok({ url: 'javascript:alert(1)' }) });
    renderLogin();
    fireEvent.click(await screen.findByRole('button', { name: 'Войти с Яндекс ID' }));
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(navigateExternal).not.toHaveBeenCalled();
  });
});
