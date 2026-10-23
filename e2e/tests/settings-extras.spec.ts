// Дополнительные критерии US-32/US-33: системная тема на лету, плотность, фон-картинка (сжатие, лимиты, сброс), контраст на фонах.
import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { makeWav } from '../support/audio';
import {
  accountButton,
  expect,
  loginViaUi,
  newAccount,
  registerViaApi,
  test,
} from '../support/fixtures';

const cssVar = (page: Page, name: string) =>
  page.evaluate((n) => document.documentElement.style.getPropertyValue(n).trim(), name);
const theme = (page: Page) => page.evaluate(() => document.documentElement.dataset.theme);

/** PNG заданного размера, нарисованный средствами браузера (в репозитории картинок нет). */
async function makePng(
  page: Page,
  width: number,
  height: number,
  color = '#cc3366',
): Promise<Buffer> {
  const base64 = await page.evaluate(
    async ({ w, h, c }) => {
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d')!;
      ctx.fillStyle = c;
      ctx.fillRect(0, 0, w, h);
      const blob = await new Promise<Blob>((resolve) =>
        canvas.toBlob((b) => resolve(b!), 'image/png'),
      );
      const bytes = new Uint8Array(await blob.arrayBuffer());
      let bin = '';
      for (const b of bytes) bin += String.fromCharCode(b);
      return btoa(bin);
    },
    { w: width, h: height, c: color },
  );
  return Buffer.from(base64, 'base64');
}

const imageInput = (page: Page) => page.locator('input[type="file"][accept^="image"]');
const bgOption = (page: Page, label: string) =>
  page.locator('label.segmented__item', { hasText: label });

test.describe('US-32 дополнительно', () => {
  test('тема «Системная» меняется на лету вместе с системной, без перезагрузки', async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: 'light' });
    await page.goto('/settings');
    await bgOption(page, 'Системная').click();
    await expect.poll(() => theme(page)).toBe('light');
    await page.emulateMedia({ colorScheme: 'dark' });
    await expect.poll(() => theme(page)).toBe('dark');
    await page.emulateMedia({ colorScheme: 'light' });
    await expect.poll(() => theme(page)).toBe('light');
  });

  test('компактная плотность уменьшает высоту строки списка не менее чем на 20%', async ({
    page,
  }) => {
    await page.goto('/local');
    await page.locator('input[type="file"]:not([webkitdirectory])').setInputFiles({
      name: 'd.wav',
      mimeType: 'audio/wav',
      buffer: makeWav({ seconds: 3, title: 'Density Song', artist: 'Band' }),
    });
    const row = page.locator('.track-row').first();
    await expect(row).toBeVisible();
    const normal = (await row.boundingBox())!.height;

    await page.goto('/settings');
    await page
      .getByRole('group', { name: 'Плотность' })
      .locator('label', { hasText: 'Компактная' })
      .click();
    await page.goto('/local');
    const compact = (await page.locator('.track-row').first().boundingBox())!.height;
    expect(compact, `обычная ${normal}px, компактная ${compact}px`).toBeLessThanOrEqual(
      normal * 0.8,
    );
  });

  test('на мобильной ширине при компактной плотности цели нажатия остаются не меньше 44 px', async ({
    browser,
  }) => {
    const context = await browser.newContext({
      viewport: { width: 360, height: 740 },
      isMobile: true,
      hasTouch: true,
      locale: 'ru-RU',
    });
    const page = await context.newPage();
    try {
      await page.goto('/settings');
      await page
        .getByRole('group', { name: 'Плотность' })
        .locator('label', { hasText: 'Компактная' })
        .click();
      await page.goto('/local');
      await page.locator('input[type="file"]:not([webkitdirectory])').setInputFiles({
        name: 'c.wav',
        mimeType: 'audio/wav',
        buffer: makeWav({ seconds: 3, title: 'Compact Song', artist: 'Band' }),
      });
      await expect(page.locator('.track-row')).toHaveCount(1);
      const small: string[] = [];
      for (const sel of [
        '.nav-link',
        '.track-row__main',
        '.track-row .icon-btn',
        '.mini-player__track',
        '.mini-player .icon-btn',
        '.mini-player .play-btn',
      ]) {
        for (const el of await page.locator(sel).all()) {
          const b = await el.boundingBox();
          if (b && (b.width < 44 || b.height < 44))
            small.push(`${sel}: ${Math.round(b.width)}x${Math.round(b.height)}`);
        }
      }
      expect(small, `мелкие цели нажатия: ${small.join('; ')}`).toEqual([]);
    } finally {
      await context.close();
    }
  });
});

test.describe('US-33 фон', () => {
  test('своя картинка сжимается до ≤ 1920 px по большей стороне и хранится только в браузере', async ({
    page,
  }) => {
    await page.goto('/settings');
    await bgOption(page, 'Картинка').click();
    const png = await makePng(page, 3200, 2000);
    await imageInput(page).setInputFiles({ name: 'big.png', mimeType: 'image/png', buffer: png });
    await expect.poll(() => cssVar(page, '--bg-image')).toContain('url(');

    const size = await page.evaluate(
      () =>
        new Promise<{ w: number; h: number } | null>((resolve) => {
          const req = indexedDB.open('volna-ui');
          req.onsuccess = () => {
            const get = req.result.transaction('bg').objectStore('bg').get('image');
            get.onsuccess = async () => {
              const blob = get.result as Blob | undefined;
              if (!blob) return resolve(null);
              const bmp = await createImageBitmap(blob);
              resolve({ w: bmp.width, h: bmp.height });
            };
          };
        }),
    );
    expect(size).not.toBeNull();
    expect(Math.max(size!.w, size!.h)).toBeLessThanOrEqual(1920);
    expect(size!.w / size!.h).toBeCloseTo(1.6, 1);
  });

  test('файл больше 10 МБ отклоняется с понятным сообщением, фон не меняется', async ({ page }) => {
    await page.goto('/settings');
    await bgOption(page, 'Картинка').click();
    await imageInput(page).setInputFiles({
      name: 'huge.jpg',
      mimeType: 'image/jpeg',
      buffer: Buffer.alloc(10 * 1024 * 1024 + 1024, 0xff),
    });
    await expect(page.getByRole('alert').filter({ hasText: /больше 10 МБ/ })).toBeVisible();
    expect(await cssVar(page, '--bg-image')).toBe('none');
  });

  test('размытие и затемнение применяются к слою фона сразу', async ({ page }) => {
    await page.goto('/settings');
    await bgOption(page, 'Картинка').click();
    await imageInput(page).setInputFiles({
      name: 'b.png',
      mimeType: 'image/png',
      buffer: await makePng(page, 400, 300),
    });
    await expect.poll(() => cssVar(page, '--bg-image')).toContain('url(');
    await page.locator('label.slider-field', { hasText: 'Размытие' }).locator('input').fill('20');
    await page.locator('label.slider-field', { hasText: 'Затемнение' }).locator('input').fill('60');
    await expect.poll(() => cssVar(page, '--bg-blur')).toBe('20px');
    await expect.poll(() => cssVar(page, '--bg-dim')).toBe('0.6');
    const filter = await page
      .locator('.app-bg__image')
      .evaluate((el) => getComputedStyle(el).filter);
    expect(filter).toContain('blur(20px)');
    const dim = await page
      .locator('.app-bg__dim')
      .evaluate((el) => getComputedStyle(el).opacity || getComputedStyle(el).backgroundColor);
    expect(dim).toBeTruthy();
  });

  test('«Сбросить» удаляет картинку с устройства: после перезагрузки её нет, подсказка предлагает выбрать заново', async ({
    page,
  }) => {
    await page.goto('/settings');
    await bgOption(page, 'Картинка').click();
    await imageInput(page).setInputFiles({
      name: 'b.png',
      mimeType: 'image/png',
      buffer: await makePng(page, 300, 200),
    });
    await expect.poll(() => cssVar(page, '--bg-image')).toContain('url(');

    await page.getByRole('button', { name: 'Сбросить' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Сбросить' }).click();
    await expect.poll(() => cssVar(page, '--bg-image')).toBe('none');

    const stored = await page.evaluate(
      () =>
        new Promise<boolean>((resolve) => {
          const req = indexedDB.open('volna-ui');
          req.onsuccess = () => {
            const get = req.result.transaction('bg').objectStore('bg').get('image');
            get.onsuccess = () => resolve(get.result !== undefined);
          };
        }),
    );
    expect(stored).toBe(false);
  });

  test('настройки с сервера с типом «image», но картинки на устройстве нет: сплошной фон, подсказка, остальное применяется', async ({
    page,
    request,
  }) => {
    const account = await registerViaApi(page, newAccount('Нет Картинки'));
    const login = await request.post('/api/auth/login', {
      data: { email: account.email, password: account.password },
    });
    const token = ((await login.json()) as { data: { accessToken: string } }).data.accessToken;
    const put = await request.put('/api/me/settings', {
      headers: { Authorization: `Bearer ${token}` },
      data: {
        version: 1,
        theme: 'light',
        accent: '#10b981',
        background: { type: 'image', blur: 10, dim: 20 },
        fontSize: 'l',
        density: 'normal',
      },
    });
    expect(put.status()).toBe(200);
    await page.context().clearCookies();
    await page.goto('/');
    await loginViaUi(page, account.email, account.password);
    await expect(accountButton(page, 'Нет Картинки')).toBeVisible();

    await expect.poll(() => theme(page)).toBe('light');
    expect(await cssVar(page, '--accent')).toBe('#10b981');
    expect(await cssVar(page, '--bg-image')).toBe('none');
    await page.goto('/settings');
    await expect(page.getByText('Выберите изображение для фона на этом устройстве')).toBeVisible();
  });

  for (const colorScheme of ['dark', 'light'] as const) {
    test(`градиентный фон: контраст текста достаточный (${colorScheme} тема)`, async ({ page }) => {
      await page.addInitScript((mode) => {
        localStorage.setItem(
          'volna:ui-settings',
          JSON.stringify({
            version: 1,
            theme: mode,
            accent: '#6d4aff',
            background: { type: 'gradient', gradientId: 'sunset' },
            fontSize: 'm',
            density: 'normal',
          }),
        );
      }, colorScheme);
      for (const url of ['/settings', '/local', '/login']) {
        await page.goto(url);
        await page.waitForLoadState('networkidle');
        const results = await new AxeBuilder({ page }).withRules(['color-contrast']).analyze();
        expect(
          results.violations.map((v) =>
            v.nodes.map((n) => `${n.target.join(' ')}: ${n.any[0]?.message}`),
          ),
          `${url}, ${colorScheme}`,
        ).toEqual([]);
      }
    });
  }
});
