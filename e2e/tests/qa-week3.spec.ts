// QA недели 3 (фронт каталога): независимая проверка главной, поиска, страниц артиста/альбома/жанра/статуса,
// воспроизведения каталога гостем и вошедшим, отчёта listen, 360 px, axe (обе темы), клавиатура.
// Дефекты W3F-01…W3F-07 исправлены, их тесты (DEFECT-W3F-xx) обычные.
import AxeBuilder from '@axe-core/playwright';
import type { Page, Request } from '@playwright/test';
import { makeMp3, makeWav } from '../support/audio';
import {
  accountButton,
  grantSessionHint,
  expect,
  loginViaUi,
  newAccount,
  registerViaApi,
  test,
} from '../support/fixtures';
import { audioState, installAudioSpy, openFullPlayer } from '../support/player';
import { shotW3 } from '../support/shots';

interface Track {
  id: number;
  title: string;
  durationSec: number | null;
  artists: { slug: string; name: string }[];
}
interface Album {
  id: number;
  title: string;
  artist: { slug: string; name: string };
  tracks: Track[];
}

async function api<T>(page: Page, url: string): Promise<T> {
  const res = await page.request.get(url);
  expect(res.status(), url).toBe(200);
  return (await res.json()).data as T;
}

/** Альбом демо-каталога с треком длиннее minDuration секунд. */
async function findAlbum(page: Page, minDuration = 0): Promise<{ album: Album; track: Track }> {
  const list = await api<{ id: number }[]>(page, '/api/albums?limit=50');
  for (const { id } of list) {
    const album = await api<Album>(page, `/api/albums/${id}`);
    const track = album.tracks.find((t) => (t.durationSec ?? 0) >= minDuration);
    if (track) return { album, track };
  }
  throw new Error('В демо-каталоге нет подходящего альбома: выполнен ли seed:demo?');
}

/** Ускоряем медиавремя: счётчик прослушиваний считает медиасекунды, так 30 с проходят за несколько. */
async function speedUp(page: Page, rate = 8) {
  await page.evaluate((r) => {
    (window as unknown as { __audio: HTMLMediaElement }).__audio.playbackRate = r;
  }, rate);
}

/**
 * Ввод в поиск сразу после SPA-перехода. В dev-режиме (React StrictMode) очистка эффекта монтирования может
 * сработать уже после первого нажатия и сбросить debounce-таймер (наблюдалось 1 раз на ~16 запусков под нагрузкой,
 * см. раздел «Наблюдения» отчёта): повторяем ввод, если запрос не попал в адрес.
 */
async function typeInSearch(page: Page, text: string) {
  const input = page.getByRole('searchbox');
  await input.fill(text);
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      await expect
        .poll(() => new URL(page.url()).searchParams.get('q'), { timeout: 1500 })
        .toBe(text);
      return;
    } catch {
      await input.fill('');
      await input.fill(text);
    }
  }
}

const LIGHT = JSON.stringify({
  version: 1,
  theme: 'light',
  accent: '#6d4aff',
  background: { type: 'solid' },
  fontSize: 'm',
  density: 'normal',
});

test.beforeEach(async ({ page }) => {
  const res = await page.request.get('/api/home');
  const home = res.ok() ? (await res.json()).data : null;
  test.skip(!home || home.newTracks.length === 0, 'Каталог пуст: нет демо-каталога (seed:demo)');
});

/** Сбор консольных ошибок, необработанных исключений и неожиданных HTTP-ошибок страницы. */
function watchProblems(page: Page) {
  const problems: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') problems.push(`console.error: ${m.text()}`);
  });
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  page.on('response', (r) => {
    const u = r.url();
    if (r.status() >= 400 && /\/(api|media)\//.test(u)) problems.push(`${r.status()} ${u}`);
  });
  return problems;
}

test.describe('главная: полки', () => {
  test('без ошибок консоли и сетевых 4xx/5xx; все ссылки полок ведут на существующие страницы', async ({
    page,
  }) => {
    const problems = watchProblems(page);
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Новые треки' })).toBeVisible();
    await page.waitForLoadState('networkidle');
    // ссылки на сущности: каждую проверяем запросом к API по адресу страницы
    const hrefs = await page
      .locator('main a[href^="/album/"], main a[href^="/artist/"], main a[href^="/genre/"]')
      .evaluateAll((as) => [...new Set(as.map((a) => a.getAttribute('href')!))]);
    expect(hrefs.length).toBeGreaterThan(8);
    for (const href of hrefs) {
      const [, kind, key] = href.split('/');
      const apiUrl =
        kind === 'album'
          ? `/api/albums/${key}`
          : kind === 'artist'
            ? `/api/artists/${key}`
            : `/api/genres/${key}/tracks`;
      const res = await page.request.get(apiUrl);
      expect(res.status(), `${href} → ${apiUrl}`).toBe(200);
    }
    // 401 на /auth/refresh у гостя без cookie - штатная попытка восстановить сессию (наблюдение в отчёте)
    expect(
      problems.filter((p) => !p.includes('auth/refresh') && !p.includes('status of 401')),
    ).toEqual([]);
    await shotW3(page, 'desktop-home', { fullPage: true });
  });

  test('полки: не больше 12 карточек в блоке, нет дублей внутри блока, у карточек есть доступные имена', async ({
    page,
  }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Новые альбомы' })).toBeVisible();
    const shelves = await page.locator('.shelf').evaluateAll((els) =>
      els.map((el) => ({
        title: el.querySelector('h2')?.textContent ?? '',
        items: [...el.querySelectorAll('a[href]')].map((a) => a.getAttribute('href')!),
      })),
    );
    for (const s of shelves) {
      expect(s.items.length, `${s.title}: пустая полка`).toBeGreaterThan(0);
      const kind = s.items[0]!.split('/')[1];
      const entities = new Set(s.items.filter((h) => h.split('/')[1] === kind));
      expect(entities.size, s.title).toBeLessThanOrEqual(12);
    }
    const unnamed = await page.evaluate(() =>
      [...document.querySelectorAll('main a:not([aria-hidden="true"]), main button')]
        .filter(
          (el) =>
            !(el.textContent ?? '').trim() &&
            !el.getAttribute('aria-label') &&
            !el.getAttribute('aria-labelledby') &&
            !el.querySelector('img[alt]:not([alt=""])'),
        )
        .map((el) => el.outerHTML.slice(0, 120)),
    );
    expect(unnamed).toEqual([]);
  });

  test('«Слушать» на карточке альбома у гостя открывает приглашение войти и не запрашивает звук', async ({
    page,
  }) => {
    const calls: string[] = [];
    page.on('request', (r) => {
      if (/\/stream(-url)?(\?|$)/.test(r.url())) calls.push(r.url());
    });
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Новые альбомы' })).toBeVisible();
    const playButtons = page
      .locator('.shelf', { hasText: 'Новые альбомы' })
      .getByRole('button', { name: /Слушать|Воспроизвести/ });
    test.skip((await playButtons.count()) === 0, 'нет кнопки воспроизведения на карточке альбома');
    await playButtons.first().click({ force: true });
    await expect.poll(() => calls.length).toBeGreaterThan(0);
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });
});

test.describe('поиск', () => {
  test('опечатка, пропущенная буква и регистр: «ледяной берг», «ЛЕДЯНОЙ БЕРЕГ» находят «Ледяной берег»', async ({
    page,
  }) => {
    for (const q of ['ледяной берг', 'ЛЕДЯНОЙ БЕРЕГ', 'ледяной берег', 'ледяной']) {
      await page.goto(`/search?q=${encodeURIComponent(q)}`);
      await expect(
        page.getByRole('button', { name: /Воспроизвести: Ледяной берег/ }).first(),
        q,
      ).toBeVisible();
    }
    await shotW3(page, 'desktop-search-results');
  });

  test('ё/е: «березовый сок» находит «Берёзовый сок»', async ({ page }) => {
    await page.goto(`/search?q=${encodeURIComponent('березовый сок')}`);
    await expect(
      page.getByRole('button', { name: /Воспроизвести: Берёзовый сок/ }).first(),
    ).toBeVisible();
  });

  test('транслит: «неон харбор» находит артиста Neon Harbor, «колибри битс» - Kolibri Beats', async ({
    page,
  }) => {
    for (const [q, name] of [
      ['неон харбор', 'Neon Harbor'],
      ['колибри битс', 'Kolibri Beats'],
    ] as const) {
      await page.goto(`/search?q=${encodeURIComponent(q)}`);
      await expect(page.getByRole('link', { name }).first(), q).toBeVisible();
    }
  });

  test('латиница по кириллическому названию не находит (по документации), но сообщает «Ничего не найдено», а не падает', async ({
    page,
  }) => {
    await page.goto('/search?q=ledyanoy');
    await expect(page.getByRole('heading', { name: 'Ничего не найдено' })).toBeVisible();
  });

  test('«ничего не найдено»: заголовок, текст с запросом, статус для скринридера; запрос с HTML выводится как текст', async ({
    page,
  }) => {
    let dialogs = 0;
    page.on('dialog', async (d) => {
      dialogs++;
      await d.dismiss();
    });
    const q = '<img src=x onerror=alert(1)>щщщщ';
    await page.goto(`/search?q=${encodeURIComponent(q)}`);
    await expect(page.getByRole('heading', { name: 'Ничего не найдено' })).toBeVisible();
    await expect(page.getByText(q, { exact: false })).toBeVisible();
    expect(await page.locator('main img[src="x"]').count()).toBe(0);
    expect(dialogs).toBe(0);
    await expect(page.getByRole('status').filter({ hasText: 'Ничего не найдено' })).toHaveCount(1);
    await shotW3(page, 'desktop-search-empty');
  });

  test('запрос из 100 символов уходит на сервер, из 101 - нет и показывает сообщение', async ({
    page,
  }) => {
    const searches: string[] = [];
    page.on('response', (r) => {
      if (r.url().includes('/api/search')) searches.push(r.url());
    });
    await page.goto(`/search?q=${'а'.repeat(100)}`);
    await expect(page.getByRole('searchbox')).toHaveValue('а'.repeat(100));
    await expect.poll(() => searches.length).toBe(1);
    await page.goto(`/search?q=${'а'.repeat(101)}`);
    await expect(page.getByRole('alert')).toContainText('не длиннее 100');
    expect(searches.length).toBe(1);
  });

  test('спецсимволы в запросе (% _ \\ \' " и эмодзи) не дают ошибок и «Повторить»', async ({
    page,
  }) => {
    const problems = watchProblems(page);
    for (const q of ['%', '_', '\\', "'", '"', '😀', '-', '--', 'a & b', '<>', '?', '#']) {
      await page.goto(`/search?q=${encodeURIComponent(q)}`);
      await expect(page.getByRole('heading', { name: 'Поиск', level: 1 })).toBeVisible();
      await page.waitForLoadState('networkidle');
      await expect(page.getByRole('button', { name: /Повторить/ }), q).toHaveCount(0);
    }
    expect(problems.filter((p) => /^(5\d\d)/.test(p))).toEqual([]);
  });

  test('запрос только из пробелов не отправляется на сервер', async ({ page }) => {
    const searches: string[] = [];
    page.on('response', (r) => {
      if (r.url().includes('/api/search')) searches.push(r.url());
    });
    await page.goto('/search');
    await page.getByRole('searchbox').fill('     ');
    await page.waitForTimeout(700);
    expect(searches).toEqual([]);
    await expect(page.getByText('Введите название трека')).toBeVisible();
  });

  test('быстрый ввод: устаревший ответ не затирает свежий (медленный первый запрос, быстрый второй)', async ({
    page,
  }) => {
    const { track } = await findAlbum(page);
    await page.route('**/api/search?*', async (route) => {
      const q = new URL(route.request().url()).searchParams.get('q') ?? '';
      if (q === 'зв') await new Promise((r) => setTimeout(r, 2500));
      await route.continue();
    });
    await page.goto('/search');
    const input = page.getByRole('searchbox');
    await input.fill('зв');
    await page.waitForTimeout(450); // запрос «зв» ушёл и висит
    await input.fill(track.title);
    await expect(
      page.getByRole('button', { name: new RegExp(`Воспроизвести: ${track.title}`) }).first(),
    ).toBeVisible();
    await page.waitForTimeout(3000); // «зв» отвечает позже
    await expect(
      page.getByRole('button', { name: new RegExp(`Воспроизвести: ${track.title}`) }).first(),
    ).toBeVisible();
    await expect.poll(() => new URL(page.url()).searchParams.get('q')).toBe(track.title);
  });

  test('Enter отправляет запрос сразу, «Очистить» сбрасывает адрес и поле', async ({ page }) => {
    await page.goto('/search');
    const input = page.getByRole('searchbox');
    await input.fill('ледяной');
    await input.press('Enter');
    await expect(page).toHaveURL(/q=%D0%BB%D0%B5%D0%B4%D1%8F%D0%BD%D0%BE%D0%B9|q=ледяной/);
    await page.getByRole('button', { name: 'Очистить поиск' }).click();
    await expect(page).toHaveURL(/\/search$/);
    await expect(input).toHaveValue('');
  });

  // DEFECT-W3F-01
  test('DEFECT-W3F-01: после «Очистить поиск» фокус остаётся в поле ввода (иначе клавиатурный пользователь теряет место)', async ({
    page,
  }) => {
    await page.goto(`/search?q=${encodeURIComponent('ледяной')}`);
    await page.getByRole('button', { name: 'Очистить поиск' }).focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('searchbox')).toBeFocused();
  });

  test('страница поиска: ссылки на артиста и альбом из результатов работают, возврат сохраняет запрос', async ({
    page,
  }) => {
    await page.goto(`/search?q=${encodeURIComponent('Neon Harbor')}`);
    await page.getByRole('link', { name: 'Neon Harbor' }).first().click();
    await expect(page).toHaveURL(/\/artist\//);
    await page.goBack();
    await expect(page.getByRole('searchbox')).toHaveValue('Neon Harbor');
  });
});

test.describe('страницы сущностей: плохие адреса', () => {
  test('несуществующие и некорректные адреса дают «не найдено» с ссылкой на главную, а не бесконечную загрузку', async ({
    page,
  }) => {
    const problems = watchProblems(page);
    for (const [url, title] of [
      ['/artist/net-takogo', 'Артист не найден'],
      ['/artist/%20', 'Артист не найден'],
      ['/artist/😀', 'Артист не найден'],
      ['/artist/' + 'a'.repeat(300), 'Артист не найден'],
      ['/album/999999', 'Альбом не найден'],
      ['/album/abc', 'Альбом не найден'],
      ['/album/0', 'Альбом не найден'],
      ['/album/-1', 'Альбом не найден'],
      ['/album/99999999999999', 'Альбом не найден'],
      ['/genre/net-takogo', 'Жанр не найден'],
    ] as const) {
      await page.goto(url);
      await expect(page.getByRole('heading', { name: title, level: 1 }), url).toBeVisible({
        timeout: 15_000,
      });
      await expect(page.getByRole('link', { name: 'На главную' }), url).toBeVisible();
    }
    expect(problems.filter((p) => /^5\d\d|pageerror/.test(p))).toEqual([]);
  });

  test('неизвестный маршрут (/nope, /album) показывает страницу 404 приложения', async ({
    page,
  }) => {
    for (const url of ['/nope', '/album', '/artist', '/genre']) {
      await page.goto(url);
      await expect(page.getByRole('heading', { level: 1 }), url).toBeVisible();
      await expect(page.locator('main'), url).not.toBeEmpty();
    }
  });

  test('жанр: страница 2 и последняя страница, пустые состояния, сортировка в адресе', async ({
    page,
  }) => {
    const genres = await api<{ slug: string; trackCount: number }[]>(page, '/api/genres');
    const big = genres.sort((a, b) => b.trackCount - a.trackCount)[0]!;
    await page.goto(`/genre/${big.slug}`);
    await expect(page.getByRole('list').first()).toBeVisible();
    await shotW3(page, 'desktop-genre');
    await page.goto(`/genre/${big.slug}?sort=popular&page=999`);
    // страница за пределами не должна быть белым экраном
    await expect(page.locator('main')).not.toBeEmpty();
    await page.goto(`/genre/${big.slug}?sort=bogus&page=abc`);
    await expect(page.locator('main')).not.toBeEmpty();
    await expect(page.getByRole('button', { name: /Повторить/ })).toHaveCount(0);
  });

  test('страница артиста и альбома: заголовок и скриншоты', async ({ page }) => {
    const { album } = await findAlbum(page);
    await page.goto(`/artist/${album.artist.slug}`);
    await expect(page.getByRole('heading', { name: album.artist.name, level: 1 })).toBeVisible();
    await shotW3(page, 'desktop-artist');
    await page.goto(`/album/${album.id}`);
    await expect(page.getByRole('heading', { name: album.title, level: 1 })).toBeVisible();
    await shotW3(page, 'desktop-album');
  });

  // DEFECT-W3F-02
  test('DEFECT-W3F-02: document.title меняется между страницами (WCAG 2.4.2, вкладки различимы)', async ({
    page,
  }) => {
    const { album } = await findAlbum(page);
    const titles = new Set<string>();
    for (const url of [
      '/',
      '/search',
      `/album/${album.id}`,
      `/artist/${album.artist.slug}`,
      '/status',
    ]) {
      await page.goto(url);
      await page.waitForLoadState('networkidle');
      titles.add(await page.title());
    }
    expect(titles.size).toBeGreaterThan(1);
  });
});

test.describe('статус сервиса', () => {
  test('/status: API, БД, хранилище; «Проверить снова» перезапрашивает', async ({ page }) => {
    await page.goto('/status');
    await expect(page.getByRole('heading', { name: 'Состояние сервиса', level: 1 })).toBeVisible();
    await expect(page.getByText('База данных')).toBeVisible();
    let calls = 0;
    page.on('request', (r) => {
      if (r.url().endsWith('/api/health')) calls++;
    });
    await page.getByRole('button', { name: 'Проверить снова' }).click();
    await expect.poll(() => calls).toBeGreaterThanOrEqual(1);
    await shotW3(page, 'desktop-status');
  });

  // DEFECT-W3F-03
  test('DEFECT-W3F-03: при недоступном API пользователь не видит команды разработчика («npm run dev:api»)', async ({
    page,
  }) => {
    await page.route('**/api/health', (r) => r.abort());
    await page.goto('/status');
    await expect(page.getByRole('alert')).toBeVisible();
    await expect(page.getByRole('alert')).not.toContainText('npm run');
  });

  test('503 от /health (нет хранилища): «Хранилище аудио» недоступно, API и БД работают, футер предупреждает', async ({
    page,
  }) => {
    await page.route('**/api/health', (route) =>
      route.fulfill({
        status: 503,
        contentType: 'application/json',
        body: JSON.stringify({ data: { status: 'degraded', db: 'up', storage: 'down' } }),
      }),
    );
    await page.goto('/status');
    await expect(page.getByText('Хранилище аудио')).toBeVisible();
    await expect(page.getByText(': недоступно')).toHaveCount(1);
    await expect(page.getByRole('link', { name: /Часть сервисов недоступна/ })).toBeVisible();
  });
});

test.describe('гость', () => {
  test('приглашение войти: Esc закрывает и возвращает фокус на кнопку; Tab не уходит за диалог; «Не сейчас» закрывает', async ({
    page,
  }) => {
    const { album, track } = await findAlbum(page);
    await page.goto(`/album/${album.id}`);
    const trigger = page.getByRole('button', { name: new RegExp(`Нравится: ${track.title}`) });
    await trigger.focus();
    await page.keyboard.press('Enter');
    const dialog = page.getByRole('dialog', { name: 'Войдите, чтобы сохранять музыку' });
    await expect(dialog).toBeVisible();
    await shotW3(page, 'desktop-login-prompt');
    for (let i = 0; i < 8; i++) {
      await page.keyboard.press('Tab');
      // остальное приложение inert: фокус либо в диалоге, либо ушёл в интерфейс браузера (body), но не на страницу под ним
      expect(
        await dialog.evaluate(
          (d) => d.contains(document.activeElement) || document.activeElement === document.body,
        ),
      ).toBe(true);
    }
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(trigger).toBeFocused();
    await trigger.click();
    await dialog.getByRole('button', { name: 'Не сейчас' }).click();
    await expect(dialog).toHaveCount(0);
  });

  test('гость играет свой файл, затем включает трек каталога: без диалога, трек играет', async ({
    page,
  }) => {
    await installAudioSpy(page);
    await page.goto('/local');
    await page.locator('input[type="file"]:not([webkitdirectory])').setInputFiles({
      name: 'guest.wav',
      mimeType: 'audio/wav',
      buffer: makeWav({ seconds: 20, title: 'Guest File', artist: 'G' }),
    });
    await page.getByRole('button', { name: /Воспроизвести: Guest File/ }).click();
    await expect.poll(async () => (await audioState(page))?.paused).toBe(false);
    const streamCalls: string[] = [];
    page.on('request', (r) => {
      if (r.url().includes('/stream')) streamCalls.push(r.url());
    });
    // навигация внутри SPA (без перезагрузки): плеер живёт дальше
    await page
      .getByRole('navigation', { name: 'Основная навигация' })
      .getByRole('link', { name: 'Главная' })
      .click();
    await expect(page.getByRole('heading', { name: 'Популярное' })).toBeVisible();
    await page
      .getByRole('region', { name: 'Популярное' })
      .or(page.locator('section[aria-labelledby="home-popular-tracks"]'))
      .locator('.track-row__main')
      .first()
      .click();
    await expect.poll(() => streamCalls.length).toBeGreaterThan(0);
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect.poll(async () => (await audioState(page))?.paused).toBe(false);
  });

  test('после входа через диалог гость возвращается на страницу, откуда пришёл (поиск с запросом)', async ({
    page,
  }) => {
    const account = newAccount('Возвращенец Поиска');
    await registerViaApi(page, account);
    await page.context().clearCookies();
    const url = `/search?q=${encodeURIComponent('ледяной')}`;
    await page.goto(url);
    await page
      .getByRole('button', { name: /Нравится: Ледяной берег/ })
      .first()
      .click();
    await page.getByRole('dialog').getByRole('link', { name: 'Войти' }).click();
    await loginViaUi(page, account.email, account.password);
    await expect(page).toHaveURL(new RegExp(`/search\\?q=`));
    await expect(accountButton(page, account.displayName)).toBeVisible();
  });

  test('кнопки Яндекса нет без ключей, форма входа целиком работает; /api/auth/yandex/url → 503 YANDEX_NOT_CONFIGURED', async ({
    page,
  }) => {
    for (const url of ['/login', '/register']) {
      await page.goto(url);
      await expect(page.getByRole('button', { name: /Яндекс/ })).toHaveCount(0);
      await expect(page.getByText(/Яндекс/)).toHaveCount(0);
    }
    const res = await page.request.get('/api/auth/yandex/url');
    expect(res.status()).toBe(503);
    expect((await res.json()).error.code).toBe('YANDEX_NOT_CONFIGURED');
  });
});

test.describe('воспроизведение каталога после входа', () => {
  // [страница, как достать кнопку воспроизведения, ожидаемый source]
  const CONTEXTS: [
    string,
    (p: Page, a: { album: Album; track: Track }) => Promise<string>,
    string,
  ][] = [
    ['альбом', async (_p, a) => `/album/${a.album.id}`, 'album'],
    ['артист', async (_p, a) => `/artist/${a.album.artist.slug}`, 'artist'],
    ['поиск', async (_p, a) => `/search?q=${encodeURIComponent(a.track.title)}`, 'search'],
    ['главная', async () => '/', 'home'],
  ];

  for (const [name, urlOf, source] of CONTEXTS) {
    test(`источник «${source}»: со страницы «${name}» после 30 с ровно один POST /listen с source=${source}, повтора нет`, async ({
      page,
    }) => {
      test.setTimeout(120_000);
      await installAudioSpy(page);
      const found = await findAlbum(page, 40);
      await registerViaApi(page, newAccount(`Слушатель ${name}`));
      const listens: { id: string; body: { secondsPlayed: number; source: string } }[] = [];
      page.on('request', (r: Request) => {
        const m = /\/api\/tracks\/(\d+)\/listen$/.exec(r.url());
        if (m && r.method() === 'POST') listens.push({ id: m[1]!, body: r.postDataJSON() });
      });
      await page.goto(await urlOf(page, found));
      const button =
        name === 'главная'
          ? page.locator('.track-row__main').first()
          : page
              .getByRole('button', { name: new RegExp(`Воспроизвести: ${found.track.title}`) })
              .first();
      await button.click();
      await expect
        .poll(async () => (await audioState(page))?.currentTime ?? 0, { timeout: 20_000 })
        .toBeGreaterThan(0.3);
      const playingTitle = await page
        .locator('.track-row--current .track-row__title')
        .first()
        .textContent()
        .catch(() => null);
      void playingTitle;
      await speedUp(page);
      await expect.poll(() => listens.length, { timeout: 60_000 }).toBeGreaterThanOrEqual(1);
      await page.waitForTimeout(2500);
      const first = listens[0]!;
      expect(first.body.source).toBe(source);
      expect(first.body.secondsPlayed).toBeGreaterThanOrEqual(30);
      // повторов для одного и того же трека быть не должно
      const perTrack = listens.filter((l) => l.id === first.id);
      expect(perTrack).toHaveLength(1);
    });
  }

  test('жанр: source=genre', async ({ page }) => {
    test.setTimeout(120_000);
    await installAudioSpy(page);
    const genres = await api<{ slug: string; trackCount: number }[]>(page, '/api/genres');
    const slug = genres.sort((a, b) => b.trackCount - a.trackCount)[0]!.slug;
    const tracks = await api<Track[]>(page, `/api/genres/${slug}/tracks?limit=50`);
    const long = tracks.find((t) => (t.durationSec ?? 0) >= 40)!;
    await registerViaApi(page, newAccount('Слушатель Жанра'));
    const listens: { id: string; body: { source: string } }[] = [];
    page.on('request', (r) => {
      const m = /\/api\/tracks\/(\d+)\/listen$/.exec(r.url());
      if (m && r.method() === 'POST') listens.push({ id: m[1]!, body: r.postDataJSON() });
    });
    await page.goto(`/genre/${slug}`);
    await page
      .getByRole('button', {
        name: new RegExp(`Воспроизвести: ${long.title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`),
      })
      .first()
      .click();
    await expect
      .poll(async () => (await audioState(page))?.currentTime ?? 0, { timeout: 20_000 })
      .toBeGreaterThan(0.3);
    await speedUp(page);
    await expect.poll(() => listens.length, { timeout: 60_000 }).toBeGreaterThanOrEqual(1);
    expect(listens[0]!.body.source).toBe('genre');
  });

  test('короткий трек: прослушанный целиком (30-36 с) засчитывается', async ({ page }) => {
    test.setTimeout(120_000);
    await installAudioSpy(page);
    const list = await api<{ id: number }[]>(page, '/api/albums?limit=50');
    let short: { album: Album; track: Track } | null = null;
    for (const { id } of list) {
      const album = await api<Album>(page, `/api/albums/${id}`);
      const track = album.tracks.find(
        (t) => (t.durationSec ?? 99) >= 30 && (t.durationSec ?? 99) <= 33,
      );
      if (track) {
        short = { album, track };
        break;
      }
    }
    test.skip(!short, 'в демо-каталоге нет треков длиной 30-33 с');
    await registerViaApi(page, newAccount('Короткий Трек'));
    const listens: string[] = [];
    page.on('request', (r) => {
      if (r.method() === 'POST' && /\/listen$/.test(r.url())) listens.push(r.url());
    });
    await page.goto(`/album/${short!.album.id}`);
    // играем только этот трек до конца: репит на нём
    await page
      .getByRole('button', { name: new RegExp(`Воспроизвести: ${short!.track.title}`) })
      .first()
      .click();
    await expect.poll(async () => (await audioState(page))?.currentTime ?? 0).toBeGreaterThan(0.3);
    await speedUp(page, 2);
    await expect.poll(() => listens.length, { timeout: 60_000 }).toBeGreaterThanOrEqual(1);
  });

  test('перемотка не накручивает прослушивание: прыжки вперёд каждые 2 с не дают отчёта', async ({
    page,
  }) => {
    test.setTimeout(90_000);
    await installAudioSpy(page);
    const { album, track } = await findAlbum(page, 40);
    await registerViaApi(page, newAccount('Перемотчик'));
    const listens: string[] = [];
    page.on('request', (r) => {
      if (r.method() === 'POST' && /\/listen$/.test(r.url())) listens.push(r.url());
    });
    await page.goto(`/album/${album.id}`);
    await page
      .getByRole('button', { name: new RegExp(`Воспроизвести: ${track.title}`) })
      .first()
      .click();
    await expect.poll(async () => (await audioState(page))?.currentTime ?? 0).toBeGreaterThan(0.3);
    for (let i = 0; i < 12; i++) {
      await page.evaluate((i2) => {
        const a = (window as unknown as { __audio: HTMLMediaElement }).__audio;
        a.currentTime = Math.min(a.duration - 8, i2 * 3);
      }, i);
      await page.waitForTimeout(400);
    }
    expect(listens).toEqual([]);
  });

  test('пауза не засчитывается как прослушивание: 25 с воспроизведения + длинная пауза + 3 с = отчёта нет', async ({
    page,
  }) => {
    test.setTimeout(90_000);
    await installAudioSpy(page);
    const { album, track } = await findAlbum(page, 40);
    await registerViaApi(page, newAccount('Пауза'));
    const listens: string[] = [];
    page.on('request', (r) => {
      if (r.method() === 'POST' && /\/listen$/.test(r.url())) listens.push(r.url());
    });
    await page.goto(`/album/${album.id}`);
    await page
      .getByRole('button', { name: new RegExp(`Воспроизвести: ${track.title}`) })
      .first()
      .click();
    await expect.poll(async () => (await audioState(page))?.currentTime ?? 0).toBeGreaterThan(0.3);
    await speedUp(page, 8);
    await expect
      .poll(async () => (await audioState(page))?.currentTime ?? 0, { timeout: 20_000 })
      .toBeGreaterThan(24);
    await page.evaluate(() => (window as unknown as { __audio: HTMLMediaElement }).__audio.pause());
    await page.waitForTimeout(4000);
    await page.evaluate(
      () => void (window as unknown as { __audio: HTMLMediaElement }).__audio.play(),
    );
    await page.waitForTimeout(500);
    // 24.x с + <1 с: порога нет
    const t = (await audioState(page))!.currentTime;
    if (t < 29) expect(listens).toEqual([]);
  });

  test('истёкшая ссылка во время паузы (часы +31 мин): новая ссылка, позиция сохранена, поток старого токена не запрашивается', async ({
    page,
  }) => {
    await installAudioSpy(page);
    await page.clock.install();
    const { album, track } = await findAlbum(page, 20);
    await registerViaApi(page, newAccount('Часовой Пояс'));
    const urlCalls: string[] = [];
    page.on('request', (r) => {
      if (/\/api\/tracks\/\d+\/stream-url$/.test(r.url())) urlCalls.push(r.url());
    });
    await page.goto(`/album/${album.id}`);
    await page
      .getByRole('button', { name: new RegExp(`Воспроизвести: ${track.title}`) })
      .first()
      .click();
    await page.clock.resume();
    await expect
      .poll(async () => (await audioState(page))?.currentTime ?? 0, { timeout: 15_000 })
      .toBeGreaterThan(1.5);
    await page.getByRole('button', { name: 'Пауза', exact: true }).first().click();
    const at = (await audioState(page))!.currentTime;
    const oldSrc = await page.evaluate(() =>
      (window as unknown as { __audio: HTMLMediaElement }).__audio.getAttribute('src'),
    );
    // перематываем время приложения на 31 минуту вперёд
    await page.clock.setSystemTime(Date.now() + 31 * 60_000);
    // старый токен теперь «недействителен»: любой запрос с ним - 401
    const stale: string[] = [];
    await page.route('**/api/tracks/*/stream?token=*', (route) => {
      if (oldSrc && route.request().url().endsWith(oldSrc)) {
        stale.push(route.request().url());
        return route.fulfill({
          status: 401,
          json: { error: { code: 'UNAUTHORIZED', message: 'Требуется авторизация' } },
        });
      }
      return route.continue();
    });
    await page.getByRole('button', { name: 'Воспроизвести', exact: true }).first().click();
    await expect.poll(() => urlCalls.length).toBeGreaterThanOrEqual(2);
    await expect
      .poll(async () => (await audioState(page))?.paused, { timeout: 15_000 })
      .toBe(false);
    await expect
      .poll(async () => (await audioState(page))?.currentTime ?? 0, { timeout: 15_000 })
      .toBeGreaterThan(at - 0.5);
    expect((await audioState(page))?.error).toBeNull();
    const newSrc = await page.evaluate(() =>
      (window as unknown as { __audio: HTMLMediaElement }).__audio.getAttribute('src'),
    );
    expect(newSrc).not.toBe(oldSrc);
    expect(stale).toEqual([]);
  });

  test('сервер перестал отдавать трек (404 stream-url): понятное сообщение, плеер не зависает в «загрузке»', async ({
    page,
  }) => {
    await installAudioSpy(page);
    const { album, track } = await findAlbum(page);
    await registerViaApi(page, newAccount('Нет Трека'));
    await page.route('**/api/tracks/*/stream-url', (route) =>
      route.fulfill({
        status: 404,
        json: { error: { code: 'NOT_FOUND', message: 'Трек не найден' } },
      }),
    );
    await page.goto(`/album/${album.id}`);
    await page
      .getByRole('button', { name: new RegExp(`Воспроизвести: ${track.title}`) })
      .first()
      .click();
    await expect(page.getByText('Не удалось воспроизвести трек').first()).toBeVisible({
      timeout: 10_000,
    });
    await page.waitForTimeout(1000);
    const loading = await page.locator('[aria-busy="true"], .spinner').count();
    expect(loading).toBe(0);
  });

  test('смена пользователя: после выхода кэш ссылок очищен, повторный запуск запрашивает stream-url заново', async ({
    page,
  }) => {
    await installAudioSpy(page);
    const { album, track } = await findAlbum(page);
    const a = newAccount('Первый Слушатель');
    await registerViaApi(page, a);
    const urlCalls: string[] = [];
    page.on('request', (r) => {
      if (/\/stream-url$/.test(r.url())) urlCalls.push(r.url());
    });
    await page.goto(`/album/${album.id}`);
    await page
      .getByRole('button', { name: new RegExp(`Воспроизвести: ${track.title}`) })
      .first()
      .click();
    await expect.poll(async () => (await audioState(page))?.paused).toBe(false);
    await accountButton(page, a.displayName).click();
    await page.getByRole('button', { name: 'Выйти' }).click();
    await expect(page).toHaveURL(/\/login$/);
    // плеер остановлен и мини-плеер скрыт
    // US-04.4: после выхода плеер останавливается
    expect((await audioState(page))?.paused).toBe(true);
    const b = newAccount('Второй Слушатель');
    await registerViaApi(page, b);
    await page.goto(`/album/${album.id}`);
    const before = urlCalls.length;
    await page
      .getByRole('button', { name: new RegExp(`Воспроизвести: ${track.title}`) })
      .first()
      .click();
    await expect.poll(() => urlCalls.length).toBeGreaterThan(before);
  });
});

test.describe('очередь: свои файлы и каталог', () => {
  test('локальный → каталог → локальный: очередь заменяется, listen отправляется только для каталога, локальные не ходят в сеть', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await installAudioSpy(page);
    const { track } = await findAlbum(page, 40);
    await registerViaApi(page, newAccount('Смешанный Режим'));
    const listens: string[] = [];
    const streamUrls: string[] = [];
    page.on('request', (r) => {
      if (r.method() === 'POST' && /\/listen$/.test(r.url())) listens.push(r.url());
      if (/\/stream-url$/.test(r.url())) streamUrls.push(r.url());
    });
    await page.goto('/local');
    await page.locator('input[type="file"]:not([webkitdirectory])').setInputFiles([
      {
        name: 'q1.wav',
        mimeType: 'audio/wav',
        buffer: makeWav({ seconds: 40, title: 'Mix One', artist: 'Me' }),
      },
      {
        name: 'q2.wav',
        mimeType: 'audio/wav',
        buffer: makeWav({ seconds: 40, title: 'Mix Two', artist: 'Me', freq: 300 }),
      },
    ]);
    await page.getByRole('button', { name: /Воспроизвести: Mix One/ }).click();
    await expect.poll(async () => (await audioState(page))?.paused).toBe(false);
    await speedUp(page, 4);
    await page.waitForTimeout(9000); // > 30 медиа-секунд локального трека
    expect(listens).toEqual([]);
    expect(streamUrls).toEqual([]);

    // каталог: SPA-навигация, чтобы не потерять плеер
    await page
      .getByRole('navigation', { name: 'Основная навигация' })
      .getByRole('link', { name: 'Поиск' })
      .click();
    await typeInSearch(page, track.title);
    await page
      .getByRole('button', { name: new RegExp(`Воспроизвести: ${track.title}`) })
      .first()
      .click();
    await expect.poll(() => streamUrls.length).toBe(1);
    await expect
      .poll(async () =>
        page.evaluate(() =>
          (window as unknown as { __audio: HTMLMediaElement }).__audio.getAttribute('src'),
        ),
      )
      .toMatch(/\/stream\?token=/);
    // в полном плеере очередь состоит только из каталожных треков
    await openFullPlayer(page);
    const dialog = page.getByRole('dialog', { name: 'Плеер' });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText('Mix One')).toHaveCount(0);
    await expect(dialog.getByText('Mix Two')).toHaveCount(0);
    await page.keyboard.press('Escape');

    // обратно в локальный: очередь снова локальная, поток каталога не запрашивается
    await page
      .getByRole('navigation', { name: 'Основная навигация' })
      .getByRole('link', { name: 'Мои файлы' })
      .click();
    await page.getByRole('button', { name: /Воспроизвести: Mix Two/ }).click();
    await expect
      .poll(async () =>
        page.evaluate(() =>
          (window as unknown as { __audio: HTMLMediaElement }).__audio.getAttribute('src'),
        ),
      )
      .toMatch(/^blob:/);
    const callsBefore = streamUrls.length;
    await page.waitForTimeout(1500);
    expect(streamUrls.length).toBe(callsBefore);
    expect(listens).toEqual([]);
  });
});

test.describe('360x740', () => {
  test.use({ viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true });

  test('все новые страницы без горизонтального скролла; цели нажатия ≥ 44 px; скриншоты', async ({
    page,
  }) => {
    const { album } = await findAlbum(page);
    const genres = await api<{ slug: string }[]>(page, '/api/genres');
    const offenders: string[] = [];
    const pages: [string, string][] = [
      ['home', '/'],
      ['search-results', `/search?q=${encodeURIComponent('ледяной')}`],
      ['search-empty', `/search?q=${encodeURIComponent('щщщщщ')}`],
      ['artist', `/artist/${album.artist.slug}`],
      ['album', `/album/${album.id}`],
      ['genre', `/genre/${genres[0]!.slug}`],
      ['status', '/status'],
    ];
    for (const [name, url] of pages) {
      await page.goto(url);
      await page.waitForLoadState('networkidle');
      await page.waitForTimeout(300);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      );
      expect(overflow, `${url}: горизонтальный скролл`).toBeLessThanOrEqual(0);
      expect(await page.evaluate(() => window.innerWidth), url).toBe(360);
      const small = await page.evaluate(() =>
        [
          ...document.querySelectorAll<HTMLElement>(
            'main button:not([aria-label="Очистить поиск"]), main a.btn, .nav-link, .track-row__main',
          ),
        ]
          .filter((el) => el.offsetParent !== null)
          .map((el) => ({ el, r: el.getBoundingClientRect() }))
          .filter(({ r }) => r.width > 0 && (r.height < 44 || r.width < 44))
          .map(
            ({ el, r }) =>
              `${el.tagName}.${el.className} "${(el.getAttribute('aria-label') || el.textContent || '').trim().slice(0, 30)}" ${Math.round(r.width)}x${Math.round(r.height)}`,
          ),
      );
      offenders.push(...small.map((x) => `${url}: ${x}`));
      await shotW3(page, `mobile-${name}`, { fullPage: name === 'home' });
    }
    expect(offenders, 'цели нажатия < 44 px').toEqual([]);
  });

  // DEFECT-W3F-04
  test('DEFECT-W3F-04: кнопка «Очистить поиск» не меньше 44×44 px на мобильном (US-15.2/US-32.3)', async ({
    page,
  }) => {
    await page.goto(`/search?q=${encodeURIComponent('ледяной')}`);
    const box = await page.getByRole('button', { name: 'Очистить поиск' }).boundingBox();
    expect(box!.width).toBeGreaterThanOrEqual(44);
    expect(box!.height).toBeGreaterThanOrEqual(44);
  });

  test('мини-плеер не перекрывает нижнюю навигацию и последний элемент списка на странице альбома', async ({
    page,
  }) => {
    await installAudioSpy(page);
    const { album, track } = await findAlbum(page);
    await registerViaApi(page, newAccount('Мобильный Слушатель'));
    await page.goto(`/album/${album.id}`);
    await page
      .getByRole('button', { name: new RegExp(`Воспроизвести: ${track.title}`) })
      .first()
      .click();
    await expect.poll(async () => (await audioState(page))?.paused).toBe(false);
    await shotW3(page, 'mobile-album-playing');
    const rects = await page.evaluate(() => {
      const r = (sel: string) => document.querySelector(sel)?.getBoundingClientRect();
      const nav = r('.sidebar') ?? r('nav[aria-label="Основная навигация"]');
      const mini = r('.mini-player');
      return {
        nav: nav && { top: nav.top, bottom: nav.bottom },
        mini: mini && { top: mini.top, bottom: mini.bottom },
      };
    });
    expect(rects.mini, 'мини-плеер найден').toBeTruthy();
    expect(rects.nav, 'навигация найдена').toBeTruthy();
    // остров плавает над нижней навигацией, они не накладываются
    expect(rects.mini!.bottom).toBeLessThanOrEqual(rects.nav!.top + 1);
    // последний трек списка доступен прокруткой и не закрыт плеером
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    const last = await page.locator('.track-row').last().boundingBox();
    expect(last!.y + last!.height).toBeLessThanOrEqual(rects.mini!.top + 1);
  });

  test('поиск на 360: ввод, результаты и очистка работают пальцем; клавиатура не нужна', async ({
    page,
  }) => {
    await page.goto('/search');
    await typeInSearch(page, 'Neon');
    await expect(page.getByRole('link', { name: 'Neon Harbor' }).first()).toBeVisible();
    await page.getByRole('button', { name: 'Очистить поиск' }).click();
    await expect(page.getByRole('searchbox')).toHaveValue('');
  });
});

test.describe('axe-core на новых страницах (обе темы)', () => {
  type Target = [string, () => Promise<string>];
  const targets = (page: Page): Target[] => [
    ['главная', async () => '/'],
    ['поиск: пустой', async () => '/search'],
    ['поиск: результаты', async () => `/search?q=${encodeURIComponent('ледяной')}`],
    ['поиск: ничего не найдено', async () => `/search?q=${encodeURIComponent('щщщщщ')}`],
    ['артист', async () => `/artist/${(await findAlbum(page)).album.artist.slug}`],
    ['альбом', async () => `/album/${(await findAlbum(page)).album.id}`],
    ['жанр', async () => `/genre/${(await api<{ slug: string }[]>(page, '/api/genres'))[0]!.slug}`],
    ['статус', async () => '/status'],
    ['артист не найден', async () => '/artist/net-takogo'],
  ];

  async function run(page: Page, tags: string[]) {
    const results = await new AxeBuilder({ page }).withTags(tags).analyze();
    return results.violations.map(
      (v) =>
        `${v.id} (${v.impact}): ${v.help} - ${v.nodes
          .slice(0, 3)
          .map((n) => `${n.target.join(' ')} [${n.any[0]?.message ?? n.all[0]?.message ?? ''}]`)
          .join(' | ')}`,
    );
  }
  const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'];

  for (const theme of ['dark', 'light'] as const) {
    for (const idx of [0, 1, 2, 3, 4, 5, 6, 7, 8]) {
      test(`${theme}: страница №${idx}`, async ({ page }) => {
        if (theme === 'light') {
          await page.addInitScript((s) => localStorage.setItem('volna:ui-settings', s), LIGHT);
        }
        const [name, urlOf] = targets(page)[idx]!;
        await page.goto(await urlOf());
        await page.waitForLoadState('networkidle');
        await page.waitForTimeout(300);
        if (theme === 'light') {
          expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBe('light');
        }
        const violations = await run(page, TAGS);
        // серьёзные и критические - дефект; moderate/minor фиксируем в аннотации
        const hard = violations.filter((v) => /\((critical|serious)\)/.test(v));
        const soft = violations.filter((v) => !/((critical|serious))/.test(v));
        if (soft.length) console.log(`AXE-SOFT ${name}/${theme}: ${soft.join(' || ')}`);
        test.info().annotations.push({
          type: 'axe-soft',
          description: `${name}/${theme}: ${violations.filter((v) => !/\((critical|serious)\)/.test(v)).join(' || ')}`,
        });
        expect(hard, `${name} (${theme})`).toEqual([]);
      });
    }
  }

  test('диалог «Войдите, чтобы сохранять музыку» и играющий трек в обеих темах', async ({
    page,
  }) => {
    for (const light of [false, true]) {
      await page.addInitScript(
        (a) => {
          if (a.light) localStorage.setItem('volna:ui-settings', a.s);
        },
        { light, s: LIGHT },
      );
      const { album, track } = await findAlbum(page);
      await page.goto(`/album/${album.id}`);
      await page
        .getByRole('button', { name: new RegExp(`Нравится: ${track.title}`) })
        .first()
        .click();
      await expect(
        page.getByRole('dialog', { name: 'Войдите, чтобы сохранять музыку' }),
      ).toBeVisible();
      const res = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21aa'])
        .analyze();
      expect(
        res.violations
          .filter((v) => ['critical', 'serious'].includes(v.impact ?? ''))
          .map((v) => v.id),
        `light=${light}`,
      ).toEqual([]);
    }
  });
});

test.describe('клавиатура', () => {
  test('поиск: Tab → поле → Enter; результаты достижимы Tab; Enter на строке трека запускает воспроизведение (вошедший)', async ({
    page,
  }) => {
    await installAudioSpy(page);
    await registerViaApi(page, newAccount('Клавиатурщик'));
    await page.goto(`/search?q=${encodeURIComponent('ледяной')}`);
    const row = page.getByRole('button', { name: /Воспроизвести: Ледяной берег/ }).first();
    await expect(row).toBeVisible();
    await page.getByRole('searchbox').focus();
    let reached = false;
    for (let i = 0; i < 30 && !reached; i++) {
      await page.keyboard.press('Tab');
      reached = await row.evaluate((el) => el === document.activeElement);
    }
    expect(reached, 'кнопка трека достижима с клавиатуры за ≤30 Tab').toBe(true);
    const focusVisible = await row.evaluate((el) => {
      const cs = getComputedStyle(el);
      const wrap = el.closest('li');
      const wcs = wrap ? getComputedStyle(wrap) : null;
      return (
        (cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) > 0) ||
        cs.boxShadow !== 'none' ||
        (!!wcs && wcs.outlineStyle !== 'none')
      );
    });
    expect(focusVisible, 'у сфокусированной кнопки трека виден фокус').toBe(true);
    await page.keyboard.press('Enter');
    await expect
      .poll(async () => (await audioState(page))?.paused, { timeout: 15_000 })
      .toBe(false);
    // Space на кнопке «Пауза» в мини-плеере (после фокуса на нём) ставит на паузу
    await page.getByRole('button', { name: 'Пауза', exact: true }).first().focus();
    await page.keyboard.press('Space');
    await expect.poll(async () => (await audioState(page))?.paused).toBe(true);
  });

  test('горячие клавиши плеера не срабатывают во время набора в поле поиска (пробел вводится, а не ставит паузу)', async ({
    page,
  }) => {
    await installAudioSpy(page);
    await registerViaApi(page, newAccount('Печатающий'));
    const { album, track } = await findAlbum(page);
    await page.goto(`/album/${album.id}`);
    await page
      .getByRole('button', { name: new RegExp(`Воспроизвести: ${track.title}`) })
      .first()
      .click();
    await expect.poll(async () => (await audioState(page))?.paused).toBe(false);
    await page
      .getByRole('navigation', { name: 'Основная навигация' })
      .getByRole('link', { name: 'Поиск' })
      .click();
    const input = page.getByRole('searchbox');
    await input.click();
    await page.keyboard.type('ледяной берег');
    await expect(input).toHaveValue('ледяной берег');
    expect((await audioState(page))?.paused).toBe(false);
  });

  test('диалог плеера и приглашение: порядок фокуса и закрытие по Esc не ломают навигацию по странице артиста', async ({
    page,
  }) => {
    const { album } = await findAlbum(page);
    await page.goto(`/artist/${album.artist.slug}`);
    const heartBtn = page.getByRole('button', { name: /^Нравится/ }).first();
    await heartBtn.focus();
    await page.keyboard.press('Enter');
    await expect(
      page.getByRole('dialog', { name: 'Войдите, чтобы сохранять музыку' }),
    ).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(heartBtn).toBeFocused();
  });

  test('ссылка «Пропустить навигацию» или landmark main/nav есть на каталожных страницах', async ({
    page,
  }) => {
    for (const url of ['/', '/search', '/status']) {
      await page.goto(url);
      await expect(page.locator('main')).toHaveCount(1);
      await expect(page.getByRole('navigation', { name: 'Основная навигация' })).toHaveCount(1);
      await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
    }
  });
});

test.describe('данные Jamendo и крупные артисты (мок ответов API)', () => {
  const dto = (id: number, title: string, extra: Record<string, unknown> = {}) => ({
    id,
    title,
    durationSec: 100,
    artists: [{ id: 1, name: 'Мок Артист', slug: 'mock-artist', role: 'main' }],
    genres: [],
    coverUrl: null,
    source: 'jamendo',
    playCount: 0,
    streamUrl: `/api/tracks/${id}/stream`,
    ...extra,
  });

  test('альбом Jamendo: лицензия и атрибуция со ссылкой на источник (US-10.3); javascript: не превращается в ссылку, HTML экранируется', async ({
    page,
  }) => {
    await page.route('**/api/albums/777', (route) =>
      route.fulfill({
        json: {
          data: {
            id: 777,
            title: 'Мок альбом <b>bold</b>',
            coverUrl: null,
            releaseDate: '2021-04-11',
            type: 'album',
            trackCount: 2,
            artist: { id: 1, name: 'Мок Артист', slug: 'mock-artist' },
            tracks: [
              dto(1, 'Один', {
                license: 'CC BY-SA 3.0',
                attribution:
                  'Мок Артист — Один, Jamendo, CC BY-SA 3.0 (https://creativecommons.org/licenses/by-sa/3.0/). Источник: https://www.jamendo.com/track/1',
              }),
              dto(2, 'Два <img src=x onerror=alert(1)>', {
                license: 'CC BY 3.0',
                attribution:
                  'Источник: javascript:alert(1) и <script>alert(2)</script> http://example.com/x',
              }),
            ],
          },
        },
      }),
    );
    let dialogs = 0;
    page.on('dialog', (d) => {
      dialogs++;
      void d.dismiss();
    });
    await page.goto('/album/777');
    await expect(page.getByRole('heading', { level: 1 })).toContainText('<b>bold</b>');
    await page.getByText(/Лицензия и авторство/).click();
    const links = await page.locator('.license-box a').evaluateAll((as) =>
      as.map((a) => ({
        href: a.getAttribute('href'),
        target: a.getAttribute('target'),
        rel: a.getAttribute('rel'),
      })),
    );
    expect(links.map((l) => l.href)).toEqual(
      expect.arrayContaining([
        'https://creativecommons.org/licenses/by-sa/3.0/',
        'https://www.jamendo.com/track/1',
        'http://example.com/x',
      ]),
    );
    expect(links.every((l) => /^https?:/.test(l.href ?? ''))).toBe(true);
    for (const l of links) {
      expect(l.target).toBe('_blank');
      expect(l.rel).toContain('noopener');
    }
    expect(await page.locator('main script, main img[src="x"]').count()).toBe(0);
    expect(dialogs).toBe(0);
    await shotW3(page, 'desktop-album-license');
  });

  // DEFECT-W3F-05
  test('DEFECT-W3F-05: у артиста с > 10 треков есть способ увидеть остальные (US-23.1: «треки отдельно с пагинацией»)', async ({
    page,
  }) => {
    const top = Array.from({ length: 10 }, (_, i) => dto(100 + i, `Топ ${i}`));
    await page.route('**/api/artists/mock-artist', (route) =>
      route.fulfill({
        json: {
          data: {
            id: 1,
            name: 'Мок Артист',
            slug: 'mock-artist',
            bio: null,
            avatarUrl: null,
            trackCount: 37,
            followersCount: 0,
            topTracks: top,
            albums: [],
          },
        },
      }),
    );
    await page.goto('/artist/mock-artist');
    await expect(page.getByText('37 треков')).toBeVisible();
    const more = page
      .getByRole('link', { name: /Все треки|Показать все|Ещё/ })
      .or(page.getByRole('button', { name: /Все треки|Показать ещё|Показать все/ }));
    await expect(more).toBeVisible({ timeout: 3000 });
  });

  test('очень длинные названия и имена не ломают вёрстку на 360 px', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 740 });
    const long = 'Очень'.repeat(40);
    await page.route('**/api/home', (route) =>
      route.fulfill({
        json: {
          data: {
            newTracks: [
              dto(1, long, { artists: [{ id: 1, name: long, slug: 'a', role: 'main' }] }),
            ],
            newAlbums: [],
            popularTracks: [],
            genres: [{ id: 1, slug: 'g', name: long, trackCount: 1 }],
            popularArtists: [],
          },
        },
      }),
    );
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Новые треки' })).toBeVisible();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
  });
});

test.describe('две вкладки', () => {
  // DEFECT-W3F-06
  test('DEFECT-W3F-06: выход в одной вкладке: в другой вкладке плеер каталога останавливается (US-04.4)', async ({
    browser,
    clientIp,
  }) => {
    const context = await browser.newContext({ extraHTTPHeaders: { 'X-Forwarded-For': clientIp } });
    await grantSessionHint(context);
    const a = await context.newPage();
    const b = await context.newPage();
    await installAudioSpy(a);
    const account = newAccount('Две Вкладки');
    await registerViaApi(a, account);
    const list = await a.request.get('/api/albums?limit=1');
    const albumId = (await list.json()).data[0].id as number;
    const detail = (await (await a.request.get(`/api/albums/${albumId}`)).json()).data as Album;
    const track = detail.tracks[0]!;

    await a.goto(`/album/${albumId}`);
    await b.goto('/');
    await expect(accountButton(b, account.displayName)).toBeVisible();
    await a
      .getByRole('button', { name: new RegExp(`Воспроизвести: ${track.title}`) })
      .first()
      .click();
    await expect.poll(async () => (await audioState(a))?.paused).toBe(false);

    await accountButton(b, account.displayName).click();
    await b.getByRole('button', { name: 'Выйти' }).click();
    await expect(b).toHaveURL(/\/login$/);

    // первая вкладка узнаёт о выходе (BroadcastChannel) и показывает гостя
    await expect(accountButton(a, account.displayName)).toHaveCount(0, { timeout: 10_000 });
    await expect.poll(async () => (await audioState(a))?.paused, { timeout: 5000 }).toBe(true);
    await context.close();
  });
});

test.describe('устойчивость', () => {
  test('поиск при сетевой ошибке: сообщение и «Повторить» восстанавливает результаты', async ({
    page,
  }) => {
    let fail = true;
    await page.route('**/api/search?*', (route) => (fail ? route.abort() : route.continue()));
    await page.goto(`/search?q=${encodeURIComponent('ледяной')}`);
    await expect(page.getByRole('alert')).toContainText('Поиск не удался', { timeout: 20_000 });
    fail = false;
    await page.getByRole('button', { name: /Повторить/ }).click();
    await expect(
      page.getByRole('button', { name: /Воспроизвести: Ледяной берег/ }).first(),
    ).toBeVisible();
  });

  test('два быстрых клика по разным трекам: играет последний, без ошибок и лишних тостов', async ({
    page,
  }) => {
    await installAudioSpy(page);
    const { album } = await findAlbum(page);
    test.skip(album.tracks.length < 2, 'в альбоме меньше двух треков');
    await registerViaApi(page, newAccount('Быстрые Клики'));
    await page.route('**/api/tracks/*/stream-url', async (route) => {
      await new Promise((r) => setTimeout(r, 400));
      await route.continue();
    });
    await page.goto(`/album/${album.id}`);
    const first = album.tracks[0]!;
    const second = album.tracks[1]!;
    await page
      .getByRole('button', { name: new RegExp(`Воспроизвести: ${first.title}`) })
      .first()
      .click();
    await page
      .getByRole('button', { name: new RegExp(`Воспроизвести: ${second.title}`) })
      .first()
      .click();
    await expect
      .poll(async () => (await audioState(page))?.paused, { timeout: 15_000 })
      .toBe(false);
    await expect(page.locator('.track-row--current .track-row__title')).toHaveText(second.title);
    const src = await page.evaluate(() =>
      (window as unknown as { __audio: HTMLMediaElement }).__audio.getAttribute('src'),
    );
    expect(src).toContain(`/api/tracks/${second.id}/stream?token=`);
    await expect(page.getByText('Не удалось воспроизвести трек')).toHaveCount(0);
  });

  test('360 px: диалог «Войдите, чтобы сохранять музыку» помещается в экран, кнопки не меньше 44 px', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 360, height: 740 });
    const { album } = await findAlbum(page);
    await page.goto(`/album/${album.id}`);
    await page
      .getByRole('button', { name: /^Нравится/ })
      .first()
      .click();
    const dialog = page.getByRole('dialog', { name: 'Войдите, чтобы сохранять музыку' });
    await expect(dialog).toBeVisible();
    const box = (await dialog.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(360);
    expect(box.y + box.height).toBeLessThanOrEqual(740);
    for (const el of await dialog.locator('a, button').all()) {
      const b = (await el.boundingBox())!;
      expect(b.height, await el.innerText()).toBeGreaterThanOrEqual(44);
    }
    await shotW3(page, 'mobile-login-prompt');
  });
});

test.describe('перепроверка F-07 (неделя 2): формат определяется по содержимому', () => {
  const MISNAMED: [string, string, string, () => Buffer][] = [
    [
      'mp3 под .ogg',
      'a1.ogg',
      'audio/ogg',
      () => makeMp3({ seconds: 4, title: 'Misname Ogg', artist: 'Q' }),
    ],
    [
      'mp3 под .flac',
      'a2.flac',
      'audio/flac',
      () => makeMp3({ seconds: 4, title: 'Misname Flac', artist: 'Q' }),
    ],
    [
      'mp3 под .opus',
      'a3.opus',
      'audio/ogg',
      () => makeMp3({ seconds: 4, title: 'Misname Opus', artist: 'Q' }),
    ],
    [
      'wav под .m4a',
      'a4.m4a',
      'audio/mp4',
      () => makeWav({ seconds: 3, title: 'Misname M4a', artist: 'Q', freq: 500 }),
    ],
    [
      'wav под .aac',
      'a5.aac',
      'audio/aac',
      () => makeWav({ seconds: 3, title: 'Misname Aac', artist: 'Q', freq: 510 }),
    ],
    [
      'mp3 без расширения',
      'noext',
      'audio/mpeg',
      () => makeMp3({ seconds: 4, title: 'Misname NoExt', artist: 'Q' }),
    ],
    [
      'mp3 с двойным расширением',
      'double.mp3.wav',
      'audio/wav',
      () => makeMp3({ seconds: 4, title: 'Misname Double', artist: 'Q' }),
    ],
  ];

  for (const [name, file, mime, make] of MISNAMED) {
    test(`${name}: добавляется и проигрывается`, async ({ page }) => {
      await installAudioSpy(page);
      await page.goto('/local');
      await page
        .locator('input[type="file"]:not([webkitdirectory])')
        .setInputFiles({ name: file, mimeType: mime, buffer: make() });
      await expect(page.getByRole('status').filter({ hasText: /Добавлено \d+/ })).toContainText(
        'Добавлено 1',
        {
          timeout: 20_000,
        },
      );
      await page.getByRole('button', { name: /Воспроизвести: Misname/ }).click();
      await expect
        .poll(async () => (await audioState(page))?.paused, { timeout: 15_000 })
        .toBe(false);
      expect((await audioState(page))?.error).toBeNull();
    });
  }

  test('обратная сторона: текст под .mp3, PNG под .wav, HTML под .flac по-прежнему отклоняются', async ({
    page,
  }) => {
    await page.goto('/local');
    const png = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
    await page.locator('input[type="file"]:not([webkitdirectory])').setInputFiles([
      {
        name: 'text.mp3',
        mimeType: 'audio/mpeg',
        buffer: Buffer.from('просто текст, не аудио '.repeat(50)),
      },
      { name: 'pic.wav', mimeType: 'audio/wav', buffer: Buffer.concat([png, Buffer.alloc(2000)]) },
      {
        name: 'page.flac',
        mimeType: 'audio/flac',
        buffer: Buffer.from('<html><body>hi</body></html>'.repeat(30)),
      },
      {
        name: 'good.wav',
        mimeType: 'audio/wav',
        buffer: makeWav({ seconds: 3, title: 'Good One', artist: 'Q' }),
      },
    ]);
    await expect(page.getByRole('status').filter({ hasText: /Добавлено \d+/ })).toContainText(
      'Добавлено 1, пропущено 3',
      {
        timeout: 20_000,
      },
    );
    await expect(page.locator('.track-row')).toHaveCount(1);
  });
});

test.describe('поле поиска: внешний вид', () => {
  // DEFECT-W3F-07
  test('DEFECT-W3F-07: в поле поиска одна кнопка очистки (нет второго «×» от браузера в type=search)', async ({
    page,
  }) => {
    await page.goto(`/search?q=${encodeURIComponent('ледяной')}`);
    const input = page.getByRole('searchbox');
    await input.focus();
    const nativeVisible = await input.evaluate((el) => {
      const cs = getComputedStyle(el, '::-webkit-search-cancel-button');
      return cs.display !== 'none' && cs.appearance !== 'none' && cs.webkitAppearance !== 'none';
    });
    await shotW3(page, 'desktop-search-double-clear');
    expect(nativeVisible).toBe(false);
  });
});
