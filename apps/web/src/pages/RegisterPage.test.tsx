import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GuestOnly } from '../auth/GuestOnly';
import { useAuthStore } from '../auth/authStore';
import { authResponse, fail, mockAuthFetch as mockFetch, ok, setGuest } from '../test/helpers';
import { RegisterPage } from './RegisterPage';

function renderRegister() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/register']}>
        <Routes>
          <Route
            path="/register"
            element={
              <GuestOnly>
                <RegisterPage />
              </GuestOnly>
            }
          />
          <Route path="*" element={<p>Главная страница</p>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

interface Values {
  email?: string;
  displayName?: string;
  username?: string;
  password?: string;
}

function fill(v: Values) {
  const set = (label: string, value: string | undefined) => {
    if (value !== undefined) fireEvent.change(screen.getByLabelText(label), { target: { value } });
  };
  set('Email', v.email);
  set('Имя', v.displayName);
  set('Имя пользователя (необязательно)', v.username);
  set('Пароль', v.password);
}

const valid: Values = {
  email: 'New.User@Example.com',
  displayName: ' Аня ',
  password: 'abcdef12',
};

const submit = () => fireEvent.click(screen.getByRole('button', { name: 'Зарегистрироваться' }));

beforeEach(() => setGuest());
afterEach(() => vi.unstubAllGlobals());

describe('RegisterPage', () => {
  it('клиентская валидация: ошибки у полей, запрос не уходит', async () => {
    const api = mockFetch({});
    renderRegister();
    fill({ email: 'abc', displayName: '   ', username: 'Ivan!', password: 'abcdefgh' });
    submit();

    expect(await screen.findByText('Введите корректный email')).toBeInTheDocument();
    expect(screen.getByText('Укажите имя')).toBeInTheDocument();
    expect(screen.getByText('Допустимы латинские буквы, цифры и «_»')).toBeInTheDocument();
    expect(screen.getByText('Пароль должен содержать хотя бы одну цифру')).toBeInTheDocument();
    expect(api.calls).toHaveLength(0);
  });

  it('подсказки: требования к паролю и необязательный username', () => {
    renderRegister();
    expect(screen.getByText(/8–72 символа, минимум одна буква и одна цифра/)).toBeInTheDocument();
    expect(screen.getByText(/Если не указать, мы создадим его из email/)).toBeInTheDocument();
  });

  it('счётчик байт появляется, только когда близко к пределу 72 байт', () => {
    renderRegister();
    fill({ password: 'abcdef12' });
    expect(screen.queryByTestId('password-bytes')).not.toBeInTheDocument();

    // 30 кириллических букв + цифра = 61 байт
    fill({ password: 'я'.repeat(30) + '1' });
    expect(screen.getByTestId('password-bytes')).toHaveTextContent('Байт: 61 из 72');
    expect(screen.getByTestId('password-bytes')).toHaveTextContent('кириллица занимает 2 байта');
  });

  it('37 кириллических символов = 73 байта: счётчик «превышен» и ошибка при отправке', async () => {
    const api = mockFetch({});
    renderRegister();
    fill({ ...valid, password: 'я'.repeat(36) + '1' });
    expect(screen.getByTestId('password-bytes')).toHaveTextContent('Байт: 73 из 72');
    expect(screen.getByTestId('password-bytes')).toHaveClass('counter--over');
    submit();
    expect(await screen.findByText(/не длиннее 72 байт/)).toBeInTheDocument();
    expect(api.calls).toHaveLength(0);
  });

  it('успех: данные нормализуются, пустой username не отправляется, редирект на /', async () => {
    const api = mockFetch({
      'POST /api/auth/register': () => ok(authResponse('tok'), undefined, 201),
    });
    renderRegister();
    fill(valid);
    submit();

    expect(await screen.findByText('Главная страница')).toBeInTheDocument();
    expect(api.calls[0]?.body).toEqual({
      email: 'new.user@example.com',
      password: 'abcdef12',
      displayName: 'Аня',
    });
    expect(useAuthStore.getState().status).toBe('authed');
  });

  it('явный username нормализуется и уходит на сервер', async () => {
    const api = mockFetch({ 'POST /api/auth/register': () => ok(authResponse(), undefined, 201) });
    renderRegister();
    fill({ ...valid, username: ' DJ_Wave ' });
    submit();
    await screen.findByText('Главная страница');
    expect(api.calls[0]?.body).toMatchObject({ username: 'dj_wave' });
  });

  it('details сервера показываются у полей (финальное слово за сервером)', async () => {
    mockFetch({
      'POST /api/auth/register': () =>
        fail(400, 'VALIDATION_ERROR', 'Проверьте введённые данные', {
          details: [
            { field: 'displayName', message: 'Сервер: имя недопустимо' },
            { field: 'password', message: 'Сервер: слабый пароль' },
          ],
        }),
    });
    renderRegister();
    fill(valid);
    submit();

    expect(await screen.findByText('Сервер: имя недопустимо')).toBeInTheDocument();
    expect(screen.getByText('Сервер: слабый пароль')).toBeInTheDocument();
    expect(screen.getByLabelText('Пароль')).toHaveAttribute('aria-invalid', 'true');
  });

  it('409 EMAIL_TAKEN и USERNAME_TAKEN: ошибка у соответствующего поля', async () => {
    let code = 'EMAIL_TAKEN';
    mockFetch({ 'POST /api/auth/register': () => fail(409, code, 'x') });
    renderRegister();
    fill(valid);
    submit();
    expect(await screen.findByText(/Этот email уже зарегистрирован/)).toBeInTheDocument();

    code = 'USERNAME_TAKEN';
    fill({ username: 'dj_wave' });
    submit();
    expect(await screen.findByText('Это имя пользователя уже занято')).toBeInTheDocument();
  });

  it('429: сообщение с временем из Retry-After и заблокированная кнопка', async () => {
    mockFetch({
      'POST /api/auth/register': () =>
        fail(429, 'RATE_LIMITED', 'Слишком много попыток', { headers: { 'Retry-After': '42' } }),
    });
    renderRegister();
    fill(valid);
    submit();
    expect(await screen.findByRole('alert')).toHaveTextContent('Повторите через 42 с');
    expect(screen.getByRole('button', { name: 'Повторите через 42 с' })).toBeDisabled();
  });
});
