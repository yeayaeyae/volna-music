// Повторная проверка исправлений F-01 (битые файлы) и F-03 (контраст акцента) независимыми сценариями.
import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { makeMp3, makeWav } from '../support/audio';
import { expect, test } from '../support/fixtures';
import { audioState, installAudioSpy } from '../support/player';

type Upload = { name: string; mimeType: string; buffer: Buffer };

const rows = (page: Page) => page.locator('.track-row');
const report = (page: Page) => page.getByRole('status').filter({ hasText: /Добавлено \d+/ });
const addFiles = (page: Page, files: Upload[]) =>
  page.locator('input[type="file"]:not([webkitdirectory])').setInputFiles(files);

/** Детерминированные «случайные» байты (тест воспроизводим). */
function noise(length: number, seed = 1): Buffer {
  const out = Buffer.alloc(length);
  let x = seed;
  for (let i = 0; i < length; i += 1) {
    x = (x * 1664525 + 1013904223) >>> 0;
    out[i] = x >>> 24;
  }
  return out;
}

/** PCM WAV произвольного формата: частота, каналы, разрядность. */
function wavFormat(opts: {
  rate: number;
  channels: number;
  bits: 8 | 16;
  seconds: number;
}): Buffer {
  const { rate, channels, bits, seconds } = opts;
  const frames = Math.round(rate * seconds);
  const blockAlign = (channels * bits) / 8;
  const data = Buffer.alloc(frames * blockAlign);
  for (let i = 0; i < frames; i += 1) {
    const s = Math.sin((2 * Math.PI * 440 * i) / rate) * 0.1;
    for (let c = 0; c < channels; c += 1) {
      if (bits === 16) data.writeInt16LE(Math.round(s * 32767), (i * channels + c) * 2);
      else data.writeUInt8(Math.round(128 + s * 127), i * channels + c);
    }
  }
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + data.length, 4);
  header.write('WAVEfmt ', 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(rate, 24);
  header.writeUInt32LE(rate * blockAlign, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bits, 34);
  header.write('data', 36);
  header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}

const GOOD = (): Upload => ({
  name: 'good.wav',
  mimeType: 'audio/wav',
  buffer: makeWav({ seconds: 2, title: 'Good Song', artist: 'Good Band', freq: 500 }),
});

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);

const BROKEN: [string, Upload][] = [
  [
    'WAV: заголовок RIFF/WAVE + мусор вместо fmt/data',
    {
      name: 'riff-garbage.wav',
      mimeType: 'audio/wav',
      buffer: Buffer.concat([Buffer.from('RIFF\u0000\u0001\u0000\u0000WAVE'), noise(3000, 5)]),
    },
  ],
  [
    'WAV: валидный заголовок без единого сэмпла',
    {
      name: 'no-samples.wav',
      mimeType: 'audio/wav',
      buffer: wavFormat({ rate: 8000, channels: 1, bits: 16, seconds: 0 }),
    },
  ],
  [
    'WAV: обрезан внутри заголовка (30 байт)',
    {
      name: 'cut-header.wav',
      mimeType: 'audio/wav',
      buffer: wavFormat({ rate: 8000, channels: 1, bits: 16, seconds: 1 }).subarray(0, 30),
    },
  ],
  [
    'WAV: тысяча нулевых байт',
    { name: 'zeros.wav', mimeType: 'audio/wav', buffer: Buffer.alloc(1000) },
  ],
  [
    'WAV: HTML-страница',
    {
      name: 'page.wav',
      mimeType: 'audio/wav',
      buffer: Buffer.from('<!doctype html><html><body>404 Not Found</body></html>'.repeat(20)),
    },
  ],
  ['MP3: случайные байты', { name: 'noise.mp3', mimeType: 'audio/mpeg', buffer: noise(6000, 11) }],
  [
    'MP3: текст',
    {
      name: 'text.mp3',
      mimeType: 'audio/mpeg',
      buffer: Buffer.from('просто текст, а не музыка '.repeat(40)),
    },
  ],
  [
    'MP3: тег ID3 + текст вместо кадров',
    {
      name: 'id3-text.mp3',
      mimeType: 'audio/mpeg',
      buffer: Buffer.concat([
        Buffer.from([0x49, 0x44, 0x33, 3, 0, 0, 0, 0, 0, 4]),
        Buffer.from('TIT2'),
        Buffer.from('это не mp3 '.repeat(100)),
      ]),
    },
  ],
  [
    'MP3: только тег ID3 без аудиокадров',
    {
      name: 'id3-only.mp3',
      mimeType: 'audio/mpeg',
      buffer: Buffer.from([0x49, 0x44, 0x33, 3, 0, 0, 0, 0, 0, 0]),
    },
  ],
  ['MP3: нули', { name: 'zeros.mp3', mimeType: 'audio/mpeg', buffer: Buffer.alloc(2048) }],
  ['MP3: PNG-картинка', { name: 'image.mp3', mimeType: 'audio/mpeg', buffer: PNG }],
  [
    'MP3: ZIP-архив',
    {
      name: 'archive.mp3',
      mimeType: 'audio/mpeg',
      buffer: Buffer.concat([Buffer.from('PK\u0003\u0004'), noise(500, 3)]),
    },
  ],
  [
    'OGG: текст',
    { name: 'text.ogg', mimeType: 'audio/ogg', buffer: Buffer.from('not ogg '.repeat(60)) },
  ],
  [
    'OGG: сигнатура OggS + мусор',
    {
      name: 'oggs-garbage.ogg',
      mimeType: 'audio/ogg',
      buffer: Buffer.concat([Buffer.from('OggS'), noise(2000, 9)]),
    },
  ],
  [
    'OPUS: текст',
    { name: 'text.opus', mimeType: 'audio/ogg', buffer: Buffer.from('not opus '.repeat(60)) },
  ],
  [
    'FLAC: текст',
    { name: 'text.flac', mimeType: 'audio/flac', buffer: Buffer.from('not flac '.repeat(60)) },
  ],
  [
    'FLAC: сигнатура fLaC + мусор',
    {
      name: 'flac-garbage.flac',
      mimeType: 'audio/flac',
      buffer: Buffer.concat([Buffer.from('fLaC'), noise(2000, 4)]),
    },
  ],
  [
    'M4A: текст',
    { name: 'text.m4a', mimeType: 'audio/mp4', buffer: Buffer.from('not m4a '.repeat(60)) },
  ],
  [
    'AAC: текст',
    { name: 'text.aac', mimeType: 'audio/aac', buffer: Buffer.from('not aac '.repeat(60)) },
  ],
  [
    'WAV без MIME-типа (type="")',
    { name: 'no-mime.wav', mimeType: '', buffer: Buffer.from('текст без mime '.repeat(30)) },
  ],
  ['WAV: PNG-картинка', { name: 'image.wav', mimeType: 'audio/wav', buffer: PNG }],
];

test.describe('F-01: битые файлы отклоняются, остальные из пачки добавляются', () => {
  for (const [title, upload] of BROKEN) {
    test(`отклоняется: ${title}`, async ({ page }) => {
      await installAudioSpy(page);
      await page.goto('/local');
      await addFiles(page, [upload, GOOD()]);
      await expect(report(page)).toContainText('Добавлено 1');
      await expect(
        page.getByText(new RegExp(`Не удалось прочитать.*${upload.name.replace('.', '[.]')}`)),
      ).toBeVisible();
      await expect(rows(page)).toHaveCount(1);
      await expect(page.locator('.track-row__title')).toHaveText('Good Song');
    });
  }

  test('смешанная пачка: 2 хороших и 5 битых - итог «Добавлено 2, пропущено 5», список содержит только хорошие', async ({
    page,
  }) => {
    await page.goto('/local');
    const good2: Upload = {
      name: 'good2.wav',
      mimeType: 'audio/wav',
      buffer: makeWav({ seconds: 2, title: 'Second Good', artist: 'B', freq: 600 }),
    };
    await addFiles(page, [
      BROKEN[0]![1],
      GOOD(),
      BROKEN[5]![1],
      good2,
      BROKEN[12]![1],
      BROKEN[15]![1],
      BROKEN[17]![1],
    ]);
    await expect(report(page)).toContainText('Добавлено 2, пропущено 5');
    await expect(rows(page)).toHaveCount(2);
  });

  test('отклонённый файл можно «добавить» повторно - снова отклоняется (не попадает в дубликаты как добавленный)', async ({
    page,
  }) => {
    await page.goto('/local');
    await addFiles(page, [BROKEN[5]![1]]);
    await expect(report(page)).toContainText('Добавлено 0');
    await page.getByRole('button', { name: 'Закрыть сообщение' }).click();
    await addFiles(page, [BROKEN[5]![1]]);
    await expect(report(page)).toContainText('Добавлено 0');
    await expect(page.getByText(/Не удалось прочитать/)).toBeVisible();
    await expect(rows(page)).toHaveCount(0);
  });

  test('ничего из отклонённого не осталось в хранилище: после перезагрузки список пуст', async ({
    page,
  }) => {
    await page.goto('/local');
    await addFiles(page, [BROKEN[5]![1], BROKEN[6]![1], BROKEN[0]![1]]);
    await expect(report(page)).toContainText('Добавлено 0');
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Здесь пока пусто' })).toBeVisible();
    const opfsFiles = await page.evaluate(async () => {
      try {
        const root = await navigator.storage.getDirectory();
        const dir = await root.getDirectoryHandle('volna-local');
        let n = 0;
        const iter = (dir as unknown as { entries(): AsyncIterable<unknown> }).entries();
        for await (const entry of iter) if (entry) n += 1;
        return n;
      } catch {
        return 0;
      }
    });
    expect(opfsFiles).toBe(0);
  });
});

test.describe('F-01: настоящие файлы по-прежнему добавляются и играют', () => {
  const VALID: [string, Upload, RegExp][] = [
    [
      'WAV 44,1 кГц стерео 16 бит',
      {
        name: 'stereo.wav',
        mimeType: 'audio/wav',
        buffer: wavFormat({ rate: 44100, channels: 2, bits: 16, seconds: 2 }),
      },
      /0:02/,
    ],
    [
      'WAV 8 бит моно 8 кГц',
      {
        name: 'eight.wav',
        mimeType: 'audio/wav',
        buffer: wavFormat({ rate: 8000, channels: 1, bits: 8, seconds: 2 }),
      },
      /0:02/,
    ],
    [
      'WAV 48 кГц моно 16 бит',
      {
        name: 'f48.wav',
        mimeType: 'audio/wav',
        buffer: wavFormat({ rate: 48000, channels: 1, bits: 16, seconds: 2 }),
      },
      /0:02/,
    ],
    [
      'WAV с тегами INFO',
      {
        name: 'tagged.wav',
        mimeType: 'audio/wav',
        buffer: makeWav({ seconds: 3, title: 'Tagged', artist: 'Tagger' }),
      },
      /0:03/,
    ],
    [
      'WAV без тегов',
      { name: 'plain.wav', mimeType: 'audio/wav', buffer: makeWav({ seconds: 3 }) },
      /0:03/,
    ],
    [
      'MP3 с тегами ID3',
      {
        name: 'tagged.mp3',
        mimeType: 'audio/mpeg',
        buffer: makeMp3({ seconds: 3, title: 'Tagged MP3', artist: 'Tagger' }),
      },
      /0:0[2-4]/,
    ],
    [
      'MP3 без тегов (только кадры)',
      {
        name: 'raw.mp3',
        mimeType: 'audio/mpeg',
        buffer: makeMp3({ seconds: 3, title: 'x', artist: 'y' }).subarray(100),
      },
      /0:0[2-4]/,
    ],
    [
      'MP3 с мусором/нулями перед первым кадром',
      {
        name: 'padded.mp3',
        mimeType: 'audio/mpeg',
        buffer: Buffer.concat([
          Buffer.alloc(2048),
          makeMp3({ seconds: 3, title: 'x', artist: 'y' }).subarray(100),
        ]),
      },
      /0:0[2-4]/,
    ],
    [
      'MP3 в верхнем регистре расширения',
      {
        name: 'LOUD.MP3',
        mimeType: 'audio/mpeg',
        buffer: makeMp3({ seconds: 3, title: 'Loud', artist: 'Caps' }),
      },
      /0:0[2-4]/,
    ],
    [
      'WAV без расширения, но с MIME audio/wav',
      {
        name: 'noextension',
        mimeType: 'audio/wav',
        buffer: makeWav({ seconds: 3, title: 'No Extension', artist: 'N' }),
      },
      /0:03/,
    ],
  ];

  for (const [title, upload, duration] of VALID) {
    test(`добавляется и воспроизводится: ${title}`, async ({ page }) => {
      await installAudioSpy(page);
      await page.goto('/local');
      await addFiles(page, [upload]);
      await expect(report(page)).toContainText('Добавлено 1');
      await expect(rows(page)).toHaveCount(1);
      await expect(rows(page).first().locator('.track-row__dur')).toHaveText(duration);
      await rows(page).first().locator('.track-row__main').click();
      await expect.poll(async () => (await audioState(page))?.paused).toBe(false);
      await expect
        .poll(async () => (await audioState(page))!.currentTime, { timeout: 8000 })
        .toBeGreaterThan(0.3);
      expect((await audioState(page))!.error).toBeNull();
    });
  }

  test('длинный MP3 (60 с, ~1 МБ) и крупный WAV (~5 МБ) добавляются', async ({ page }) => {
    await page.goto('/local');
    await addFiles(page, [
      {
        name: 'long.mp3',
        mimeType: 'audio/mpeg',
        buffer: makeMp3({ seconds: 60, title: 'Long MP3', artist: 'L' }),
      },
      {
        name: 'big.wav',
        mimeType: 'audio/wav',
        buffer: wavFormat({ rate: 44100, channels: 2, bits: 16, seconds: 28 }),
      },
    ]);
    await expect(report(page)).toContainText('Добавлено 2', { timeout: 30_000 });
    await expect(rows(page)).toHaveCount(2);
  });

  test('частично скачанные (обрезанные) настоящие файлы, которые браузер всё равно играет, не отвергаются', async ({
    page,
  }) => {
    const wavFull = wavFormat({ rate: 8000, channels: 1, bits: 16, seconds: 6 });
    const mp3Full = makeMp3({ seconds: 6, title: 'Cut', artist: 'C' });
    await page.goto('/local');
    await addFiles(page, [
      { name: 'half.wav', mimeType: 'audio/wav', buffer: wavFull.subarray(0, 44 + 16000) },
      {
        name: 'half.mp3',
        mimeType: 'audio/mpeg',
        buffer: mp3Full.subarray(0, Math.floor(mp3Full.length * 0.6) + 17),
      },
    ]);
    await expect(report(page)).toContainText('Добавлено 2');
  });

  test('пачка из 12 файлов: все хорошие добавлены, 3 вставленных между ними битых отклонены', async ({
    page,
  }) => {
    await page.goto('/local');
    const good = Array.from({ length: 12 }, (_, i): Upload => ({
      name: `g${i}.wav`,
      mimeType: 'audio/wav',
      buffer: makeWav({ seconds: 2, title: `Batch ${i}`, artist: 'Batch', freq: 300 + i * 20 }),
    }));
    const mixed = [
      ...good.slice(0, 4),
      BROKEN[5]![1],
      ...good.slice(4, 8),
      BROKEN[0]![1],
      ...good.slice(8),
      BROKEN[17]![1],
    ];
    await addFiles(page, mixed);
    await expect(report(page)).toContainText('Добавлено 12, пропущено 3', { timeout: 30_000 });
    await expect(rows(page)).toHaveCount(12);
  });

  // DEFECT-F-07: проверка сигнатуры привязана к расширению, поэтому настоящее аудио с неверным расширением
  // отвергается как «повреждённое», хотя декодируется браузером (US-29.2: критерий - декодирование)
  test('настоящий mp3 под расширением .wav и настоящий wav под .mp3 добавляются', async ({
    page,
  }) => {
    test.fail(true, 'DEFECT-F-07: аудио с неверным расширением отвергается как повреждённое');
    await page.goto('/local');
    await addFiles(page, [
      {
        name: 'mp3-as-wav.wav',
        mimeType: 'audio/wav',
        buffer: makeMp3({ seconds: 3, title: 'Misnamed', artist: 'M' }),
      },
      {
        name: 'wav-as-mp3.mp3',
        mimeType: 'audio/mpeg',
        buffer: makeWav({ seconds: 3, title: 'Misnamed2', artist: 'M' }),
      },
    ]);
    await expect(report(page)).toContainText('Добавлено 2');
    await expect(rows(page)).toHaveCount(2);
  });
});

/** Контраст по WCAG 2.x, считается независимо от кода приложения. */
function lum(hex: string): number {
  const n = parseInt(hex.slice(1), 16);
  const lin = (v: number) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin((n >> 16) & 255) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255);
}
const ratio = (a: string, b: string) => {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
};
const mix = (a: string, b: string, t: number) => {
  const pa = parseInt(a.slice(1), 16);
  const pb = parseInt(b.slice(1), 16);
  const ch = (shift: number) =>
    Math.round(((pa >> shift) & 255) * t + ((pb >> shift) & 255) * (1 - t));
  return `#${[16, 8, 0].map((s) => ch(s).toString(16).padStart(2, '0')).join('')}`;
};

const PRESETS: [string, string][] = [
  ['Фиолетовый', '#6d4aff'],
  ['Синий', '#3b82f6'],
  ['Бирюзовый', '#06b6d4'],
  ['Зелёный', '#10b981'],
  ['Жёлтый', '#eab308'],
  ['Оранжевый', '#f97316'],
  ['Красный', '#ef4444'],
  ['Розовый', '#ec4899'],
];

const cssVar = (page: Page, name: string) =>
  page.evaluate((n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim(), name);

test.describe('F-03: --accent-text достаточно контрастен для всех пресетов в обеих темах', () => {
  for (const theme of ['dark', 'light'] as const) {
    test(`аналитически: 8 пресетов и крайние цвета на всех поверхностях и подсветке строки (${theme})`, async ({
      page,
    }) => {
      await page.goto('/settings');
      await page
        .locator('label.segmented__item', { hasText: theme === 'dark' ? 'Тёмная' : 'Светлая' })
        .click();
      await expect
        .poll(() => page.evaluate(() => document.documentElement.dataset.theme))
        .toBe(theme);
      const surfaces = await Promise.all(
        ['--bg', '--surface-solid', '--surface-2-solid'].map((v) => cssVar(page, v)),
      );
      const failures: string[] = [];
      const colors: [string, string][] = [
        ...PRESETS,
        ['белый', '#ffffff'],
        ['чёрный', '#000000'],
        ['жёлтый #ffff00', '#ffff00'],
        ['серый', '#808080'],
      ];
      for (const [name, accent] of colors) {
        if (
          name === 'белый' ||
          name === 'чёрный' ||
          name === 'жёлтый #ffff00' ||
          name === 'серый'
        ) {
          await page.getByLabel('Свой цвет').fill(accent);
        } else {
          await page.getByRole('button', { name }).click();
        }
        await expect.poll(() => cssVar(page, '--accent')).toBe(accent);
        const text = await cssVar(page, '--accent-text');
        expect(text, `${name}: --accent-text не задан`).toMatch(/^#[0-9a-f]{6}$/i);
        const backgrounds = [...surfaces, ...surfaces.map((s) => mix(accent, s, 0.18))];
        for (const bg of backgrounds) {
          const r = ratio(text, bg);
          if (r < 4.5) failures.push(`${theme}/${name}: ${text} на ${bg} = ${r.toFixed(2)}`);
        }
      }
      expect(failures).toEqual([]);
    });
  }

  for (const theme of ['dark', 'light'] as const) {
    test(`в браузере (axe): играющий трек, активные shuffle/repeat, логотип - 8 пресетов (${theme})`, async ({
      page,
    }) => {
      test.setTimeout(120_000);
      await page.goto('/local');
      await addFiles(page, [
        GOOD(),
        {
          name: 'second.wav',
          mimeType: 'audio/wav',
          buffer: makeWav({ seconds: 3, title: 'Second Song', artist: 'S', freq: 700 }),
        },
      ]);
      await expect(rows(page)).toHaveCount(2);
      const failures: string[] = [];
      for (const [name, accent] of PRESETS) {
        await page.evaluate(
          ({ accent: a, theme: t }) =>
            localStorage.setItem(
              'volna:ui-settings',
              JSON.stringify({
                version: 1,
                theme: t,
                accent: a,
                background: { type: 'solid' },
                fontSize: 'm',
                density: 'normal',
              }),
            ),
          { accent, theme },
        );
        await page.reload();
        await expect(rows(page)).toHaveCount(2);
        await rows(page).first().locator('.track-row__main').click();
        await expect(page.locator('.track-row--current')).toHaveCount(1);
        const mini = page.getByRole('contentinfo', { name: 'Плеер' });
        for (const label of ['Перемешать', 'Повтор: выключен']) {
          const btn = mini.getByRole('button', { name: label });
          if (await btn.count()) await btn.click();
        }
        const results = await new AxeBuilder({ page })
          .withRules(['color-contrast'])
          .include('.sidebar')
          .include('.track-list')
          .include('.mini-player')
          .analyze();
        for (const v of results.violations) {
          for (const n of v.nodes)
            failures.push(`${theme}/${name}: ${n.target.join(' ')} [${n.any[0]?.message}]`);
        }
        // сбрасываем активные shuffle/repeat для следующей итерации (состояние хранится в localStorage)
        await page.evaluate(() => localStorage.removeItem('volna:player-prefs'));
      }
      expect(failures).toEqual([]);
    });
  }

  test('заливки остаются исходным акцентом: --accent не меняется, текст на кнопках читаем (--on-accent)', async ({
    page,
  }) => {
    await page.goto('/settings');
    for (const [name, accent] of PRESETS) {
      await page.getByRole('button', { name }).click();
      await expect.poll(() => cssVar(page, '--accent')).toBe(accent);
      const onAccent = await cssVar(page, '--on-accent');
      expect(ratio(onAccent, accent), `${name}: текст на заливке`).toBeGreaterThanOrEqual(4.5);
    }
  });
});
