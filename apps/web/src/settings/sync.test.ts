import { defaultUiSettings, type UiSettings } from '@volna/shared';
import { act } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useAuthStore } from '../auth/authStore';
import { fail, mockFetch, ok, setAuthed, setGuest, testUser } from '../test/helpers';
import { SETTINGS_STORAGE_KEY, useSettingsStore } from './settingsStore';
import { SETTINGS_SAVE_DEBOUNCE_MS, initSettingsSync, useSyncStore } from './sync';

const serverSettings: UiSettings = {
  version: 1,
  theme: 'light',
  accent: '#10b981',
  background: { type: 'gradient', gradientId: 'ocean' },
  fontSize: 'l',
  density: 'compact',
};

let dispose: () => void;

function resetSettings(settings: UiSettings = defaultUiSettings) {
  useSettingsStore.setState({ settings: { ...settings, background: { ...settings.background } } });
}

/** Дать завершиться цепочке промисов (fetch-моки → apiRequest → sync). */
const flush = () => act(() => vi.advanceTimersByTimeAsync(0));

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  setGuest();
  resetSettings();
  dispose = initSettingsSync();
});

afterEach(() => {
  dispose();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('sync после входа', () => {
  it('isDefault=false: применяются серверные настройки, PUT не отправляется', async () => {
    const api = mockFetch({
      'GET /api/me/settings': () => ok({ settings: serverSettings }, { isDefault: false }),
    });
    resetSettings({ ...defaultUiSettings, accent: '#ff0000' }); // локальное отличается
    localStorage.setItem(
      SETTINGS_STORAGE_KEY,
      JSON.stringify(useSettingsStore.getState().settings),
    );

    act(() => setAuthed('tok'));
    await flush();

    expect(useSettingsStore.getState().settings).toEqual(serverSettings);
    await act(() => vi.advanceTimersByTimeAsync(SETTINGS_SAVE_DEBOUNCE_MS * 3));
    expect(api.count('PUT /api/me/settings')).toBe(0);
    expect(api.calls[0]?.headers.get('Authorization')).toBe('Bearer tok');
  });

  it('isDefault=true и есть локальные настройки: отправляются PUT-ом как есть', async () => {
    const local: UiSettings = { ...defaultUiSettings, theme: 'light', accent: '#ef4444' };
    localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(local));
    resetSettings(local);
    const api = mockFetch({
      'GET /api/me/settings': () => ok({ settings: defaultUiSettings }, { isDefault: true }),
      'PUT /api/me/settings': (c) => ok({ settings: c.body }, { isDefault: false }),
    });

    act(() => setAuthed());
    await flush();

    expect(api.count('PUT /api/me/settings')).toBe(1);
    expect(api.calls.find((c) => c.method === 'PUT')?.body).toEqual(local);
    // локальные настройки остались
    expect(useSettingsStore.getState().settings).toEqual(local);
  });

  it('isDefault=true и локальных настроек нет: ничего не отправляется', async () => {
    const api = mockFetch({
      'GET /api/me/settings': () => ok({ settings: defaultUiSettings }, { isDefault: true }),
    });
    act(() => setAuthed());
    await flush();
    await act(() => vi.advanceTimersByTimeAsync(SETTINGS_SAVE_DEBOUNCE_MS * 3));

    expect(api.count('PUT /api/me/settings')).toBe(0);
    expect(useSettingsStore.getState().settings).toEqual(defaultUiSettings);
  });

  it('обновление токена (тот же пользователь) не запускает повторную синхронизацию', async () => {
    const api = mockFetch({
      'GET /api/me/settings': () => ok({ settings: serverSettings }, { isDefault: false }),
    });
    act(() => setAuthed('t1'));
    await flush();
    act(() => useAuthStore.getState().setSession({ accessToken: 't2', user: testUser }));
    await flush();
    expect(api.count('GET /api/me/settings')).toBe(1);
  });
});

describe('сохранение изменений у вошедшего', () => {
  async function loginWithServerSettings() {
    const api = mockFetch({
      'GET /api/me/settings': () => ok({ settings: defaultUiSettings }, { isDefault: false }),
      'PUT /api/me/settings': (c) => ok({ settings: c.body }, { isDefault: false }),
    });
    act(() => setAuthed());
    await flush();
    return api;
  }

  it('debounce 800 мс: серия изменений превращается в один PUT с последним состоянием', async () => {
    const api = await loginWithServerSettings();

    act(() => useSettingsStore.getState().setSimple('theme', 'light'));
    await act(() => vi.advanceTimersByTimeAsync(500));
    act(() => useSettingsStore.getState().setAccent('#3b82f6'));
    await act(() => vi.advanceTimersByTimeAsync(500));
    act(() => useSettingsStore.getState().setSimple('fontSize', 'l'));

    // с последнего изменения прошло < 800 мс — запроса ещё нет
    await act(() => vi.advanceTimersByTimeAsync(SETTINGS_SAVE_DEBOUNCE_MS - 100));
    expect(api.count('PUT /api/me/settings')).toBe(0);

    await act(() => vi.advanceTimersByTimeAsync(100));
    expect(api.count('PUT /api/me/settings')).toBe(1);
    expect(api.calls.find((c) => c.method === 'PUT')?.body).toEqual({
      ...defaultUiSettings,
      theme: 'light',
      accent: '#3b82f6',
      fontSize: 'l',
    });
    expect(useSyncStore.getState().status).toBe('idle');
  });

  it('в PUT уходят только type/blur/dim фона, без картинки', async () => {
    const api = await loginWithServerSettings();
    act(() => useSettingsStore.getState().setBackgroundType('image'));
    await act(() => vi.advanceTimersByTimeAsync(SETTINGS_SAVE_DEBOUNCE_MS));
    const body = api.calls.find((c) => c.method === 'PUT')?.body as UiSettings;
    expect(body.background).toEqual({ type: 'image', blur: 8, dim: 30 });
  });

  it('ошибка сети: индикатор, настройки локально; повтор при следующем изменении', async () => {
    let online = false;
    const api = mockFetch({
      'GET /api/me/settings': () => ok({ settings: defaultUiSettings }, { isDefault: false }),
      'PUT /api/me/settings': (c) => {
        if (!online) throw new TypeError('Failed to fetch');
        return ok({ settings: c.body }, { isDefault: false });
      },
    });
    act(() => setAuthed());
    await flush();

    act(() => useSettingsStore.getState().setSimple('theme', 'light'));
    await act(() => vi.advanceTimersByTimeAsync(SETTINGS_SAVE_DEBOUNCE_MS));
    expect(api.count('PUT /api/me/settings')).toBe(1);
    expect(useSyncStore.getState().status).toBe('error');
    expect(useSettingsStore.getState().settings.theme).toBe('light'); // осталось локально

    online = true;
    act(() => useSettingsStore.getState().setSimple('density', 'compact'));
    await act(() => vi.advanceTimersByTimeAsync(SETTINGS_SAVE_DEBOUNCE_MS));
    expect(api.count('PUT /api/me/settings')).toBe(2);
    // в повторе — всё накопленное, в том числе неотправленное ранее
    expect(api.calls.at(-1)?.body).toMatchObject({ theme: 'light', density: 'compact' });
    expect(useSyncStore.getState().status).toBe('idle');
  });

  it('5xx при сохранении — тоже тихая ошибка без исключений', async () => {
    mockFetch({
      'GET /api/me/settings': () => ok({ settings: defaultUiSettings }, { isDefault: false }),
      'PUT /api/me/settings': () => fail(500, 'INTERNAL', 'Сбой'),
    });
    act(() => setAuthed());
    await flush();
    act(() => useSettingsStore.getState().setSimple('theme', 'light'));
    await act(() => vi.advanceTimersByTimeAsync(SETTINGS_SAVE_DEBOUNCE_MS));
    expect(useSyncStore.getState().status).toBe('error');
  });

  it('гость: изменения не отправляются', async () => {
    const api = mockFetch({});
    act(() => useSettingsStore.getState().setSimple('theme', 'light'));
    await act(() => vi.advanceTimersByTimeAsync(SETTINGS_SAVE_DEBOUNCE_MS * 2));
    expect(api.calls).toHaveLength(0);
  });

  it('выход не сбрасывает оформление и останавливает отправку', async () => {
    const api = await loginWithServerSettings();
    act(() => useSettingsStore.getState().setSimple('theme', 'light'));
    act(() => setGuest());
    await act(() => vi.advanceTimersByTimeAsync(SETTINGS_SAVE_DEBOUNCE_MS * 2));
    expect(api.count('PUT /api/me/settings')).toBe(0);
    expect(useSettingsStore.getState().settings.theme).toBe('light');
  });
});
