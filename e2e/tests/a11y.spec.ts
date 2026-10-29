// Доступность: клавиатура (Tab, видимый фокус, ловушка фокуса в диалогах) и axe-core (critical/serious).
import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { makeWav } from '../support/audio';
import {
  PASSWORD,
  expect,
  newAccount,
  registerViaApi,
  test,
  uniqueEmail,
} from '../support/fixtures';

/** Описание элемента с фокусом: роль/имя для сообщений об ошибках. */
async function focusInfo(page: Page) {
  return page.evaluate(() => {
    const el = document.activeElement as HTMLElement | null;
    if (!el || el === document.body) return null;
    const cs = getComputedStyle(el);
    const label =
      el.getAttribute('aria-label') ||
      (el as HTMLInputElement).labels?.[0]?.textContent ||
      el.textContent ||
      el.tagName;
    const outlineVisible =
      cs.outlineStyle !== 'none' &&
      parseFloat(cs.outlineWidth) > 0 &&
      cs.outlineColor !== 'transparent';
    const shadowVisible = cs.boxShadow !== 'none' && cs.boxShadow !== '';
    const wrapper = el.closest('label, .password-wrap, .segmented__item, .swatch, .custom-color');
    const wrapperCs = wrapper ? getComputedStyle(wrapper) : null;
    const wrapperOutline =
      !!wrapperCs && wrapperCs.outlineStyle !== 'none' && parseFloat(wrapperCs.outlineWidth) > 0;
    return {
      tag: el.tagName,
      type: (el as HTMLInputElement).type ?? '',
      label: label.trim().slice(0, 50),
      visibleFocus: outlineVisible || shadowVisible || wrapperOutline,
    };
  });
}

async function tabThrough(page: Page, max = 40) {
  const seen: NonNullable<Awaited<ReturnType<typeof focusInfo>>>[] = [];
  for (let i = 0; i < max; i += 1) {
    await page.keyboard.press('Tab');
    const info = await focusInfo(page);
    if (!info) break;
    seen.push(info);
  }
  return seen;
}

test.describe('клавиатура', () => {
  test('форма входа: Tab идёт в логичном порядке email -> пароль -> показать -> Войти -> регистрация (кнопки Яндекса без ключей нет)', async ({
    page,
  }) => {
    await page.goto('/login');
    await page.getByLabel('Email', { exact: true }).focus();
    const order: string[] = [];
    for (let i = 0; i < 5; i += 1) {
      const info = await focusInfo(page);
      order.push(info?.label ?? '?');
      await page.keyboard.press('Tab');
    }
    expect(order[0]).toMatch(/Email/);
    expect(order[1]).toMatch(/Пароль/);
    expect(order[2]).toMatch(/Показать пароль/);
    expect(order[3]).toMatch(/Войти/);
    expect(order[4]).toMatch(/Зарегистрироваться/);
  });

  test('вход только с клавиатуры: ввод и Enter в поле пароля отправляют форму', async ({
    page,
  }) => {
    const account = await registerViaApi(page, newAccount('Клавиша Клавишева'));
    await page.context().clearCookies();
    await page.goto('/login');
    await page.getByLabel('Email', { exact: true }).focus();
    await page.keyboard.type(account.email);
    await page.keyboard.press('Tab');
    await page.keyboard.type(account.password);
    await page.keyboard.press('Enter');
    await expect(page.getByRole('button', { name: 'Аккаунт: Клавиша Клавишева' })).toBeVisible();
  });

  test('у всех элементов формы входа и регистрации виден фокус', async ({ page }) => {
    for (const url of ['/login', '/register']) {
      await page.goto(url);
      const seen = await tabThrough(page, 18);
      const bad = seen.filter((s) => !s.visibleFocus).map((s) => `${s.tag}:${s.label}`);
      expect(bad, `${url}: элементы без видимого фокуса`).toEqual([]);
    }
  });

  test('у навигации, меню аккаунта, плеера и настроек виден фокус', async ({ page }) => {
    await registerViaApi(page, newAccount('Фокус Фокусов'));
    await page.goto('/settings');
    const seen = await tabThrough(page, 45);
    const bad = seen.filter((s) => !s.visibleFocus).map((s) => `${s.tag}[${s.type}]:${s.label}`);
    expect(bad, `элементы без видимого фокуса: ${bad.join(', ')}`).toEqual([]);
  });

  test('меню аккаунта: Enter открывает, Escape закрывает, фокус возвращается на кнопку', async ({
    page,
  }) => {
    await registerViaApi(page, newAccount('Меню Клавиш'));
    await page.goto('/');
    const trigger = page.getByRole('button', { name: 'Аккаунт: Меню Клавиш' });
    await trigger.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('button', { name: 'Выйти' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('button', { name: 'Выйти' })).toHaveCount(0);
    await expect(trigger).toBeFocused();
  });

  test('диалог подтверждения: фокус на «Отмена», Tab не уходит за диалог, Escape закрывает и возвращает фокус', async ({
    page,
  }) => {
    await page.goto('/settings');
    const opener = page.getByRole('button', { name: 'Сбросить' });
    await opener.focus();
    await page.keyboard.press('Enter');
    const dialog = page.getByRole('alertdialog');
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Отмена' })).toBeFocused();
    for (let i = 0; i < 6; i += 1) {
      await page.keyboard.press('Tab');
      // остальное приложение inert: фокус может уйти только в интерфейс браузера (activeElement = body)
      const leaked = await page.evaluate(() => {
        const a = document.activeElement;
        return !!a && a !== document.body && !a.closest('[role="alertdialog"]');
      });
      expect(leaked, `Tab #${i + 1} ушёл на страницу под диалогом`).toBe(false);
    }
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(opener).toBeFocused();
  });

  test('полноэкранный плеер: ловушка фокуса и возврат фокуса', async ({ page }) => {
    await page.goto('/local');
    await page.locator('input[type="file"]:not([webkitdirectory])').setInputFiles({
      name: 'a.wav',
      mimeType: 'audio/wav',
      buffer: makeWav({ seconds: 4, title: 'Focus Song', artist: 'Band' }),
    });
    await expect(page.locator('.track-row')).toHaveCount(1);
    await page.getByRole('button', { name: /Воспроизвести: Focus Song/ }).click();
    const opener = page.getByRole('button', { name: /Развернуть плеер:/ });
    await opener.focus();
    await page.keyboard.press('Enter');
    // тап по капсуле раскрывает остров; полный плеер открывает «Во весь экран»
    await page.getByRole('button', { name: 'Во весь экран' }).focus();
    await page.keyboard.press('Enter');
    const dialog = page.getByRole('dialog', { name: 'Плеер' });
    await expect(dialog).toBeVisible();
    for (let i = 0; i < 14; i += 1) {
      await page.keyboard.press('Tab');
      const leaked = await page.evaluate(() => {
        const a = document.activeElement;
        return !!a && a !== document.body && !a.closest('[role="dialog"]');
      });
      expect(leaked, `Tab #${i + 1} ушёл на страницу под плеером`).toBe(false);
    }
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(opener).toBeFocused();
  });

  test('ошибки формы: поля помечены aria-invalid и связаны с текстом ошибки через aria-describedby', async ({
    page,
  }) => {
    await page.goto('/login');
    await page.getByRole('button', { name: 'Войти', exact: true }).click();
    const email = page.getByLabel('Email', { exact: true });
    await expect(email).toHaveAttribute('aria-invalid', 'true');
    const describedBy = await email.getAttribute('aria-describedby');
    expect(describedBy).toBeTruthy();
    const text = await page.locator(`#${describedBy!.split(' ').at(-1)}`).innerText();
    expect(text.length).toBeGreaterThan(3);
  });

  test('ошибка входа озвучивается скринридером: сообщение в role="alert"', async ({ page }) => {
    await page.goto('/login');
    await page.getByLabel('Email', { exact: true }).fill(uniqueEmail());
    await page.getByLabel('Пароль', { exact: true }).fill(PASSWORD);
    await page.getByRole('button', { name: 'Войти', exact: true }).click();
    await expect(
      page.getByRole('alert').filter({ hasText: 'Неверный email или пароль' }),
    ).toBeVisible();
  });

  test('у страницы есть lang=ru, заголовок h1 и landmark main/nav', async ({ page }) => {
    await page.goto('/');
    expect(await page.evaluate(() => document.documentElement.lang)).toBe('ru');
    await expect(page.getByRole('main')).toHaveCount(1);
    await expect(page.getByRole('navigation', { name: 'Основная навигация' })).toHaveCount(1);
    await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
  });
});

const VIOLATION_LEVELS = ['critical', 'serious'];

async function axeViolations(page: Page, disable: string[] = ['label-content-name-mismatch']) {
  // label-content-name-mismatch вынесен в отдельный тест WCAG 2.5.3 (F-02), иначе он красит каждую страницу
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .disableRules(disable)
    .analyze();
  return results.violations
    .filter((v) => VIOLATION_LEVELS.includes(v.impact ?? ''))
    .map(
      (v) =>
        `${v.id} (${v.impact}): ${v.help} - ${v.nodes
          .slice(0, 3)
          .map((n) => `${n.target.join(' ')} [${n.any[0]?.message ?? ''}]`)
          .join(' | ')}`,
    );
}

test.describe('axe-core: critical/serious на ключевых страницах', () => {
  for (const [name, url] of [
    ['главная', '/'],
    ['вход', '/login'],
    ['регистрация', '/register'],
    ['мои файлы (пусто)', '/local'],
    ['оформление', '/settings'],
    ['коллекция (гость)', '/collection'],
    ['Яндекс: отмена', '/auth/yandex/callback?error=access_denied'],
  ] as const) {
    test(`${name}: тёмная тема`, async ({ page }) => {
      await page.goto(url);
      await page.waitForLoadState('networkidle');
      expect(await axeViolations(page)).toEqual([]);
    });

    test(`${name}: светлая тема`, async ({ page }) => {
      await page.addInitScript(() => {
        localStorage.setItem(
          'volna:ui-settings',
          JSON.stringify({
            version: 1,
            theme: 'light',
            accent: '#6d4aff',
            background: { type: 'solid' },
            fontSize: 'm',
            density: 'normal',
          }),
        );
      });
      await page.goto(url);
      await page.waitForLoadState('networkidle');
      expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBe('light');
      expect(await axeViolations(page)).toEqual([]);
    });
  }

  const addAxeTracks = async (page: Page) => {
    await page.goto('/local');
    await page.locator('input[type="file"]:not([webkitdirectory])').setInputFiles([
      {
        name: 'a.wav',
        mimeType: 'audio/wav',
        buffer: makeWav({ seconds: 4, title: 'Axe Song', artist: 'Axe Band' }),
      },
      {
        name: 'b.wav',
        mimeType: 'audio/wav',
        buffer: makeWav({ seconds: 4, title: 'Axe Two', artist: 'Axe Band', freq: 300 }),
      },
    ]);
    await expect(page.locator('.track-row')).toHaveCount(2);
  };

  test('мои файлы со списком и мини-плеером (ничего не играет)', async ({ page }) => {
    await addAxeTracks(page);
    expect(await axeViolations(page)).toEqual([]);
  });

  // F-03 (исправлено): название играющего трека рисуется --accent-text, доведённым до контраста 4.5:1
  test('мои файлы: строка играющего трека имеет достаточный контраст', async ({ page }) => {
    await addAxeTracks(page);
    await page
      .getByRole('button', { name: /Воспроизвести: Axe/ })
      .first()
      .click();
    await expect(page.locator('.track-row--current')).toHaveCount(1);
    expect(await axeViolations(page)).toEqual([]);
  });

  test('полноэкранный плеер без нарушений axe', async ({ page }) => {
    await addAxeTracks(page);
    await page
      .getByRole('button', { name: /Воспроизвести: Axe/ })
      .first()
      .click();
    await page.getByRole('button', { name: /Развернуть плеер:/ }).click();
    await page.getByRole('button', { name: 'Во весь экран' }).click();
    await expect(page.getByRole('dialog', { name: 'Плеер' })).toBeVisible();
    // ждём конца анимации раскрытия: во время неё содержимое полупрозрачно и контраст считается неверно
    await expect(page.getByRole('dialog', { name: 'Плеер' })).toHaveAttribute(
      'data-settled',
      'true',
    );
    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .disableRules(['label-content-name-mismatch'])
      .include('.full-player')
      .analyze();
    expect(
      results.violations
        .filter((v) => VIOLATION_LEVELS.includes(v.impact ?? ''))
        .map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`),
    ).toEqual([]);
  });

  test('вошедший пользователь: меню аккаунта и страница оформления с картинкой/градиентом', async ({
    page,
  }) => {
    await registerViaApi(page, newAccount('Аксе Аксеев'));
    await page.goto('/settings');
    await page.getByRole('button', { name: 'Аккаунт: Аксе Аксеев' }).click();
    expect(await axeViolations(page)).toEqual([]);
    await page.keyboard.press('Escape');
    await page.locator('label.segmented__item', { hasText: 'Градиент' }).click();
    await page.getByRole('button', { name: 'Закат' }).click();
    expect(await axeViolations(page)).toEqual([]);
  });
});

test.describe('WCAG 2.5.3: видимый текст входит в доступное имя', () => {
  // F-02 (исправлено): имя кнопок мини-плеера и строк треков собирается из содержимого, у аккаунта нет видимого текста
  test('мини-плеер и кнопка аккаунта', async ({ page }) => {
    await registerViaApi(page, newAccount('Имя Видимое'));
    await page.goto('/');
    await expect(page.getByRole('button', { name: 'Аккаунт: Имя Видимое' })).toBeVisible();
    const results = await new AxeBuilder({ page })
      .withRules(['label-content-name-mismatch'])
      .analyze();
    expect(results.violations.map((v) => v.nodes.map((n) => n.target.join(' ')))).toEqual([]);
  });

  test('строки «Моих файлов» и мини-плеер с треком', async ({ page }) => {
    await page.goto('/local');
    await page.locator('input[type="file"]:not([webkitdirectory])').setInputFiles({
      name: 'l.wav',
      mimeType: 'audio/wav',
      buffer: makeWav({ seconds: 4, title: 'Label Song', artist: 'Label Band' }),
    });
    const play = page.getByRole('button', { name: /^Воспроизвести: Label Song/ });
    await expect(play).toBeVisible();
    await play.click();
    // во время воспроизведения действие меняется на «Пауза», но имя по-прежнему содержит видимый текст
    await expect(page.getByRole('button', { name: /^Пауза: Label Song/ })).toBeVisible();
    const results = await new AxeBuilder({ page })
      .withRules(['label-content-name-mismatch'])
      .analyze();
    expect(results.violations.map((v) => v.nodes.map((n) => n.target.join(' ')))).toEqual([]);
  });
});
