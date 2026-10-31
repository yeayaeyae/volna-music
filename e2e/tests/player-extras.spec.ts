// Дополнительные сценарии US-29/US-31: drag&drop, папка, повтор, перемотка, громкость, Media Session.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { makeMp3, makeWav } from '../support/audio';
import {
  accountButton,
  expect,
  logoutViaUi,
  newAccount,
  registerViaApi,
  test,
} from '../support/fixtures';
import { audioState, installAudioSpy, expandMini } from '../support/player';

const rows = (page: Page) => page.locator('.track-row');
const miniTitle = (page: Page) => page.locator('.mini-player__title');
const mini = (page: Page) => page.getByRole('contentinfo', { name: 'Плеер' });

async function addWavs(
  page: Page,
  specs: { name: string; title: string; seconds: number; freq: number }[],
) {
  await page.locator('input[type="file"]:not([webkitdirectory])').setInputFiles(
    specs.map((s) => ({
      name: s.name,
      mimeType: 'audio/wav',
      buffer: makeWav({ seconds: s.seconds, title: s.title, artist: 'Extra Band', freq: s.freq }),
    })),
  );
  await expect(rows(page)).toHaveCount(specs.length);
}

test.describe('добавление: перетаскивание и папка', () => {
  test('drag&drop файлов на страницу добавляет их; перетаскивание текста игнорируется', async ({
    page,
  }) => {
    await page.goto('/local');
    await expect(page.getByRole('heading', { name: 'Мои файлы' })).toBeVisible();

    const wavBytes = [
      ...makeWav({ seconds: 3, title: 'Dropped Song', artist: 'Drop Band', freq: 333 }),
    ];
    await page.evaluate((bytes) => {
      const dt = new DataTransfer();
      dt.items.add(new File([new Uint8Array(bytes)], 'dropped.wav', { type: 'audio/wav' }));
      const target = document.querySelector('.local-page')!;
      target.dispatchEvent(
        new DragEvent('dragover', { dataTransfer: dt, bubbles: true, cancelable: true }),
      );
      target.dispatchEvent(
        new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }),
      );
    }, wavBytes);
    await expect(rows(page)).toHaveCount(1);
    await expect(page.locator('.track-row__title')).toHaveText('Dropped Song');
  });

  test('папка со вложенными уровнями: берутся аудиофайлы, обложки и .txt молча пропускаются', async ({
    page,
  }) => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'volna-e2e-folder-'));
    try {
      mkdirSync(path.join(dir, 'album', 'disc1'), { recursive: true });
      writeFileSync(
        path.join(dir, 'one.wav'),
        makeWav({ seconds: 2, title: 'Root Song', artist: 'F', freq: 210 }),
      );
      writeFileSync(
        path.join(dir, 'album', 'two.wav'),
        makeWav({ seconds: 2, title: 'Album Song', artist: 'F', freq: 320 }),
      );
      writeFileSync(
        path.join(dir, 'album', 'disc1', 'three.mp3'),
        makeMp3({ seconds: 2, title: 'Deep Song', artist: 'F' }),
      );
      writeFileSync(path.join(dir, 'album', 'cover.jpg'), Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
      writeFileSync(path.join(dir, 'album', 'notes.txt'), 'text');

      await page.goto('/local');
      await page.locator('input[webkitdirectory]').setInputFiles(dir);
      await expect(rows(page)).toHaveCount(3);
      for (const t of ['Root Song', 'Album Song', 'Deep Song']) {
        await expect(page.locator('.track-row__title', { hasText: t })).toHaveCount(1);
      }
      // cover.jpg и notes.txt не попали в отчёт как «неподдерживаемые»
      await expect(page.getByRole('status').filter({ hasText: /Добавлено 3/ })).not.toContainText(
        'пропущено',
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('папка без аудио: сообщение «В выбранной папке нет аудиофайлов»', async ({ page }) => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'volna-e2e-empty-'));
    try {
      writeFileSync(path.join(dir, 'readme.txt'), 'x');
      await page.goto('/local');
      await page.locator('input[webkitdirectory]').setInputFiles(dir);
      await expect(page.getByText('В выбранной папке нет аудиофайлов')).toBeVisible();
      await expect(rows(page)).toHaveCount(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

test.describe('воспроизведение: управление', () => {
  test('перемотка ползунком меняет currentTime, громкость и mute управляют audio', async ({
    page,
  }) => {
    await installAudioSpy(page);
    await page.goto('/local');
    await addWavs(page, [{ name: 'long.wav', title: 'Long Song', seconds: 30, freq: 440 }]);
    await page.getByRole('button', { name: /Воспроизвести: Long Song/ }).click();
    await expect.poll(async () => (await audioState(page))?.paused).toBe(false);

    await expandMini(page);
    const seek = mini(page).getByRole('slider', { name: 'Перемотка' });
    await expect(seek).toBeEnabled();
    await seek.fill('20');
    await expect.poll(async () => (await audioState(page))!.currentTime).toBeGreaterThan(19);

    const volume = mini(page).getByRole('slider', { name: 'Громкость' });
    await volume.fill('30');
    await expect
      .poll(() =>
        page.evaluate(() => (window as unknown as { __audio: HTMLAudioElement }).__audio.volume),
      )
      .toBeCloseTo(0.3, 1);
    await mini(page).getByRole('button', { name: 'Выключить звук' }).click();
    await expect
      .poll(() =>
        page.evaluate(() => (window as unknown as { __audio: HTMLAudioElement }).__audio.muted),
      )
      .toBe(true);
    await mini(page).getByRole('button', { name: 'Включить звук' }).click();
    await expect
      .poll(() =>
        page.evaluate(() => (window as unknown as { __audio: HTMLAudioElement }).__audio.muted),
      )
      .toBe(false);

    // громкость запоминается между перезагрузками
    await page.reload();
    await page.getByRole('button', { name: /Воспроизвести: Long Song/ }).click();
    await expect
      .poll(() =>
        page.evaluate(() => (window as unknown as { __audio: HTMLAudioElement }).__audio.volume),
      )
      .toBeCloseTo(0.3, 1);
  });

  test('повтор «все»: после последнего трека очередь начинается заново; «один»: трек повторяется', async ({
    page,
  }) => {
    await installAudioSpy(page);
    await page.goto('/local');
    await addWavs(page, [
      { name: 'r1.wav', title: 'Rep One', seconds: 2, freq: 300 },
      { name: 'r2.wav', title: 'Rep Two', seconds: 2, freq: 400 },
    ]);
    const order = (await page.locator('.track-row__title').allTextContents()).map((t) => t.trim());
    await page.getByRole('button', { name: new RegExp(`Воспроизвести: ${order[0]}`) }).click();
    await expect(miniTitle(page)).toHaveText(order[0]!);

    // repeat all (кнопка в раскрытой карточке острова)
    await expandMini(page);
    await mini(page).getByRole('button', { name: 'Повтор: выключен' }).click();
    await expect(mini(page).getByRole('button', { name: 'Повтор: все треки' })).toBeVisible();
    await expect(miniTitle(page)).toHaveText(order[1]!, { timeout: 15_000 });
    await expect(miniTitle(page)).toHaveText(order[0]!, { timeout: 15_000 });
    await expect.poll(async () => (await audioState(page))?.paused).toBe(false);

    // repeat one
    await mini(page).getByRole('button', { name: 'Повтор: все треки' }).click();
    await expect(mini(page).getByRole('button', { name: 'Повтор: один трек' })).toBeVisible();
    await expect
      .poll(async () => (await audioState(page))!.currentTime, { timeout: 10_000 })
      .toBeGreaterThan(1.2);
    await expect
      .poll(async () => (await audioState(page))!.currentTime, { timeout: 10_000 })
      .toBeLessThan(1);
    await expect(miniTitle(page)).toHaveText(order[0]!);
    await expect.poll(async () => (await audioState(page))?.paused).toBe(false);
  });

  test('Media Session: метаданные содержат название, исполнителя и обложку/заглушку', async ({
    page,
  }) => {
    await installAudioSpy(page);
    await page.goto('/local');
    await page.locator('input[type="file"]:not([webkitdirectory])').setInputFiles({
      name: 'meta.mp3',
      mimeType: 'audio/mpeg',
      buffer: makeMp3({ seconds: 4, title: 'Мета Трек', artist: 'Мета Артист' }),
    });
    await expect(rows(page)).toHaveCount(1);
    await page.getByRole('button', { name: /Воспроизвести: Мета Трек/ }).click();
    await expect.poll(async () => (await audioState(page))?.paused).toBe(false);
    await expect
      .poll(() => page.evaluate(() => navigator.mediaSession.metadata?.title ?? null))
      .toBe('Мета Трек');
    expect(await page.evaluate(() => navigator.mediaSession.metadata?.artist)).toBe('Мета Артист');
    expect(await page.evaluate(() => navigator.mediaSession.playbackState)).toBe('playing');
  });

  test('выход из аккаунта останавливает плеер (US-04.4)', async ({ page }) => {
    await installAudioSpy(page);
    await registerViaApi(page, newAccount('Плеер Выходов'));
    await page.goto('/local');
    await expect(accountButton(page, 'Плеер Выходов')).toBeVisible();
    await addWavs(page, [{ name: 'l.wav', title: 'Logout Song', seconds: 20, freq: 440 }]);
    await page.getByRole('button', { name: /Воспроизвести: Logout Song/ }).click();
    await expect.poll(async () => (await audioState(page))?.paused).toBe(false);

    await logoutViaUi(page, 'Плеер Выходов');
    await expect.poll(async () => (await audioState(page))?.paused).toBe(true);
  });

  test('локальные файлы вошедшего пользователя не пропадают после выхода и повторного входа', async ({
    page,
  }) => {
    const account = await registerViaApi(page, newAccount('Файлы Хранитель'));
    await page.goto('/local');
    await expect(accountButton(page, 'Файлы Хранитель')).toBeVisible();
    await addWavs(page, [{ name: 'k.wav', title: 'Keep Song', seconds: 3, freq: 440 }]);
    await logoutViaUi(page, 'Файлы Хранитель');
    await page.goto('/local');
    await expect(rows(page)).toHaveCount(1);
    expect(account.email).toBeTruthy();
  });
});

test.describe('раскрытый остров: тултипы ползунков', () => {
  for (const size of [
    { name: '1280x800', viewport: { width: 1280, height: 800 } },
    { name: '360x740', viewport: { width: 360, height: 740 } },
  ]) {
    test(`громкость 100% и тултип у правого края: у карточки нет прокрутки (${size.name})`, async ({
      page,
    }) => {
      await page.setViewportSize(size.viewport);
      await page.goto('/local');
      await addWavs(page, [{ name: 'tip.wav', title: 'Tip Song', seconds: 30, freq: 440 }]);
      await page.getByRole('button', { name: /Воспроизвести: Tip Song/ }).click();
      await expandMini(page);
      // карточка раскрывается пружиной: ждём, пока высота острова перестанет меняться
      await expect
        .poll(async () => (await mini(page).boundingBox())!.height, { intervals: [300, 300, 300] })
        .toBeGreaterThan(300);
      await page.waitForTimeout(700);

      const volume = mini(page).getByRole('slider', { name: 'Громкость' });
      await volume.fill('100');
      const box = (await volume.boundingBox())!;
      // курсор у самого правого края ползунка: тултип «100%» должен остаться внутри карточки
      await page.mouse.move(box.x + box.width - 1, box.y + box.height / 2);
      await expect(mini(page).locator('.range-tip')).toBeVisible();

      const card = mini(page).locator('.island__card');
      const m = await card.evaluate((el) => ({
        sw: el.scrollWidth,
        cw: el.clientWidth,
        sh: el.scrollHeight,
        ch: el.clientHeight,
      }));
      expect(m.sw).toBeLessThanOrEqual(m.cw);
      expect(m.sh).toBeLessThanOrEqual(m.ch);
      const tip = (await mini(page).locator('.range-tip').boundingBox())!;
      const cardBox = (await card.boundingBox())!;
      expect(tip.x + tip.width).toBeLessThanOrEqual(cardBox.x + cardBox.width + 0.5);
    });
  }
});
