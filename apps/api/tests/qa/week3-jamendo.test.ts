// QA недели 3: импорт Jamendo на фикстурах (US-12): только CC, идемпотентность, «снятое не воскрешает», ключ не утекает.
// DEFECT-W3-xx: найденные дефекты исправлены, тесты-маркеры снаружи it.fails (обычные зелёные тесты).
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { QueryTypes } from 'sequelize';
import { importJamendo } from '../../src/integrations/jamendo-import.js';
import { JamendoClient, JamendoError, parseCcLicense } from '../../src/integrations/jamendo.js';
import { Artist, sequelize } from '../../src/models/index.js';
import { truncateAll } from '../setup/helpers.js';

const KEY = 'SECRET-JAMENDO-KEY-123';

function raw(over: Record<string, unknown> = {}): Record<string, unknown> {
  const id = String(over.id ?? Math.floor(Math.random() * 1e9));
  return {
    id,
    name: `Трек ${id}`,
    duration: 200,
    artist_id: '77',
    artist_name: 'Артист Один',
    artist_idstr: 'artist-one',
    album_id: '55',
    album_name: 'Альбом',
    license_ccurl: 'https://creativecommons.org/licenses/by/3.0/',
    position: 1,
    releasedate: '2021-04-11',
    audio: `https://prod-1.storage.jamendo.com/?trackid=${id}&format=mp32`,
    audiodownload: '',
    audiodownload_allowed: false,
    shareurl: `https://www.jamendo.com/track/${id}`,
    image: '',
    album_image: '',
    musicinfo: { tags: { genres: ['rock'] } },
    ...over,
  };
}

/** Клиент-заглушка: отдаёт заданный список одной страницей (дальше пусто). */
function stubClient(results: unknown[]): JamendoClient {
  let served = false;
  const stub = {
    requests: 0,
    async getTracks() {
      stub.requests += 1;
      if (served) return { results: [], resultsCount: 0 };
      served = true;
      return { results, resultsCount: results.length };
    },
  };
  return stub as unknown as JamendoClient;
}

const run = (results: unknown[], extra: { dryRun?: boolean } = {}) =>
  importJamendo({
    client: stubClient(results),
    sequelize,
    storage: null,
    genres: ['rock'],
    limit: 100,
    ...extra,
  });

const count = async (table: string) =>
  Number(
    (
      await sequelize.query<{ n: string }>(`SELECT count(*) AS n FROM ${table}`, {
        type: QueryTypes.SELECT,
      })
    )[0]!.n,
  );

beforeEach(async () => {
  await truncateAll(sequelize);
});

afterAll(async () => {
  await sequelize.close();
});

describe('фильтр лицензий (только CC)', () => {
  it.each([
    ['http://creativecommons.org/licenses/by-nc-nd/3.0/', 'CC BY-NC-ND 3.0'],
    ['https://creativecommons.org/licenses/by-sa/4.0/', 'CC BY-SA 4.0'],
    ['https://creativecommons.org/licenses/by/4.0/legalcode', 'CC BY 4.0'],
    ['https://creativecommons.org/licenses/by-nc/2.5/', 'CC BY-NC 2.5'],
    ['https://creativecommons.org/publicdomain/zero/1.0/', 'CC0 1.0'],
    ['HTTPS://CreativeCommons.org/licenses/BY/3.0/', 'CC BY 3.0'],
  ])('%s принимается как %s', (url, code) => {
    expect(parseCcLicense(url)?.code).toBe(code);
  });

  it.each([
    '',
    '   ',
    'all rights reserved',
    'https://example.com/licenses/all-rights-reserved',
    'https://creativecommons.org/publicdomain/mark/1.0/',
    'https://creativecommons.org/licenses/by/',
    'https://creativecommons.org/licenses/unknown/3.0/',
    'https://creativecommons.org/choose/',
    'https://jamendo.com/license/proprietary',
    'creativecommons.org',
  ])('%j не принимается', (url) => {
    expect(parseCcLicense(url)).toBeNull();
  });

  // DEFECT-W3-09
  it('DEFECT-W3-09: CC-лицензия распознаётся только по адресу creativecommons.org, а не по вхождению строки', () => {
    for (const fake of [
      'https://evil.example/creativecommons.org/licenses/by/3.0/',
      'https://notcreativecommons.org/licenses/by/3.0/',
      'https://proprietary.example/license?ref=creativecommons.org/licenses/by/3.0/',
      'https://creativecommons.org.evil.example/licenses/by/3.0/',
    ]) {
      expect(parseCcLicense(fake), fake).toBeNull();
    }
  });

  it('импорт: трек без CC-лицензии или без аудио пропускается и учитывается в отчёте; CC-треки сохраняются', async () => {
    const report = await run([
      raw({ id: '1' }),
      raw({ id: '2', license_ccurl: '' }),
      raw({ id: '3', license_ccurl: 'https://example.com/proprietary' }),
      raw({ id: '4', audio: '' }),
      raw({ id: '5', audio: 'ftp://x/a.mp3' }),
      raw({ id: '6', audio: 'javascript:alert(1)' }),
      raw({ id: '7', name: '' }),
      raw({ id: '', name: 'без id' }),
      null,
      42,
      'строка',
      [],
    ]);
    expect(report).toMatchObject({ imported: 1, updated: 0, failed: 0 });
    expect(report.skipped).toBe(11);
    expect(report.skippedReasons).toEqual({ license: 2, noAudio: 3, invalid: 6 });
    expect(await count('tracks')).toBe(1);
  });
});

describe('поля после импорта (US-12.1)', () => {
  it('source=jamendo, external_id, license, attribution, статус published, play_count 0, жанр, главный артист', async () => {
    await run([raw({ id: '10', license_ccurl: 'http://creativecommons.org/licenses/by-sa/3.0/' })]);
    const [t] = await sequelize.query<Record<string, unknown>>(
      `SELECT t.*, a.source AS a_source, a.external_id AS a_ext FROM tracks t
         JOIN track_artists ta ON ta.track_id = t.id AND ta.role = 'main'
         JOIN artists a ON a.id = ta.artist_id`,
      { type: QueryTypes.SELECT },
    );
    expect(t).toMatchObject({
      source: 'jamendo',
      external_id: '10',
      license: 'CC BY-SA 3.0',
      status: 'published',
      play_count: 0,
      a_source: 'jamendo',
      a_ext: '77',
    });
    expect(String(t!.attribution)).toContain('Артист Один');
    expect(String(t!.attribution)).toContain('https://creativecommons.org/licenses/by-sa/3.0/');
    expect(String(t!.attribution)).toContain('https://www.jamendo.com/track/10');
    expect(t!.published_at).not.toBeNull();
    expect(await count('track_genres')).toBe(1);
  });
});

describe('идемпотентность', () => {
  it('повторный импорт тех же данных: imported=0, updated=N, число строк во всех таблицах не меняется', async () => {
    const data = () => [
      raw({ id: '1' }),
      raw({ id: '2', album_id: '' }),
      raw({ id: '3', artist_id: '78', artist_idstr: 'two', artist_name: 'Два' }),
    ];
    const first = await run(data());
    expect(first).toMatchObject({ imported: 3, updated: 0 });
    const before = {
      tracks: await count('tracks'),
      artists: await count('artists'),
      albums: await count('albums'),
      ta: await count('track_artists'),
      tg: await count('track_genres'),
      genres: await count('genres'),
    };
    const second = await run(data());
    expect(second).toMatchObject({ imported: 0, updated: 3, failed: 0 });
    expect({
      tracks: await count('tracks'),
      artists: await count('artists'),
      albums: await count('albums'),
      ta: await count('track_artists'),
      tg: await count('track_genres'),
      genres: await count('genres'),
    }).toEqual(before);
  });

  it('дубли внутри одной выдачи не создают двух треков', async () => {
    const report = await run([raw({ id: '1' }), raw({ id: '1' }), raw({ id: '1' })]);
    expect(report.imported + report.updated).toBe(3);
    expect(await count('tracks')).toBe(1);
  });

  it('повторный импорт обновляет название/лицензию, но не трогает play_count и published_at', async () => {
    await run([raw({ id: '1', name: 'Старое' })]);
    await sequelize.query(
      `UPDATE tracks SET play_count = 99, published_at = '2020-01-01T00:00:00Z'`,
    );
    await run([
      raw({
        id: '1',
        name: 'Новое',
        license_ccurl: 'https://creativecommons.org/licenses/by/4.0/',
      }),
    ]);
    const [t] = await sequelize.query<{
      title: string;
      license: string;
      play_count: number;
      published_at: Date;
    }>('SELECT * FROM tracks', { type: QueryTypes.SELECT });
    expect(t).toMatchObject({ title: 'Новое', license: 'CC BY 4.0', play_count: 99 });
    expect(new Date(t!.published_at).toISOString()).toBe('2020-01-01T00:00:00.000Z');
  });

  it('dry-run ничего не пишет, но считает отчёт', async () => {
    const report = await run([raw({ id: '1' }), raw({ id: '2' })], { dryRun: true });
    expect(report).toMatchObject({ imported: 2, updated: 0 });
    for (const table of ['tracks', 'artists', 'albums', 'track_artists', 'track_genres']) {
      expect(await count(table), table).toBe(0);
    }
  });
});

describe('повторный импорт не воскрешает снятое', () => {
  it.each(['rejected', 'pending_moderation', 'processing'] as const)(
    'трек в статусе %s остаётся в нём после повторного импорта',
    async (status) => {
      await run([raw({ id: '1' })]);
      await sequelize.query(`UPDATE tracks SET status = :status, reject_reason = 'x'`, {
        replacements: { status },
      });
      const report = await run([raw({ id: '1' })]);
      expect(report.failed).toBe(0);
      const [t] = await sequelize.query<{ status: string }>('SELECT status FROM tracks', {
        type: QueryTypes.SELECT,
      });
      expect(t!.status).toBe(status);
    },
  );

  // DEFECT-W3-10
  it('DEFECT-W3-10: артист, удалённый мягко (модерацией), не возвращается в каталог повторным импортом', async () => {
    await run([raw({ id: '1' })]);
    await Artist.destroy({ where: { externalId: '77' } }); // мягкое удаление
    await run([raw({ id: '1' }), raw({ id: '2' })]);
    const [row] = await sequelize.query<{ deleted_at: Date | null }>(
      `SELECT deleted_at FROM artists WHERE external_id = '77'`,
      { type: QueryTypes.SELECT },
    );
    expect(row!.deleted_at).not.toBeNull();
  });

  it('трек, снятый модератором, не возвращается и при смене лицензии/названия в Jamendo', async () => {
    await run([raw({ id: '1' })]);
    await sequelize.query(`UPDATE tracks SET status = 'rejected'`);
    await run([
      raw({
        id: '1',
        name: 'Переименован',
        license_ccurl: 'https://creativecommons.org/licenses/by/4.0/',
      }),
    ]);
    const [t] = await sequelize.query<{ status: string; title: string }>(
      'SELECT status, title FROM tracks',
      {
        type: QueryTypes.SELECT,
      },
    );
    expect(t!.status).toBe('rejected');
  });
});

describe('устойчивость к плохим данным', () => {
  it('сбой одного трека (NUL в названии, переполнение полей) не портит остальные', async () => {
    const report = await run([
      raw({ id: '1' }),
      raw({ id: '2', name: 'с\u0000нулём' }),
      raw({ id: '3', duration: 99999999999 }),
      raw({ id: '4', position: 99999999999 }),
      raw({ id: '5' }),
    ]);
    expect(report.imported).toBeGreaterThanOrEqual(2);
    expect(report.imported + report.failed + report.skipped).toBe(5);
    expect(await count('tracks')).toBe(report.imported);
  });

  it('гигантские названия обрезаются, а не роняют импорт', async () => {
    const report = await run([
      raw({
        id: '1',
        name: 'Я'.repeat(5000),
        artist_name: 'А'.repeat(5000),
        album_name: 'Б'.repeat(5000),
      }),
    ]);
    expect(report).toMatchObject({ imported: 1, failed: 0 });
  });

  it('экзотические теги жанров (эмодзи, спецсимволы, очень длинные) дают валидные жанры', async () => {
    const report = await run([
      raw({
        id: '1',
        musicinfo: { tags: { genres: ['😀', "rock'n'roll", 'a'.repeat(300), '!!!', 'Hip Hop'] } },
      }),
    ]);
    expect(report).toMatchObject({ imported: 1, failed: 0 });
    const slugs = await sequelize.query<{ slug: string }>('SELECT slug FROM genres', {
      type: QueryTypes.SELECT,
    });
    for (const { slug } of slugs) expect(slug.length).toBeLessThanOrEqual(80);
  });

  // DEFECT-W3-11
  it('DEFECT-W3-11: нулевая/некорректная дата выпуска (0000-00-00, 2020-02-30) не приводит к потере трека', async () => {
    const report = await run([
      raw({ id: '1', releasedate: '0000-00-00' }),
      raw({ id: '2', releasedate: '2020-02-30' }),
      raw({ id: '3' }),
    ]);
    expect(report.failed).toBe(0);
    expect(await count('tracks')).toBe(3);
  });

  it('одиночный трек без альбома получает собственный альбом-сингл', async () => {
    await run([raw({ id: '9', album_id: '', album_name: '' })]);
    const [a] = await sequelize.query<{ type: string; title: string }>(
      'SELECT type, title FROM albums',
      {
        type: QueryTypes.SELECT,
      },
    );
    expect(a).toMatchObject({ type: 'single', title: 'Трек 9' });
  });
});

describe('ключ Jamendo не утекает', () => {
  const fail = (
    impl: () => Promise<Response>,
    over: Partial<ConstructorParameters<typeof JamendoClient>[0]> = {},
  ) =>
    new JamendoClient({
      clientId: KEY,
      fetch: impl as unknown as typeof fetch,
      minIntervalMs: 0,
      backoffBaseMs: 1,
      maxRetries: 1,
      sleep: async () => undefined,
      ...over,
    });

  async function errorOf(client: JamendoClient): Promise<JamendoError> {
    try {
      await client.getTracks({ tags: 'rock', limit: 5, offset: 0 });
    } catch (e) {
      return e as JamendoError;
    }
    throw new Error('ошибки нет');
  }

  const dump = (e: Error) =>
    `${e.message}\n${e.stack}\n${JSON.stringify(e)}\n${String((e as { cause?: unknown }).cause)}`;

  it.each([
    [
      'сеть оборвана с URL в сообщении',
      () =>
        Promise.reject(
          new TypeError(`fetch failed https://api.jamendo.com/v3.0/tracks/?client_id=${KEY}`),
        ),
    ],
    ['HTTP 401', () => Promise.resolve(new Response(`bad ${KEY}`, { status: 401 }))],
    ['HTTP 403', () => Promise.resolve(new Response('', { status: 403 }))],
    [
      'HTTP 429 (после повторов)',
      () => Promise.resolve(new Response('', { status: 429, headers: { 'retry-after': '0' } })),
    ],
    ['HTTP 502', () => Promise.resolve(new Response(`gateway ${KEY}`, { status: 502 }))],
    ['HTTP 404', () => Promise.resolve(new Response(`nf ${KEY}`, { status: 404 }))],
    ['не JSON', () => Promise.resolve(new Response(`<html>${KEY}</html>`, { status: 200 }))],
    ['JSON-массив', () => Promise.resolve(new Response('[]', { status: 200 }))],
    ['нет headers', () => Promise.resolve(new Response('{}', { status: 200 }))],
    [
      'headers.status=failed с ключом в сообщении',
      () =>
        Promise.resolve(
          new Response(
            JSON.stringify({
              headers: {
                status: 'failed',
                code: 5,
                error_message: `Invalid client_id ${KEY} here`,
              },
              results: [],
            }),
            { status: 200 },
          ),
        ),
    ],
    [
      'headers.status=failed: лимит с ключом',
      () =>
        Promise.resolve(
          new Response(
            JSON.stringify({
              headers: { status: 'failed', code: 9, error_message: `rate limit for ${KEY}` },
              results: [],
            }),
            { status: 200 },
          ),
        ),
    ],
  ])('%s: ключа нет ни в message, ни в stack, ни в JSON ошибки', async (_n, impl) => {
    const err = await errorOf(fail(impl));
    expect(err).toBeInstanceOf(JamendoError);
    expect(dump(err)).not.toContain(KEY);
  });

  it('успешный импорт не пишет ключ в log-колбэк, а запросы идут с client_id только в URL запроса', async () => {
    const urls: string[] = [];
    const logs: string[] = [];
    const client = fail(async (...args: unknown[]) => {
      urls.push(String(args[0]));
      return new Response(
        JSON.stringify({
          headers: { status: 'success', code: 0 },
          results: [raw({ id: '1' }), raw({ id: '2', name: 'с\u0000нулём' })],
        }),
        { status: 200 },
      );
    });
    const report = await importJamendo({
      client,
      sequelize,
      storage: null,
      genres: ['rock'],
      limit: 5,
      log: (m) => logs.push(m),
    });
    expect(report.imported).toBeGreaterThanOrEqual(1);
    expect(urls.every((u) => u.includes(`client_id=${KEY}`))).toBe(true);
    expect(logs.join('\n')).not.toContain(KEY);
    expect(JSON.stringify(report)).not.toContain(KEY);
  });
});
