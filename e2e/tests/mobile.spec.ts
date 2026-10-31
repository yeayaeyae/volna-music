// Мобильная ширина 360x740: нижняя навигация, мини-плеер, отсутствие горизонтального скролла, полноэкранный плеер.
import type { Page } from '@playwright/test';
import { makeMp3, makeWav } from '../support/audio';
import { accountButton, expect, newAccount, registerViaApi, test } from '../support/fixtures';
import { audioState, installAudioSpy } from '../support/player';
import { shot } from '../support/shots';

test.use({
  viewport: { width: 360, height: 740 },
  isMobile: true,
  hasTouch: true,
  deviceScaleFactor: 2,
});

const wav = (name: string, title: string, freq: number) => ({
  name,
  mimeType: 'audio/wav',
  buffer: makeWav({ seconds: 8, title, artist: 'Mobile Band', freq }),
});

async function addTracks(page: Page) {
  await page.goto('/local');
  await page.locator('input[type="file"]:not([webkitdirectory])').setInputFiles([
    wav('m1.wav', 'Mobile One', 440),
    wav('m2.wav', 'Mobile Two', 550),
    {
      name: 'm3.mp3',
      mimeType: 'audio/mpeg',
      buffer: makeMp3({
        seconds: 5,
        title: 'Очень длинное название трека для проверки обрезки текста на узком экране',
        artist: 'Исполнитель с очень длинным именем для проверки',
      }),
    },
  ]);
  await expect(page.locator('.track-row')).toHaveCount(3);
}

const hOverflow = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

const box = async (page: Page, selector: string) => {
  const b = await page.locator(selector).first().boundingBox();
  if (!b) throw new Error(`нет бокса у ${selector}`);
  return b;
};

test.describe('360x740: навигация и плеер', () => {
  test('нижняя навигация видна, 5 пунктов, не перекрывает мини-плеер и края экрана', async ({
    page,
  }) => {
    await page.goto('/');
    // остров появляется при первом запуске трека: для проверки раскладки включаем локальный файл
    await addTracks(page);
    await page.getByRole('button', { name: /Воспроизвести: Mobile One/ }).click();
    await expect(page.locator('.mini-player')).toBeVisible();
    const nav = page.getByRole('navigation', { name: 'Основная навигация' });
    await expect(nav).toBeVisible();
    const links = nav.getByRole('link');
    await expect(links).toHaveCount(5);
    for (const name of ['Главная', 'Поиск', 'Коллекция', 'Мои файлы', 'Перенос']) {
      await expect(nav.getByRole('link', { name })).toBeVisible();
    }

    const navBox = await box(page, '.sidebar');
    const playerBox = await box(page, '.mini-player');
    const vh = page.viewportSize()!.height;
    // навигация прижата к низу экрана, остров плавает над ней, пересечения нет
    expect(playerBox.y + playerBox.height).toBeLessThanOrEqual(navBox.y + 1);
    expect(navBox.y + navBox.height).toBeLessThanOrEqual(vh + 1);
    expect(navBox.width).toBeGreaterThanOrEqual(359);
    await shot(page, 'mobile-home');
  });

  test('нижняя навигация остаётся на месте при прокрутке; последний элемент страницы не скрыт под панелями', async ({
    page,
  }) => {
    await addTracks(page);
    await page.getByRole('button', { name: /Воспроизвести: Mobile One/ }).click();
    // «Оформление» теперь под шестерёнкой в шапке; переход клиентский, плеер не пересоздаётся
    await page.locator('.topbar').getByRole('link', { name: 'Оформление' }).click();
    await expect(page.getByRole('heading', { name: 'Оформление' })).toBeVisible();
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    const navBox = await box(page, '.sidebar');
    const vh = page.viewportSize()!.height;
    const playerBox = await box(page, '.mini-player');
    expect(playerBox.y + playerBox.height).toBeLessThanOrEqual(navBox.y + 1);
    expect(navBox.y + navBox.height).toBeLessThanOrEqual(vh + 1);

    const last = await box(page, 'button:has-text("Сбросить")');
    expect(
      last.y + last.height,
      'кнопка «Сбросить» перекрыта нижней навигацией или островом',
    ).toBeLessThanOrEqual(Math.min(navBox.y, playerBox.y) + 1);
  });

  test('цели нажатия в навигации и мини-плеере не меньше 44 px', async ({ page }) => {
    await addTracks(page);
    await page
      .getByRole('button', { name: /Воспроизвести: Mobile/ })
      .first()
      .click();
    const mini = page.getByRole('contentinfo', { name: 'Плеер' });
    // свёрнутый остров на телефоне: капсула и кнопка паузы; назад/вперёд - в раскрытой карточке
    const targets = [
      ...(await page.locator('.nav-link').all()),
      mini.getByRole('button', { name: /Развернуть плеер/ }),
      mini.getByRole('button', { name: /Пауза|Воспроизвести/ }),
    ];
    const small: string[] = [];
    for (const t of targets) {
      const b = await t.boundingBox();
      if (!b) continue;
      if (b.width < 44 || b.height < 44) {
        small.push(
          `${(await t.textContent())?.trim() || (await t.getAttribute('aria-label'))}: ${Math.round(b.width)}x${Math.round(b.height)}`,
        );
      }
    }
    expect(small, `мелкие цели нажатия: ${small.join('; ')}`).toEqual([]);

    // раскрытая карточка: все кнопки управления тоже не меньше 44 px
    await mini.getByRole('button', { name: /Развернуть плеер/ }).click();
    await mini.getByRole('button', { name: 'Свернуть мини-плеер' }).waitFor();
    await page.waitForTimeout(700); // конец анимации раскрытия
    const cardSmall: string[] = [];
    for (const name of [
      'Предыдущий трек',
      /Пауза|Воспроизвести/,
      'Следующий трек',
      'Перемешать',
      /Повтор/,
      'Свернуть мини-плеер',
      'Во весь экран',
      /Текст/,
    ]) {
      const b = await mini.getByRole('button', { name }).first().boundingBox();
      if (b && (b.width < 44 || b.height < 44)) {
        cardSmall.push(`${String(name)}: ${Math.round(b.width)}x${Math.round(b.height)}`);
      }
    }
    expect(cardSmall, `мелкие цели в карточке: ${cardSmall.join('; ')}`).toEqual([]);
  });

  test('нет горизонтального скролла на всех экранах', async ({ page }) => {
    const urls = [
      '/',
      '/search',
      '/collection',
      '/settings',
      '/login',
      '/register',
      '/auth/yandex/callback?error=access_denied',
      '/no/such/page',
    ];
    for (const url of urls) {
      await page.goto(url);
      await page.waitForLoadState('networkidle');
      expect(await hOverflow(page), `горизонтальный скролл на ${url}`).toBeLessThanOrEqual(0);
    }
    await addTracks(page);
    expect(await hOverflow(page), 'горизонтальный скролл на /local со списком').toBeLessThanOrEqual(
      0,
    );
  });

  test('нет горизонтального скролла при крупном шрифте L и компактной плотности', async ({
    page,
  }) => {
    await page.goto('/settings');
    await page
      .getByRole('group', { name: 'Размер шрифта' })
      .locator('label', { hasText: /^L$/ })
      .click();
    await page
      .getByRole('group', { name: 'Плотность' })
      .locator('label', { hasText: 'Компактная' })
      .click();
    for (const url of ['/settings', '/login', '/register', '/local']) {
      await page.goto(url);
      expect(await hOverflow(page), url).toBeLessThanOrEqual(0);
    }
    await expect(page.getByRole('navigation', { name: 'Основная навигация' })).toBeVisible();
    // подписи навигации не выходят за пределы пунктов
    const overflowing = await page.evaluate(
      () =>
        [...document.querySelectorAll('.nav-link')].filter(
          (el) => el.scrollWidth > el.clientWidth + 1,
        ).length,
    );
    expect(overflowing).toBe(0);
  });

  test('список «Мои файлы»: длинные названия обрезаются, кнопки удаления доступны, скролла вбок нет', async ({
    page,
  }) => {
    await installAudioSpy(page);
    await addTracks(page);
    expect(await hOverflow(page)).toBeLessThanOrEqual(0);
    const row = page.locator('.track-row').filter({ hasText: 'Очень длинное' });
    const rb = (await row.boundingBox())!;
    expect(rb.x + rb.width).toBeLessThanOrEqual(361);
    const del = row.getByRole('button', { name: /Удалить:/ });
    const db = (await del.boundingBox())!;
    expect(db.x + db.width).toBeLessThanOrEqual(360);
    expect(db.width).toBeGreaterThanOrEqual(40);
    await shot(page, 'mobile-local-list');
  });

  test('полноэкранный плеер: открывается из мини-плеера, показывает трек и управление, закрывается', async ({
    page,
  }) => {
    await installAudioSpy(page);
    await addTracks(page);
    await page.getByRole('button', { name: /Воспроизвести: Mobile Two/ }).click();
    await expect.poll(async () => (await audioState(page))?.paused).toBe(false);
    await shot(page, 'mobile-local-playing');

    await page.getByRole('button', { name: /Развернуть плеер: Mobile Two/ }).click();
    await page.getByRole('button', { name: 'Во весь экран' }).click();
    const full = page.getByRole('dialog', { name: 'Плеер' });
    await expect(full).toBeVisible();
    await expect(full.getByText('Mobile Two')).toBeVisible();
    await expect(full.getByRole('slider', { name: 'Перемотка' })).toBeVisible();
    await expect(full.getByRole('button', { name: 'Следующий трек' })).toBeVisible();
    await expect(full.getByRole('button', { name: 'Перемешать' })).toBeVisible();
    await expect(full.getByRole('button', { name: /Повтор/ })).toBeVisible();
    await expect(full.getByRole('slider', { name: 'Громкость' })).toBeVisible();

    // оверлей занимает весь экран и без горизонтального скролла
    const fb = (await full.boundingBox())!;
    expect(fb.width).toBeGreaterThanOrEqual(359);
    expect(fb.height).toBeGreaterThanOrEqual(738);
    expect(await hOverflow(page)).toBeLessThanOrEqual(0);
    // все основные кнопки в пределах экрана
    for (const name of ['Предыдущий трек', 'Следующий трек', 'Свернуть плеер']) {
      const b = (await full.getByRole('button', { name }).boundingBox())!;
      expect(b.x).toBeGreaterThanOrEqual(0);
      expect(b.x + b.width).toBeLessThanOrEqual(360);
      expect(b.y + b.height).toBeLessThanOrEqual(740);
    }
    await shot(page, 'mobile-player-full');

    // управление из полноэкранного плеера работает
    await full.getByRole('button', { name: 'Следующий трек' }).click();
    await expect(full.locator('.full-player__title')).not.toHaveText('Mobile Two');
    await full.getByRole('button', { name: 'Пауза' }).click();
    await expect.poll(async () => (await audioState(page))?.paused).toBe(true);

    await full.getByRole('button', { name: 'Свернуть плеер' }).click();
    await expect(full).toHaveCount(0);
  });

  test('полноэкранный плеер закрывается по Escape, фокус возвращается на мини-плеер', async ({
    page,
  }) => {
    await addTracks(page);
    await page.getByRole('button', { name: /Воспроизвести: Mobile One/ }).click();
    const opener = page.getByRole('button', { name: /Развернуть плеер:/ });
    await opener.click();
    await page.getByRole('button', { name: 'Во весь экран' }).click();
    const full = page.getByRole('dialog', { name: 'Плеер' });
    await expect(full).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(full).toHaveCount(0);
    await expect(opener).toBeFocused();
  });

  test('пока ничего не играло, остров скрыт; после запуска трека появляется', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('.mini-player')).toHaveCount(0);
    await expect(page.getByText('Ничего не играет')).toHaveCount(0);
    await addTracks(page);
    await page.getByRole('button', { name: /Воспроизвести: Mobile One/ }).click();
    await expect(page.locator('.mini-player')).toBeVisible();
  });
});

test.describe('360x740: аккаунт и формы', () => {
  test('меню аккаунта помещается в экран, выход работает', async ({ page }) => {
    await registerViaApi(page, newAccount('Мобильный Юзер'));
    await page.goto('/');
    await accountButton(page, 'Мобильный Юзер').click();
    const panel = page.getByRole('group', { name: 'Аккаунт' });
    await expect(panel).toBeVisible();
    const b = (await panel.boundingBox())!;
    expect(b.x).toBeGreaterThanOrEqual(0);
    expect(b.x + b.width).toBeLessThanOrEqual(360);
    await shot(page, 'mobile-account-menu');
    await panel.getByRole('button', { name: 'Выйти' }).click();
    await expect(page).toHaveURL(/\/login$/);
  });

  test('формы входа и регистрации: поля и кнопки помещаются, кнопка отправки не перекрыта панелями', async ({
    page,
  }) => {
    for (const [url, button] of [
      ['/login', 'Войти'],
      ['/register', 'Зарегистрироваться'],
    ] as const) {
      await page.goto(url);
      const submit = page.getByRole('button', { name: button, exact: true });
      // прокручиваем страницу до упора: последний блок формы должен оказаться над нижней навигацией
      // (поллинг: сразу после goto страница ещё может сбросить прокрутку при завершении перехода)
      const navBox = await box(page, '.sidebar');
      await expect
        .poll(
          async () => {
            await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
            const lastBlock = await box(page, '.auth-switch');
            return lastBlock.y + lastBlock.height <= navBox.y + 1;
          },
          { message: `${url}: ссылка внизу формы под навигацией` },
        )
        .toBe(true);
      // и кнопка отправки не перекрыта фиксированными панелями (в её центре - сама кнопка)
      await submit.evaluate((el) => el.scrollIntoView({ block: 'center' }));
      const covered = await submit.evaluate((el) => {
        const r = el.getBoundingClientRect();
        const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
        return !top || !el.contains(top);
      });
      expect(covered, `${url}: кнопка перекрыта`).toBe(false);
      const sb = (await submit.boundingBox())!;
      expect(sb.x).toBeGreaterThanOrEqual(0);
      expect(sb.x + sb.width).toBeLessThanOrEqual(360);
      expect(sb.height).toBeGreaterThanOrEqual(40);
      await shot(page, url === '/login' ? 'mobile-login' : 'mobile-register');
    }
  });

  test('гость на /collection на мобильном: приглашение и кнопки видны', async ({ page }) => {
    await page.goto('/collection');
    await expect(page.getByRole('heading', { name: 'Моя коллекция: нужен вход' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Войти' }).last()).toBeInViewport();
    await shot(page, 'mobile-collection-guest');
  });

  test('страница оформления на мобильном: все блоки доступны, снимок для отчёта', async ({
    page,
  }) => {
    await page.goto('/settings');
    await expect(page.getByRole('heading', { name: 'Оформление' })).toBeVisible();
    await shot(page, 'mobile-settings');
    await page.getByRole('button', { name: 'Зелёный' }).click();
    await page.locator('label.segmented__item', { hasText: 'Светлая' }).click();
    await shot(page, 'mobile-settings-light');
    expect(await hOverflow(page)).toBeLessThanOrEqual(0);
  });
});

test.describe('360x740: подписи навигации', () => {
  // F-05 (исправлено): на 360 px подпись «Оформление» обрезается многоточием («Оформле…»)
  test('подписи нижней навигации читаются целиком', async ({ page }) => {
    await page.goto('/');
    const truncated = await page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>('.nav-link__label')]
        .filter((el) => el.scrollWidth > el.clientWidth + 1)
        .map((el) => el.textContent),
    );
    expect(truncated).toEqual([]);
  });
});
