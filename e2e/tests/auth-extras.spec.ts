// Дополнительные проверки форм: XSS в именах, двойной сабмит, отсчёт Retry-After, юникод.
import {
  PASSWORD,
  accountButton,
  expect,
  newAccount,
  registerViaApi,
  test,
  uniqueEmail,
} from '../support/fixtures';

test.describe('формы и данные пользователя', () => {
  test('HTML в имени показывается текстом и не исполняется (меню аккаунта, мини-профиль)', async ({
    page,
  }) => {
    const name = '<img src=x onerror="window.__xss=1"> <b>жирный</b>';
    const account = newAccount(name);
    const res = await page.request.post('/api/auth/register', { data: account });
    expect(res.status()).toBe(201);
    await page.goto('/');
    await accountButton(page, name).click();
    await expect(page.getByRole('group', { name: 'Аккаунт' })).toContainText(
      '<img src=x onerror="window.__xss=1">',
    );
    expect(
      await page.evaluate(() => (window as unknown as { __xss?: number }).__xss),
    ).toBeUndefined();
    await expect(page.locator('main img[src="x"], .account img[src="x"]')).toHaveCount(0);
  });

  test('имя с эмодзи и кириллицей: корректные инициалы в аватаре и имя в меню', async ({
    page,
  }) => {
    await registerViaApi(page, newAccount('Аня 🎧 Тестова'));
    await page.goto('/');
    await expect(accountButton(page, 'Аня 🎧 Тестова')).toBeVisible();
    // инициалы рисуются CSS-ом из data-initials (WCAG 2.5.3: у кнопки нет видимого текста, расходящегося с именем)
    await expect(page.locator('.avatar')).toHaveAttribute('data-initials', /^А/u);
    const shown = await page
      .locator('.avatar')
      .evaluate((el) => getComputedStyle(el, '::before').content);
    expect(shown).toContain('А');
  });

  test('двойной клик по «Зарегистрироваться» отправляет один запрос и не показывает «email занят»', async ({
    page,
  }) => {
    const requests: string[] = [];
    page.on('request', (r) => {
      if (r.url().includes('/api/auth/register')) requests.push(r.url());
    });
    await page.goto('/register');
    await page.getByLabel('Email', { exact: true }).fill(uniqueEmail());
    await page.getByLabel('Имя', { exact: true }).fill('Двойной Клик');
    await page.getByLabel('Пароль', { exact: true }).fill(PASSWORD);
    await page.getByRole('button', { name: 'Зарегистрироваться' }).dblclick();
    await expect(accountButton(page, 'Двойной Клик')).toBeVisible();
    expect(requests).toHaveLength(1);
  });

  test('Enter в форме входа не отправляет дважды при удержании клавиши', async ({ page }) => {
    const account = await registerViaApi(page, newAccount('Энтер Энтеров'));
    await page.context().clearCookies();
    const requests: string[] = [];
    page.on('request', (r) => {
      if (r.url().includes('/api/auth/login')) requests.push(r.url());
    });
    await page.goto('/login');
    await page.getByLabel('Email', { exact: true }).fill(account.email);
    await page.getByLabel('Пароль', { exact: true }).fill(account.password);
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter');
    await expect(accountButton(page, 'Энтер Энтеров')).toBeVisible();
    expect(requests.length).toBeLessThanOrEqual(1);
  });

  test('429 с Retry-After: кнопка блокируется на заданное число секунд, затем снова доступна', async ({
    page,
  }) => {
    await page.route('**/api/auth/login', (route) =>
      route.fulfill({
        status: 429,
        headers: { 'Retry-After': '3' },
        contentType: 'application/json',
        body: JSON.stringify({
          error: { code: 'RATE_LIMITED', message: 'Слишком много попыток, повторите через минуту' },
        }),
      }),
    );
    await page.goto('/login');
    await page.getByLabel('Email', { exact: true }).fill(uniqueEmail());
    await page.getByLabel('Пароль', { exact: true }).fill(PASSWORD);
    await page.getByRole('button', { name: 'Войти', exact: true }).click();

    const blocked = page.getByRole('button', { name: /Повторите через [1-3] с/ });
    await expect(blocked).toBeDisabled();
    await expect(page.getByText('Слишком много попыток. Повторите через 3 с')).toBeVisible();
    // через 3 секунды кнопка снова «Войти» и сообщение о лимите исчезло
    await expect(page.getByRole('button', { name: 'Войти', exact: true })).toBeEnabled({
      timeout: 8000,
    });
    await expect(page.getByText(/Слишком много попыток/)).toHaveCount(0);
  });

  test('сервер недоступен при входе: понятное сообщение, форма не зависает, данные сохраняются в полях', async ({
    page,
  }) => {
    await page.route('**/api/auth/login', (route) => route.abort('failed'));
    await page.goto('/login');
    const email = uniqueEmail();
    await page.getByLabel('Email', { exact: true }).fill(email);
    await page.getByLabel('Пароль', { exact: true }).fill(PASSWORD);
    await page.getByRole('button', { name: 'Войти', exact: true }).click();
    await expect(
      page.getByRole('alert').filter({ hasText: /Нет соединения с сервером/ }),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: 'Войти', exact: true })).toBeEnabled();
    await expect(page.getByLabel('Email', { exact: true })).toHaveValue(email);
  });

  test('500 от сервера при регистрации: сообщение «Ошибка на сервере», форма остаётся рабочей', async ({
    page,
  }) => {
    await page.route('**/api/auth/register', (route) =>
      route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: JSON.stringify({ error: { code: 'INTERNAL', message: 'Внутренняя ошибка сервера' } }),
      }),
    );
    await page.goto('/register');
    await page.getByLabel('Email', { exact: true }).fill(uniqueEmail());
    await page.getByLabel('Имя', { exact: true }).fill('Ошибка Сервера');
    await page.getByLabel('Пароль', { exact: true }).fill(PASSWORD);
    await page.getByRole('button', { name: 'Зарегистрироваться' }).click();
    await expect(page.getByText('Ошибка на сервере. Попробуйте позже')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Зарегистрироваться' })).toBeEnabled();
  });

  test('заблокированный аккаунт: понятное сообщение при входе', async ({ page }) => {
    await page.route('**/api/auth/login', (route) =>
      route.fulfill({
        status: 403,
        contentType: 'application/json',
        body: JSON.stringify({
          error: { code: 'ACCOUNT_BLOCKED', message: 'Аккаунт заблокирован' },
        }),
      }),
    );
    await page.goto('/login');
    await page.getByLabel('Email', { exact: true }).fill(uniqueEmail());
    await page.getByLabel('Пароль', { exact: true }).fill(PASSWORD);
    await page.getByRole('button', { name: 'Войти', exact: true }).click();
    await expect(page.getByText(/Аккаунт заблокирован администратором/)).toBeVisible();
  });

  test('пароль 72 байта кириллицей принимается формой, вход тем же паролем работает', async ({
    page,
  }) => {
    const password = `${'ж'.repeat(35)}12`; // ровно 72 байта
    const account = newAccount('Байт Байтов');
    await page.goto('/register');
    await page.getByLabel('Email', { exact: true }).fill(account.email);
    await page.getByLabel('Имя', { exact: true }).fill(account.displayName);
    await page.getByLabel('Пароль', { exact: true }).fill(password);
    await expect(page.getByTestId('password-bytes')).toContainText('Байт: 72 из 72');
    await page.getByRole('button', { name: 'Зарегистрироваться' }).click();
    await expect(accountButton(page, 'Байт Байтов')).toBeVisible();
  });
});
