import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AccountMenu, initials } from '../components/AccountMenu';
import { usePlayerStore } from '../player/playerStore';
import { queryClient } from '../queryClient';
import {
  FakeBroadcastChannel,
  authResponse,
  fail,
  mockFetch,
  ok,
  setAuthed,
  setGuest,
  testUser,
} from '../test/helpers';
import { useToastStore } from '../toast/toastStore';
import { useAuthStore } from './authStore';
import { resetAuthChannel } from './channel';
import { RequireAuth } from './RequireAuth';
import { refreshSession } from './refresh';
import { fromLocationState, safeReturnPath, saveReturnTo, takeReturnTo } from './returnTo';
import type { PlayerTrack } from '../player/types';
import { initAuth, logout, resetAuthInit } from './session';
import { SESSION_HINT_KEY, forgetSession, markSession, readSessionHint } from './sessionHint';

const tick = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  // jsdom не реализует pause(), а выход ставит плеер на паузу
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined);
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => undefined);
  FakeBroadcastChannel.instances = [];
  vi.stubGlobal('BroadcastChannel', FakeBroadcastChannel);
  resetAuthChannel();
  resetAuthInit();
  markSession(); // по умолчанию в браузере уже был вход, поэтому старт делает refresh
  useAuthStore.setState({ status: 'loading', accessToken: null, user: null });
  useToastStore.setState({ toasts: [] });
  queryClient.clear();
});

afterEach(() => {
  localStorage.removeItem(SESSION_HINT_KEY);
  vi.restoreAllMocks();
  resetAuthChannel();
  vi.unstubAllGlobals();
});

describe('initAuth: тихий refresh при старте', () => {
  it('успех → пользователь вошёл', async () => {
    const api = mockFetch({ 'POST /api/auth/refresh': () => ok(authResponse('tok')) });
    initAuth();
    await waitFor(() => expect(useAuthStore.getState().status).toBe('authed'));
    expect(useAuthStore.getState()).toMatchObject({ accessToken: 'tok', user: testUser });
    expect(api.fn.mock.calls[0]?.[1]).toMatchObject({ method: 'POST', credentials: 'include' });
    expect(useToastStore.getState().toasts).toHaveLength(0);
  });

  it("признак '0' → гость сразу, POST /auth/refresh не вызывается", async () => {
    forgetSession();
    expect(localStorage.getItem(SESSION_HINT_KEY)).toBe('0');
    const api = mockFetch({});
    initAuth();
    await waitFor(() => expect(useAuthStore.getState().status).toBe('guest'));
    expect(api.fn).not.toHaveBeenCalled();
  });

  it('ключа нет (раньше не проверяли): один refresh; успех ставит признак 1', async () => {
    localStorage.removeItem(SESSION_HINT_KEY);
    const api = mockFetch({ 'POST /api/auth/refresh': () => ok(authResponse('tok')) });
    initAuth();
    await waitFor(() => expect(useAuthStore.getState().status).toBe('authed'));
    expect(api.count('POST /api/auth/refresh')).toBe(1);
    expect(readSessionHint()).toBe('yes');
  });

  it("ключа нет и 401: пишем '0', следующий старт refresh не делает", async () => {
    localStorage.removeItem(SESSION_HINT_KEY);
    mockFetch({ 'POST /api/auth/refresh': () => fail(401, 'REFRESH_INVALID', 'Нет сессии') });
    initAuth();
    await waitFor(() => expect(useAuthStore.getState().status).toBe('guest'));
    expect(localStorage.getItem(SESSION_HINT_KEY)).toBe('0');
    resetAuthInit();
    useAuthStore.setState({ status: 'loading', accessToken: null, user: null });
    const api = mockFetch({});
    initAuth();
    await waitFor(() => expect(useAuthStore.getState().status).toBe('guest'));
    expect(api.fn).not.toHaveBeenCalled();
  });

  it('вход ставит признак 1, отказ refresh снимает (0)', async () => {
    forgetSession();
    useAuthStore.getState().setSession(authResponse('tok'));
    expect(readSessionHint()).toBe('yes');
    mockFetch({ 'POST /api/auth/refresh': () => fail(401, 'REFRESH_INVALID', 'Нет сессии') });
    await refreshSession();
    expect(readSessionHint()).toBe('no');
  });

  it('401 → гость, без ошибок в интерфейсе', async () => {
    mockFetch({ 'POST /api/auth/refresh': () => fail(401, 'REFRESH_INVALID', 'Нет сессии') });
    initAuth();
    await waitFor(() => expect(useAuthStore.getState().status).toBe('guest'));
    expect(useToastStore.getState().toasts).toHaveLength(0);
  });

  it('сервер недоступен → интерфейс гостя, без исключений', async () => {
    mockFetch({
      'POST /api/auth/refresh': () => {
        throw new TypeError('Failed to fetch');
      },
    });
    initAuth();
    await waitFor(() => expect(useAuthStore.getState().status).toBe('guest'));
    expect(useToastStore.getState().toasts).toHaveLength(0);
  });

  it('ответ без accessToken не считается входом', async () => {
    mockFetch({ 'POST /api/auth/refresh': () => ok({ status: 'degraded' }) });
    initAuth();
    await waitFor(() => expect(useAuthStore.getState().status).toBe('guest'));
  });
});

describe('вкладки: BroadcastChannel volna-auth', () => {
  it('refresh в этой вкладке рассылает новый токен', async () => {
    mockFetch({ 'POST /api/auth/refresh': () => ok(authResponse('fresh')) });
    const other = new FakeBroadcastChannel('volna-auth');
    const received = vi.fn();
    other.addEventListener('message', received);

    await refreshSession();
    await tick();

    expect(received).toHaveBeenCalledTimes(1);
    expect(received.mock.calls[0]?.[0].data).toMatchObject({
      type: 'session',
      auth: { accessToken: 'fresh' },
    });
  });

  it('вход в другой вкладке подхватывается, выход — сбрасывает сессию', async () => {
    mockFetch({ 'POST /api/auth/refresh': () => fail(401, 'REFRESH_INVALID') });
    initAuth();
    await waitFor(() => expect(useAuthStore.getState().status).toBe('guest'));

    const other = new FakeBroadcastChannel('volna-auth');
    other.postMessage({ type: 'session', auth: authResponse('from-other-tab') });
    await waitFor(() => expect(useAuthStore.getState().accessToken).toBe('from-other-tab'));
    expect(useAuthStore.getState().status).toBe('authed');

    queryClient.setQueryData(['private'], 1);
    other.postMessage({ type: 'logout' });
    await waitFor(() => expect(useAuthStore.getState().status).toBe('guest'));
    expect(queryClient.getQueryData(['private'])).toBeUndefined();
  });

  describe('выход в другой вкладке и плеер', () => {
    const track = (id: string, source: 'local' | 'remote'): PlayerTrack => ({
      id,
      title: id,
      artist: 'A',
      source,
      getSrc: async () => 'blob:x',
    });

    async function signedInTab() {
      mockFetch({ 'POST /api/auth/refresh': () => ok(authResponse('tok')) });
      initAuth();
      await waitFor(() => expect(useAuthStore.getState().status).toBe('authed'));
      return new FakeBroadcastChannel('volna-auth');
    }

    afterEach(() => {
      usePlayerStore.setState({ queue: [], unshuffled: null, index: -1, isPlaying: false });
    });

    it('играет трек каталога: пауза и очередь каталога очищается', async () => {
      const other = await signedInTab();
      usePlayerStore.setState({
        queue: [track('remote:1', 'remote'), track('remote:2', 'remote')],
        index: 0,
        isPlaying: true,
      });

      other.postMessage({ type: 'logout' });
      await waitFor(() => expect(useAuthStore.getState().status).toBe('guest'));

      const player = usePlayerStore.getState();
      expect(player.isPlaying).toBe(false);
      expect(player.queue).toEqual([]);
    });

    it('локальные файлы остаются в очереди, играющий локальный трек не прерывается', async () => {
      const other = await signedInTab();
      usePlayerStore.setState({
        queue: [track('local:a', 'local'), track('remote:1', 'remote')],
        index: 0,
        isPlaying: true,
      });

      other.postMessage({ type: 'logout' });
      await waitFor(() => expect(useAuthStore.getState().status).toBe('guest'));

      const player = usePlayerStore.getState();
      expect(player.queue.map((t) => t.id)).toEqual(['local:a']);
      expect(player.isPlaying).toBe(true);
    });

    it('играл каталог, дальше в очереди локальный: пауза, играть дальше автоматически не начинает', async () => {
      const other = await signedInTab();
      usePlayerStore.setState({
        queue: [track('remote:1', 'remote'), track('local:a', 'local')],
        index: 0,
        isPlaying: true,
      });

      other.postMessage({ type: 'logout' });
      await waitFor(() => expect(useAuthStore.getState().status).toBe('guest'));
      await tick();

      const player = usePlayerStore.getState();
      expect(player.queue.map((t) => t.id)).toEqual(['local:a']);
      expect(player.isPlaying).toBe(false);
    });
  });

  it('мусор в канале игнорируется', async () => {
    mockFetch({ 'POST /api/auth/refresh': () => fail(401, 'REFRESH_INVALID') });
    initAuth();
    await waitFor(() => expect(useAuthStore.getState().status).toBe('guest'));
    const other = new FakeBroadcastChannel('volna-auth');
    other.postMessage({ type: 'session', auth: { accessToken: 5 } });
    other.postMessage('hello');
    await tick();
    expect(useAuthStore.getState().status).toBe('guest');
  });
});

describe('logout', () => {
  it('POST /auth/logout, очистка стора и кэша, пауза плеера, сообщение другим вкладкам', async () => {
    setAuthed('tok');
    queryClient.setQueryData(['private'], 1);
    const pause = vi.fn();
    const originalPause = usePlayerStore.getState().pause;
    usePlayerStore.setState({ pause });
    const api = mockFetch({ 'POST /api/auth/logout': () => ok(null) });
    const other = new FakeBroadcastChannel('volna-auth');
    const received = vi.fn();
    other.addEventListener('message', received);

    const done = await logout();
    await tick();
    usePlayerStore.setState({ pause: originalPause });

    expect(done).toBe(true);
    expect(api.count('POST /api/auth/logout')).toBe(1);
    expect(useAuthStore.getState()).toMatchObject({
      status: 'guest',
      accessToken: null,
      user: null,
    });
    expect(queryClient.getQueryData(['private'])).toBeUndefined();
    expect(pause).toHaveBeenCalled();
    expect(received.mock.calls[0]?.[0].data).toEqual({ type: 'logout' });
  });

  it('сервер недоступен: сессия сохраняется, пользователь видит ошибку', async () => {
    setAuthed('tok');
    mockFetch({
      'POST /api/auth/logout': () => {
        throw new TypeError('Failed to fetch');
      },
    });
    expect(await logout()).toBe(false);
    expect(useAuthStore.getState().status).toBe('authed');
    expect(useToastStore.getState().toasts[0]?.message).toMatch(/Не удалось выйти/);
  });
});

function renderMenu(entry = '/') {
  return render(
    <MemoryRouter initialEntries={[entry]}>
      <AccountMenu />
      <Routes>
        <Route path="/login" element={<p>Форма входа</p>} />
        <Route path="/settings" element={<p>Страница оформления</p>} />
        <Route path="*" element={<p>Другая</p>} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('AccountMenu', () => {
  it('гость видит «Войти»', () => {
    setGuest();
    renderMenu('/collection');
    fireEvent.click(screen.getByRole('link', { name: 'Войти' }));
    expect(screen.getByText('Форма входа')).toBeInTheDocument();
  });

  it('пока идёт стартовый refresh, ни «Войти», ни меню не показываются', () => {
    renderMenu();
    expect(screen.queryByRole('link', { name: 'Войти' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('пользователь: инициалы, меню с именем, @username, «Оформление», «Выйти»', () => {
    setAuthed();
    renderMenu();
    const trigger = screen.getByRole('button', { name: 'Аккаунт: Аня Иванова' });
    // инициалы рисуются CSS-ом из data-initials, чтобы не расходиться с aria-label (WCAG 2.5.3)
    expect(trigger.querySelector('.avatar')).toHaveAttribute('data-initials', 'АИ');
    expect(trigger).toHaveAttribute('aria-expanded', 'false');

    fireEvent.click(trigger);
    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('Аня Иванова', { selector: 'strong' })).toBeInTheDocument();
    expect(screen.getByText('@anna')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Оформление' })).toHaveAttribute('href', '/settings');
    expect(screen.getByRole('button', { name: 'Выйти' })).toBeInTheDocument();

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('button', { name: 'Выйти' })).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });

  it('«Выйти»: запрос, очистка и переход на /login', async () => {
    setAuthed();
    const api = mockFetch({ 'POST /api/auth/logout': () => ok(null) });
    renderMenu('/settings');
    fireEvent.click(screen.getByRole('button', { name: /Аккаунт/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Выйти' }));

    expect(await screen.findByText('Форма входа')).toBeInTheDocument();
    expect(api.count('POST /api/auth/logout')).toBe(1);
    expect(useAuthStore.getState().status).toBe('guest');
  });

  it('initials: два слова, одно слово, пусто', () => {
    expect(initials('аня иванова петровна')).toBe('АИ');
    expect(initials('Dj')).toBe('D');
    expect(initials('   ')).toBe('?');
  });
});

describe('RequireAuth', () => {
  function renderProtected() {
    return render(
      <MemoryRouter initialEntries={['/collection']}>
        <RequireAuth title="Коллекция">
          <p>Секретная страница</p>
        </RequireAuth>
      </MemoryRouter>,
    );
  }

  it('гость видит приглашение войти', () => {
    setGuest();
    renderProtected();
    expect(screen.queryByText('Секретная страница')).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Войти' })).toHaveAttribute('href', '/login');
    expect(screen.getByRole('link', { name: 'Зарегистрироваться' })).toBeInTheDocument();
  });

  it('вошедший видит страницу, загрузка — нейтральный статус', () => {
    setAuthed();
    const { unmount } = renderProtected();
    expect(screen.getByText('Секретная страница')).toBeInTheDocument();
    unmount();

    useAuthStore.setState({ status: 'loading', accessToken: null, user: null });
    renderProtected();
    expect(screen.getByRole('status')).toHaveTextContent('Проверяем вход');
    expect(screen.queryByText('Секретная страница')).not.toBeInTheDocument();
  });
});

describe('returnTo', () => {
  it('пропускает только внутренние пути', () => {
    expect(safeReturnPath('/collection?tab=1')).toBe('/collection?tab=1');
    expect(safeReturnPath('https://evil.example')).toBe('/');
    expect(safeReturnPath('//evil.example')).toBe('/');
    expect(safeReturnPath('/\\evil.example')).toBe('/');
    expect(safeReturnPath('/login')).toBe('/');
    expect(safeReturnPath('/auth/yandex/callback?code=1')).toBe('/');
    expect(safeReturnPath(undefined)).toBe('/');
  });

  it('sessionStorage: сохранить и забрать один раз', () => {
    saveReturnTo('/local');
    expect(takeReturnTo()).toBe('/local');
    expect(takeReturnTo()).toBe('/');
  });

  it('из state навигации', () => {
    expect(fromLocationState({ from: '/settings' })).toBe('/settings');
    expect(fromLocationState(null)).toBe('/');
    expect(fromLocationState({ from: 'http://x' })).toBe('/');
  });
});
