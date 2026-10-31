// Перенос музыки (/import): гость, мастер из трёх шагов на демо-каталоге, ссылка Deezer с подменой ответа API.
import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { expect, newAccount, registerViaApi, test } from '../support/fixtures';

interface DemoTrack {
  title: string;
  artists: { name: string }[];
}

async function demoTrack(page: Page): Promise<DemoTrack> {
  const list = await page.request.get('/api/albums?limit=1');
  const id = ((await list.json()).data as { id: number }[])[0]!.id;
  const album = (await (await page.request.get(`/api/albums/${id}`)).json()).data as {
    tracks: DemoTrack[];
  };
  return album.tracks[0]!;
}

const line = (t: DemoTrack) => `${t.artists[0]!.name} — ${t.title}`;

test.describe('перенос музыки', () => {
  test('гость видит экран входа с кнопкой «Войти», мастера нет', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('volna:had-session', '0'));
    await page.goto('/import');
    await expect(page.getByRole('heading', { name: /Перенос музыки: нужен вход/ })).toBeVisible();
    await expect(page.getByRole('main').getByRole('link', { name: 'Войти' })).toBeVisible();
    await expect(page.getByRole('tab', { name: 'Текст' })).toHaveCount(0);
  });

  test('текст → сопоставление на демо-каталоге → плейлист создан и открывается', async ({
    page,
  }) => {
    await registerViaApi(page, newAccount('Импортёр'));
    const track = await demoTrack(page);
    await page.goto('/import');
    await expect(page.getByRole('heading', { name: 'Перенос музыки', level: 1 })).toBeVisible();
    await expect(page.locator('[aria-current="step"]')).toHaveText(/Источник/);

    await page.getByRole('tab', { name: 'Текст' }).click();
    await page
      .getByLabel('Список треков')
      .fill(`${line(track)}\nНесуществующая Группа Икс — Нет Такой Песни Zzz`);
    await page.getByRole('button', { name: 'Продолжить' }).click();

    await expect(page.locator('[aria-current="step"]')).toHaveText(/Сопоставление/);
    const jamendo = page.getByRole('checkbox', { name: 'Искать недостающее в Audius' });
    await expect(jamendo).toBeChecked();
    await jamendo.uncheck(); // в тестах без внешней сети
    await page.getByRole('button', { name: 'Найти в каталоге' }).click();

    await expect(page.getByRole('heading', { name: /^Найдено: [1-9]/ })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Не найдено: 1' })).toBeVisible();
    await expect(page.getByRole('button', { name: /Прослушать:/ }).first()).toBeVisible();

    await page.getByRole('button', { name: /^Далее:/ }).click();
    await expect(page.locator('[aria-current="step"]')).toHaveText(/Результат/);
    await page.getByLabel('Название плейлиста').fill('Импорт e2e');
    await page.getByRole('button', { name: 'Перенести' }).click();

    await expect(page.getByText(/Добавлено [1-9]\d*, пропущено 0/)).toBeVisible();
    await page.getByRole('link', { name: 'Открыть плейлист' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Импорт e2e' })).toBeVisible();
    await expect(page.locator('.track-row')).not.toHaveCount(0);
  });

  test('ссылка Deezer (ответ API подменён) → «Нравится»', async ({ page }) => {
    await registerViaApi(page, newAccount('Импортёр Два'));
    const track = await demoTrack(page);
    await page.route('**/api/import/link', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: {
            name: 'Плейлист из Deezer',
            items: [{ artist: track.artists[0]!.name, title: track.title }],
          },
          meta: { source: 'deezer', kind: 'playlist', total: 1, truncated: false },
        }),
      }),
    );
    await page.goto('/import');
    await page
      .getByLabel('Ссылка на плейлист или альбом')
      .fill('https://www.deezer.com/ru/playlist/908622995');
    await page.getByRole('button', { name: 'Загрузить список' }).click();

    await page.getByRole('checkbox', { name: 'Искать недостающее в Audius' }).uncheck();
    await page.getByRole('button', { name: 'Найти в каталоге' }).click();
    await page.getByRole('button', { name: /^Далее:/ }).click();
    await expect(page.getByLabel('Название плейлиста')).toHaveValue('Плейлист из Deezer');
    await page.getByRole('radio', { name: 'Добавить в «Нравится»' }).check();
    await page.getByRole('button', { name: 'Перенести' }).click();
    await expect(page.getByText(/Добавлено 1, пропущено 0/)).toBeVisible();
    await page.getByRole('link', { name: 'Открыть «Нравится»' }).click();
    await expect(page).toHaveURL(/\/collection/);
  });

  test('ошибка ссылки: SOURCE_UNSUPPORTED показывается подсказкой про текст и CSV', async ({
    page,
  }) => {
    await registerViaApi(page, newAccount('Импортёр Три'));
    await page.goto('/import');
    await page
      .getByLabel('Ссылка на плейлист или альбом')
      .fill('https://music.yandex.ru/users/a/playlists/1');
    await page.getByRole('button', { name: 'Загрузить список' }).click();
    await expect(page.getByRole('alert')).toContainText(/TuneMyMusic/);
  });

  test('360 px: без горизонтального скролла, вкладки и шаги доступны (axe, обе темы)', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 360, height: 740 });
    await registerViaApi(page, newAccount('Импортёр Четыре'));
    for (const theme of ['dark', 'light']) {
      await page.goto('/import');
      await page.evaluate((t) => document.documentElement.setAttribute('data-theme', t), theme);
      await expect(page.getByRole('tab', { name: 'Файл CSV' })).toBeVisible();
      await page.getByRole('tab', { name: 'Файл CSV' }).click();
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      );
      expect(overflow).toBeLessThanOrEqual(0);
      const res = await new AxeBuilder({ page }).include('main').analyze();
      expect(res.violations.map((v) => `${theme} ${v.id}: ${v.nodes.map((n) => n.html.slice(0, 90) + " " + (n.any[0]?.message ?? "")).join(" | ")}`)).toEqual([]);
    }
  });
});
