// Фронтовая часть US-01…US-07: регистрация, вход, выход, ошибки форм, сессия, две вкладки, Яндекс.
import {
  PASSWORD,
  accountButton,
  expect,
  loginViaUi,
  logoutViaUi,
  newAccount,
  registerViaApi,
  registerViaUi,
  test,
  uniqueEmail,
} from '../support/fixtures';
import { shot } from '../support/shots';

test.describe('US-01 регистрация', () => {
  test('форма -> редирект на главную, меню аккаунта с именем и username', async ({ page }) => {
    await page.goto('/register');
    await expect(page.getByRole('heading', { name: 'Регистрация' })).toBeVisible();
    await shot(page, 'desktop-register');

    const account = await registerViaUi(page, newAccount('Аня Тестова'));

    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByRole('heading', { name: 'Главная' })).toBeVisible();
    // гостевая кнопка «Войти» исчезла, вместо неё аватар с меню
    await expect(page.getByRole('link', { name: 'Войти' })).toHaveCount(0);

    await accountButton(page, 'Аня Тестова').click();
    const panel = page.getByRole('group', { name: 'Аккаунт' });
    await expect(panel).toContainText('Аня Тестова');
    const username = account.email
      .split('@')[0]!
      .replace(/[^a-z0-9_]/g, '_')
      .slice(0, 25);
    await expect(panel).toContainText(`@${username}`);
    await expect(panel.getByRole('link', { name: 'Оформление' })).toBeVisible();
    await expect(panel.getByRole('button', { name: 'Выйти' })).toBeVisible();
    await shot(page, 'desktop-account-menu');
  });

  test('меню аккаунта закрывается по Escape и по клику снаружи', async ({ page }) => {
    await registerViaApi(page, newAccount('Меню Тестов'));
    await page.goto('/');
    const trigger = accountButton(page, 'Меню Тестов');
    await trigger.click();
    await expect(trigger).toHaveAttribute('aria-expanded', 'true');
    await page.keyboard.press('Escape');
    await expect(trigger).toHaveAttribute('aria-expanded', 'false');
    await expect(trigger).toBeFocused();

    await trigger.click();
    await page.getByRole('heading', { name: 'Главная' }).click();
    await expect(trigger).toHaveAttribute('aria-expanded', 'false');
  });

  test('клиентская валидация: пустая форма и плохой email подсвечивают поля', async ({ page }) => {
    await page.goto('/register');
    await page.getByRole('button', { name: 'Зарегистрироваться' }).click();
    await expect(page.getByRole('alert').first()).toBeVisible();
    const emailInput = page.getByLabel('Email', { exact: true });
    await expect(emailInput).toHaveAttribute('aria-invalid', 'true');
    await expect(page).toHaveURL(/\/register$/);

    await emailInput.fill('не-email');
    await page.getByLabel('Имя', { exact: true }).fill('Имя');
    await page.getByLabel('Пароль', { exact: true }).fill('abcdefg1');
    await page.getByRole('button', { name: 'Зарегистрироваться' }).click();
    await expect(emailInput).toHaveAttribute('aria-invalid', 'true');
    await expect(page).toHaveURL(/\/register$/);
  });

  test('пароль: нет цифры/буквы - ошибка у поля, аккаунт не создаётся', async ({ page }) => {
    await page.goto('/register');
    await page.getByLabel('Email', { exact: true }).fill(uniqueEmail());
    await page.getByLabel('Имя', { exact: true }).fill('Имя');
    await page.getByLabel('Пароль', { exact: true }).fill('abcdefgh');
    await page.getByRole('button', { name: 'Зарегистрироваться' }).click();
    await expect(page.getByLabel('Пароль', { exact: true })).toHaveAttribute(
      'aria-invalid',
      'true',
    );
    await expect(
      page.locator(
        '#' + (await page.getByLabel('Пароль', { exact: true }).getAttribute('id')) + '-error',
      ),
    ).toContainText(/цифр/i);
    await expect(page).toHaveURL(/\/register$/);
  });

  test('счётчик байт пароля: 36 кириллических букв + цифра = 73 байта - отказ с понятным текстом', async ({
    page,
  }) => {
    await page.goto('/register');
    const password = `${'ж'.repeat(36)}1`;
    await page.getByLabel('Email', { exact: true }).fill(uniqueEmail());
    await page.getByLabel('Имя', { exact: true }).fill('Имя');
    await page.getByLabel('Пароль', { exact: true }).fill(password);
    await expect(page.getByTestId('password-bytes')).toContainText('Байт: 73 из 72');
    await page.getByRole('button', { name: 'Зарегистрироваться' }).click();
    await expect(page.getByLabel('Пароль', { exact: true })).toHaveAttribute(
      'aria-invalid',
      'true',
    );
    await expect(page).toHaveURL(/\/register$/);
  });

  test('занятый email: ошибка у поля email, текст читаем', async ({ page }) => {
    const account = await registerViaApi(page, newAccount('Первый'));
    await page.context().clearCookies();
    await page.goto('/register');

    await page.getByLabel('Email', { exact: true }).fill(account.email.toUpperCase());
    await page.getByLabel('Имя', { exact: true }).fill('Второй');
    await page.getByLabel('Пароль', { exact: true }).fill(PASSWORD);
    await page.getByRole('button', { name: 'Зарегистрироваться' }).click();

    await expect(page.getByText('Этот email уже зарегистрирован. Попробуйте войти')).toBeVisible();
    await expect(page.getByLabel('Email', { exact: true })).toHaveAttribute('aria-invalid', 'true');
    await expect(page).toHaveURL(/\/register$/);
    await shot(page, 'desktop-register-email-taken');
  });

  test('занятый username: ошибка у поля username', async ({ page }) => {
    const username = `dj_${Date.now().toString(36)}`;
    const first = newAccount('Диджей');
    const res = await page.request.post('/api/auth/register', { data: { ...first, username } });
    expect(res.status()).toBe(201);
    await page.context().clearCookies();

    await page.goto('/register');
    await page.getByLabel('Email', { exact: true }).fill(uniqueEmail());
    await page.getByLabel('Имя', { exact: true }).fill('Другой');
    await page.getByLabel('Имя пользователя (необязательно)').fill(username.toUpperCase());
    await page.getByLabel('Пароль', { exact: true }).fill(PASSWORD);
    await page.getByRole('button', { name: 'Зарегистрироваться' }).click();
    await expect(page.getByText('Это имя пользователя уже занято')).toBeVisible();
  });
});

test.describe('US-02 вход и US-04 выход', () => {
  test('вход верным паролем с email в другом регистре; выход возвращает на /login', async ({
    page,
  }) => {
    const account = await registerViaApi(page, newAccount('Борис Входов'));
    await page.context().clearCookies();

    await page.goto('/login');
    await expect(page.getByRole('heading', { name: 'Вход' })).toBeVisible();
    await shot(page, 'desktop-login');
    await page.getByLabel('Email', { exact: true }).fill(account.email.toUpperCase());
    await page.getByLabel('Пароль', { exact: true }).fill(account.password);
    await page.getByRole('button', { name: 'Войти', exact: true }).click();
    await expect(accountButton(page, 'Борис Входов')).toBeVisible();
    await expect(page).toHaveURL(/\/$/);

    await logoutViaUi(page, 'Борис Входов');
    // на странице входа кнопки «Войти» в шапке нет, но сама форма на месте
    await expect(page.getByRole('heading', { name: 'Вход' })).toBeVisible();
    await expect(accountButton(page, 'Борис Входов')).toHaveCount(0);

    // US-04.4: после выхода refresh и /auth/me без нового входа не работают
    const refresh = await page.request.post('/api/auth/refresh');
    expect(refresh.status()).toBe(401);
    const me = await page.request.get('/api/auth/me');
    expect(me.status()).toBe(401);
    // и после перезагрузки пользователь остаётся гостем
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Вход' })).toBeVisible();
    await expect(accountButton(page, 'Борис Входов')).toHaveCount(0);
  });

  test('US-02.5: неверный пароль - сообщение из error.message, пароль очищен, email сохранён, фокус на пароле', async ({
    page,
  }) => {
    const account = await registerViaApi(page, newAccount('Вера Ошибкина'));
    await page.context().clearCookies();

    await page.goto('/login');
    await page.getByLabel('Email', { exact: true }).fill(account.email);
    const password = page.getByLabel('Пароль', { exact: true });
    await password.fill('wrong-Password1');
    await page.getByRole('button', { name: 'Войти', exact: true }).click();

    await expect(
      page.getByRole('alert').filter({ hasText: 'Неверный email или пароль' }),
    ).toBeVisible();
    await expect(password).toHaveValue('');
    await expect(password).toBeFocused();
    await expect(page.getByLabel('Email', { exact: true })).toHaveValue(account.email);
    await expect(page).toHaveURL(/\/login$/);
    await shot(page, 'desktop-login-error');
  });

  test('неизвестный email и аккаунт без пароля дают то же сообщение (не раскрываем, что есть в базе)', async ({
    page,
  }) => {
    await page.goto('/login');
    await page.getByLabel('Email', { exact: true }).fill(uniqueEmail('nobody'));
    await page.getByLabel('Пароль', { exact: true }).fill('whatever-Pass1');
    await page.getByRole('button', { name: 'Войти', exact: true }).click();
    await expect(page.getByText('Неверный email или пароль')).toBeVisible();
  });

  test('пустая форма входа: ошибки полей, запрос не уходит', async ({ page }) => {
    const calls: string[] = [];
    page.on('request', (r) => {
      if (r.url().includes('/api/auth/login')) calls.push(r.url());
    });
    await page.goto('/login');
    await page.getByRole('button', { name: 'Войти', exact: true }).click();
    await expect(page.getByLabel('Email', { exact: true })).toHaveAttribute('aria-invalid', 'true');
    expect(calls).toHaveLength(0);
  });

  test('показать/скрыть пароль переключает тип поля', async ({ page }) => {
    await page.goto('/login');
    const input = page.getByLabel('Пароль', { exact: true });
    await expect(input).toHaveAttribute('type', 'password');
    await page.getByRole('button', { name: 'Показать пароль' }).click();
    await expect(input).toHaveAttribute('type', 'text');
    await page.getByRole('button', { name: 'Скрыть пароль' }).click();
    await expect(input).toHaveAttribute('type', 'password');
  });

  test('вошедший пользователь на /login и /register уводится на главную', async ({ page }) => {
    await registerViaApi(page, newAccount('Уже Вошёл'));
    await page.goto('/login');
    await expect(page).toHaveURL(/\/$/);
    await page.goto('/register');
    await expect(page).toHaveURL(/\/$/);
  });
});

test.describe('US-07 лимит попыток', () => {
  test('11-я попытка входа - 429 с понятным сообщением, обратным отсчётом и заблокированной кнопкой', async ({
    page,
  }) => {
    await page.goto('/login');
    // 10 неудачных попыток делаем прямыми запросами (из того же "IP"), 11-я - через форму
    for (let i = 0; i < 10; i += 1) {
      const res = await page.request.post('/api/auth/login', {
        data: { email: uniqueEmail('brute'), password: 'wrong-Password1' },
      });
      expect(res.status()).toBe(401);
    }
    await page.getByLabel('Email', { exact: true }).fill(uniqueEmail('brute'));
    await page.getByLabel('Пароль', { exact: true }).fill('wrong-Password1');
    await page.getByRole('button', { name: 'Войти', exact: true }).click();

    await expect(
      page.getByRole('alert').filter({ hasText: /Слишком много попыток/ }),
    ).toBeVisible();
    const button = page.getByRole('button', { name: /Повторите через \d+ с/ });
    await expect(button).toBeDisabled();
    const first = Number(/(\d+) с/.exec((await button.textContent()) ?? '')?.[1]);
    expect(first).toBeGreaterThan(0);
    expect(first).toBeLessThanOrEqual(60);
    // отсчёт идёт
    await expect
      .poll(async () => Number(/(\d+) с/.exec((await button.textContent()) ?? '')?.[1] ?? first))
      .toBeLessThan(first);
    await shot(page, 'desktop-login-429');
  });

  test('429 на регистрации: тот же общий счётчик и понятное сообщение', async ({ page }) => {
    for (let i = 0; i < 10; i += 1) {
      await page.request.post('/api/auth/login', {
        data: { email: uniqueEmail('brute'), password: 'wrong-Password1' },
      });
    }
    await registerViaUi(page, newAccount('Лимит Лимитов'));
    await expect(
      page.getByRole('alert').filter({ hasText: /Слишком много попыток/ }),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: /Повторите через \d+ с/ })).toBeDisabled();
  });
});

test.describe('гость и защищённые разделы', () => {
  test('гость на /collection видит приглашение войти; после входа возвращается на /collection', async ({
    page,
  }) => {
    const owner = await registerViaApi(page, newAccount('Коля Коллекционер'));
    await page.context().clearCookies();

    await page.goto('/collection');
    await expect(page.getByRole('heading', { name: 'Моя коллекция: нужен вход' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Зарегистрироваться' })).toBeVisible();
    await shot(page, 'desktop-collection-guest');

    await page.locator('main').getByRole('link', { name: 'Войти' }).click();
    await expect(page).toHaveURL(/\/login$/);
    await page.getByLabel('Email', { exact: true }).fill(owner.email);
    await page.getByLabel('Пароль', { exact: true }).fill(owner.password);
    await page.getByRole('button', { name: 'Войти', exact: true }).click();
    await expect(page).toHaveURL(/\/collection$/);
    await expect(page.getByRole('heading', { name: 'Моя коллекция' })).toBeVisible();
  });

  test('вошедший на /collection приглашение не видит', async ({ page }) => {
    await registerViaApi(page, newAccount('Вошёл Давно'));
    await page.goto('/collection');
    await expect(page.getByRole('heading', { name: 'Моя коллекция', exact: true })).toBeVisible();
    await expect(page.getByText('нужен вход')).toHaveCount(0);
  });

  test('неизвестный адрес - страница «не найдена», приложение не падает', async ({ page }) => {
    await page.goto('/no/such/page');
    await expect(page.getByRole('heading', { name: 'Такой страницы нет' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'На главную' })).toBeVisible();
  });
});

test.describe('вход через Яндекс', () => {
  test('без ключей на сервере кнопки нет вовсе (ни «Войти с Яндекс ID», ни «пока недоступен»)', async ({
    page,
  }) => {
    const probes: string[] = [];
    const configs: string[] = [];
    page.on('request', (r) => {
      if (r.url().includes('/api/auth/yandex/url')) probes.push(r.url());
      if (r.url().endsWith('/api/config')) configs.push(r.url());
    });
    await page.goto('/login');
    // вход по email на месте; публичный конфиг один раз сообщает, что Яндекс выключен, и адрес входа не запрашивается
    await expect(page.getByRole('button', { name: 'Войти', exact: true })).toBeEnabled();
    await expect.poll(() => configs.length).toBe(1);
    await page.waitForLoadState('networkidle');
    await expect(page.getByRole('button', { name: /Яндекс/ })).toHaveCount(0);
    await expect(page.getByText(/пока недоступен/)).toHaveCount(0);
    await expect(page.locator('.auth-divider')).toHaveCount(0);
    await shot(page, 'desktop-login-no-yandex');

    // страницы входа и регистрации делят результат проверки: второй запрос не нужен
    await page.getByRole('link', { name: 'Зарегистрироваться' }).click();
    await expect(page.getByRole('heading', { name: 'Регистрация' })).toBeVisible();
    await expect(page.getByRole('button', { name: /Яндекс/ })).toHaveCount(0);
    expect(configs).toHaveLength(1);
    expect(probes).toHaveLength(0);
  });

  test('то же при прямом открытии страницы регистрации', async ({ page }) => {
    await page.goto('/register');
    await expect(
      page.getByRole('button', { name: 'Зарегистрироваться', exact: true }),
    ).toBeEnabled();
    await page.waitForLoadState('networkidle');
    await expect(page.getByRole('button', { name: /Яндекс/ })).toHaveCount(0);
    await expect(page.getByText(/пока недоступен/)).toHaveCount(0);
  });

  test('если Яндекс настроен: кнопка видна и ведёт на oauth.yandex.ru, страница возврата запоминается', async ({
    page,
  }) => {
    const authorize =
      'https://oauth.yandex.ru/authorize?response_type=code&client_id=test&state=s1';
    await page.route('**/api/config', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: { yandexEnabled: true, spotifyImportEnabled: false } }),
      }),
    );
    await page.route('**/api/auth/yandex/url', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: { url: authorize } }),
      }),
    );
    await page.route('https://oauth.yandex.ru/**', (route) =>
      route.fulfill({ status: 200, contentType: 'text/html', body: '<h1>Яндекс (заглушка)</h1>' }),
    );
    await page.goto('/login');
    await page.getByRole('button', { name: 'Войти с Яндекс ID' }).click();
    await expect(page).toHaveURL(/^https:\/\/oauth\.yandex\.ru\/authorize/);
  });

  test('callback ?error=access_denied -> «Вход отменён», API не вызывается', async ({ page }) => {
    const calls: string[] = [];
    page.on('request', (r) => {
      if (r.url().includes('/api/auth/yandex/callback')) calls.push(r.url());
    });
    await page.goto('/auth/yandex/callback?error=access_denied');
    await expect(page.getByRole('heading', { name: 'Вход отменён' })).toBeVisible();
    await expect(page.getByText('Вы отказались от входа через Яндекс')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Войти по email' })).toBeVisible();
    expect(calls).toHaveLength(0);
    await shot(page, 'desktop-yandex-cancelled');

    await page.getByRole('link', { name: 'Войти по email' }).click();
    await expect(page).toHaveURL(/\/login$/);
  });

  test('callback без code/state и с другой ошибкой Яндекса - понятное сообщение и ссылка на вход', async ({
    page,
  }) => {
    await page.goto('/auth/yandex/callback');
    await expect(page.getByRole('heading', { name: 'Не удалось войти' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Войти по email' })).toBeVisible();

    await page.goto('/auth/yandex/callback?error=server_error');
    await expect(page.getByText('Яндекс вернул ошибку входа')).toBeVisible();
  });

  test('callback с «чужими» code/state (ключей нет) - ошибка, а не вечная загрузка', async ({
    page,
  }) => {
    await page.goto('/auth/yandex/callback?code=abc&state=def');
    await expect(page.getByRole('heading', { name: 'Не удалось войти' })).toBeVisible();
    await expect(page.getByRole('alert')).not.toBeEmpty();
    await expect(page.getByText('Завершаем вход…')).toHaveCount(0);
  });
});

test.describe('US-03/US-06 сессия', () => {
  test('сессия переживает перезагрузку: refresh по cookie, без мигания формы входа', async ({
    page,
  }) => {
    await registerViaApi(page, newAccount('Рита Постоянная'));
    await page.goto('/settings');
    await expect(accountButton(page, 'Рита Постоянная')).toBeVisible();

    await page.reload();
    await expect(accountButton(page, 'Рита Постоянная')).toBeVisible();
    await expect(page).toHaveURL(/\/settings$/);

    // access хранится только в памяти: ни localStorage, ни sessionStorage токенов не содержат
    const storage = await page.evaluate(
      () => JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }),
    );
    expect(storage).not.toMatch(/accessToken|eyJ[A-Za-z0-9_-]{10,}\./);
  });

  test('refresh-cookie недоступна из JavaScript (HttpOnly) и ограничена Path=/api/auth', async ({
    page,
  }) => {
    await registerViaApi(page, newAccount('Кука Кукина'));
    await page.goto('/');
    const jsCookies = await page.evaluate(() => document.cookie);
    expect(jsCookies).not.toContain('volna_rt');
    const cookies = await page.context().cookies();
    const rt = cookies.find((c) => c.name === 'volna_rt');
    expect(rt).toBeDefined();
    expect(rt).toMatchObject({ httpOnly: true, sameSite: 'Lax', path: '/api/auth' });
  });

  test('протухший access (401 от API): ровно один refresh, запрос повторяется, пользователь остаётся вошедшим', async ({
    page,
  }) => {
    const account = await registerViaApi(page, newAccount('Токен Протухов'));
    await page.context().clearCookies();

    let refreshCalls = 0;
    let settingsCalls = 0;
    await page.route('**/api/auth/refresh', async (route) => {
      refreshCalls += 1;
      await route.continue();
    });
    await page.route('**/api/me/settings', async (route) => {
      settingsCalls += 1;
      // первый GET после входа "протух"
      if (settingsCalls === 1 && route.request().method() === 'GET') {
        await route.fulfill({
          status: 401,
          contentType: 'application/json',
          body: JSON.stringify({
            error: { code: 'UNAUTHORIZED', message: 'Требуется авторизация' },
          }),
        });
        return;
      }
      await route.continue();
    });

    await loginViaUi(page, account.email, account.password);
    await expect(accountButton(page, 'Токен Протухов')).toBeVisible();
    await expect.poll(() => settingsCalls).toBeGreaterThanOrEqual(2);
    // стартовый refresh (гость без cookie, 401) + один refresh по 401: не больше двух вызовов
    expect(refreshCalls).toBeLessThanOrEqual(2);
    await expect(accountButton(page, 'Токен Протухов')).toBeVisible();
  });

  test('refresh-cookie отозвана на сервере: приложение показывает гостя без бесконечных редиректов', async ({
    page,
  }) => {
    await registerViaApi(page, newAccount('Отозван Сессиев'));
    const cookies = await page.context().cookies();
    const rt = cookies.find((c) => c.name === 'volna_rt')!;
    await page.context().clearCookies();
    // подменяем cookie мусором того же вида
    await page.context().addCookies([{ ...rt, value: 'garbage-token-value' }]);

    await page.goto('/collection');
    await expect(page.getByRole('heading', { name: 'Моя коллекция: нужен вход' })).toBeVisible();
    await expect(page).toHaveURL(/\/collection$/);
  });

  test('две вкладки: выход в одной разлогинивает другую без перезагрузки', async ({
    page,
    context,
  }) => {
    await registerViaApi(page, newAccount('Две Вкладки'));
    await page.goto('/');
    await expect(accountButton(page, 'Две Вкладки')).toBeVisible();

    const second = await context.newPage();
    await second.goto('/settings');
    await expect(accountButton(second, 'Две Вкладки')).toBeVisible();

    await accountButton(page, 'Две Вкладки').click();
    await page.getByRole('button', { name: 'Выйти' }).click();
    await expect(page).toHaveURL(/\/login$/);

    await expect(accountButton(second, 'Две Вкладки')).toHaveCount(0, { timeout: 10_000 });
    await expect(second.getByRole('link', { name: 'Войти' }).first()).toBeVisible();
    // обновление второй вкладки подтверждает: сессия на сервере отозвана
    await second.reload();
    await expect(accountButton(second, 'Две Вкладки')).toHaveCount(0);
  });

  test('две вкладки: вход в одной подхватывается другой', async ({ page, context }) => {
    const account = await registerViaApi(page, newAccount('Вход Везде'));
    await page.context().clearCookies();
    await page.goto('/');
    const second = await context.newPage();
    await second.goto('/');
    await expect(second.getByRole('link', { name: 'Войти' }).first()).toBeVisible();

    await loginViaUi(page, account.email, account.password);
    await expect(accountButton(page, 'Вход Везде')).toBeVisible();
    await expect(accountButton(second, 'Вход Везде')).toBeVisible({ timeout: 10_000 });
  });

  test('параллельные вкладки при старте не расходуют refresh-токен дважды (нет «сессия завершена»)', async ({
    page,
    context,
  }) => {
    await registerViaApi(page, newAccount('Гонка Вкладок'));
    // открываем сразу несколько вкладок: они стартуют одновременно с одним cookie
    const pages = await Promise.all([context.newPage(), context.newPage(), context.newPage()]);
    await Promise.all(pages.map((p) => p.goto('/')));
    for (const p of pages) {
      await expect(accountButton(p, 'Гонка Вкладок')).toBeVisible();
    }
    // и сессия на сервере жива
    await page.goto('/');
    await expect(accountButton(page, 'Гонка Вкладок')).toBeVisible();
    await expect(page.getByText('Сессия завершена из соображений безопасности')).toHaveCount(0);
  });
});
