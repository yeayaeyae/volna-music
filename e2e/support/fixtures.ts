import { randomInt } from 'node:crypto';
import { expect, test as base, type BrowserContext, type Page } from '@playwright/test';

export const PASSWORD = 'Passw0rd-e2e';

/** Уникальный email: тесты не зависят от данных в БД и друг от друга. */
export function uniqueEmail(prefix = 'user'): string {
  return `${prefix}.${Date.now().toString(36)}${randomInt(1_000_000).toString(36)}@e2e.test`;
}

interface Fixtures {
  /** "IP клиента" для rate limit: API запущен с TRUST_PROXY=1 и берёт его из X-Forwarded-For. */
  clientIp: string;
}

export const test = base.extend<Fixtures>({
  // Playwright требует деструктуризации первым аргументом
  // eslint-disable-next-line no-empty-pattern
  clientIp: async ({}, use) => {
    await use(`10.${randomInt(1, 255)}.${randomInt(0, 256)}.${randomInt(1, 255)}`);
  },
  extraHTTPHeaders: async ({ clientIp }, use) => {
    await use({ 'X-Forwarded-For': clientIp });
  },
  // Шрифты плеера идут с Google Fonts. extraHTTPHeaders добавляет X-Forwarded-For и к чужим origin,
  // из-за чего CORS-preflight шрифтов падает и в консоли появляются ошибки; к тому же тестам не нужна сеть.
  // Отдаём пустой CSS: плеер использует запасные шрифты.
  context: async ({ context }, use) => {
    await context.route('https://fonts.googleapis.com/**', (route) =>
      route.fulfill({ status: 200, contentType: 'text/css', body: '' }),
    );
    // Приложение у гостя без признака сессии не вызывает /auth/refresh. Тесты входят прямыми вызовами API
    // (cookie есть, localStorage пуст), поэтому один раз на вкладку ставим признак, как после входа в UI.
    // Дальше им управляет само приложение (выход снимает). Тест гостя снимает признак своим init-скриптом.
    await grantSessionHint(context);
    await use(context);
  },
});

export { expect };

/** Признак «здесь был вход» для контекста, созданного вручную (browser.newContext), как в фикстуре context. */
export async function grantSessionHint(context: BrowserContext): Promise<void> {
  await context.addInitScript(() => {
    try {
      if (sessionStorage.getItem('e2e:hint-set')) return;
      sessionStorage.setItem('e2e:hint-set', '1');
      localStorage.setItem('volna:had-session', '1');
    } catch {
      /* about:blank и т.п. */
    }
  });
}

/** После выхода в UI признак снят; новый пользователь, вошедший прямым вызовом API, должен его вернуть. */
export async function restoreSessionHint(page: Page): Promise<void> {
  await page.evaluate(() => localStorage.setItem('volna:had-session', '1'));
}

export interface Account {
  email: string;
  password: string;
  displayName: string;
}

export function newAccount(displayName = 'Аня Тестова'): Account {
  return { email: uniqueEmail(), password: PASSWORD, displayName };
}

/** Регистрация прямым вызовом API (cookie попадает в контекст браузера). Быстрее, чем через форму. */
export async function registerViaApi(page: Page, account = newAccount()): Promise<Account> {
  const res = await page.request.post('/api/auth/register', { data: account });
  expect(res.status(), await res.text()).toBe(201);
  return account;
}

/** Регистрация через форму /register. */
export async function registerViaUi(page: Page, account = newAccount()): Promise<Account> {
  await page.goto('/register');
  await page.getByLabel('Email', { exact: true }).fill(account.email);
  await page.getByLabel('Имя', { exact: true }).fill(account.displayName);
  await page.getByLabel('Пароль', { exact: true }).fill(account.password);
  await page.getByRole('button', { name: 'Зарегистрироваться' }).click();
  return account;
}

export async function loginViaUi(page: Page, email: string, password: string): Promise<void> {
  await page.goto('/login');
  await page.getByLabel('Email', { exact: true }).fill(email);
  await page.getByLabel('Пароль', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Войти', exact: true }).click();
}

export function accountButton(page: Page, displayName: string) {
  return page.getByRole('button', { name: `Аккаунт: ${displayName}` });
}

export async function logoutViaUi(page: Page, displayName: string): Promise<void> {
  await accountButton(page, displayName).click();
  await page.getByRole('button', { name: 'Выйти' }).click();
  await expect(page).toHaveURL(/\/login$/);
}
