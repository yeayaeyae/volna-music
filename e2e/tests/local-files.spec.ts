// US-29…US-31: «Мои файлы» - добавление, список, дубликаты, поиск, сортировка, удаление, воспроизведение.
// Аудиофайлы генерируются прямо в тесте (WAV и MP3 из тишины/тона), в репозитории бинарников нет.
import type { Page } from '@playwright/test';
import { makeMp3, makeWav } from '../support/audio';
import { expect, test } from '../support/fixtures';
import { audioState, installAudioSpy, expandMini } from '../support/player';
import { shot } from '../support/shots';

const wav = (name: string, title: string, artist: string, freq: number, seconds = 6) => ({
  name,
  mimeType: 'audio/wav',
  buffer: makeWav({ seconds, title, artist, freq }),
});

const TRACKS = {
  first: wav('first.wav', 'Alpha Song', 'Test Band', 440),
  second: wav('second.wav', 'Beta Song', 'Beta Group', 523),
  third: wav('third.wav', 'Gamma Song', 'Test Band', 659),
};
const BROKEN: [string, string, Buffer][] = [
  ['text.wav', 'audio/wav', Buffer.from('это совсем не WAV, а текст')],
  ['text.mp3', 'audio/mpeg', Buffer.from('это совсем не MP3, а текст '.repeat(50))],
  ['text.ogg', 'audio/ogg', Buffer.from('not ogg '.repeat(50))],
  ['trunc.wav', 'audio/wav', makeWav({ seconds: 3 }).subarray(0, 30)],
];
const MP3 = {
  name: 'melody.mp3',
  mimeType: 'audio/mpeg',
  buffer: makeMp3({ seconds: 4, title: 'Мелодия MP3', artist: 'Генератор' }),
};

async function addFiles(page: Page, files: { name: string; mimeType: string; buffer: Buffer }[]) {
  await page.locator('input[type="file"]:not([webkitdirectory])').setInputFiles(files);
}

const rows = (page: Page) => page.locator('.track-row');
const titles = (page: Page) => page.locator('.track-row__title');
const report = (page: Page) => page.getByRole('status').filter({ hasText: /Добавлено \d+/ });

async function openLocal(page: Page) {
  await installAudioSpy(page);
  await page.goto('/local');
  await expect(page.getByRole('heading', { name: 'Мои файлы' })).toBeVisible();
}

test.describe('US-29/US-30 добавление и список', () => {
  test('пустое состояние -> добавление wav и mp3 через input -> список с названиями, исполнителями, длительностью', async ({
    page,
  }) => {
    await openLocal(page);
    await expect(page.getByRole('heading', { name: 'Здесь пока пусто' })).toBeVisible();
    await shot(page, 'desktop-local-empty');

    await addFiles(page, [TRACKS.first, TRACKS.second, TRACKS.third, MP3]);

    await expect(report(page)).toContainText('Добавлено 4');
    await expect(rows(page)).toHaveCount(4);
    await expect(page.getByText('Файлов: 4')).toBeVisible();
    for (const t of ['Alpha Song', 'Beta Song', 'Gamma Song', 'Мелодия MP3']) {
      await expect(page.locator('.track-row__title', { hasText: t })).toHaveCount(1);
    }
    const first = rows(page).filter({ hasText: 'Alpha Song' });
    await expect(first).toContainText('Test Band');
    await expect(first.locator('.track-row__dur')).toHaveText('0:06');
    const mp3 = rows(page).filter({ hasText: 'Мелодия MP3' });
    await expect(mp3).toContainText('Генератор');
    await expect(mp3.locator('.track-row__dur')).toHaveText(/0:0[3-5]/);
    await shot(page, 'desktop-local-list');
  });

  test('файл без тегов получает название из имени файла и «Неизвестный исполнитель»', async ({
    page,
  }) => {
    await openLocal(page);
    await addFiles(page, [
      {
        name: 'my_home_demo.wav',
        mimeType: 'audio/wav',
        buffer: makeWav({ seconds: 3, freq: 300 }),
      },
    ]);
    await expect(rows(page)).toHaveCount(1);
    await expect(titles(page)).toHaveText('my home demo');
    await expect(rows(page).first()).toContainText('Неизвестный исполнитель');
  });

  test('дубликат (то же содержимое, другое имя) не добавляется, пользователь видит причину', async ({
    page,
  }) => {
    await openLocal(page);
    await addFiles(page, [TRACKS.first]);
    await expect(report(page)).toContainText('Добавлено 1');

    await addFiles(page, [{ ...TRACKS.first, name: 'copy-of-first.wav' }]);
    await expect(report(page)).toContainText('Добавлено 0, пропущено 1 (дубликаты: 1)');
    await expect(page.getByText('Уже добавлены: copy-of-first.wav')).toBeVisible();
    await expect(rows(page)).toHaveCount(1);

    // то же имя, но другое содержимое - это другой трек
    await addFiles(page, [wav('first.wav', 'Another', 'Someone', 700)]);
    await expect(rows(page)).toHaveCount(2);
  });

  test('повторное добавление той же пачки целиком: ничего не удваивается', async ({ page }) => {
    await openLocal(page);
    await addFiles(page, [TRACKS.first, TRACKS.second]);
    await expect(rows(page)).toHaveCount(2);
    await addFiles(page, [TRACKS.first, TRACKS.second]);
    await expect(report(page)).toContainText('дубликаты: 2');
    await expect(rows(page)).toHaveCount(2);
  });

  test('неподдерживаемый .txt: сообщение со списком форматов, остальные файлы добавляются', async ({
    page,
  }) => {
    await openLocal(page);
    await addFiles(page, [
      { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('просто текст') },
      TRACKS.first,
    ]);
    await expect(report(page)).toContainText(
      'Добавлено 1, пропущено 1 (неподдерживаемый формат: 1)',
    );
    await expect(page.getByText(/Неподдерживаемый формат: notes\.txt/)).toBeVisible();
    await expect(
      page.getByText(/Поддерживаются: mp3, flac, ogg, opus, wav, m4a, aac/),
    ).toBeVisible();
    await expect(rows(page)).toHaveCount(1);
    await shot(page, 'desktop-local-unsupported');

    // сообщение закрывается
    await page.getByRole('button', { name: 'Закрыть сообщение' }).click();
    await expect(report(page)).toHaveCount(0);
  });

  // F-01 (исправлено): music-metadata не бросает ошибку на мусоре с «аудио»-расширением, поэтому
  // импорт сверяет сигнатуру контейнера и длительность / пробное декодирование (US-29.2).
  for (const [name, mimeType, content] of BROKEN) {
    test(`повреждённый ${name} не добавляется, пользователь видит имя файла`, async ({ page }) => {
      await openLocal(page);
      await addFiles(page, [{ name, mimeType, buffer: content }, TRACKS.second]);
      await expect(report(page)).toContainText('Добавлено 1');
      await expect(
        page.getByText(new RegExp(`Не удалось прочитать.*${name.replace('.', '[.]')}`)),
      ).toBeVisible();
      await expect(rows(page)).toHaveCount(1);
    });
  }

  test('повреждённый .flac и .m4a отклоняются с понятным сообщением (частично работает)', async ({
    page,
  }) => {
    await openLocal(page);
    await addFiles(page, [
      { name: 'text.flac', mimeType: 'audio/flac', buffer: Buffer.from('not flac '.repeat(50)) },
      { name: 'text.m4a', mimeType: 'audio/mp4', buffer: Buffer.from('not m4a '.repeat(50)) },
      TRACKS.second,
    ]);
    await expect(report(page)).toContainText('Добавлено 1');
    await expect(rows(page)).toHaveCount(1);
    await expect(page.getByText(/text\.flac/).first()).toBeVisible();
  });

  test('файл пропал из хранилища браузера: при запуске плеер не зависает, пользователь видит сообщение (US-31.5)', async ({
    page,
  }) => {
    await openLocal(page);
    await addFiles(page, [TRACKS.first]);
    await expect(rows(page)).toHaveCount(1);
    // браузер «очистил» хранилище: запись в списке осталась, а байтов в OPFS уже нет
    await page.evaluate(async () => {
      const root = await navigator.storage.getDirectory();
      await root.removeEntry('volna-local', { recursive: true });
    });
    await page.getByRole('button', { name: /Воспроизвести: Alpha Song/ }).click();
    // конкретное сообщение об ошибке воспроизведения (а не любой alert на странице), плеер не «играет»
    await expect(page.locator('.toast--error')).toContainText('Не удалось воспроизвести трек', {
      timeout: 8000,
    });
    expect((await audioState(page))?.paused ?? true).toBe(true);
    await expect(
      page
        .getByRole('contentinfo', { name: 'Плеер' })
        .getByRole('button', { name: 'Воспроизвести' }),
    ).toBeVisible();
  });

  test('пустой (0 байт) файл не приводит к ошибке страницы', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await openLocal(page);
    await addFiles(page, [{ name: 'empty.wav', mimeType: 'audio/wav', buffer: Buffer.alloc(0) }]);
    await expect(report(page)).toContainText('Добавлено 0');
    await expect(rows(page)).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  test('поиск по названию, исполнителю; «ничего не найдено»; очистка возвращает список', async ({
    page,
  }) => {
    await openLocal(page);
    await addFiles(page, [TRACKS.first, TRACKS.second, TRACKS.third]);
    await expect(rows(page)).toHaveCount(3);
    const search = page.getByRole('searchbox', { name: 'Поиск по моим файлам' });

    await search.fill('BETA');
    await expect(rows(page)).toHaveCount(1);
    await expect(titles(page)).toHaveText('Beta Song');

    await search.fill('test band');
    await expect(rows(page)).toHaveCount(2);

    await search.fill('zzzzzz');
    await expect(rows(page)).toHaveCount(0);
    await expect(page.getByText('Ничего не найдено')).toBeVisible();

    await search.fill('');
    await expect(rows(page)).toHaveCount(3);
  });

  test('сортировка по названию и смена направления; выбор запоминается после перезагрузки', async ({
    page,
  }) => {
    await openLocal(page);
    await addFiles(page, [TRACKS.third, TRACKS.first, TRACKS.second]);
    await expect(rows(page)).toHaveCount(3);

    await page.getByLabel('Сортировка').selectOption('title');
    const order = async () => (await titles(page).allTextContents()).map((t) => t.trim());
    const toggle = page.getByRole('button', { name: /По (возрастанию|убыванию)/ });
    if ((await toggle.getAttribute('aria-label')) !== 'По возрастанию') await toggle.click();
    await expect(toggle).toHaveAttribute('aria-label', 'По возрастанию');
    const asc = ['Alpha Song', 'Beta Song', 'Gamma Song'];
    await expect.poll(order).toEqual(asc);

    await toggle.click();
    const desc = [...asc].reverse();
    await expect.poll(order).toEqual(desc);

    await page.reload();
    await expect(rows(page)).toHaveCount(3);
    await expect(page.getByLabel('Сортировка')).toHaveValue('title');
    expect(await order()).toEqual(desc);
  });

  test('удаление: отмена оставляет файл, подтверждение удаляет; после перезагрузки его нет', async ({
    page,
  }) => {
    await openLocal(page);
    await addFiles(page, [TRACKS.first, TRACKS.second]);
    await expect(rows(page)).toHaveCount(2);

    await page.getByRole('button', { name: 'Удалить: Beta Song' }).click();
    const dialog = page.getByRole('alertdialog', { name: 'Удалить файл?' });
    await expect(dialog).toContainText('«Beta Song» будет удалён из браузера');
    await dialog.getByRole('button', { name: 'Отмена' }).click();
    await expect(rows(page)).toHaveCount(2);

    await page.getByRole('button', { name: 'Удалить: Beta Song' }).click();
    await page
      .getByRole('alertdialog')
      .getByRole('button', { name: 'Удалить', exact: true })
      .click();
    await expect(rows(page)).toHaveCount(1);
    await expect(page.getByText('Beta Song')).toHaveCount(0);

    await page.reload();
    await expect(rows(page)).toHaveCount(1);
    await expect(titles(page)).toHaveText('Alpha Song');
  });

  test('«Удалить все» очищает библиотеку и возвращает пустое состояние', async ({ page }) => {
    await openLocal(page);
    await addFiles(page, [TRACKS.first, TRACKS.second]);
    await expect(rows(page)).toHaveCount(2);
    await page.getByRole('button', { name: 'Удалить все' }).click();
    await page
      .getByRole('alertdialog')
      .getByRole('button', { name: 'Удалить', exact: true })
      .click();
    await expect(page.getByRole('heading', { name: 'Здесь пока пусто' })).toBeVisible();
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Здесь пока пусто' })).toBeVisible();
  });

  test('треки на месте после перезагрузки страницы и после закрытия/открытия вкладки в том же профиле', async ({
    page,
    context,
  }) => {
    await openLocal(page);
    await addFiles(page, [TRACKS.first, TRACKS.second]);
    await expect(rows(page)).toHaveCount(2);

    await page.reload();
    await expect(rows(page)).toHaveCount(2);
    await expect(page.getByText('Файлов: 2')).toBeVisible();

    const other = await context.newPage();
    await other.goto('/local');
    await expect(other.locator('.track-row')).toHaveCount(2);
  });

  test('библиотека гостя не уходит на сервер: нет запросов с содержимым файлов', async ({
    page,
  }) => {
    const uploads: string[] = [];
    page.on('request', (r) => {
      if (
        r.method() !== 'GET' &&
        r.method() !== 'HEAD' &&
        r.url().includes('/api/') &&
        !r.url().includes('/api/auth/')
      ) {
        uploads.push(`${r.method()} ${r.url()}`);
      }
    });
    await openLocal(page);
    await addFiles(page, [TRACKS.first]);
    await expect(rows(page)).toHaveCount(1);
    expect(uploads).toEqual([]);
  });
});

test.describe('US-31 воспроизведение локальных файлов', () => {
  test('клик по треку запускает воспроизведение: audio.paused === false, время идёт, мини-плеер показывает трек', async ({
    page,
  }) => {
    await openLocal(page);
    await addFiles(page, [TRACKS.first]);
    await expect(rows(page)).toHaveCount(1);

    await page.getByRole('button', { name: /Воспроизвести: Alpha Song/ }).click();

    await expect.poll(async () => (await audioState(page))?.paused).toBe(false);
    const mini = page.getByRole('contentinfo', { name: 'Плеер' });
    await expect(mini.locator('.mini-player__title')).toHaveText('Alpha Song');
    await expect(mini.getByRole('button', { name: 'Пауза' })).toBeVisible();

    const t1 = (await audioState(page))!.currentTime;
    await expect
      .poll(async () => (await audioState(page))!.currentTime, { timeout: 8000 })
      .toBeGreaterThan(t1 + 0.5);
    expect((await audioState(page))!.error).toBeNull();
    await shot(page, 'desktop-local-playing');
  });

  test('mp3 воспроизводится так же, как wav', async ({ page }) => {
    await openLocal(page);
    await addFiles(page, [MP3]);
    await expect(rows(page)).toHaveCount(1);
    await page.getByRole('button', { name: /Воспроизвести: Мелодия MP3/ }).click();
    await expect.poll(async () => (await audioState(page))?.paused).toBe(false);
    await expect
      .poll(async () => (await audioState(page))!.currentTime, { timeout: 8000 })
      .toBeGreaterThan(0.3);
    expect((await audioState(page))!.error).toBeNull();
  });

  test('пауза и возобновление кнопкой; пробел - play/pause, когда фокус не на кнопке', async ({
    page,
  }) => {
    await openLocal(page);
    await addFiles(page, [TRACKS.first]);
    await page.getByRole('button', { name: /Воспроизвести: Alpha Song/ }).click();
    await expect.poll(async () => (await audioState(page))?.paused).toBe(false);

    const mini = page.getByRole('contentinfo', { name: 'Плеер' });
    await mini.getByRole('button', { name: 'Пауза' }).click();
    await expect.poll(async () => (await audioState(page))?.paused).toBe(true);
    const frozen = (await audioState(page))!.currentTime;
    await page.waitForTimeout(800);
    expect((await audioState(page))!.currentTime).toBeCloseTo(frozen, 1);

    await mini.getByRole('button', { name: 'Воспроизвести' }).click();
    await expect.poll(async () => (await audioState(page))?.paused).toBe(false);

    // фокус уводим с кнопки на нейтральный элемент и жмём пробел
    await page.getByRole('heading', { name: 'Мои файлы' }).click();
    await page.keyboard.press('Space');
    await expect.poll(async () => (await audioState(page))?.paused).toBe(true);
    await page.keyboard.press('Space');
    await expect.poll(async () => (await audioState(page))?.paused).toBe(false);
  });

  test('пробел в поле поиска печатает пробел и не ставит паузу', async ({ page }) => {
    await openLocal(page);
    await addFiles(page, [TRACKS.first]);
    await page.getByRole('button', { name: /Воспроизвести: Alpha Song/ }).click();
    await expect.poll(async () => (await audioState(page))?.paused).toBe(false);

    const search = page.getByRole('searchbox', { name: 'Поиск по моим файлам' });
    await search.click();
    await page.keyboard.type('пер вый');
    await expect(search).toHaveValue('пер вый');
    expect((await audioState(page))!.paused).toBe(false);
  });

  test('следующий/предыдущий трек: очередь идёт в порядке списка, «назад» в первые 3 с - предыдущий трек', async ({
    page,
  }) => {
    await openLocal(page);
    await addFiles(page, [TRACKS.first, TRACKS.second, TRACKS.third]);
    await expect(rows(page)).toHaveCount(3);
    const order = (await titles(page).allTextContents()).map((t) => t.trim());

    await page.getByRole('button', { name: new RegExp(`Воспроизвести: ${order[0]}`) }).click();
    const mini = page.getByRole('contentinfo', { name: 'Плеер' });
    const miniTitle = mini.locator('.mini-player__title');
    await expect(miniTitle).toHaveText(order[0]!);

    await mini.getByRole('button', { name: 'Следующий трек' }).click();
    await expect(miniTitle).toHaveText(order[1]!);
    await expect.poll(async () => (await audioState(page))?.paused).toBe(false);

    await mini.getByRole('button', { name: 'Следующий трек' }).click();
    await expect(miniTitle).toHaveText(order[2]!);

    // сразу «назад» (< 3 с) - предыдущий трек
    await mini.getByRole('button', { name: 'Предыдущий трек' }).click();
    await expect(miniTitle).toHaveText(order[1]!);
    await expect.poll(async () => (await audioState(page))?.paused).toBe(false);

    // после 3+ секунд «назад» перематывает в начало текущего
    await expect
      .poll(async () => (await audioState(page))!.currentTime, { timeout: 10_000 })
      .toBeGreaterThan(3.2);
    await mini.getByRole('button', { name: 'Предыдущий трек' }).click();
    await expect(miniTitle).toHaveText(order[1]!);
    await expect.poll(async () => (await audioState(page))!.currentTime).toBeLessThan(2);
  });

  test('горячие клавиши Shift+→ / Shift+← переключают треки', async ({ page }) => {
    await openLocal(page);
    await addFiles(page, [TRACKS.first, TRACKS.second]);
    await expect(rows(page)).toHaveCount(2);
    const order = (await titles(page).allTextContents()).map((t) => t.trim());
    await page.getByRole('button', { name: new RegExp(`Воспроизвести: ${order[0]}`) }).click();
    const miniTitle = page.locator('.mini-player__title');
    await expect(miniTitle).toHaveText(order[0]!);

    await page.getByRole('heading', { name: 'Мои файлы' }).click();
    await page.keyboard.press('Shift+ArrowRight');
    await expect(miniTitle).toHaveText(order[1]!);
    await page.keyboard.press('Shift+ArrowLeft');
    await expect(miniTitle).toHaveText(order[0]!);
  });

  test('по окончании трека плеер сам переходит к следующему, а на последнем останавливается', async ({
    page,
  }) => {
    await openLocal(page);
    await addFiles(page, [
      wav('s1.wav', 'Short One', 'Т', 400, 2),
      wav('s2.wav', 'Short Two', 'Т', 500, 2),
    ]);
    await expect(rows(page)).toHaveCount(2);
    const order = (await titles(page).allTextContents()).map((t) => t.trim());
    await page.getByRole('button', { name: new RegExp(`Воспроизвести: ${order[0]}`) }).click();
    const miniTitle = page.locator('.mini-player__title');
    await expect(miniTitle).toHaveText(order[0]!);
    await expect(miniTitle).toHaveText(order[1]!, { timeout: 15_000 });
    await expect.poll(async () => (await audioState(page))?.paused, { timeout: 15_000 }).toBe(true);
    await expect(
      page
        .getByRole('contentinfo', { name: 'Плеер' })
        .getByRole('button', { name: 'Воспроизвести' }),
    ).toBeVisible();
  });

  test('после перезагрузки сохранённый файл воспроизводится (данные в браузерном хранилище)', async ({
    page,
  }) => {
    await openLocal(page);
    await addFiles(page, [TRACKS.second]);
    await expect(rows(page)).toHaveCount(1);
    await page.reload();
    await expect(rows(page)).toHaveCount(1);
    await page.getByRole('button', { name: /Воспроизвести: Beta Song/ }).click();
    await expect.poll(async () => (await audioState(page))?.paused).toBe(false);
    await expect
      .poll(async () => (await audioState(page))!.currentTime, { timeout: 8000 })
      .toBeGreaterThan(0.3);
  });

  test('удаление играющего трека: плеер переходит к следующему или очищается, ошибок нет', async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await openLocal(page);
    await addFiles(page, [TRACKS.first, TRACKS.second]);
    await expect(rows(page)).toHaveCount(2);
    const order = (await titles(page).allTextContents()).map((t) => t.trim());
    await page.getByRole('button', { name: new RegExp(`Воспроизвести: ${order[0]}`) }).click();
    await expect.poll(async () => (await audioState(page))?.paused).toBe(false);

    await page.getByRole('button', { name: `Удалить: ${order[0]}` }).click();
    await page
      .getByRole('alertdialog')
      .getByRole('button', { name: 'Удалить', exact: true })
      .click();
    await expect(rows(page)).toHaveCount(1);
    await expect(page.locator('.mini-player__title')).not.toHaveText(order[0]!);
    expect(errors).toEqual([]);
  });

  test('«Слушать всё» и «Перемешать» запускают очередь', async ({ page }) => {
    await openLocal(page);
    await addFiles(page, [TRACKS.first, TRACKS.second, TRACKS.third]);
    await expect(rows(page)).toHaveCount(3);
    await page.getByRole('button', { name: 'Слушать всё' }).click();
    await expect.poll(async () => (await audioState(page))?.paused).toBe(false);
    await page.getByRole('button', { name: 'Перемешать' }).first().click();
    await expect.poll(async () => (await audioState(page))?.paused).toBe(false);
    // «Перемешать» лежит в раскрытой карточке острова
    await expandMini(page);
    await expect(
      page.getByRole('contentinfo', { name: 'Плеер' }).getByRole('button', { name: 'Перемешать' }),
    ).toHaveAttribute('aria-pressed', 'true');
  });
});

test.describe('кириллица в именах файлов', () => {
  test('название берётся из имени файла с кириллицей; mp3 с UTF-16 тегами показывает кириллицу', async ({
    page,
  }) => {
    await openLocal(page);
    await addFiles(page, [
      {
        name: 'Мой_любимый_трек.wav',
        mimeType: 'audio/wav',
        buffer: makeWav({ seconds: 3, freq: 250 }),
      },
      MP3,
    ]);
    await expect(rows(page)).toHaveCount(2);
    await expect(titles(page).filter({ hasText: 'Мой любимый трек' })).toHaveCount(1);
    await expect(titles(page).filter({ hasText: 'Мелодия MP3' })).toHaveCount(1);
    await expect(rows(page).filter({ hasText: 'Мелодия MP3' })).toContainText('Генератор');
  });
});
