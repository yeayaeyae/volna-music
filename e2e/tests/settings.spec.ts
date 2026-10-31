// US-32/US-33/US-34: оформление - тема, акцент, шрифт, плотность, фон; сохранение; синхронизация с профилем.
import type { APIRequestContext, Page } from '@playwright/test';
import {
  type Account,
  accountButton,
  restoreSessionHint,
  expect,
  loginViaUi,
  logoutViaUi,
  newAccount,
  registerViaApi,
  test,
} from '../support/fixtures';
import { shot } from '../support/shots';

const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);

const DEFAULT_ACCENT = '#6d4aff';

const cssVar = (page: Page, name: string) =>
  page.evaluate((n) => document.documentElement.style.getPropertyValue(n).trim(), name);
const theme = (page: Page) => page.evaluate(() => document.documentElement.dataset.theme);
const stored = (page: Page) =>
  page.evaluate(() => JSON.parse(localStorage.getItem('volna:ui-settings') ?? 'null'));

async function chooseTheme(page: Page, label: 'Тёмная' | 'Светлая' | 'Системная') {
  await page.locator('label.segmented__item', { hasText: label }).click();
}
async function chooseFont(page: Page, size: 'S' | 'M' | 'L') {
  await page
    .getByRole('group', { name: 'Размер шрифта' })
    .locator('label', { hasText: new RegExp(`^${size}$`) })
    .click();
}
async function chooseDensity(page: Page, label: 'Обычная' | 'Компактная') {
  await page.getByRole('group', { name: 'Плотность' }).locator('label', { hasText: label }).click();
}

async function serverSettings(request: APIRequestContext, account: Account) {
  const login = await request.post('/api/auth/login', {
    data: { email: account.email, password: account.password },
  });
  const token = ((await login.json()) as { data: { accessToken: string } }).data.accessToken;
  const res = await request.get('/api/me/settings', {
    headers: { Authorization: `Bearer ${token}` },
  });
  return (await res.json()) as {
    data: { settings: Record<string, unknown> & { background: Record<string, unknown> } };
    meta: { isDefault: boolean };
  };
}

async function putServerSettings(
  request: APIRequestContext,
  account: Account,
  settings: Record<string, unknown>,
) {
  const login = await request.post('/api/auth/login', {
    data: { email: account.email, password: account.password },
  });
  const token = ((await login.json()) as { data: { accessToken: string } }).data.accessToken;
  const res = await request.put('/api/me/settings', {
    data: settings,
    headers: { Authorization: `Bearer ${token}` },
  });
  expect(res.status()).toBe(200);
}

const waitForSettingsPut = (page: Page) =>
  page.waitForResponse(
    (r) => r.url().includes('/api/me/settings') && r.request().method() === 'PUT' && r.ok(),
  );

test.describe('US-32 оформление у гостя', () => {
  test('значения по умолчанию: тёмная тема, фиолетовый акцент', async ({ page }) => {
    await page.goto('/settings');
    await expect(page.getByRole('heading', { name: 'Оформление' })).toBeVisible();
    expect(await theme(page)).toBe('dark');
    expect(await cssVar(page, '--accent')).toBe(DEFAULT_ACCENT);
    await expect(
      page.locator('label.segmented__item', { hasText: 'Тёмная' }).locator('input'),
    ).toBeChecked();
    await shot(page, 'desktop-settings-default');
  });

  test('тема: светлая применяется сразу, без перезагрузки, и переживает reload', async ({
    page,
  }) => {
    await page.goto('/settings');
    await chooseTheme(page, 'Светлая');
    await expect.poll(() => theme(page)).toBe('light');
    const bg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    expect(bg).not.toBe('rgb(15, 15, 20)');
    await shot(page, 'desktop-settings-light');

    await page.reload();
    expect(await theme(page)).toBe('light');
    await expect(
      page.locator('label.segmented__item', { hasText: 'Светлая' }).locator('input'),
    ).toBeChecked();

    await chooseTheme(page, 'Тёмная');
    await expect.poll(() => theme(page)).toBe('dark');
  });

  test('системная тема следует prefers-color-scheme', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'light' });
    await page.goto('/settings');
    await chooseTheme(page, 'Системная');
    await expect.poll(() => theme(page)).toBe('light');
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.reload();
    expect(await theme(page)).toBe('dark');
  });

  test('тема применяется до отрисовки React: inline-скрипт ставит data-theme и акцент из кэша', async ({
    page,
  }) => {
    await page.goto('/settings');
    await chooseTheme(page, 'Светлая');
    await page.getByRole('button', { name: 'Зелёный' }).click();
    await expect.poll(() => cssVar(page, '--accent')).toBe('#10b981');

    // блокируем бандл приложения: остаётся только inline-скрипт из index.html
    await page.route('**/src/main.tsx*', (route) => route.abort());
    await page.goto('/settings');
    expect(await theme(page)).toBe('light');
    expect(await cssVar(page, '--accent')).toBe('#10b981');
  });

  test('акцент: пресет и произвольный цвет меняют цвет кнопок сразу и сохраняются', async ({
    page,
  }) => {
    await page.goto('/settings');
    const primary = page.locator('.preview .btn--primary');
    const before = await primary.evaluate((el) => getComputedStyle(el).backgroundColor);

    await page.getByRole('button', { name: 'Зелёный' }).click();
    await expect(page.getByRole('button', { name: 'Зелёный' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect.poll(() => cssVar(page, '--accent')).toBe('#10b981');
    const after = await primary.evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(after).not.toBe(before);
    expect(after).toBe('rgb(16, 185, 129)');

    await page.getByLabel('Свой цвет').fill('#ff00aa');
    await expect.poll(() => cssVar(page, '--accent')).toBe('#ff00aa');
    expect(await primary.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe(
      'rgb(255, 0, 170)',
    );
    await shot(page, 'desktop-settings-custom-accent');

    await page.reload();
    expect(await cssVar(page, '--accent')).toBe('#ff00aa');
    expect((await stored(page)).accent).toBe('#ff00aa');
  });

  test('текст на акценте остаётся читаемым для крайних цветов (белый, чёрный, жёлтый)', async ({
    page,
  }) => {
    await page.goto('/settings');
    const primary = page.locator('.preview .btn--primary');
    const luminance = (rgb: string) => {
      const [r, g, b] = (rgb.match(/\d+/g) ?? ['0', '0', '0']).map(Number) as [
        number,
        number,
        number,
      ];
      const lin = (c: number) => {
        const s = c / 255;
        return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
      };
      return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
    };
    for (const color of ['#ffffff', '#000000', '#ffff00', '#6d4aff']) {
      await page.getByLabel('Свой цвет').fill(color);
      await expect.poll(() => cssVar(page, '--accent')).toBe(color);
      const { bg, fg } = await primary.evaluate((el) => {
        const s = getComputedStyle(el);
        return { bg: s.backgroundColor, fg: s.color };
      });
      const [l1, l2] = [luminance(bg), luminance(fg)].sort((a, b) => b - a) as [number, number];
      const ratio = (l1 + 0.05) / (l2 + 0.05);
      expect(ratio, `${color}: контраст ${ratio.toFixed(2)}`).toBeGreaterThanOrEqual(4.5);
    }
  });

  test('размер шрифта S/M/L меняет базовый размер текста', async ({ page }) => {
    await page.goto('/settings');
    const size = () => page.evaluate(() => parseFloat(getComputedStyle(document.body).fontSize));
    await chooseFont(page, 'M');
    const m = await size();
    await chooseFont(page, 'S');
    await expect.poll(size).toBeLessThan(m);
    await chooseFont(page, 'L');
    await expect.poll(size).toBeGreaterThan(m);
    await page.reload();
    expect(await cssVar(page, '--font-scale')).toBe('1.125');
    expect(await size()).toBeGreaterThan(m);
    // нет горизонтального скролла на самом крупном шрифте
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
  });

  test('плотность «Компактная» уменьшает отступы и сохраняется', async ({ page }) => {
    await page.goto('/settings');
    const pad = () =>
      page
        .locator('.preview .btn--primary')
        .evaluate(
          (el) =>
            parseFloat(getComputedStyle(el).paddingTop) +
            parseFloat(getComputedStyle(el).paddingBottom),
        );
    const height = () =>
      page.locator('.preview .btn--primary').evaluate((el) => el.getBoundingClientRect().height);
    await chooseDensity(page, 'Обычная');
    const normalPad = await pad();
    const normalHeight = await height();
    await chooseDensity(page, 'Компактная');
    await expect.poll(() => cssVar(page, '--density')).toBe('0.75');
    expect(await pad()).toBeLessThanOrEqual(normalPad);
    expect(await height()).toBeLessThanOrEqual(normalHeight);
    await page.reload();
    expect(await cssVar(page, '--density')).toBe('0.75');
    await expect(
      page.getByRole('group', { name: 'Плотность' }).locator('input').nth(1),
    ).toBeChecked();
  });

  test('фон: градиент применяется и сохраняется; сплошной возвращает фон по умолчанию', async ({
    page,
  }) => {
    await page.goto('/settings');
    await page.locator('label.segmented__item', { hasText: 'Градиент' }).click();
    await page.getByRole('button', { name: 'Закат' }).click();
    await expect(page.getByRole('button', { name: 'Закат' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect.poll(() => cssVar(page, '--bg-gradient-dark')).toContain('linear-gradient');
    await shot(page, 'desktop-settings-gradient');

    await page.reload();
    expect(await cssVar(page, '--bg-gradient-dark')).toContain('linear-gradient');
    expect((await stored(page)).background).toMatchObject({
      type: 'gradient',
      gradientId: 'sunset',
    });

    await page.locator('label.segmented__item', { hasText: 'Сплошной' }).click();
    await expect.poll(() => cssVar(page, '--bg-gradient-dark')).toBe('none');
  });

  test('фон-картинка: файл остаётся на устройстве, на сервер уходят только type/blur/dim; после reload картинка на месте', async ({
    page,
    request,
  }) => {
    const account = await registerViaApi(page, newAccount('Фон Картинкин'));
    await page.goto('/settings');
    await expect(accountButton(page, 'Фон Картинкин')).toBeVisible();

    const bodies: string[] = [];
    page.on('request', (r) => {
      if (r.url().includes('/api/me/settings') && r.method() === 'PUT')
        bodies.push(r.postData() ?? '');
    });

    await page.locator('label.segmented__item', { hasText: 'Картинка' }).click();
    await expect(page.getByText('Выберите изображение для фона на этом устройстве')).toBeVisible();
    await page
      .locator('input[type="file"][accept^="image"]')
      .setInputFiles({ name: 'bg.png', mimeType: 'image/png', buffer: PNG_1X1 });
    await expect.poll(() => cssVar(page, '--bg-image')).toContain('url(');
    await page.locator('label.slider-field', { hasText: 'Размытие' }).locator('input').fill('12');
    await page.locator('label.slider-field', { hasText: 'Затемнение' }).locator('input').fill('40');
    await expect.poll(() => cssVar(page, '--bg-blur')).toBe('12px');
    await expect.poll(() => cssVar(page, '--bg-dim')).toBe('0.4');

    await expect
      .poll(() => (bodies.length ? JSON.parse(bodies.at(-1)!).background : null), {
        timeout: 10_000,
      })
      .toEqual({ type: 'image', blur: 12, dim: 40 });
    expect(bodies.join('')).not.toMatch(/data:image|blob:|iVBOR/);
    const onServer = await serverSettings(request, account);
    expect(onServer.data.settings.background).toEqual({ type: 'image', blur: 12, dim: 40 });

    await page.reload();
    await expect.poll(() => cssVar(page, '--bg-image')).toContain('url(');
  });

  test('фон-картинка: не изображение отклоняется с сообщением, фон не меняется', async ({
    page,
  }) => {
    await page.goto('/settings');
    await page.locator('label.segmented__item', { hasText: 'Картинка' }).click();
    await page
      .locator('input[type="file"][accept^="image"]')
      .setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('text') });
    await expect(page.getByRole('alert').filter({ hasText: /\S/ })).toBeVisible();
    expect(await cssVar(page, '--bg-image')).toBe('none');
  });

  test('фон-картинка: битый PNG отклоняется с сообщением', async ({ page }) => {
    await page.goto('/settings');
    await page.locator('label.segmented__item', { hasText: 'Картинка' }).click();
    await page.locator('input[type="file"][accept^="image"]').setInputFiles({
      name: 'broken.png',
      mimeType: 'image/png',
      buffer: Buffer.from('not a png at all'),
    });
    await expect(page.getByRole('alert').filter({ hasText: /\S/ })).toBeVisible();
    expect(await cssVar(page, '--bg-image')).toBe('none');
  });

  test('сброс: подтверждение, затем все параметры возвращаются к значениям по умолчанию', async ({
    page,
  }) => {
    await page.goto('/settings');
    await chooseTheme(page, 'Светлая');
    await page.getByRole('button', { name: 'Красный' }).click();
    await chooseFont(page, 'L');
    await chooseDensity(page, 'Компактная');

    await page.getByRole('button', { name: 'Сбросить' }).click();
    const dialog = page.getByRole('alertdialog', { name: 'Сбросить оформление?' });
    await dialog.getByRole('button', { name: 'Отмена' }).click();
    expect(await theme(page)).toBe('light');

    await page.getByRole('button', { name: 'Сбросить' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Сбросить' }).click();
    await expect.poll(() => theme(page)).toBe('dark');
    expect(await cssVar(page, '--accent')).toBe(DEFAULT_ACCENT);
    expect(await cssVar(page, '--font-scale')).toBe('1');
    expect(await cssVar(page, '--density')).toBe('1');
  });

  test('повреждённый localStorage не ломает приложение: применяются значения по умолчанию', async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.addInitScript(() => {
      localStorage.setItem('volna:ui-settings', '{"theme": "blue", "accent": 5');
      localStorage.setItem('volna:ui-css', 'not json');
    });
    await page.goto('/settings');
    await expect(page.getByRole('heading', { name: 'Оформление' })).toBeVisible();
    expect(await theme(page)).toBe('dark');
    expect(await cssVar(page, '--accent')).toBe(DEFAULT_ACCENT);
    expect(errors).toEqual([]);
  });

  test('значения из localStorage с неизвестными значениями заменяются на допустимые', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      localStorage.setItem(
        'volna:ui-settings',
        JSON.stringify({
          version: 1,
          theme: 'light',
          accent: 'red',
          fontSize: 'xxl',
          density: 'weird',
        }),
      );
    });
    await page.goto('/settings');
    expect(await theme(page)).toBe('light');
    expect(await cssVar(page, '--accent')).toBe(DEFAULT_ACCENT);
    expect(await cssVar(page, '--font-scale')).toBe('1');
  });
});

test.describe('US-34 синхронизация с профилем', () => {
  test('изменить -> выйти -> очистить localStorage -> войти: настройки вернулись с сервера', async ({
    page,
    request,
  }) => {
    const account = await registerViaApi(page, newAccount('Синх Ронов'));
    await page.goto('/settings');
    await expect(accountButton(page, 'Синх Ронов')).toBeVisible();

    const saved = waitForSettingsPut(page);
    await chooseTheme(page, 'Светлая');
    await page.getByRole('button', { name: 'Зелёный' }).click();
    await chooseFont(page, 'L');
    await chooseDensity(page, 'Компактная');
    await saved;
    // дебаунс: дожидаемся последнего PUT с итоговым состоянием
    await expect
      .poll(async () => (await serverSettings(request, account)).data.settings.density, {
        timeout: 8000,
      })
      .toBe('compact');

    await logoutViaUi(page, 'Синх Ронов');
    // US-34.6: после выхода локальные настройки остаются
    expect(await theme(page)).toBe('light');
    expect((await stored(page)).accent).toBe('#10b981');

    // «новое устройство»: локального состояния нет
    await page.evaluate(() => {
      localStorage.clear();
      sessionStorage.clear();
    });
    await page.reload();
    expect(await theme(page)).toBe('dark');
    expect(await cssVar(page, '--accent')).toBe(DEFAULT_ACCENT);

    await loginViaUi(page, account.email, account.password);
    await expect(accountButton(page, 'Синх Ронов')).toBeVisible();
    await expect.poll(() => theme(page)).toBe('light');
    await expect.poll(() => cssVar(page, '--accent')).toBe('#10b981');
    expect(await cssVar(page, '--font-scale')).toBe('1.125');
    expect(await cssVar(page, '--density')).toBe('0.75');
    await shot(page, 'desktop-settings-synced');
  });

  test('сервер побеждает: у гостя свои настройки, у профиля другие - применяются серверные', async ({
    page,
    request,
  }) => {
    const account = await registerViaApi(page, newAccount('Сервер Главный'));
    await putServerSettings(request, account, {
      version: 1,
      theme: 'light',
      accent: '#ef4444',
      background: { type: 'solid' },
      fontSize: 's',
      density: 'normal',
    });
    await page.context().clearCookies();

    // гость настраивает по-своему
    await page.goto('/settings');
    await chooseTheme(page, 'Тёмная');
    await page.getByRole('button', { name: 'Синий' }).click();
    expect(await cssVar(page, '--accent')).toBe('#3b82f6');

    await loginViaUi(page, account.email, account.password);
    await expect(accountButton(page, 'Сервер Главный')).toBeVisible();
    await expect.poll(() => theme(page)).toBe('light');
    await expect.poll(() => cssVar(page, '--accent')).toBe('#ef4444');
    expect(await cssVar(page, '--font-scale')).toBe('0.875');
    // и на сервере ничего не перезаписано гостевыми значениями
    expect((await serverSettings(request, account)).data.settings.accent).toBe('#ef4444');
  });

  test('на сервере пусто, у гостя есть локальные настройки: после входа они уходят на сервер', async ({
    page,
    request,
  }) => {
    const account = await registerViaApi(page, newAccount('Гость Настроил'));
    await page.context().clearCookies();
    expect((await serverSettings(request, account)).meta.isDefault).toBe(true);

    await page.goto('/settings');
    await chooseTheme(page, 'Светлая');
    await page.getByRole('button', { name: 'Розовый' }).click();

    const put = waitForSettingsPut(page);
    await loginViaUi(page, account.email, account.password);
    await put;

    const onServer = await serverSettings(request, account);
    expect(onServer.meta.isDefault).toBe(false);
    expect(onServer.data.settings).toMatchObject({ theme: 'light', accent: '#ec4899' });
  });

  test('на сервере пусто и локальных настроек нет: ничего не отправляется, действуют значения по умолчанию', async ({
    page,
    request,
  }) => {
    const account = await registerViaApi(page, newAccount('Чистый Лист'));
    const puts: string[] = [];
    page.on('request', (r) => {
      if (r.url().includes('/api/me/settings') && r.method() === 'PUT') puts.push(r.url());
    });
    await page.goto('/');
    await expect(accountButton(page, 'Чистый Лист')).toBeVisible();
    await page.waitForTimeout(2000);
    expect(puts).toEqual([]);
    expect((await serverSettings(request, account)).meta.isDefault).toBe(true);
  });

  test('серия быстрых изменений сворачивается в один PUT (debounce)', async ({ page }) => {
    await registerViaApi(page, newAccount('Дебаунс Дебаунсов'));
    await page.goto('/settings');
    await expect(accountButton(page, 'Дебаунс Дебаунсов')).toBeVisible();
    // ждём окончания начальной синхронизации
    await page.waitForTimeout(800);

    const puts: string[] = [];
    page.on('request', (r) => {
      if (r.url().includes('/api/me/settings') && r.method() === 'PUT')
        puts.push(r.postData() ?? '');
    });
    await chooseTheme(page, 'Светлая');
    await page.getByRole('button', { name: 'Красный' }).click();
    await page.getByRole('button', { name: 'Зелёный' }).click();
    await chooseFont(page, 'L');
    await chooseDensity(page, 'Компактная');

    await expect.poll(() => puts.length, { timeout: 8000 }).toBeGreaterThan(0);
    await page.waitForTimeout(2000);
    expect(puts).toHaveLength(1);
    expect(JSON.parse(puts[0]!)).toMatchObject({
      theme: 'light',
      accent: '#10b981',
      fontSize: 'l',
      density: 'compact',
    });
  });

  test('сеть/5xx при сохранении: настройки остаются локально, интерфейс не блокируется, виден тихий индикатор', async ({
    page,
    request,
  }) => {
    const account = await registerViaApi(page, newAccount('Сеть Падала'));
    await page.goto('/settings');
    await expect(accountButton(page, 'Сеть Падала')).toBeVisible();
    await page.waitForTimeout(800);

    await page.route('**/api/me/settings', async (route) => {
      if (route.request().method() === 'PUT') await route.abort('failed');
      else await route.continue();
    });
    await chooseTheme(page, 'Светлая');
    await expect(
      page.getByRole('status').filter({ hasText: 'Не сохранено в профиле' }),
    ).toBeVisible({
      timeout: 8000,
    });
    // модальных окон нет, настройка применена локально, страница живая
    await expect(page.getByRole('alertdialog')).toHaveCount(0);
    expect(await theme(page)).toBe('light');
    await page.getByRole('button', { name: 'Зелёный' }).click();
    expect(await cssVar(page, '--accent')).toBe('#10b981');
    expect((await serverSettings(request, account)).meta.isDefault).toBe(true);
    await shot(page, 'desktop-settings-sync-error');

    // сеть вернулась - следующее изменение отправляет всё
    await page.unroute('**/api/me/settings');
    const put = waitForSettingsPut(page);
    await chooseDensity(page, 'Компактная');
    await put;
    const onServer = await serverSettings(request, account);
    expect(onServer.data.settings).toMatchObject({
      theme: 'light',
      accent: '#10b981',
      density: 'compact',
    });
    await expect(page.getByText('Не сохранено в профиле')).toHaveCount(0);
  });

  test('настройки одного пользователя не попадают к другому на том же устройстве', async ({
    page,
    request,
  }) => {
    const a = await registerViaApi(page, newAccount('Первый Юзер'));
    await page.goto('/settings');
    await chooseTheme(page, 'Светлая');
    await page.getByRole('button', { name: 'Красный' }).click();
    await expect
      .poll(async () => (await serverSettings(request, a)).data.settings.accent, { timeout: 8000 })
      .toBe('#ef4444');
    await logoutViaUi(page, 'Первый Юзер');

    const b = newAccount('Второй Юзер');
    const res = await page.request.post('/api/auth/register', { data: b });
    expect(res.status()).toBe(201);
    await restoreSessionHint(page);
    await page.goto('/settings');
    await expect(accountButton(page, 'Второй Юзер')).toBeVisible();
    // у нового пользователя на сервере пусто, локальные настройки устройства принадлежат гостю/прошлому сеансу,
    // но чужие серверные значения подтягиваться не должны
    const onServerB = await serverSettings(request, b);
    expect(onServerB.data.settings.accent === '#ef4444' || onServerB.meta.isDefault).toBe(true);
    const onServerA = await serverSettings(request, a);
    expect(onServerA.data.settings.accent).toBe('#ef4444');
  });
});
