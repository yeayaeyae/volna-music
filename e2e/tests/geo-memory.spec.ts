// Гео-память: пока настройка выключена, приложение не обращается к геолокации вообще (CLAUDE.md, G-1);
// включение через экран согласия с замоканной геолокацией Playwright.
// API гео-памяти замокан на уровне сети, поэтому тест не зависит от готовности бэкенда.
import type { Page } from '@playwright/test';
import { expect, registerViaApi, test } from '../support/fixtures';

const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);

interface Settings {
  enabled: boolean;
  precision: 'precise' | 'approx';
  consentVersion: string | null;
  consentAt: string | null;
  homeZones: { lat: number; lng: number; radiusM: number }[];
  currentConsentVersion: string;
}

/** Считает любые обращения к navigator.geolocation и Permissions API (в том числе watchPosition). */
async function spyOnGeolocation(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as { __geoCalls: string[] };
    w.__geoCalls = [];
    const geo = navigator.geolocation;
    for (const name of ['getCurrentPosition', 'watchPosition'] as const) {
      const orig = geo[name].bind(geo) as (...a: unknown[]) => unknown;
      (geo as unknown as Record<string, unknown>)[name] = (...a: unknown[]) => {
        w.__geoCalls.push(name);
        return orig(...a);
      };
    }
    const perms = navigator.permissions;
    const origQuery = perms.query.bind(perms);
    perms.query = (d: PermissionDescriptor) => {
      w.__geoCalls.push(`permissions.query:${d.name}`);
      return origQuery(d);
    };
  });
}

const geoCalls = (page: Page) =>
  page.evaluate(() => (window as unknown as { __geoCalls: string[] }).__geoCalls);

async function mockGeoApi(page: Page) {
  const state: Settings = {
    enabled: false,
    precision: 'precise',
    consentVersion: null,
    consentAt: null,
    homeZones: [],
    currentConsentVersion: '2026-11-01',
  };
  const puts: unknown[] = [];
  await page.route('https://tile.openstreetmap.org/**', (r) =>
    r.fulfill({ status: 200, contentType: 'image/png', body: PNG_1X1 }),
  );
  await page.route('**/api/me/geo-memory**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    const json = (data: unknown) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data }) });
    if (path.endsWith('/settings') && req.method() === 'PUT') {
      const body = req.postDataJSON() as Partial<Settings>;
      puts.push(body);
      Object.assign(state, body, { consentAt: body.enabled ? new Date().toISOString() : null });
      return json(state);
    }
    if (path.endsWith('/settings')) return json(state);
    if (path.endsWith('/nearby')) return json(null);
    return json({ places: [] });
  });
  return { state, puts };
}

test.describe('Гео-память', () => {
  test('выключена: ни одного обращения к геолокации и Permissions API на главной, в настройках и на карте', async ({
    page,
  }) => {
    await registerViaApi(page);
    await spyOnGeolocation(page);
    await mockGeoApi(page);

    for (const path of ['/', '/settings', '/memories', '/collection?tab=memories']) {
      await page.goto(path);
      await expect(page.locator('main')).toBeVisible();
    }
    await page.goto('/settings');
    // экран согласия открыт, но кнопка «Включить» не нажата
    await page.getByRole('switch', { name: 'Гео-память' }).click();
    await expect(page.getByRole('dialog', { name: 'Включить гео-память?' })).toBeVisible();
    await page.getByRole('button', { name: 'Не сейчас' }).click();

    expect(await geoCalls(page)).toEqual([]);
    // кнопки «Где я» нет, пока настройка выключена
    await page.goto('/memories');
    await expect(page.getByRole('heading', { name: 'Гео-память' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Где я' })).toHaveCount(0);
    expect(await geoCalls(page)).toEqual([]);
  });

  test('включение: согласие, затем разовый запрос положения; после включения доступна «Где я»', async ({
    page,
    context,
  }) => {
    await context.grantPermissions(['geolocation']);
    await context.setGeolocation({ latitude: 55.7961, longitude: 49.1089, accuracy: 30 });
    await registerViaApi(page);
    await spyOnGeolocation(page);
    const api = await mockGeoApi(page);

    await page.goto('/settings');
    await page.getByRole('switch', { name: 'Гео-память' }).click();
    const dialog = page.getByRole('dialog', { name: 'Включить гео-память?' });
    await expect(dialog).toBeVisible();
    expect(await geoCalls(page)).toEqual([]);

    await dialog.locator('label.segmented__item', { hasText: 'Приблизительно' }).click();
    await dialog.getByRole('button', { name: 'Включить', exact: true }).click();

    await expect(page.getByRole('switch', { name: 'Гео-память' })).toBeChecked();
    expect(api.puts).toEqual([
      { enabled: true, precision: 'approx', consentVersion: '2026-11-01', homeZones: [] },
    ]);
    const calls = await geoCalls(page);
    expect(calls).toContain('getCurrentPosition');
    expect(calls).not.toContain('watchPosition');

    await page.goto('/memories');
    await expect(page.getByRole('button', { name: 'Где я' })).toBeVisible();
  });
});
