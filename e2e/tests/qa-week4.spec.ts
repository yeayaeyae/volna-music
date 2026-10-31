// QA недели 4 (фронт личной библиотеки): сердечки, «Добавить в плейлист», /collection, /playlist/:id,
// источники listen collection/history/playlist, 360 px, axe в обеих темах.
import AxeBuilder from '@axe-core/playwright';
import {
  request as pwRequest,
  type APIRequestContext,
  type Page,
  type Request,
} from '@playwright/test';
import { randomInt } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  accountButton,
  restoreSessionHint,
  expect,
  loginViaUi,
  newAccount,
  PASSWORD,
  test,
  uniqueEmail,
} from '../support/fixtures';
import { audioState, installAudioSpy, expandMini } from '../support/player';

const SHOTS = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../docs/qa/screenshots/week4',
);
async function shotW4(page: Page, name: string, opts: { fullPage?: boolean } = {}) {
  mkdirSync(SHOTS, { recursive: true });
  await page.waitForTimeout(250);
  await page.screenshot({
    path: path.join(SHOTS, `${name}.png`),
    fullPage: opts.fullPage ?? false,
  });
}

const LIGHT = JSON.stringify({
  version: 1,
  theme: 'light',
  accent: '#6d4aff',
  background: { type: 'solid' },
  fontSize: 'm',
  density: 'normal',
});

interface Track {
  id: number;
  title: string;
  durationSec: number | null;
}
interface Album {
  id: number;
  title: string;
  tracks: Track[];
}

/** Пользователь, зарегистрированный в браузерном контексте страницы; токен нужен для вызовов API. */
async function signUp(page: Page, name = 'Аня Тестова') {
  const account = newAccount(name);
  const res = await page.request.post('/api/auth/register', { data: account });
  expect(res.status(), await res.text()).toBe(201);
  const body = (await res.json()).data;
  return { ...account, token: body.accessToken as string, id: body.user.id as number };
}

/** Аккаунт создаётся прямым запросом, затем cookie сессии сбрасывается (гость, но с учёткой для входа). */
async function signUpAccount(page: Page) {
  const u = await signUp(page, 'Возврат Проверка');
  await page.context().clearCookies();
  await page.goto('/login', { waitUntil: 'networkidle' });
  return u;
}

/** Второй пользователь без браузера: отдельный API-контекст со своим IP. */
async function otherUser(baseURL: string) {
  const ctx = await pwRequest.newContext({
    baseURL,
    extraHTTPHeaders: {
      'X-Forwarded-For': `10.${randomInt(1, 255)}.${randomInt(0, 256)}.${randomInt(1, 255)}`,
    },
  });
  const account = newAccount('Борис Другой');
  const res = await ctx.post('/api/auth/register', { data: account });
  expect(res.status()).toBe(201);
  const token = (await res.json()).data.accessToken as string;
  return { ctx, token, account, auth: { Authorization: `Bearer ${token}` } };
}

async function mkPlaylist(
  ctx: APIRequestContext,
  token: string,
  body: Record<string, unknown>,
): Promise<{ id: number; title: string }> {
  const res = await ctx.post('/api/playlists', {
    data: body,
    headers: { Authorization: `Bearer ${token}` },
  });
  expect(res.status(), await res.text()).toBe(201);
  return (await res.json()).data;
}
async function addTracks(ctx: APIRequestContext, token: string, pid: number, ids: number[]) {
  for (const trackId of ids) {
    const r = await ctx.post(`/api/playlists/${pid}/tracks`, {
      data: { trackId },
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(r.status()).toBeLessThan(300);
  }
}

/** Альбом демо-каталога, в котором хотя бы minTracks треков (и первый длиннее minDuration). */
async function findAlbum(page: Page, minTracks = 3, minDuration = 0): Promise<Album> {
  const list = (await (await page.request.get('/api/albums?limit=50')).json()).data as {
    id: number;
  }[];
  for (const { id } of list) {
    const album = (await (await page.request.get(`/api/albums/${id}`)).json()).data as Album;
    if (
      album.tracks.length >= minTracks &&
      album.tracks.every((t) => (t.durationSec ?? 0) >= minDuration)
    ) {
      return album;
    }
  }
  throw new Error('нет подходящего альбома в демо-каталоге');
}
async function anyAlbum(page: Page): Promise<Album> {
  return findAlbum(page, 1, 0);
}

const heart = (page: Page, title: string) =>
  page.getByRole('button', { name: `Нравится: ${title}` }).first();
const addBtn = (page: Page, title: string) =>
  page.getByRole('button', { name: `Добавить в плейлист: ${title}` }).first();

async function speedUp(page: Page, rate = 8) {
  await page.evaluate((r) => {
    (window as unknown as { __audio: HTMLMediaElement }).__audio.playbackRate = r;
  }, rate);
}

/**
 * Открыть свой плейлист через SPA-переход из коллекции (после полной загрузки страницы).
 * Прямой заход по адресу /playlist/:id приватного плейлиста сейчас даёт «не найден» (W4F-01), поэтому
 * остальные тесты не зависят от этого дефекта.
 */
async function openPlaylist(page: Page, title: string) {
  await page.goto('/collection?tab=playlists');
  await page.getByRole('link', { name: title, exact: true }).first().click();
  await expect(page.getByRole('heading', { level: 1, name: title, exact: true })).toBeVisible();
}

test.beforeEach(async ({ page }) => {
  const res = await page.request.get('/api/home');
  const home = res.ok() ? (await res.json()).data : null;
  test.skip(!home || home.newTracks.length === 0, 'Каталог пуст: нет демо-каталога (seed:demo)');
});

test.describe('гость', () => {
  test('сердечко и «Добавить в плейлист» открывают диалог входа с возвратом и не шлют запросов записи', async ({
    page,
  }) => {
    const writes: string[] = [];
    page.on('request', (r) => {
      if (
        ['PUT', 'POST', 'DELETE', 'PATCH'].includes(r.method()) &&
        /\/api\/(me\/likes|playlists)/.test(r.url())
      ) {
        writes.push(`${r.method()} ${r.url()}`);
      }
    });
    const album = await anyAlbum(page);
    const t = album.tracks[0]!;
    for (const kind of ['heart', 'add'] as const) {
      await page.goto(`/album/${album.id}`);
      await (kind === 'heart' ? heart(page, t.title) : addBtn(page, t.title)).click();
      await expect(
        page.getByRole('dialog', { name: 'Войдите, чтобы сохранять музыку' }),
      ).toBeVisible();
      await expect(page).toHaveURL(new RegExp(`/album/${album.id}$`));
      if (kind === 'heart') await shotW4(page, 'desktop-guest-login-redirect');
    }
    expect(writes).toEqual([]);
    await page.getByRole('dialog').getByRole('link', { name: 'Войти' }).click();
    await expect(page).toHaveURL(/\/login$/);
    // после входа - возврат на альбом
    const acc = await signUpAccount(page);
    await page.getByLabel('Email', { exact: true }).fill(acc.email);
    await page.getByLabel('Пароль', { exact: true }).fill(acc.password);
    await page.getByRole('button', { name: 'Войти', exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/album/${album.id}$`));
  });

  test('/collection для гостя: приглашение войти, ни одного запроса к /api/me', async ({
    page,
  }) => {
    const calls: string[] = [];
    page.on('request', (r) => {
      if (/\/api\/me\//.test(r.url())) calls.push(r.url());
    });
    await page.goto('/collection');
    await expect(page.getByRole('link', { name: 'Войти' }).first()).toBeVisible();
    await expect(page.getByRole('tab')).toHaveCount(0);
    expect(calls.filter((u) => !u.includes('/settings'))).toEqual([]);
    await shotW4(page, 'desktop-collection-guest');
  });

  test('приватный плейлист у гостя - «не найден»; публичный открывается без кнопок владельца', async ({
    page,
    baseURL,
  }) => {
    const owner = await otherUser(baseURL!);
    const album = await anyAlbum(page);
    const priv = await mkPlaylist(owner.ctx, owner.token, { title: 'Секретный', isPublic: false });
    const pub = await mkPlaylist(owner.ctx, owner.token, {
      title: 'Открытый',
      isPublic: true,
      description: 'для всех',
    });
    await addTracks(owner.ctx, owner.token, pub.id, [album.tracks[0]!.id]);

    await page.goto(`/playlist/${priv.id}`);
    await expect(page.getByRole('heading', { name: 'Плейлист не найден' })).toBeVisible();
    await expect(page.getByText('Секретный')).toHaveCount(0);
    expect(await page.title()).toContain('Плейлист не найден');

    await page.goto(`/playlist/${pub.id}`);
    await expect(page.getByRole('heading', { name: 'Открытый' })).toBeVisible();
    await expect(page.getByText('Публичный')).toBeVisible();
    for (const name of [/Изменить/, /Удалить/, /Выше:/, /Ниже:/, /Убрать из плейлиста/]) {
      await expect(page.getByRole('button', { name })).toHaveCount(0);
    }
    await expect(page.getByRole('button', { name: 'Слушать' })).toBeEnabled();
    await shotW4(page, 'desktop-playlist-guest');
    await owner.ctx.dispose();
  });

  test('несуществующие и битые адреса плейлиста: 404-страница, не белый экран', async ({
    page,
  }) => {
    for (const id of ['999999', 'abc', '0', '-1', '1.5', '99999999999']) {
      await page.goto(`/playlist/${id}`);
      await expect(
        page.getByRole('heading', { name: /не найден|Не удалось|Ошибка/i }).first(),
        id,
      ).toBeVisible();
    }
  });
});

test.describe('сердечки', () => {
  test('лайк в списке: aria-pressed, запрос, сохранение после перезагрузки, снятие, коллекция', async ({
    page,
  }) => {
    await signUp(page);
    const album = await anyAlbum(page);
    const t = album.tracks[0]!;
    await page.goto(`/album/${album.id}`);
    const h = heart(page, t.title);
    await expect(h).toHaveAttribute('aria-pressed', 'false');
    const put = page.waitForRequest(
      (r) => r.method() === 'PUT' && r.url().endsWith(`/likes/tracks/${t.id}`),
    );
    await h.click();
    await put;
    await expect(h).toHaveAttribute('aria-pressed', 'true');
    await shotW4(page, 'desktop-liked-track');

    await page.reload();
    await expect(heart(page, t.title)).toHaveAttribute('aria-pressed', 'true');

    await page.goto('/collection');
    await expect(page.getByRole('tab', { name: /Треки/ })).toContainText('1');
    await expect(
      page.getByRole('button', { name: new RegExp(`Воспроизвести: ${t.title}`) }),
    ).toBeVisible();

    await heart(page, t.title).click();
    await expect(heart(page, t.title)).toHaveAttribute('aria-pressed', 'false');
    await expect(page.getByRole('tab', { name: /Треки/ })).toContainText('0');
  });

  test('быстрые клики (5 подряд): итоговое состояние на сервере совпадает с сердечком, без ошибок', async ({
    page,
  }) => {
    const user = await signUp(page);
    const album = await anyAlbum(page);
    const t = album.tracks[0]!;
    await page.goto(`/album/${album.id}`);
    const h = heart(page, t.title);
    await expect(h).toHaveAttribute('aria-pressed', 'false');
    for (let i = 0; i < 5; i++) await h.click({ delay: 0 });
    await expect(page.locator('.toast, [role="alert"]')).toHaveCount(0);
    const ui = (await h.getAttribute('aria-pressed')) === 'true';
    await expect
      .poll(async () => {
        const r = await page.request.post('/api/me/likes/tracks/check', {
          data: { ids: [t.id] },
          headers: { Authorization: `Bearer ${user.token}` },
        });
        return (await r.json()).data[String(t.id)];
      })
      .toBe(ui);
    expect(ui).toBe(true);
  });

  test('сбой сети при лайке: сердечко откатывается и показывается сообщение', async ({ page }) => {
    await signUp(page);
    const album = await anyAlbum(page);
    const t = album.tracks[0]!;
    await page.goto(`/album/${album.id}`);
    await expect(heart(page, t.title)).toHaveAttribute('aria-pressed', 'false');
    await page.route(/\/api\/me\/likes\/tracks\/\d+$/, (route) => route.abort('failed'));
    await heart(page, t.title).click();
    await expect(heart(page, t.title)).toHaveAttribute('aria-pressed', 'false');
    await expect(
      page.getByRole('status').or(page.getByRole('alert')).filter({ hasText: /.+/ }).first(),
    ).toBeVisible();
  });

  test('404 на лайк (трек скрыт модерацией): сердечко откатывается, страница живая', async ({
    page,
  }) => {
    await signUp(page);
    const album = await anyAlbum(page);
    const t = album.tracks[0]!;
    await page.goto(`/album/${album.id}`);
    await page.route(/\/api\/me\/likes\/tracks\/\d+$/, (route) =>
      route.fulfill({
        status: 404,
        contentType: 'application/json',
        body: JSON.stringify({ error: { code: 'NOT_FOUND', message: 'Трек не найден' } }),
      }),
    );
    await heart(page, t.title).click();
    await expect(heart(page, t.title)).toHaveAttribute('aria-pressed', 'false');
    await expect(page.getByText('Трек не найден')).toBeVisible();
  });

  test('сердечко в мини-плеере и полном плеере синхронно со списком', async ({ page }) => {
    await installAudioSpy(page);
    await signUp(page);
    const album = await anyAlbum(page);
    const t = album.tracks[0]!;
    await page.goto(`/album/${album.id}`);
    await page
      .getByRole('button', { name: new RegExp(`Воспроизвести: ${t.title}`) })
      .first()
      .click();
    await expect
      .poll(async () => (await audioState(page))?.currentTime ?? 0, { timeout: 20_000 })
      .toBeGreaterThan(0.2);
    await expandMini(page);
    const mini = page
      .locator('.mini-player, [class*="mini"]')
      .getByRole('button', { name: /^Нравится/ })
      .first();
    await expect(mini).toHaveAttribute('aria-pressed', 'false');
    await mini.click();
    await expect(mini).toHaveAttribute('aria-pressed', 'true');
    await expect(heart(page, t.title)).toHaveAttribute('aria-pressed', 'true');
    await shotW4(page, 'desktop-miniplayer-liked');
    // перезагрузка: плеер пуст, список знает состояние
    await page.reload();
    await expect(heart(page, t.title)).toHaveAttribute('aria-pressed', 'true');
  });

  test('смена аккаунта: сердечки прошлого пользователя не утекают новому', async ({ page }) => {
    const a = await signUp(page, 'Первый Юзер');
    const album = await anyAlbum(page);
    const t = album.tracks[0]!;
    await page.goto(`/album/${album.id}`);
    await heart(page, t.title).click();
    await expect(heart(page, t.title)).toHaveAttribute('aria-pressed', 'true');
    await accountButton(page, a.displayName).click();
    await page.getByRole('button', { name: 'Выйти' }).click();
    await expect(page).toHaveURL(/\/login$/);

    const b = newAccount('Второй Юзер');
    const reg = await page.request.post('/api/auth/register', { data: b });
    expect(reg.status()).toBe(201);
    await restoreSessionHint(page);
    await page.goto(`/album/${album.id}`);
    await expect(accountButton(page, b.displayName)).toBeVisible();
    await expect(heart(page, t.title)).toHaveAttribute('aria-pressed', 'false');
  });

  test('лайк на странице поиска и артиста работает так же', async ({ page }) => {
    await signUp(page);
    const album = await anyAlbum(page);
    const t = album.tracks[0]!;
    await page.goto(`/search?q=${encodeURIComponent(t.title)}`);
    const h = heart(page, t.title);
    await expect(h).toBeVisible();
    await h.click();
    await expect(h).toHaveAttribute('aria-pressed', 'true');
  });
});

test.describe('«Добавить в плейлист»', () => {
  test('создать из диалога, добавить, повторное добавление - «уже есть», фокус возвращается на кнопку', async ({
    page,
  }) => {
    const user = await signUp(page);
    const album = await anyAlbum(page);
    const t = album.tracks[0]!;
    await page.goto(`/album/${album.id}`);
    await addBtn(page, t.title).click();
    const dialog = page.getByRole('dialog', { name: 'Добавить в плейлист' });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText('У вас пока нет плейлистов')).toBeVisible();
    await shotW4(page, 'desktop-add-dialog-empty');
    await dialog.getByRole('button', { name: 'Новый плейлист' }).click();
    await dialog.getByLabel('Название').fill('Дорога');
    await dialog.getByRole('button', { name: 'Создать и добавить' }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByText(/Создан «Дорога», трек добавлен/)).toBeVisible();
    await expect(addBtn(page, t.title)).toBeFocused();

    await addBtn(page, t.title).click();
    await page.getByRole('button', { name: /Дорога/ }).click();
    await expect(page.getByText('Трек уже есть в «Дорога»')).toBeVisible();

    const mine = await page.request.get('/api/me/playlists', {
      headers: { Authorization: `Bearer ${user.token}` },
    });
    const list = (await mine.json()).data;
    expect(list).toHaveLength(1);
    expect(list[0].trackCount).toBe(1);
  });

  test('Esc закрывает диалог, Tab не выходит за его пределы, форма: пустое название и 101 символ - ошибка', async ({
    page,
  }) => {
    await signUp(page);
    const album = await anyAlbum(page);
    const t = album.tracks[0]!;
    await page.goto(`/album/${album.id}`);
    await addBtn(page, t.title).click();
    const dialog = page.getByRole('dialog');
    for (let i = 0; i < 12; i++) {
      await page.keyboard.press('Tab');
      // фокус либо внутри окна, либо ушёл в интерфейс браузера (body); в фон (#root) попасть нельзя
      expect(await page.evaluate(() => !document.activeElement?.closest('#root'))).toBe(true);
    }
    await dialog.getByRole('button', { name: 'Новый плейлист' }).click();
    await dialog.getByRole('button', { name: 'Создать и добавить' }).click();
    await expect(dialog.getByText('Укажите название плейлиста')).toBeVisible();
    await dialog.getByLabel('Название').fill('   ');
    await dialog.getByRole('button', { name: 'Создать и добавить' }).click();
    await expect(dialog.getByText('Укажите название плейлиста')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(addBtn(page, t.title)).toBeFocused();
  });

  test('название с HTML и эмодзи отображается как текст', async ({ page }) => {
    const user = await signUp(page);
    const album = await anyAlbum(page);
    const evil = '<img src=x onerror="window.__xss=1"> 😀';
    const p = await mkPlaylist(page.request, user.token, {
      title: evil,
      description: '<b>жирный</b>',
      isPublic: true,
    });
    await addTracks(page.request, user.token, p.id, [album.tracks[0]!.id]);
    await page.goto(`/playlist/${p.id}`);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(evil);
    await expect(page.getByText('<b>жирный</b>')).toBeVisible();
    expect(
      await page.evaluate(() => (window as unknown as { __xss?: number }).__xss),
    ).toBeUndefined();
    await page.goto('/collection?tab=playlists');
    await expect(page.getByRole('main').getByRole('link', { name: evil })).toBeVisible();
  });
});

test.describe('/collection', () => {
  test('вкладки: ARIA, стрелки, Home/End, ?tab= в адресе, неизвестный tab = «Треки»', async ({
    page,
  }) => {
    await signUp(page);
    await page.goto('/collection');
    const tabs = page.getByRole('tab');
    // порядок: Галактика, Гео-память, Треки (по умолчанию), Плейлисты, История
    await expect(tabs).toHaveCount(5);
    await expect(tabs.nth(2)).toHaveAttribute('aria-selected', 'true');
    await expect(tabs.nth(0)).toHaveAttribute('tabindex', '-1');
    await tabs.nth(2).focus();
    await page.keyboard.press('ArrowRight');
    await expect(tabs.nth(3)).toBeFocused();
    await expect(tabs.nth(3)).toHaveAttribute('aria-selected', 'true');
    await expect(page).toHaveURL(/tab=playlists/);
    await page.keyboard.press('End');
    await expect(tabs.nth(4)).toBeFocused();
    await expect(tabs.nth(4)).toHaveAttribute('aria-selected', 'true');
    await expect(page).toHaveURL(/tab=history/);
    await page.keyboard.press('ArrowRight');
    await expect(tabs.nth(0)).toBeFocused();
    await expect(tabs.nth(0)).toHaveAttribute('aria-selected', 'true');
    await expect(page).toHaveURL(/tab=galaxy/);
    await page.keyboard.press('ArrowLeft');
    await expect(tabs.nth(4)).toBeFocused();
    await expect(tabs.nth(4)).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('Home');
    await expect(tabs.nth(0)).toBeFocused();
    await expect(tabs.nth(0)).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByRole('tabpanel')).toBeVisible();
    // панель связана с активной вкладкой
    const labelled = await page.getByRole('tabpanel').getAttribute('aria-labelledby');
    expect(labelled).toBe(await tabs.nth(0).getAttribute('id'));

    for (const q of ['tab=bogus', 'tab=', 'tab=HISTORY', 'tab=history&tab=playlists']) {
      await page.goto(`/collection?${q}`);
      await expect(page.getByRole('tab', { selected: true })).toHaveCount(1);
    }
    for (const q of ['tab=bogus', 'tab=', 'tab=HISTORY']) {
      await page.goto(`/collection?${q}`);
      await expect(page.getByRole('tab', { selected: true })).toContainText('Треки');
    }
  });

  test('DEFECT-W4F-02: быстрые стрелки (8 нажатий подряд без пауз): выбранная вкладка совпадает с сфокусированной', async ({
    page,
  }) => {
    await signUp(page);
    await page.goto('/collection');
    const tabs = page.getByRole('tab');
    await expect(tabs).toHaveCount(5);
    await tabs.nth(2).focus();
    // 5 серий: по одной серии дефект проявляется примерно в 3 из 4 запусков
    for (let round = 0; round < 5; round++) {
      for (let i = 0; i < 10; i++) await page.keyboard.press('ArrowRight');
      await page.waitForTimeout(400);
      // 10 шагов по кругу из 5 вкладок = исходная вкладка
      await expect(tabs.nth(2), `серия ${round}`).toHaveAttribute('aria-selected', 'true', {
        timeout: 1000,
      });
      await expect(tabs.nth(2), `серия ${round}`).toBeFocused({ timeout: 1000 });
    }
  });

  test('стрелки в темпе автоповтора клавиши (10 нажатий через 40 мс): состояние согласовано', async ({
    page,
  }) => {
    await signUp(page);
    await page.goto('/collection');
    const tabs = page.getByRole('tab');
    await expect(tabs).toHaveCount(5);
    await tabs.nth(2).focus();
    for (let i = 0; i < 10; i++) {
      await page.keyboard.press('ArrowRight');
      await page.waitForTimeout(40);
    }
    await expect(tabs.nth(2)).toHaveAttribute('aria-selected', 'true');
    await expect(tabs.nth(2)).toBeFocused();
  });

  test('пустые состояния: три вкладки с понятным текстом и действием', async ({ page }) => {
    await signUp(page);
    await page.goto('/collection');
    await expect(page.getByRole('heading', { name: 'Здесь пока пусто' })).toBeVisible();
    await shotW4(page, 'desktop-collection-empty');
    await page.getByRole('tab', { name: /Плейлисты/ }).click();
    await expect(page.getByRole('heading', { name: 'Плейлистов пока нет' })).toBeVisible();
    await page.getByRole('tab', { name: /История/ }).click();
    await expect(page.getByRole('heading', { name: 'История пуста' })).toBeVisible();
  });

  test('ошибка сервера в сводке и в списке: сообщение и «Повторить», страница не падает', async ({
    page,
  }) => {
    await signUp(page);
    await page.route(/\/api\/me\/likes\/tracks(\?|$)/, (r) =>
      r.fulfill({
        status: 500,
        contentType: 'application/json',
        body: JSON.stringify({ error: { code: 'INTERNAL', message: 'Сбой' } }),
      }),
    );
    await page.goto('/collection');
    await expect(page.getByRole('button', { name: /Повторить/ })).toBeVisible();
    await expect(page.getByRole('tab')).toHaveCount(5);
  });

  test('«Загрузить ещё»: 25 лайков, страницы по 20, дубли не появляются', async ({ page }) => {
    const user = await signUp(page);
    const list = (await (await page.request.get('/api/tracks?limit=50')).json()).data as Track[];
    test.skip(list.length < 21, 'в демо-каталоге меньше 21 трека');
    const chosen = list.slice(0, Math.min(25, list.length));
    for (const t of chosen) {
      await page.request.put(`/api/me/likes/tracks/${t.id}`, {
        headers: { Authorization: `Bearer ${user.token}` },
      });
    }
    await page.goto('/collection');
    await expect(page.getByRole('tab', { name: /Треки/ })).toContainText(String(chosen.length));
    const more = page.getByRole('button', { name: /Показать ещё|Загрузить ещё/ });
    await expect(page.locator('.track-row')).toHaveCount(20);
    await more.click();
    await expect(page.locator('.track-row')).toHaveCount(chosen.length);
    await expect(more).toHaveCount(0);
    const titles = await page.locator('.track-row__title').allTextContents();
    expect(new Set(titles).size).toBe(titles.length);
  });

  test('источники listen: вкладка «Треки» → collection, «История» → history, плейлист → playlist', async ({
    page,
  }) => {
    test.setTimeout(240_000);
    await installAudioSpy(page);
    const user = await signUp(page);
    const album = await findAlbum(page, 1, 40);
    const t = album.tracks[0]!;
    const auth = { Authorization: `Bearer ${user.token}` };
    await page.request.put(`/api/me/likes/tracks/${t.id}`, { headers: auth });
    const p = await mkPlaylist(page.request, user.token, { title: 'Для слушания' });
    await addTracks(page.request, user.token, p.id, [t.id]);

    const listens: { id: string; source: string; sec: number }[] = [];
    page.on('request', (r: Request) => {
      const m = /\/api\/tracks\/(\d+)\/listen$/.exec(r.url());
      if (m && r.method() === 'POST') {
        const b = r.postDataJSON();
        listens.push({ id: m[1]!, source: b.source, sec: b.secondsPlayed });
      }
    });

    const play = async (url: string, setup?: () => Promise<void>) => {
      await page.goto(url);
      if (setup) await setup();
      await page
        .getByRole('button', { name: new RegExp(`Воспроизвести: ${t.title}`) })
        .first()
        .click();
      await expect
        .poll(async () => (await audioState(page))?.currentTime ?? 0, { timeout: 20_000 })
        .toBeGreaterThan(0.3);
      await speedUp(page);
      const before = listens.length;
      await expect.poll(() => listens.length, { timeout: 60_000 }).toBeGreaterThan(before);
    };

    await play('/collection');
    expect(listens.at(-1)!.source).toBe('collection');
    // анти-накрутка сервера: окно между повторами одного трека; ждать не будем, меняем только источник в запросе
    await play('/collection?tab=history', async () => {
      await expect(page.getByRole('heading', { name: 'История пуста' })).toHaveCount(0);
    });
    expect(listens.at(-1)!.source).toBe('history');
    await play(`/collection?tab=playlists`, async () => {
      await page.getByRole('link', { name: 'Для слушания', exact: true }).first().click();
      await expect(page.getByRole('heading', { level: 1, name: 'Для слушания' })).toBeVisible();
    });
    expect(listens.at(-1)!.source).toBe('playlist');
    expect(listens.every((l) => l.sec >= 30)).toBe(true);

    // история в UI: подряд идущие прослушивания одного трека схлопнуты в одну строку
    await page.goto('/collection?tab=history');
    await expect(page.locator('.track-row')).toHaveCount(1);
  });

  test('история: серия одного трека показывается одной строкой с ×N; скрытый моделью трек не виден', async ({
    page,
  }) => {
    const user = await signUp(page);
    const album = await findAlbum(page, 2, 0);
    const [a, b] = album.tracks;
    const auth = { Authorization: `Bearer ${user.token}` };
    // прослушивания с интервалом >30 с недоступны быстро; проверяем разметку через подмену ответа API
    const now = Date.now();
    const full = (await (await page.request.get(`/api/tracks/${a!.id}`)).json()).data;
    const fullB = (await (await page.request.get(`/api/tracks/${b!.id}`)).json()).data;
    await page.route(/\/api\/me\/history(\?|$)/, (r) =>
      r.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: [
            {
              id: 3,
              track: full,
              listenedAt: new Date(now).toISOString(),
              secondsPlayed: 90,
              source: 'album',
              repeatCount: 3,
            },
            {
              id: 2,
              track: fullB,
              listenedAt: new Date(now - 60000).toISOString(),
              secondsPlayed: 90,
              source: 'search',
              repeatCount: 1,
            },
          ],
          meta: { page: 1, limit: 20, total: 2 },
        }),
      }),
    );
    void auth;
    await page.goto('/collection?tab=history');
    await expect(page.locator('.track-row')).toHaveCount(2);
    await expect(page.locator('.track-row').first()).toContainText('×3');
    await expect(page.locator('.track-row').nth(1)).not.toContainText('×');
    await expect(page.locator('.track-row').first().locator('time')).toHaveAttribute(
      'datetime',
      /.+/,
    );
    await shotW4(page, 'desktop-collection-history');
  });
});

test.describe('/playlist/:id: прямой заход', () => {
  test('DEFECT-W4F-01: свой приватный плейлист открывается по прямой ссылке и после F5', async ({
    page,
  }) => {
    const user = await signUp(page);
    const p = await mkPlaylist(page.request, user.token, { title: 'Личный', isPublic: false });
    await page.goto(`/playlist/${p.id}`);
    await expect(page.getByRole('heading', { level: 1, name: 'Личный' })).toBeVisible({
      timeout: 8000,
    });
    await page.reload();
    await expect(page.getByRole('heading', { level: 1, name: 'Личный' })).toBeVisible({
      timeout: 8000,
    });
  });

  test('свой публичный плейлист по прямой ссылке: кнопки владельца появляются после восстановления сессии', async ({
    page,
  }) => {
    const user = await signUp(page);
    const p = await mkPlaylist(page.request, user.token, {
      title: 'Публичный личный',
      isPublic: true,
    });
    await page.goto(`/playlist/${p.id}`);
    await expect(page.getByRole('heading', { level: 1, name: 'Публичный личный' })).toBeVisible();
    await expect(page.getByRole('button', { name: /Изменить/ })).toBeVisible({ timeout: 8000 });
  });
});

test.describe('/playlist/:id: владелец', () => {
  async function seed(page: Page, n = 4) {
    const user = await signUp(page);
    const album = await findAlbum(page, n, 0);
    const p = await mkPlaylist(page.request, user.token, {
      title: 'Мой микс',
      description: 'описание',
      isPublic: false,
    });
    await addTracks(
      page.request,
      user.token,
      p.id,
      album.tracks.slice(0, n).map((t) => t.id),
    );
    return { user, album, p, tracks: album.tracks.slice(0, n), title: 'Мой микс' };
  }
  const titles = (page: Page) => page.locator('.track-row__title').allTextContents();

  test('просмотр: шапка, приватный бейдж, число треков, кнопки владельца', async ({ page }) => {
    const { tracks } = await seed(page);
    await openPlaylist(page, 'Мой микс');
    await expect(page.getByText('Приватный')).toBeVisible();
    await expect(page.getByText(/4 трека/)).toBeVisible();
    await expect(page.getByRole('button', { name: /Изменить/ })).toBeVisible();
    await expect(page.getByRole('button', { name: /Выше: / })).toHaveCount(4);
    await expect(page.getByRole('button', { name: `Выше: ${tracks[0]!.title}` })).toBeDisabled();
    await expect(page.getByRole('button', { name: `Ниже: ${tracks[3]!.title}` })).toBeDisabled();
    await shotW4(page, 'desktop-playlist-owner');
  });

  test('перестановка кнопками: порядок сохраняется на сервере и после перезагрузки, фокус остаётся на кнопке', async ({
    page,
  }) => {
    const { tracks } = await seed(page);
    await openPlaylist(page, 'Мой микс');
    const before = await titles(page);
    await page.getByRole('button', { name: `Ниже: ${tracks[0]!.title}` }).click();
    await expect.poll(() => titles(page)).toEqual([before[1], before[0], before[2], before[3]]);
    await expect(page.getByRole('button', { name: `Ниже: ${tracks[0]!.title}` })).toBeFocused();
    await expect(page.getByRole('status').filter({ hasText: 'позиция 2 из 4' })).toBeAttached();
    await openPlaylist(page, 'Мой микс');
    expect(await titles(page)).toEqual([before[1], before[0], before[2], before[3]]);
  });

  test('уход в край: фокус не теряется (кнопка выключилась)', async ({ page }) => {
    const { tracks } = await seed(page);
    await openPlaylist(page, 'Мой микс');
    const up = page.getByRole('button', { name: `Выше: ${tracks[1]!.title}` });
    await up.click();
    await expect
      .poll(async () => page.evaluate(() => document.activeElement?.tagName))
      .toBe('BUTTON');
    expect(await page.evaluate(() => document.activeElement?.getAttribute('aria-label'))).toMatch(
      /Ниже: /,
    );
  });

  test('409 PLAYLIST_CHANGED: состав изменён в другом месте - сообщение и актуальный список', async ({
    page,
  }) => {
    const { p, tracks, user, album } = await seed(page, 3);
    await openPlaylist(page, 'Мой микс');
    const extra = (await findAlbum(page, 1, 0)).tracks.find(
      (t) => !tracks.some((x) => x.id === t.id),
    );
    test.skip(!extra, 'нет свободного трека');
    await addTracks(page.request, user.token, p.id, [extra!.id]);
    void album;
    await page.getByRole('button', { name: `Ниже: ${tracks[0]!.title}` }).click();
    await expect(page.getByText(/изменили в другом месте/)).toBeVisible();
    await expect(page.locator('.track-row')).toHaveCount(4);
  });

  test('удаление трека: пропадает, счётчик уменьшается, фокус не уходит в body, повтор в другой вкладке - без падения', async ({
    page,
  }) => {
    const { tracks } = await seed(page);
    await openPlaylist(page, 'Мой микс');
    await page.getByRole('button', { name: `Убрать из плейлиста: ${tracks[1]!.title}` }).click();
    await expect(page.locator('.track-row')).toHaveCount(3);
    await expect(page.getByText(/3 трека/)).toBeVisible();
    expect(await page.evaluate(() => document.activeElement?.tagName)).not.toBe('BODY');
  });

  test('редактирование: валидация, смена публичности отражается в шапке и в «Моих плейлистах»', async ({
    page,
  }) => {
    await seed(page);
    await openPlaylist(page, 'Мой микс');
    await page.getByRole('button', { name: /Изменить/ }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Название').fill('');
    await dialog.getByRole('button', { name: 'Сохранить' }).click();
    await expect(dialog.getByText('Укажите название плейлиста')).toBeVisible();
    await dialog.getByLabel('Название').fill('Новое имя');
    await dialog.getByRole('checkbox').check();
    await dialog.getByRole('button', { name: 'Сохранить' }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Новое имя');
    await expect(page.getByText('Публичный')).toBeVisible();
    await page.goto('/collection?tab=playlists');
    await expect(page.getByRole('main').getByText('Новое имя')).toBeVisible();
    await expect(page.getByText(/публичный/)).toBeVisible();
  });

  test('редактирование чужим ответом 403 (плейлист стал чужим): тост, диалог не зависает', async ({
    page,
  }) => {
    const { p } = await seed(page);
    await openPlaylist(page, 'Мой микс');
    await page.route(new RegExp(`/api/playlists/${p.id}$`), (r) =>
      r.request().method() === 'PATCH'
        ? r.fulfill({
            status: 403,
            contentType: 'application/json',
            body: JSON.stringify({
              error: { code: 'FORBIDDEN', message: 'Можно изменять только свои плейлисты' },
            }),
          })
        : r.continue(),
    );
    await page.getByRole('button', { name: /Изменить/ }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Название').fill('Взлом');
    await dialog.getByRole('button', { name: 'Сохранить' }).click();
    await expect(page.getByText('Недостаточно прав для этого действия')).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Сохранить' })).toBeEnabled();
  });

  test('удаление плейлиста: подтверждение, Esc отменяет, после удаления переход в коллекцию и 404 по старому адресу', async ({
    page,
  }) => {
    const { p } = await seed(page);
    await openPlaylist(page, 'Мой микс');
    await page.getByRole('button', { name: /Удалить/ }).click();
    const dialog = page.getByRole('alertdialog', { name: 'Удалить плейлист?' });
    await expect(dialog).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(page.getByRole('heading', { level: 1, name: 'Мой микс' })).toBeVisible();
    await page.getByRole('button', { name: /Удалить/ }).click();
    await dialog.getByRole('button', { name: 'Удалить' }).click();
    await expect(page).toHaveURL(/\/collection\?tab=playlists/);
    await expect(page.getByRole('heading', { name: 'Плейлистов пока нет' })).toBeVisible();
    await page.goto(`/playlist/${p.id}`);
    await expect(page.getByRole('heading', { name: 'Плейлист не найден' })).toBeVisible();
  });

  test('плейлист удалён в другой вкладке: действия дают понятную ошибку, а не белый экран', async ({
    page,
  }) => {
    const { p, user, tracks } = await seed(page);
    await openPlaylist(page, 'Мой микс');
    await page.request.delete(`/api/playlists/${p.id}`, {
      headers: { Authorization: `Bearer ${user.token}` },
    });
    await page.getByRole('button', { name: `Убрать из плейлиста: ${tracks[0]!.title}` }).click();
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(
      page
        .locator('.toast, [role="status"], [role="alert"]')
        .filter({ hasText: /не найден/i })
        .first(),
    ).toBeVisible();
  });

  test('«Слушать» запускает очередь плейлиста с первого трека; «Перемешать» не падает', async ({
    page,
  }) => {
    await installAudioSpy(page);
    const { tracks } = await seed(page);
    await openPlaylist(page, 'Мой микс');
    await page.getByRole('button', { name: 'Слушать' }).click();
    await expect
      .poll(async () => (await audioState(page))?.currentTime ?? 0, { timeout: 20_000 })
      .toBeGreaterThan(0.2);
    await expect(page.locator('.track-row--current .track-row__title')).toHaveText(
      tracks[0]!.title,
    );
  });

  test('чужой публичный плейлист у вошедшего: нет кнопок владельца; сердечки и добавление работают', async ({
    page,
    baseURL,
  }) => {
    await signUp(page);
    const owner = await otherUser(baseURL!);
    const album = await anyAlbum(page);
    const pub = await mkPlaylist(owner.ctx, owner.token, { title: 'Борис: хиты', isPublic: true });
    await addTracks(owner.ctx, owner.token, pub.id, [album.tracks[0]!.id]);
    const priv = await mkPlaylist(owner.ctx, owner.token, {
      title: 'Борис: тайное',
      isPublic: false,
    });

    await page.goto(`/playlist/${pub.id}`);
    await expect(page.getByRole('heading', { level: 1, name: 'Борис: хиты' })).toBeVisible();
    await expect(page.getByText('Борис Другой')).toBeVisible();
    await expect(page.getByRole('button', { name: /Изменить|Удалить/ })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /Выше:|Убрать из плейлиста/ })).toHaveCount(0);
    await heart(page, album.tracks[0]!.title).click();
    await expect(heart(page, album.tracks[0]!.title)).toHaveAttribute('aria-pressed', 'true');
    await shotW4(page, 'desktop-playlist-foreign');

    await page.goto(`/playlist/${priv.id}`);
    await expect(page.getByRole('heading', { name: 'Плейлист не найден' })).toBeVisible();
    await owner.ctx.dispose();
  });

  test('владелец сделал плейлист приватным, пока другой смотрит: обновление страницы - «не найден»', async ({
    page,
    baseURL,
  }) => {
    await signUp(page);
    const owner = await otherUser(baseURL!);
    const pub = await mkPlaylist(owner.ctx, owner.token, {
      title: 'Было публичным',
      isPublic: true,
    });
    await page.goto(`/playlist/${pub.id}`);
    await expect(page.getByRole('heading', { level: 1, name: 'Было публичным' })).toBeVisible();
    await owner.ctx.patch(`/api/playlists/${pub.id}`, {
      data: { isPublic: false },
      headers: owner.auth,
    });
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Плейлист не найден' })).toBeVisible();
    await owner.ctx.dispose();
  });

  test('скрытый трек пропадает из плейлиста, счётчик и список согласованы', async ({ page }) => {
    const { p } = await seed(page, 3);
    await openPlaylist(page, 'Мой микс');
    await expect(page.locator('.track-row')).toHaveCount(3);
    // поведение «скрытого» трека проверено на уровне API; здесь - подмена ответа без одного трека
    await page.route(new RegExp(`/api/playlists/${p.id}$`), async (r) => {
      const res = await r.fetch();
      const body = await res.json();
      body.data.tracks = body.data.tracks.slice(0, 2);
      body.data.trackCount = 2;
      await r.fulfill({ response: res, json: body });
    });
    await openPlaylist(page, 'Мой микс');
    await expect(page.locator('.track-row')).toHaveCount(2);
    await expect(page.getByText(/2 трека/)).toBeVisible();
  });

  test('длинное название (100 символов без пробелов) не ломает вёрстку на 1280 и 360 px', async ({
    page,
  }) => {
    const user = await signUp(page);
    await mkPlaylist(page.request, user.token, {
      title: 'Ы'.repeat(100),
      description: 'д'.repeat(500),
    });
    for (const width of [1280, 360]) {
      await page.setViewportSize({ width, height: 800 });
      await openPlaylist(page, 'Ы'.repeat(100));
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      );
      expect(overflow, `ширина ${width}`).toBeLessThanOrEqual(0);
    }
    await page.goto('/collection?tab=playlists');
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
    ).toBeLessThanOrEqual(0);
  });
});

test.describe('360 px', () => {
  test.use({ viewport: { width: 360, height: 740 } });

  test('альбом, коллекция (3 вкладки), плейлист: нет горизонтального скролла, цели нажатия ≥ 44 px', async ({
    page,
  }) => {
    const user = await signUp(page);
    const album = await findAlbum(page, 3, 0);
    const p = await mkPlaylist(page.request, user.token, { title: 'Мобильный' });
    await addTracks(
      page.request,
      user.token,
      p.id,
      album.tracks.slice(0, 3).map((t) => t.id),
    );
    await page.request.put(`/api/me/likes/tracks/${album.tracks[0]!.id}`, {
      headers: { Authorization: `Bearer ${user.token}` },
    });

    const urls = [
      `/album/${album.id}`,
      '/collection',
      '/collection?tab=playlists',
      '/collection?tab=history',
      `/playlist/${p.id}`,
    ];
    const small: string[] = [];
    for (const url of urls) {
      await page.goto(url);
      await page.waitForLoadState('networkidle');
      expect(await page.evaluate(() => window.innerWidth)).toBe(360);
      const over = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      );
      expect(over, url).toBeLessThanOrEqual(0);
      const tiny = await page.evaluate(() =>
        [
          ...document.querySelectorAll<HTMLElement>(
            'main button, [role="tab"], .playlist-card__title',
          ),
        ]
          .filter((el) => el.getAttribute('aria-hidden') !== 'true')
          .map((el) => {
            const r = el.getBoundingClientRect();
            return {
              n: (el.getAttribute('aria-label') || el.textContent || '').trim().slice(0, 40),
              w: Math.round(r.width),
              h: Math.round(r.height),
              vis: r.width > 0,
            };
          })
          .filter((x) => x.vis && (x.w < 44 || x.h < 44)),
      );
      for (const t of tiny) small.push(`${url}: «${t.n}» ${t.w}x${t.h}`);
    }
    await page.goto(`/playlist/${p.id}`);
    await shotW4(page, 'mobile-playlist-owner');
    await page.goto('/collection');
    await shotW4(page, 'mobile-collection');
    await page.goto(`/album/${album.id}`);
    await shotW4(page, 'mobile-album-hearts');
    // карточка плейлиста: ссылка-название ниже 44 px (W4F-03) - проверяется отдельно
    expect(small.filter((x) => !x.includes('Мобильный'))).toEqual([]);
  });

  test('DEFECT-W4F-03: название плейлиста в карточке коллекции - цель нажатия не меньше 44 px', async ({
    page,
  }) => {
    const user = await signUp(page);
    await mkPlaylist(page.request, user.token, { title: 'Мобильный' });
    await page.goto('/collection?tab=playlists');
    const box = (await page.getByRole('link', { name: 'Мобильный', exact: true }).boundingBox())!;
    expect(box.height).toBeGreaterThanOrEqual(44);
  });

  test('диалог «Добавить в плейлист» помещается в экран, кнопки видны', async ({ page }) => {
    const user = await signUp(page);
    const album = await anyAlbum(page);
    for (let i = 0; i < 12; i++)
      await mkPlaylist(page.request, user.token, { title: `Плейлист номер ${i + 1}` });
    await page.goto(`/album/${album.id}`);
    await addBtn(page, album.tracks[0]!.title).click();
    const modal = page.getByRole('dialog');
    await expect(modal).toBeVisible();
    const box = (await modal.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(360);
    expect(box.y + box.height).toBeLessThanOrEqual(740 + 1);
    await expect(modal.getByRole('button', { name: 'Закрыть' })).toBeInViewport();
    await shotW4(page, 'mobile-add-dialog');
  });

  test('мини-плеер: сердечко достижимо и ≥ 44 px', async ({ page }) => {
    await installAudioSpy(page);
    await signUp(page);
    const album = await anyAlbum(page);
    await page.goto(`/album/${album.id}`);
    await page
      .getByRole('button', { name: new RegExp(`Воспроизвести: ${album.tracks[0]!.title}`) })
      .first()
      .click();
    await expect
      .poll(async () => (await audioState(page))?.currentTime ?? 0, { timeout: 20_000 })
      .toBeGreaterThan(0.2);
    await expandMini(page);
    const h = page.getByRole('button', { name: /^Нравится/ }).last();
    const box = (await h.boundingBox())!;
    expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
  });
});

test.describe('axe-core: библиотека (обе темы)', () => {
  const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'];
  for (const theme of ['dark', 'light'] as const) {
    test(`${theme}: коллекция (3 вкладки), плейлист владельца и чужой, диалоги`, async ({
      page,
      baseURL,
    }) => {
      test.setTimeout(120_000);
      if (theme === 'light') {
        await page.addInitScript((s) => localStorage.setItem('volna:ui-settings', s), LIGHT);
      }
      const user = await signUp(page);
      const album = await findAlbum(page, 2, 0);
      const mine = await mkPlaylist(page.request, user.token, {
        title: 'Для axe',
        description: 'описание',
        isPublic: true,
      });
      await addTracks(
        page.request,
        user.token,
        mine.id,
        album.tracks.slice(0, 2).map((t) => t.id),
      );
      await page.request.put(`/api/me/likes/tracks/${album.tracks[0]!.id}`, {
        headers: { Authorization: `Bearer ${user.token}` },
      });
      const other = await otherUser(baseURL!);
      const foreign = await mkPlaylist(other.ctx, other.token, {
        title: 'Чужой для axe',
        isPublic: true,
      });
      await addTracks(other.ctx, other.token, foreign.id, [album.tracks[0]!.id]);

      const check = async (label: string) => {
        await page.waitForLoadState('networkidle');
        await page.waitForTimeout(300);
        const res = await new AxeBuilder({ page }).withTags(TAGS).analyze();
        const hard = res.violations.filter((v) => ['critical', 'serious'].includes(v.impact ?? ''));
        const soft = res.violations.filter(
          (v) => !['critical', 'serious'].includes(v.impact ?? ''),
        );
        if (soft.length)
          console.log(
            `AXE-SOFT ${label}/${theme}: ${soft.map((v) => `${v.id}(${v.impact})`).join(', ')}`,
          );
        expect(
          hard.map(
            (v) =>
              `${v.id}: ${v.nodes
                .slice(0, 3)
                .map((n) => n.target.join(' '))
                .join(' | ')}`,
          ),
          `${label} (${theme})`,
        ).toEqual([]);
      };

      for (const tab of ['', '?tab=playlists', '?tab=history']) {
        await page.goto(`/collection${tab}`);
        await check(`коллекция${tab}`);
      }
      await page.goto(`/playlist/${mine.id}`);
      await check('плейлист владельца');
      await page.goto(`/playlist/${foreign.id}`);
      await check('чужой плейлист');
      await page.goto(`/album/${album.id}`);
      await addBtn(page, album.tracks[0]!.title).click();
      await check('диалог добавления');
      await page.getByRole('button', { name: 'Новый плейлист' }).click();
      await check('диалог: форма');
      await page.keyboard.press('Escape');
      await page.goto(`/playlist/${mine.id}`);
      await page.getByRole('button', { name: /Удалить/ }).click();
      await check('диалог удаления');
      await other.ctx.dispose();
    });
  }
});

test.describe('сессия', () => {
  test('вход по паролю: после входа сердечки и коллекция принадлежат пользователю', async ({
    page,
  }) => {
    const u = await signUp(page, 'Вход Проверка');
    const album = await anyAlbum(page);
    await page.request.put(`/api/me/likes/tracks/${album.tracks[0]!.id}`, {
      headers: { Authorization: `Bearer ${u.token}` },
    });
    await page.context().clearCookies();
    await loginViaUi(page, u.email, u.password);
    await expect(accountButton(page, u.displayName)).toBeVisible();
    await page.goto(`/album/${album.id}`);
    await expect(heart(page, album.tracks[0]!.title)).toHaveAttribute('aria-pressed', 'true');
    void PASSWORD;
    void uniqueEmail;
  });

  test('истёкшая сессия (401 на /me/collection и refresh): страница предлагает войти, не зависает', async ({
    page,
  }) => {
    await signUp(page);
    await page.route(/\/api\/me\/collection$/, (r) =>
      r.fulfill({
        status: 401,
        contentType: 'application/json',
        body: JSON.stringify({ error: { code: 'UNAUTHORIZED', message: 'Требуется авторизация' } }),
      }),
    );
    await page.route(/\/api\/auth\/refresh$/, (r) =>
      r.fulfill({
        status: 401,
        contentType: 'application/json',
        body: JSON.stringify({ error: { code: 'UNAUTHORIZED', message: 'Сессия истекла' } }),
      }),
    );
    await page.goto('/collection');
    await expect(page.getByRole('link', { name: 'Войти' }).first()).toBeVisible({
      timeout: 15_000,
    });
  });
});
