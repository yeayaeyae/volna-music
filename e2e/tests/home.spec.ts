// Главная и общая оболочка приложения.
import { expect, test } from '../support/fixtures';
import { shot } from '../support/shots';

test.describe('главная', () => {
  test('страница открывается без ошибок в консоли, навигация ведёт на все разделы', async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => {
      // 401 от стартового refresh у гостя - штатная ситуация, браузер пишет её в консоль сам
      if (m.type() === 'error' && !/401|503|Unauthorized|Failed to load resource/i.test(m.text()))
        errors.push(m.text());
    });
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Главная' })).toBeVisible();
    await shot(page, 'desktop-home');

    const nav = page.getByRole('navigation', { name: 'Основная навигация' });
    for (const [name, url, heading] of [
      ['Поиск', /\/search$/, 'Поиск'],
      ['Коллекция', /\/collection$/, /Моя коллекция/],
      ['Мои файлы', /\/local$/, 'Мои файлы'],
      ['Оформление', /\/settings$/, 'Оформление'],
      ['Главная', /\/$/, 'Главная'],
    ] as const) {
      await nav.getByRole('link', { name }).click();
      await expect(page).toHaveURL(url);
      await expect(
        page
          .getByRole('heading', { level: 1 })
          .or(page.getByRole('heading', { level: 2 }))
          .first(),
      ).toContainText(heading);
      await expect(nav.getByRole('link', { name })).toHaveAttribute('aria-current', 'page');
    }
    expect(errors).toEqual([]);
  });

  test('прямой заход по глубокой ссылке и «назад/вперёд» браузера работают (SPA-маршрутизация)', async ({
    page,
  }) => {
    await page.goto('/settings');
    await expect(page.getByRole('heading', { name: 'Оформление' })).toBeVisible();
    await page
      .getByRole('navigation', { name: 'Основная навигация' })
      .getByRole('link', { name: 'Мои файлы' })
      .click();
    await expect(page).toHaveURL(/\/local$/);
    await page.goBack();
    await expect(page).toHaveURL(/\/settings$/);
    await page.goForward();
    await expect(page).toHaveURL(/\/local$/);
  });

  test('страница /status: API и база отображаются, недоступное хранилище не маскируется под «API недоступен»', async ({
    page,
  }) => {
    await page.goto('/status');
    await expect(page.getByText('База данных')).toBeVisible();
    await expect(page.getByText('API недоступен')).toHaveCount(0);
  });

  test('на главной нет блока состояния сервиса, а в подвале есть ссылка на /status', async ({
    page,
  }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Состояние сервиса' })).toHaveCount(0);
    const link = page.locator('.site-footer__status');
    await expect(link).toBeVisible();
    await link.click();
    await expect(page).toHaveURL(/\/status$/);
    await expect(page.getByRole('heading', { name: 'Состояние сервиса' })).toBeVisible();
  });

  test('если API действительно недоступен, главная сообщает об этом, а остальное приложение работает', async ({
    page,
  }) => {
    await page.route(
      (url) => url.pathname.startsWith('/api/'),
      (route) => route.abort('failed'),
    );
    await page.goto('/');
    await expect(page.getByRole('alert')).toContainText('Не удалось загрузить главную', {
      timeout: 15_000,
    });
    await expect(page.getByRole('button', { name: /Повторить/ })).toBeVisible();
    // гость: приложение остаётся рабочим, локальные файлы и оформление доступны без сервера
    await page
      .getByRole('navigation', { name: 'Основная навигация' })
      .getByRole('link', { name: 'Мои файлы' })
      .click();
    await expect(page.getByRole('heading', { name: 'Мои файлы' })).toBeVisible();
  });
});
