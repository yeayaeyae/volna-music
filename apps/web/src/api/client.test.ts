import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useAuthStore } from '../auth/authStore';
import { refreshSession } from '../auth/refresh';
import { useToastStore } from '../toast/toastStore';
import { authResponse, fail, fakeLocks, mockFetch, ok, setAuthed, setGuest } from '../test/helpers';
import { ApiRequestError, apiFetch, apiRequest } from './client';
import { errorMessage } from './errors';

beforeEach(() => {
  setGuest();
  useToastStore.setState({ toasts: [] });
});

afterEach(() => {
  vi.unstubAllGlobals();
  Reflect.deleteProperty(navigator, 'locks');
});

/** Защищённый эндпоинт: пускает только токен new-token. */
function protectedRoute(call: { headers: Headers }) {
  return call.headers.get('Authorization') === 'Bearer new-token'
    ? ok({ hello: 'world' })
    : fail(401, 'UNAUTHORIZED', 'Нужен вход');
}

describe('apiFetch', () => {
  it('добавляет Bearer и credentials: include', async () => {
    setAuthed('abc');
    const api = mockFetch({ 'GET /api/me/settings': () => ok({ ok: true }) });
    await apiFetch('/me/settings');
    expect(api.calls[0]?.headers.get('Authorization')).toBe('Bearer abc');
    expect(api.fn.mock.calls[0]?.[1]).toMatchObject({ credentials: 'include' });
  });

  it('при 401 один раз делает refresh и повторяет запрос с новым токеном', async () => {
    setAuthed('old-token');
    const api = mockFetch({
      'GET /api/me/settings': protectedRoute,
      'POST /api/auth/refresh': () => ok(authResponse('new-token')),
    });

    const res = await apiFetch('/me/settings');

    expect(res.status).toBe(200);
    expect(api.count('POST /api/auth/refresh')).toBe(1);
    expect(api.count('GET /api/me/settings')).toBe(2);
    expect(api.calls.at(-1)?.headers.get('Authorization')).toBe('Bearer new-token');
    expect(useAuthStore.getState().accessToken).toBe('new-token');
  });

  it('3 параллельных 401 → один refresh, все запросы повторены', async () => {
    setAuthed('old-token');
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const api = mockFetch({
      'GET /api/me/settings': protectedRoute,
      'POST /api/auth/refresh': async () => {
        await gate; // refresh «висит», пока все три запроса не получат 401
        return ok(authResponse('new-token'));
      },
    });

    const all = Promise.all([
      apiRequest('/me/settings'),
      apiRequest('/me/settings'),
      apiRequest('/me/settings'),
    ]);
    await vi.waitFor(() => expect(api.count('POST /api/auth/refresh')).toBe(1));
    await new Promise((r) => setTimeout(r, 20));
    release();
    const results = await all;

    expect(results.map((r) => r.data)).toEqual([
      { hello: 'world' },
      { hello: 'world' },
      { hello: 'world' },
    ]);
    expect(api.count('POST /api/auth/refresh')).toBe(1);
  });

  it('запрос, получивший 401 уже после чужого refresh, не запускает второй', async () => {
    setAuthed('old-token');
    const api = mockFetch({
      'GET /api/me/settings': (call) => {
        // токен успел обновиться (другой запрос/вкладка), пока этот был в пути
        if (call.headers.get('Authorization') === 'Bearer old-token') {
          useAuthStore.getState().setSession(authResponse('new-token'));
          return fail(401, 'UNAUTHORIZED');
        }
        return ok({ fine: true });
      },
    });
    const res = await apiFetch('/me/settings');
    expect(res.status).toBe(200);
    expect(api.count('POST /api/auth/refresh')).toBe(0);
  });

  it('refresh вернул 401 → сессия очищена, исходная ошибка, повторного запроса нет', async () => {
    setAuthed('old-token');
    const api = mockFetch({
      'GET /api/me/settings': () => fail(401, 'UNAUTHORIZED', 'Нужен вход'),
      'POST /api/auth/refresh': () => fail(401, 'REFRESH_INVALID', 'Сессия истекла'),
    });

    await expect(apiRequest('/me/settings')).rejects.toMatchObject({
      status: 401,
      code: 'UNAUTHORIZED',
    });

    expect(api.count('GET /api/me/settings')).toBe(1);
    expect(api.count('POST /api/auth/refresh')).toBe(1);
    expect(useAuthStore.getState()).toMatchObject({
      status: 'guest',
      accessToken: null,
      user: null,
    });
    expect(useToastStore.getState().toasts[0]?.message).toMatch(/Сессия истекла/);
  });

  it('refresh недоступен (сеть) → сессию не сбрасываем', async () => {
    setAuthed('old-token');
    mockFetch({
      'GET /api/me/settings': () => fail(401, 'UNAUTHORIZED'),
      'POST /api/auth/refresh': () => {
        throw new TypeError('Failed to fetch');
      },
    });
    const res = await apiFetch('/me/settings');
    expect(res.status).toBe(401);
    expect(useAuthStore.getState().status).toBe('authed');
  });

  it('эндпоинты /auth/* (auth: false) не пытаются обновить сессию при 401', async () => {
    setAuthed('t');
    const api = mockFetch({
      'POST /api/auth/login': () => fail(401, 'INVALID_CREDENTIALS', 'Неверный email или пароль'),
    });
    await expect(
      apiRequest('/auth/login', { method: 'POST', json: {}, auth: false }),
    ).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS' });
    expect(api.count('POST /api/auth/refresh')).toBe(0);
    expect(api.calls[0]?.headers.get('Authorization')).toBeNull();
  });

  it('гость не дёргает refresh при 401', async () => {
    const api = mockFetch({ 'GET /api/me/settings': () => fail(401, 'UNAUTHORIZED') });
    const res = await apiFetch('/me/settings');
    expect(res.status).toBe(401);
    expect(api.count('POST /api/auth/refresh')).toBe(0);
  });
});

describe('refreshSession и Web Locks', () => {
  it('берёт блокировку volna-refresh', async () => {
    const locks = fakeLocks();
    Object.defineProperty(navigator, 'locks', { value: locks, configurable: true });
    mockFetch({ 'POST /api/auth/refresh': () => ok(authResponse('new-token')) });

    expect(await refreshSession()).toBe('ok');
    expect(locks.request).toHaveBeenCalledTimes(1);
    expect(locks.request.mock.calls[0]?.[0]).toBe('volna-refresh');
  });

  it('если другая вкладка обновила токен, пока ждали блокировку, запрос не отправляется', async () => {
    const locks = fakeLocks();
    Object.defineProperty(navigator, 'locks', { value: locks, configurable: true });
    const api = mockFetch({ 'POST /api/auth/refresh': () => ok(authResponse('lost')) });
    setAuthed('old-token');

    let release!: () => void;
    locks.hold(new Promise<void>((r) => (release = r))); // другая вкладка держит блокировку

    const pending = refreshSession();
    // другая вкладка закончила refresh и разослала новый токен по BroadcastChannel
    useAuthStore.getState().setSession(authResponse('token-from-other-tab'));
    release();

    expect(await pending).toBe('ok');
    expect(api.count('POST /api/auth/refresh')).toBe(0);
    expect(useAuthStore.getState().accessToken).toBe('token-from-other-tab');
  });

  it('без Web Locks работает in-tab single-flight', async () => {
    const api = mockFetch({
      'POST /api/auth/refresh': async () => {
        await new Promise((r) => setTimeout(r, 10));
        return ok(authResponse('new-token'));
      },
    });
    const outcomes = await Promise.all([refreshSession(), refreshSession(), refreshSession()]);
    expect(outcomes).toEqual(['ok', 'ok', 'ok']);
    expect(api.count('POST /api/auth/refresh')).toBe(1);
  });
});

describe('apiRequest и ошибки', () => {
  it('разбирает { data, meta }', async () => {
    mockFetch({ 'GET /api/x': () => ok({ a: 1 }, { total: 5 }) });
    await expect(apiRequest('/x', { auth: false })).resolves.toEqual({
      data: { a: 1 },
      meta: { total: 5 },
      status: 200,
    });
  });

  it('error.code, details и Retry-After попадают в ApiRequestError', async () => {
    mockFetch({
      'POST /api/auth/login': () =>
        fail(429, 'RATE_LIMITED', 'Слишком много попыток', { headers: { 'Retry-After': '17' } }),
      'POST /api/auth/register': () =>
        fail(400, 'VALIDATION_ERROR', 'Проверьте', {
          details: [{ field: 'password', message: 'Нужна цифра' }, { bad: true }],
        }),
    });
    const limited = await apiRequest('/auth/login', {
      method: 'POST',
      json: {},
      auth: false,
    }).catch((e: unknown) => e);
    expect(limited).toBeInstanceOf(ApiRequestError);
    expect((limited as ApiRequestError).retryAfter).toBe(17);
    expect(errorMessage(limited)).toBe('Слишком много попыток. Повторите через 17 с');

    const invalid = (await apiRequest('/auth/register', {
      method: 'POST',
      json: {},
      auth: false,
    }).catch((e: unknown) => e)) as ApiRequestError;
    expect(invalid.details).toEqual([{ field: 'password', message: 'Нужна цифра' }]);
  });

  it('сетевая ошибка → NETWORK; неизвестный code → сообщение сервера', async () => {
    mockFetch({
      'GET /api/a': () => {
        throw new TypeError('Failed to fetch');
      },
      'GET /api/b': () => fail(418, 'TEAPOT', 'Я чайник'),
    });
    const net = await apiRequest('/a', { auth: false }).catch((e: unknown) => e);
    expect(net).toMatchObject({ code: 'NETWORK', status: 0 });
    expect(errorMessage(net)).toMatch(/Нет соединения/);
    const other = await apiRequest('/b', { auth: false }).catch((e: unknown) => e);
    expect(errorMessage(other)).toBe('Я чайник');
  });

  it.each([
    ['INVALID_CREDENTIALS', /Неверный email или пароль/],
    ['ACCOUNT_BLOCKED', /заблокирован/],
    ['YANDEX_NOT_CONFIGURED', /пока недоступен/],
    ['EMAIL_TAKEN', /уже зарегистрирован/],
  ])('текст по коду %s', (code, re) => {
    expect(errorMessage(new ApiRequestError(400, code, 'x'))).toMatch(re);
  });
});

describe('apiFetch: ожидание стартового refresh (W4F-01)', () => {
  it('запрос с auth ждёт окончания restoring и уходит уже с токеном', async () => {
    useAuthStore.setState({ status: 'loading', accessToken: null, user: null });
    const api = mockFetch({
      'GET /api/playlists/7': (call) =>
        call.headers.get('Authorization') === 'Bearer restored'
          ? ok({ id: 7 })
          : fail(404, 'NOT_FOUND', 'Плейлист не найден'),
    });

    const pending = apiRequest<{ id: number }>('/playlists/7');
    await new Promise((r) => setTimeout(r, 10));
    expect(api.calls).toHaveLength(0); // пока сессия восстанавливается, запрос не уходит

    useAuthStore.getState().setSession(authResponse('restored'));
    const result = await pending;

    expect(result.data).toEqual({ id: 7 });
    expect(api.calls).toHaveLength(1);
  });

  it('если refresh не удался (гость), запрос уходит без токена', async () => {
    useAuthStore.setState({ status: 'loading', accessToken: null, user: null });
    const api = mockFetch({ 'GET /api/playlists/7': () => ok({ id: 7 }) });

    const pending = apiFetch('/playlists/7');
    useAuthStore.getState().clear();
    await pending;

    expect(api.calls[0]?.headers.get('Authorization')).toBeNull();
  });

  it('запросы с auth: false (эндпоинты /auth/*) не ждут', async () => {
    useAuthStore.setState({ status: 'loading', accessToken: null, user: null });
    const api = mockFetch({ 'POST /api/auth/login': () => ok({}) });
    await apiFetch('/auth/login', { method: 'POST', auth: false });
    expect(api.calls).toHaveLength(1);
  });
});
