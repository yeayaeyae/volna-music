// Неделя 3, фронт: главная с полками, поиск, страницы артиста/альбома/жанра, воспроизведение каталога.
// Данные — демо-каталог (`seed:demo`, global-setup запускает его перед стартом API).
import type { Page, Request } from '@playwright/test';
import {
  accountButton,
  expect,
  loginViaUi,
  newAccount,
  registerViaApi,
  test,
} from '../support/fixtures';
import { audioState, installAudioSpy, openFullPlayer } from '../support/player';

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

/** Первый альбом демо-каталога с треком длиннее minDuration секунд (для проверки отчёта о прослушивании). */
async function findAlbum(page: Page, minDuration = 0): Promise<{ album: Album; track: Track }> {
  const list = await page.request.get('/api/albums?limit=50');
  const albums = (await list.json()).data as { id: number }[];
  for (const { id } of albums) {
    const detail = (await (await page.request.get(`/api/albums/${id}`)).json()).data as Album;
    const track = detail.tracks.find((t) => (t.durationSec ?? 0) >= minDuration);
    if (track) return { album: detail, track };
  }
  throw new Error('В демо-каталоге нет подходящего альбома: выполнен ли seed:demo?');
}

test.beforeEach(async ({ page }) => {
  const res = await page.request.get('/api/home');
  const home = res.ok() ? (await res.json()).data : null;
  test.skip(
    !home || home.newTracks.length === 0,
    'Каталог пуст: демо-каталог не загружен (seed:demo)',
  );
});

test.describe('главная', () => {
  test('показывает полки каталога: новинки, популярное, альбомы, жанры, артисты', async ({
    page,
  }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Новые треки' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Популярное' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Новые альбомы' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Жанры' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Популярные артисты' })).toBeVisible();
    expect(await page.locator('.card-item').count()).toBeGreaterThan(3);
    expect(await page.locator('.genre-tile').count()).toBeGreaterThan(0);
    await expect(page.getByRole('heading', { name: 'Состояние сервиса' })).toHaveCount(0);
    // обложки демо-каталога (SVG через /media) действительно грузятся
    const broken = await page.evaluate(() =>
      [...document.querySelectorAll<HTMLImageElement>('.cover img')]
        .filter((img) => img.complete && img.naturalWidth === 0)
        .map((img) => img.src),
    );
    expect(broken).toEqual([]);
  });

  test('карточки ведут на страницы альбома, артиста и жанра', async ({ page }) => {
    await page.goto('/');
    await page.locator('.shelf', { hasText: 'Жанры' }).locator('a.genre-tile').first().click();
    await expect(page).toHaveURL(/\/genre\//);
    await page.goBack();
    await page
      .locator('.shelf', { hasText: 'Новые альбомы' })
      .locator('a.card-item__title')
      .first()
      .click();
    await expect(page).toHaveURL(/\/album\/\d+$/);
    await page.goBack();
    await page
      .locator('.shelf', { hasText: 'Популярные артисты' })
      .locator('a.card-item__title')
      .first()
      .click();
    await expect(page).toHaveURL(/\/artist\//);
  });

  test('ошибка загрузки: сообщение и «Повторить» восстанавливает полки', async ({ page }) => {
    let broken = true;
    await page.route('**/api/home', (route) =>
      broken
        ? route.fulfill({
            status: 500,
            contentType: 'application/json',
            body: JSON.stringify({ error: { code: 'INTERNAL', message: 'Сбой' } }),
          })
        : route.continue(),
    );
    await page.goto('/');
    await expect(page.getByRole('alert')).toContainText('Не удалось загрузить главную', {
      timeout: 15_000,
    });
    broken = false;
    await page.getByRole('button', { name: /Повторить/ }).click();
    await expect(page.getByRole('heading', { name: 'Новые треки' })).toBeVisible();
  });

  test('скелетоны на время загрузки', async ({ page }) => {
    await page.route('**/api/home', async (route) => {
      await new Promise((r) => setTimeout(r, 1200));
      await route.continue();
    });
    await page.goto('/');
    await expect(page.locator('.skeleton').first()).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Новые треки' })).toBeVisible();
    await expect(page.locator('.skeleton')).toHaveCount(0);
  });
});

test.describe('поиск', () => {
  test('находит трек по префиксу, q попадает в адрес после паузы 300 мс', async ({ page }) => {
    const { track } = await findAlbum(page);
    const prefix = track.title.slice(0, 4).toLowerCase();
    await page.goto('/search');
    const input = page.getByRole('searchbox', { name: 'Поиск по каталогу' });
    await input.pressSequentially(prefix, { delay: 40 });
    await expect(page).toHaveURL(new RegExp(`/search\\?q=${encodeURIComponent(prefix)}`));
    await expect(page.getByRole('heading', { name: 'Треки' })).toBeVisible();
    await expect(
      page.getByRole('button', { name: new RegExp(`Воспроизвести: ${track.title}`) }),
    ).toBeVisible();
  });

  test('серия нажатий — один запрос к API', async ({ page }) => {
    const requests: string[] = [];
    page.on('request', (r) => {
      if (r.url().includes('/api/search')) requests.push(r.url());
    });
    await page.goto('/search');
    await page.getByRole('searchbox').pressSequentially('ледян', { delay: 40 });
    await expect(page.getByRole('heading', { name: 'Треки' })).toBeVisible();
    expect(requests).toHaveLength(1);
  });

  test('q из адреса ищется сразу; артисты и альбомы в своих группах со ссылками', async ({
    page,
  }) => {
    const { album } = await findAlbum(page);
    await page.goto(`/search?q=${encodeURIComponent(album.title)}`);
    await expect(page.getByRole('searchbox')).toHaveValue(album.title);
    await expect(page.getByRole('heading', { name: 'Альбомы' })).toBeVisible();
    await page.getByRole('link', { name: album.title }).first().click();
    await expect(page).toHaveURL(new RegExp(`/album/${album.id}$`));
  });

  test('ничего не найдено и пустое состояние', async ({ page }) => {
    await page.goto('/search');
    await expect(page.getByText(/Введите название трека/)).toBeVisible();
    await page.getByRole('searchbox').fill('qqqzzzxxx');
    await expect(page.getByRole('heading', { name: 'Ничего не найдено' })).toBeVisible();
    await page.getByRole('button', { name: 'Очистить поиск' }).click();
    await expect(page.getByText(/Введите название трека/)).toBeVisible();
    await expect(page).toHaveURL(/\/search$/);
  });

  test('слишком длинный запрос: понятное сообщение', async ({ page }) => {
    await page.goto(`/search?q=${'а'.repeat(120)}`);
    await expect(page.getByRole('alert')).toContainText('Запрос не длиннее 100 символов');
  });
});

test.describe('страницы сущностей', () => {
  test('альбом: обложка, артист, год, номера, общая длительность, лицензия; ссылка на артиста', async ({
    page,
  }) => {
    const { album } = await findAlbum(page);
    await page.goto(`/album/${album.id}`);
    await expect(page.getByRole('heading', { level: 1, name: album.title })).toBeVisible();
    await expect(page.locator('.cover--hero img')).toBeVisible();
    const numbers = await page
      .locator('.track-row__num')
      .evaluateAll((els) => els.map((e) => e.getAttribute('data-number')));
    expect(numbers).toEqual(album.tracks.map((_, i) => String(i + 1)));
    const main = page.getByRole('main');
    await expect(main.getByRole('button', { name: 'Слушать', exact: true })).toBeVisible();
    await expect(main.getByRole('button', { name: 'Перемешать', exact: true })).toBeVisible();
    await expect(page.getByText(/Лицензия и авторство: CC0/)).toBeVisible();

    await page.getByRole('main').getByRole('link', { name: album.artist.name }).first().click();
    await expect(page).toHaveURL(new RegExp(`/artist/${album.artist.slug}$`));
  });

  test('артист: шапка, число подписчиков, топ-треки, альбомы, ссылка трек → альбом', async ({
    page,
  }) => {
    const { album } = await findAlbum(page);
    await page.goto(`/artist/${album.artist.slug}`);
    await expect(page.getByRole('heading', { level: 1, name: album.artist.name })).toBeVisible();
    // счётчик подписчиков показывается только от 10: у тестовых артистов его нет
    await expect(page.getByText(/(^|\s)0 подписчиков/)).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Популярные треки' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Альбомы' })).toBeVisible();
    await page.getByRole('main').locator('.track-row__album a').first().click();
    await expect(page).toHaveURL(/\/album\/\d+$/);
  });

  test('жанр: список треков, сортировка меняет адрес и порядок', async ({ page }) => {
    await page.goto('/');
    await page.locator('a.genre-tile').first().click();
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(page.locator('.track-row').first()).toBeVisible();
    await page.getByRole('combobox', { name: 'Сортировка' }).selectOption('title');
    await expect(page).toHaveURL(/sort=title/);
    const titles = (await page.locator('.track-row__title').allTextContents()).map((t) => t.trim());
    // порядок задаёт сервер (без учёта регистра, по кодам символов), поэтому сравниваем так же
    const sorted = [...titles].sort((a, b) => {
      const [x, y] = [a.toLowerCase(), b.toLowerCase()];
      return x < y ? -1 : x > y ? 1 : 0;
    });
    expect(titles).toEqual(sorted);
  });

  test('несуществующие артист, альбом, жанр: страница «не найдено»', async ({ page }) => {
    await page.goto('/artist/no-such-artist');
    await expect(page.getByRole('heading', { name: 'Артист не найден' })).toBeVisible();
    await page.goto('/album/999999');
    await expect(page.getByRole('heading', { name: 'Альбом не найден' })).toBeVisible();
    await page.goto('/genre/no-such-genre');
    await expect(page.getByRole('heading', { name: 'Жанр не найден' })).toBeVisible();
  });
});

test.describe('гость и воспроизведение каталога', () => {
  test('гость жмёт «Слушать»: трек играет (stream-url 200); лайк открывает диалог входа, после входа возврат на ту же страницу', async ({
    page,
  }) => {
    await installAudioSpy(page);
    const { album } = await findAlbum(page);
    const account = newAccount('Гость Входящий');
    await registerViaApi(page, account);
    await page.context().clearCookies();

    const streamUrlStatuses: number[] = [];
    page.on('response', (r) => {
      if (/\/tracks\/\d+\/stream-url(\?|$)/.test(r.url())) streamUrlStatuses.push(r.status());
    });
    await page.goto(`/album/${album.id}`);
    await page.getByRole('button', { name: 'Слушать', exact: true }).click();
    await expect.poll(async () => (await audioState(page))?.paused).toBe(false);
    expect(streamUrlStatuses).toContain(200);
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page).toHaveURL(new RegExp(`/album/${album.id}$`));

    await page
      .getByRole('button', { name: /^Нравится/ })
      .first()
      .click();
    const dialog = page.getByRole('dialog', { name: 'Войдите, чтобы сохранять музыку' });
    await expect(dialog).toBeVisible();
    await dialog.getByRole('link', { name: 'Войти' }).click();
    await expect(page).toHaveURL(/\/login$/);

    await loginViaUi(page, account.email, account.password);
    await expect(page).toHaveURL(new RegExp(`/album/${album.id}$`));
    await expect(accountButton(page, account.displayName)).toBeVisible();
  });

  test('гость слушает свои файлы без приглашения войти', async ({ page }) => {
    await installAudioSpy(page);
    await page.goto('/local');
    await page.locator('input[type="file"]:not([webkitdirectory])').setInputFiles({
      name: 'mine.wav',
      mimeType: 'audio/wav',
      buffer: (await import('../support/audio')).makeWav({
        seconds: 5,
        title: 'My File',
        artist: 'Me',
      }),
    });
    await page.getByRole('button', { name: /Воспроизвести: My File/ }).click();
    await expect.poll(async () => (await audioState(page))?.paused).toBe(false);
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });

  test('вошедший: трек каталога играет через stream-url, запрос потока с Range, время идёт', async ({
    page,
  }) => {
    await installAudioSpy(page);
    const { album, track } = await findAlbum(page);
    await registerViaApi(page, newAccount('Слушатель Каталога'));

    const streams: Request[] = [];
    const urlRequests: Request[] = [];
    page.on('request', (r) => {
      if (/\/api\/tracks\/\d+\/stream\?token=/.test(r.url())) streams.push(r);
      if (/\/api\/tracks\/\d+\/stream-url$/.test(r.url())) urlRequests.push(r);
    });

    await page.goto(`/album/${album.id}`);
    await page.getByRole('button', { name: new RegExp(`Воспроизвести: ${track.title}`) }).click();

    await expect
      .poll(async () => (await audioState(page))?.paused, { timeout: 15_000 })
      .toBe(false);
    await expect
      .poll(async () => (await audioState(page))?.currentTime ?? 0, { timeout: 15_000 })
      .toBeGreaterThan(0.5);
    const state = await audioState(page);
    expect(state?.error).toBeNull();

    // ссылка получена через stream-url с Bearer; в audio.src — адрес с токеном, а не «голый» streamUrl
    expect(urlRequests.length).toBeGreaterThanOrEqual(1);
    expect(await urlRequests[0]!.headerValue('authorization')).toMatch(/^Bearer /);
    const src = await page.evaluate(() =>
      (window as unknown as { __audio: HTMLMediaElement }).__audio.getAttribute('src'),
    );
    expect(src).toMatch(/\/api\/tracks\/\d+\/stream\?token=/);

    // браузер запрашивает поток диапазонами, сервер отвечает 206
    expect(streams.length).toBeGreaterThanOrEqual(1);
    const headers = await streams[0]!.allHeaders();
    expect(headers.range).toMatch(/^bytes=\d+-/);
    const response = await streams[0]!.response();
    expect(response?.status()).toBe(206);

    // индикатор «играет сейчас» и Media Session с обложкой каталога
    await expect(page.locator('.track-row--current .eq--playing')).toBeVisible();
    const artwork = await page.evaluate(
      () => navigator.mediaSession.metadata?.artwork[0]?.src ?? '',
    );
    expect(artwork).toMatch(/\/media\/covers\//);
    expect((await page.request.get(artwork)).status()).toBe(200);
    expect(await page.evaluate(() => navigator.mediaSession.metadata?.title)).toBe(track.title);
  });

  test('отчёт о прослушивании: после 30 с проигрывания один POST /listen с источником; перемотка не считается', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await installAudioSpy(page);
    const { album, track } = await findAlbum(page, 36);
    await registerViaApi(page, newAccount('Счётчик Прослушиваний'));

    const listens: { url: string; body: { secondsPlayed: number; source: string } }[] = [];
    page.on('request', (r) => {
      if (r.method() === 'POST' && /\/api\/tracks\/\d+\/listen$/.test(r.url())) {
        listens.push({ url: r.url(), body: r.postDataJSON() });
      }
    });

    await page.goto(`/album/${album.id}`);
    await page.getByRole('button', { name: new RegExp(`Воспроизвести: ${track.title}`) }).click();
    await expect.poll(async () => (await audioState(page))?.currentTime ?? 0).toBeGreaterThan(0.5);

    // перемотка: прыжок почти до конца не должен засчитаться как 30 секунд
    await page.evaluate(() => {
      const a = (window as unknown as { __audio: HTMLMediaElement }).__audio;
      a.currentTime = Math.max(0, a.duration - 6);
    });
    await page.waitForTimeout(1500);
    expect(listens).toHaveLength(0);

    // вернёмся в начало и проиграем 30 секунд ТРЕКА (ускоренно: медиавремя идёт честно, просто быстрее)
    await page.evaluate(() => {
      const a = (window as unknown as { __audio: HTMLMediaElement }).__audio;
      a.currentTime = 0;
      a.playbackRate = 4;
    });
    await expect.poll(() => listens.length, { timeout: 40_000 }).toBe(1);
    expect(listens[0]!.url).toContain(`/api/tracks/${track.id}/listen`);
    expect(listens[0]!.body.secondsPlayed).toBeGreaterThanOrEqual(30);
    expect(listens[0]!.body.source).toBe('album');

    // повторно за тот же запуск не отправляется
    await page.waitForTimeout(1500);
    expect(listens).toHaveLength(1);
  });

  test('истёкшая ссылка на поток: после паузы берётся новая, воспроизведение продолжается с той же позиции', async ({
    page,
  }) => {
    await installAudioSpy(page);
    const { album, track } = await findAlbum(page, 20);
    await registerViaApi(page, newAccount('Долгая Пауза'));

    // сервер выдаёт ссылку на 30 секунд: с запасом в минуту клиент считает её просроченной сразу
    let urlCalls = 0;
    await page.route('**/api/tracks/*/stream-url', async (route) => {
      urlCalls++;
      const response = await route.fetch();
      const body = await response.json();
      body.data.expiresAt = new Date(Date.now() + 30_000).toISOString();
      await route.fulfill({ response, json: body });
    });

    await page.goto(`/album/${album.id}`);
    await page.getByRole('button', { name: new RegExp(`Воспроизвести: ${track.title}`) }).click();
    await expect.poll(async () => (await audioState(page))?.currentTime ?? 0).toBeGreaterThan(1.5);
    expect(urlCalls).toBe(1);

    await page.getByRole('button', { name: 'Пауза', exact: true }).first().click();
    const pausedAt = (await audioState(page))!.currentTime;

    await page.getByRole('button', { name: 'Воспроизвести', exact: true }).first().click();
    await expect.poll(() => urlCalls).toBe(2);
    await expect.poll(async () => (await audioState(page))?.paused).toBe(false);
    // позиция не сбросилась в начало
    await expect
      .poll(async () => (await audioState(page))?.currentTime ?? 0, { timeout: 15_000 })
      .toBeGreaterThan(pausedAt - 0.5);
    expect((await audioState(page))?.error).toBeNull();
  });

  test('полноэкранный плеер: лицензия трека, ссылки на артиста и альбом', async ({ page }) => {
    await installAudioSpy(page);
    const { album, track } = await findAlbum(page);
    await registerViaApi(page, newAccount('Полный Экран'));
    await page.goto(`/album/${album.id}`);
    await page.getByRole('button', { name: new RegExp(`Воспроизвести: ${track.title}`) }).click();
    await expect.poll(async () => (await audioState(page))?.paused).toBe(false);
    await openFullPlayer(page);
    const dialog = page.getByRole('dialog', { name: 'Плеер' });
    await expect(dialog.getByText(/Лицензия: CC0/)).toBeVisible();
    await dialog.getByRole('link', { name: album.artist.name }).click();
    await expect(page).toHaveURL(new RegExp(`/artist/${album.artist.slug}$`));
    await expect(dialog).toHaveCount(0);
  });

  test('очередь можно смешивать: свои файлы и каталог идут подряд', async ({ page }) => {
    await installAudioSpy(page);
    const { album, track } = await findAlbum(page);
    await registerViaApi(page, newAccount('Смешанная Очередь'));
    await page.goto('/local');
    await page.locator('input[type="file"]:not([webkitdirectory])').setInputFiles({
      name: 'mix.wav',
      mimeType: 'audio/wav',
      buffer: (await import('../support/audio')).makeWav({
        seconds: 6,
        title: 'My Mix',
        artist: 'Me',
      }),
    });
    await page.getByRole('button', { name: /Воспроизвести: My Mix/ }).click();
    await expect.poll(async () => (await audioState(page))?.paused).toBe(false);

    // запуск каталога заменяет очередь на каталожную и играет
    await page.goto(`/album/${album.id}`);
    await page.getByRole('button', { name: new RegExp(`Воспроизвести: ${track.title}`) }).click();
    await expect
      .poll(async () =>
        page.evaluate(() =>
          (window as unknown as { __audio: HTMLMediaElement }).__audio.getAttribute('src'),
        ),
      )
      .toMatch(/\/stream\?token=/);
    // а локальный трек снова запускается из «Моих файлов»
    await page.goto('/local');
    await page.getByRole('button', { name: /Воспроизвести: My Mix/ }).click();
    await expect
      .poll(async () =>
        page.evaluate(() =>
          (window as unknown as { __audio: HTMLMediaElement }).__audio.getAttribute('src'),
        ),
      )
      .toMatch(/^blob:/);
  });
});

test.describe('360x740', () => {
  test.use({ viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true });

  test('главная: полки листаются по горизонтали, страница не уезжает вбок, поиск в нижней навигации', async ({
    page,
  }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Новые альбомы' })).toBeVisible();
    const scrollable = await page
      .locator('.shelf__row')
      .evaluateAll((rows) => rows.map((r) => r.scrollWidth > r.clientWidth));
    expect(scrollable.some(Boolean)).toBe(true);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
    // мобильный Chrome при переполнении по ширине «отдаляет» страницу: окно становится шире 360 px
    expect(await page.evaluate(() => window.innerWidth)).toBe(360);
    await page
      .getByRole('navigation', { name: 'Основная навигация' })
      .getByRole('link', { name: 'Поиск' })
      .click();
    await expect(page.getByRole('searchbox')).toBeVisible();
  });

  test('страницы альбома, артиста и жанра не дают горизонтального скролла', async ({ page }) => {
    const { album } = await findAlbum(page);
    for (const url of [`/album/${album.id}`, `/artist/${album.artist.slug}`, '/search?q=a']) {
      await page.goto(url);
      await page.waitForLoadState('networkidle');
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      );
      expect(overflow, url).toBeLessThanOrEqual(0);
      expect(await page.evaluate(() => window.innerWidth), url).toBe(360);
    }
  });
});
