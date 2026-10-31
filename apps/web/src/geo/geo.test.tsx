import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { postListen } from '../catalog/listen';
import { fail, makeTrackDto, mockFetch, ok, setAuthed } from '../test/helpers';
import { useToastStore } from '../toast/toastStore';
import { HINT_STORAGE_KEY } from './config';
import { GeoBootstrap } from './GeoBootstrap';
import { GeoPrivacySection } from './GeoPrivacySection';
import { useGeoStore } from './geoStore';
import { runNearbyHint } from './hint';
import { shouldCheckHint } from './logic';
import { getListenGeo } from './record';
import type { GeoSettingsDto } from './types';

const SETTINGS_OFF: GeoSettingsDto = {
  enabled: false,
  precision: 'precise',
  consentVersion: null,
  consentAt: null,
  homeZones: [],
  currentConsentVersion: '2026-11-01',
};
const SETTINGS_ON: GeoSettingsDto = {
  ...SETTINGS_OFF,
  enabled: true,
  consentVersion: '2026-11-01',
};

const getCurrentPosition = vi.fn();
const watchPosition = vi.fn();
const permissionsQuery = vi.fn();

function fixOk() {
  getCurrentPosition.mockImplementation((success: PositionCallback) =>
    success({
      coords: { latitude: 55.79, longitude: 49.1, accuracy: 30 },
      timestamp: Date.now(),
    } as GeolocationPosition),
  );
}

function renderWithClient(ui: React.ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>{ui}</MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  setAuthed('tok');
  localStorage.clear();
  useGeoStore.getState().reset();
  useToastStore.setState({ toasts: [] });
  getCurrentPosition.mockReset();
  watchPosition.mockReset();
  permissionsQuery.mockReset();
  permissionsQuery.mockResolvedValue({ state: 'granted' });
  vi.stubGlobal('navigator', {
    ...navigator,
    geolocation: { getCurrentPosition, watchPosition },
    permissions: { query: permissionsQuery },
  });
});
afterEach(() => vi.unstubAllGlobals());

function noGeoCalls() {
  expect(getCurrentPosition).not.toHaveBeenCalled();
  expect(watchPosition).not.toHaveBeenCalled();
  expect(permissionsQuery).not.toHaveBeenCalled();
}

describe('гео-память выключена: ноль обращений к геолокации (CLAUDE.md, G-1)', () => {
  it('запись прослушивания и подсказка не трогают геолокацию и не шлют geo', async () => {
    const api = mockFetch({
      'POST /api/tracks/5/listen': () => ok({ recorded: true, counted: true }),
    });
    expect(await getListenGeo()).toBeUndefined();
    await postListen(5, 40, 'album');
    expect(await runNearbyHint()).toBe(false);
    expect(api.calls[0]?.body).toEqual({ secondsPlayed: 40, source: 'album' });
    noGeoCalls();
  });

  it('загрузка приложения (настройки с enabled=false), экран настроек и согласие до кнопки: 0 вызовов', async () => {
    const api = mockFetch({
      'GET /api/me/geo-memory/settings': () => ok(SETTINGS_OFF),
    });
    renderWithClient(
      <>
        <GeoBootstrap />
        <GeoPrivacySection />
      </>,
    );
    const toggle = await screen.findByRole('switch', { name: 'Гео-память' });
    await waitFor(() => expect(toggle).toBeEnabled());
    fireEvent.click(toggle); // открыт экран согласия
    expect(await screen.findByRole('dialog', { name: 'Включить гео-память?' })).toBeInTheDocument();
    expect(screen.getByText('≈150 м')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Не сейчас' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(api.calls.every((c) => c.method === 'GET')).toBe(true);
    noGeoCalls();
  });
});

describe('согласие', () => {
  it('«Включить» запрашивает положение один раз и сохраняет настройку с версией и точностью', async () => {
    fixOk();
    const api = mockFetch({
      'GET /api/me/geo-memory/settings': () => ok(SETTINGS_OFF),
      'PUT /api/me/geo-memory/settings': () => ok({ ...SETTINGS_ON, precision: 'approx' }),
    });
    renderWithClient(<GeoPrivacySection />);
    const toggle = await screen.findByRole('switch', { name: 'Гео-память' });
    await waitFor(() => expect(toggle).toBeEnabled());
    fireEvent.click(toggle);
    noGeoCalls();
    fireEvent.click(await screen.findByLabelText('Приблизительно ≈1 км'));
    fireEvent.click(screen.getByRole('button', { name: 'Включить' }));
    await waitFor(() => expect(useGeoStore.getState().enabled).toBe(true));
    expect(getCurrentPosition).toHaveBeenCalledTimes(1);
    expect(watchPosition).not.toHaveBeenCalled();
    const put = api.calls.find((c) => c.method === 'PUT');
    expect(put?.body).toEqual({
      enabled: true,
      precision: 'approx',
      consentVersion: '2026-11-01',
      homeZones: [],
    });
  });

  it('запрет в браузере: настройка не включается, видно объяснение', async () => {
    getCurrentPosition.mockImplementation((_s: PositionCallback, err: PositionErrorCallback) =>
      err({ code: 1, message: 'denied' } as GeolocationPositionError),
    );
    const api = mockFetch({ 'GET /api/me/geo-memory/settings': () => ok(SETTINGS_OFF) });
    renderWithClient(<GeoPrivacySection />);
    const toggle = await screen.findByRole('switch', { name: 'Гео-память' });
    await waitFor(() => expect(toggle).toBeEnabled());
    fireEvent.click(toggle);
    fireEvent.click(await screen.findByRole('button', { name: 'Включить' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/запрещён/);
    expect(api.calls.some((c) => c.method === 'PUT')).toBe(false);
    expect(useGeoStore.getState().enabled).toBe(false);
  });
});

describe('запись при прослушивании только при enabled', () => {
  it('включено и разрешение выдано: geo уходит в listen, одним getCurrentPosition с кэшем 5 мин', async () => {
    fixOk();
    useGeoStore.getState().apply(SETTINGS_ON);
    const api = mockFetch({
      'POST /api/tracks/5/listen': () => ok({ recorded: true, counted: true }),
    });
    await postListen(5, 40, 'collection');
    expect(api.calls[0]?.body).toEqual({
      secondsPlayed: 40,
      source: 'collection',
      geo: { lat: 55.79, lng: 49.1, accuracy: 30 },
    });
    expect(getCurrentPosition).toHaveBeenCalledTimes(1);
    expect(getCurrentPosition.mock.calls[0]?.[2]).toMatchObject({
      maximumAge: 300_000,
      timeout: 3_000,
    });
    expect(watchPosition).not.toHaveBeenCalled();
  });

  it('разрешение не выдано, ошибка положения, домашняя зона: listen уходит без geo, молча', async () => {
    useGeoStore.getState().apply(SETTINGS_ON);
    permissionsQuery.mockResolvedValue({ state: 'prompt' });
    expect(await getListenGeo()).toBeUndefined();
    expect(getCurrentPosition).not.toHaveBeenCalled(); // само разрешение не запрашиваем

    permissionsQuery.mockResolvedValue({ state: 'granted' });
    getCurrentPosition.mockImplementation((_s: PositionCallback, err: PositionErrorCallback) =>
      err({ code: 3 } as GeolocationPositionError),
    );
    expect(await getListenGeo()).toBeUndefined();

    fixOk();
    useGeoStore
      .getState()
      .apply({ ...SETTINGS_ON, homeZones: [{ lat: 55.79, lng: 49.1, radiusM: 300 }] });
    expect(await getListenGeo()).toBeUndefined();
  });
});

describe('таймаут записи', () => {
  it('положение не пришло за 3 с: listen уходит без geo', async () => {
    vi.useFakeTimers();
    try {
      useGeoStore.getState().apply(SETTINGS_ON);
      getCurrentPosition.mockImplementation(() => {});
      const p = getListenGeo();
      await vi.advanceTimersByTimeAsync(3_100);
      expect(await p).toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('подсказка «Ты здесь уже был»', () => {
  it('частота: раз в 6 часов', () => {
    const h = 3_600_000;
    expect(shouldCheckHint(null, 1000, 6)).toBe(true);
    expect(shouldCheckHint(0, 5 * h, 6)).toBe(false);
    expect(shouldCheckHint(0, 6 * h, 6)).toBe(true);
  });

  it('показывает тост с кнопкой один раз; повтор в пределах окна не обращается ни к геолокации, ни к серверу', async () => {
    fixOk();
    useGeoStore.getState().apply(SETTINGS_ON);
    const api = mockFetch({
      'GET /api/me/geo-memory/nearby?lat=55.79&lng=49.1': () =>
        ok({
          place: { geohash: 'ucfv0q8', lat: 55.79, lng: 49.1 },
          memory: {
            month: '2026-05',
            listenCount: 9,
            tracks: [makeTrackDto(1, { title: 'Летать' })],
          },
        }),
    });
    const t0 = Date.now();
    expect(await runNearbyHint(t0)).toBe(true);
    const toast = useToastStore.getState().toasts.at(-1);
    expect(toast?.message).toBe('Ты здесь уже был: в мае тут играло «Летать».');
    expect(toast?.action?.label).toBe('Включить');
    expect(localStorage.getItem(HINT_STORAGE_KEY)).toBe(String(t0));

    expect(await runNearbyHint(t0 + 3_600_000)).toBe(false);
    expect(getCurrentPosition).toHaveBeenCalledTimes(1);
    expect(api.calls).toHaveLength(1);
  });

  it('без выданного разрешения подсказка его не запрашивает; ошибки сервера тихие', async () => {
    useGeoStore.getState().apply(SETTINGS_ON);
    permissionsQuery.mockResolvedValue({ state: 'prompt' });
    expect(await runNearbyHint(1)).toBe(false);
    expect(getCurrentPosition).not.toHaveBeenCalled();

    fixOk();
    permissionsQuery.mockResolvedValue({ state: 'granted' });
    mockFetch({
      'GET /api/me/geo-memory/nearby?lat=55.79&lng=49.1': () => fail(409, 'GEO_DISABLED', 'off'),
    });
    expect(await runNearbyHint(10 * 3_600_000)).toBe(false);
  });
});
