import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryTypes } from 'sequelize';
import { importJamendo, genreSlugFromTag, slugify } from '../src/integrations/jamendo-import.js';
import { JamendoClient, JamendoError } from '../src/integrations/jamendo.js';
import { Album, Artist, Track, sequelize } from '../src/models/index.js';
import { fixture } from './setup/fixtures.js';
import { truncateAll } from './setup/helpers.js';
import { fakeAudio, useTempStorage, type TempStorage } from './setup/media-helpers.js';

const AUDIO_BYTES = fakeAudio(2048);
const COVER_BYTES = Buffer.from('fake-jpeg-bytes');

interface FakeWeb {
  fetch: typeof fetch;
  calls: string[];
  /** id треков, чьё скачивание должно падать */
  failAudio: Set<string>;
  pages: Record<number, string>;
}

/** Фейковый Jamendo: страницы /tracks по offset, обложки и скачивание mp3. Без сети. */
function fakeWeb(pages: Record<number, string>): FakeWeb {
  const web: FakeWeb = { calls: [], failAudio: new Set(), pages, fetch: undefined as never };
  web.fetch = vi.fn(async (input: string | URL | Request) => {
    const url = new URL(String(input));
    web.calls.push(
      url.origin +
        url.pathname +
        (url.pathname.startsWith('/v3.0') ? `?offset=${url.searchParams.get('offset')}` : ''),
    );
    if (url.hostname === 'api.jamendo.com') {
      const offset = Number(url.searchParams.get('offset'));
      const body =
        web.pages[offset] ??
        '{"headers":{"status":"success","code":0,"error_message":"","warnings":"","results_count":0},"results":[]}';
      return new Response(body, { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (url.hostname === 'usercontent.jamendo.com') {
      return new Response(Uint8Array.from(COVER_BYTES), {
        status: 200,
        headers: { 'content-type': 'image/jpeg' },
      });
    }
    const downloadId = /\/download\/track\/(\d+)\//.exec(url.pathname)?.[1];
    if (downloadId) {
      if (web.failAudio.has(downloadId)) return new Response('boom', { status: 500 });
      return new Response(Uint8Array.from(AUDIO_BYTES), {
        status: 200,
        headers: { 'content-type': 'audio/mpeg' },
      });
    }
    return new Response('not found', { status: 404 });
  }) as unknown as typeof fetch;
  return web;
}

function newClient(web: FakeWeb) {
  return new JamendoClient({
    clientId: 'TEST-KEY',
    fetch: web.fetch,
    minIntervalMs: 0,
    backoffBaseMs: 1,
    sleep: async () => undefined,
  });
}

const page1 = () => fixture('tracks-rock-page1.json');
const page2 = () => fixture('tracks-rock-page2.json');

let temp: TempStorage;

beforeEach(async () => {
  await truncateAll(sequelize);
  temp = await useTempStorage();
  await sequelize.query(
    `INSERT INTO genres (name, slug, created_at, updated_at) VALUES ('Рок','rock',now(),now()), ('Хип-хоп','hip-hop',now(),now())`,
  );
});

afterEach(async () => {
  await temp.cleanup();
});

afterAll(async () => {
  await sequelize.close();
});

async function runImport(
  web: FakeWeb,
  overrides: Partial<Parameters<typeof importJamendo>[0]> = {},
) {
  return importJamendo({
    client: newClient(web),
    sequelize,
    storage: temp.storage,
    genres: ['rock'],
    limit: 10,
    pageSize: 8,
    fetch: web.fetch,
    ...overrides,
  });
}

const count = async (table: string) =>
  Number(
    (
      (await sequelize.query(`SELECT count(*) AS n FROM ${table}`, {
        type: QueryTypes.SELECT,
      })) as Array<{ n: string }>
    )[0]!.n,
  );

describe('importJamendo: основной сценарий', () => {
  it('импортирует только CC-треки с аудио и сохраняет лицензию и атрибуцию', async () => {
    const web = fakeWeb({ 0: page1(), 8: page2() });
    const report = await runImport(web);

    expect(report).toMatchObject({
      imported: 6,
      updated: 0,
      skipped: 4,
      skippedReasons: { license: 2, noAudio: 1, invalid: 1 },
      failed: 0,
      audioCopied: 0,
    });
    // 2 страницы треков + 1 пачка фото артистов
    expect(report.requests).toBe(3);

    const tracks = await Track.findAll({
      where: { source: 'jamendo' },
      order: [['externalId', 'ASC']],
    });
    expect(tracks.map((t) => t.externalId)).toEqual([
      '1848357',
      '1880336',
      '1930001',
      '1930002',
      '1960010',
      '2000001',
    ]);
    // пропущенные (без лицензии, чужая лицензия, без аудио, битая запись) не импортированы
    expect(
      await Track.count({ where: { externalId: ['1700001', '1700002', '1700003', '2000002'] } }),
    ).toBe(0);

    const first = tracks[0]!;
    expect(first).toMatchObject({
      title: 'mañana será tarde',
      source: 'jamendo',
      status: 'published',
      durationSec: 272,
      trackNumber: 1,
      license: 'CC BY-NC-ND 3.0',
      audioKey: null,
      playCount: 0,
    });
    expect(first.audioUrl).toBe(
      'https://prod-1.storage.jamendo.com/?trackid=1848357&format=mp32&from=app-test',
    );
    expect(first.attribution).toBe(
      'fankel — mañana será tarde, Jamendo, CC BY-NC-ND 3.0 (https://creativecommons.org/licenses/by-nc-nd/3.0/). Источник: https://www.jamendo.com/track/1848357',
    );
    expect(first.publishedAt).toBeInstanceOf(Date);

    expect(tracks.map((t) => t.license)).toEqual([
      'CC BY-NC-ND 3.0',
      'CC BY-NC-ND 3.0',
      'CC BY-SA 4.0',
      'CC BY 3.0',
      'CC0 1.0',
      'CC BY-NC-SA 3.0',
    ]);
    for (const track of tracks) expect(track.attribution).toContain('Jamendo');
  });

  it('создаёт артистов, альбомы (в т. ч. сингл) и связи', async () => {
    await runImport(fakeWeb({ 0: page1(), 8: page2() }));

    const artists = await Artist.findAll({
      where: { source: 'jamendo' },
      order: [['externalId', 'ASC']],
    });
    expect(artists.map((a) => [a.externalId, a.name, a.slug])).toEqual([
      ['421168', 'fankel', 'fankel'],
      ['540929', 'Lofi Lopez', 'lofi-lopez'],
      ['612345', 'Aurora Fields', 'aurora-fields'],
      ['800001', 'Sunrise Engine', 'sunrise-engine'],
    ]);

    const albums = await Album.findAll({
      where: { source: 'jamendo' },
      order: [['externalId', 'ASC']],
    });
    expect(albums.map((a) => [a.externalId, a.type, a.title])).toEqual([
      ['368084', 'album', 'mañana será tarde'],
      ['452525', 'album', 'Queensland [ High Energy Funk Instrumental ]'],
      ['490001', 'album', 'Polar Nights'],
      ['700001', 'album', 'Morning Voltage'],
      ['s1960010', 'single', 'Single Day'],
    ]);
    expect(albums[0]!.releaseDate).toBe('2021-04-11');

    // оба трека Aurora Fields лежат в одном альбоме
    const polar = await Track.findAll({ where: { externalId: ['1930001', '1930002'] } });
    expect(new Set(polar.map((t) => t.albumId)).size).toBe(1);
    expect(await count('track_artists')).toBe(6);
  });

  it('жанры: запрошенный тег, алиасы Jamendo, не более трёх, сырые теги не создают жанров', async () => {
    await runImport(fakeWeb({ 0: page1(), 8: page2() }));
    const rows = (await sequelize.query(
      `SELECT t.external_id AS ext, array_agg(g.slug ORDER BY g.slug) AS genres
         FROM tracks t JOIN track_genres tg ON tg.track_id = t.id JOIN genres g ON g.id = tg.genre_id
        GROUP BY t.external_id ORDER BY t.external_id`,
      { type: QueryTypes.SELECT },
    )) as Array<{ ext: string; genres: string[] }>;
    const byTrack = Object.fromEntries(rows.map((r) => [r.ext, r.genres]));

    expect(byTrack['1848357']).toEqual(['rock']);
    expect(byTrack['1880336']).toEqual(['hip-hop', 'rnb', 'rock']); // hiphop -> hip-hop, funk -> rnb
    expect(byTrack['1930001']).toEqual(['indie', 'pop', 'rock']); // indierock -> indie; максимум 3
    expect(byTrack['2000001']).toEqual(['electronic', 'rock']);
    const funk = await sequelize.query(`SELECT name FROM genres WHERE slug = 'funk'`, {
      type: QueryTypes.SELECT,
    });
    expect(funk).toEqual([]); // сырые теги новых жанров не создают
  });

  it('обложки копируются в хранилище covers (синглу достаётся обложка трека)', async () => {
    const report = await runImport(fakeWeb({ 0: page1(), 8: page2() }));
    expect(report.coversCopied).toBe(5);

    const albums = await Album.findAll({
      where: { source: 'jamendo' },
      order: [['externalId', 'ASC']],
    });
    expect(albums.map((a) => a.coverKey)).toEqual([
      'jamendo/368084.jpg',
      'jamendo/452525.jpg',
      'jamendo/490001.jpg',
      'jamendo/700001.jpg',
      'jamendo/s1960010.jpg',
    ]);
    const stored = await temp.storage.get('covers', 'jamendo/368084.jpg');
    expect(stored.contentType).toBe('image/jpeg');
    expect(stored.size).toBe(COVER_BYTES.length);
  });

  it('без хранилища файлы не копируются, обложки остаются пустыми', async () => {
    const report = await runImport(fakeWeb({ 0: page1() }), { storage: null });
    expect(report.imported).toBe(5);
    expect(report.coversCopied).toBe(0);
    expect(await Album.count({ where: { source: 'jamendo' } })).toBe(4);
    expect(await Album.count({ where: { coverKey: null } })).toBe(4);
  });
});

describe('importJamendo: идемпотентность', () => {
  it('повторный запуск не создаёт дубликатов и обновляет существующие записи', async () => {
    const web = fakeWeb({ 0: page1(), 8: page2() });
    await runImport(web);
    const before = {
      tracks: await count('tracks'),
      artists: await count('artists'),
      albums: await count('albums'),
      links: await count('track_genres'),
    };

    // автор переименовал трек, плюс есть накопленная статистика
    await Track.update({ playCount: 42 }, { where: { externalId: '1848357' } });
    const renamed = JSON.parse(page1());
    renamed.results[0].name = 'Mañana será tarde (remaster)';
    web.pages[0] = JSON.stringify(renamed);

    const second = await runImport(web);
    expect(second).toMatchObject({
      imported: 0,
      updated: 6,
      skipped: 4,
      failed: 0,
      coversCopied: 0,
    });
    expect({
      tracks: await count('tracks'),
      artists: await count('artists'),
      albums: await count('albums'),
      links: await count('track_genres'),
    }).toEqual(before);

    const track = await Track.findOne({ where: { externalId: '1848357' } });
    expect(track).toMatchObject({
      title: 'Mañana será tarde (remaster)',
      playCount: 42,
      status: 'published',
    });
  });

  it('статус, снятый модератором, повторным импортом не меняется', async () => {
    const web = fakeWeb({ 0: page1() });
    await runImport(web);
    await Track.update(
      { status: 'rejected', rejectReason: 'нарушение' },
      { where: { externalId: '1848357' } },
    );
    await runImport(web);
    expect(await Track.findOne({ where: { externalId: '1848357' } })).toMatchObject({
      status: 'rejected',
      rejectReason: 'нарушение',
    });
  });

  it('коллизия slug артиста: добавляется id Jamendo', async () => {
    await Artist.create({
      userId: null,
      name: 'Other',
      slug: 'fankel',
      bio: null,
      avatarUrl: null,
      externalId: null,
    });
    await runImport(fakeWeb({ 0: page1() }));
    const artist = await Artist.findOne({ where: { source: 'jamendo', externalId: '421168' } });
    expect(artist?.slug).toBe('fankel-421168');
  });
});

describe('importJamendo: лимит и страницы', () => {
  it('limit ограничивает число принятых треков, лишние страницы не запрашиваются', async () => {
    const web = fakeWeb({ 0: page1(), 8: page2() });
    const report = await runImport(web, { limit: 2 });
    expect(report.imported).toBe(2);
    expect(report.requests).toBe(2); // страница треков + фото артистов
    expect(web.calls.filter((c) => c.includes('/v3.0/tracks'))).toHaveLength(1);
    expect(await Track.count()).toBe(2);
  });

  it('несколько жанров обходятся по очереди', async () => {
    const web = fakeWeb({ 0: page1() });
    const report = await runImport(web, { genres: ['rock', 'hip-hop'], limit: 3, pageSize: 8 });
    // по странице на жанр + одна пачка фото артистов
    expect(report.requests).toBe(3);
    // второй жанр получает те же треки: дубликатов нет, они считаются обновлёнными
    expect(report.imported).toBe(3);
    expect(report.updated).toBe(3);
    expect(await Track.count()).toBe(3);
  });

  it('пустая выдача Jamendo', async () => {
    const report = await runImport(fakeWeb({}));
    expect(report).toMatchObject({ imported: 0, updated: 0, skipped: 0, failed: 0 });
  });
});

describe('importJamendo: --copy-audio', () => {
  it('скачивает разрешённые треки, запрещённые остаются на внешней ссылке', async () => {
    const web = fakeWeb({ 0: page1() });
    const report = await runImport(web, { copyAudio: true });
    expect(report.audioCopied).toBe(4); // 1848357, 1930001, 1930002, 1960010; 1880336 скачивать запрещено

    const copied = await Track.findOne({ where: { externalId: '1848357' } });
    expect(copied?.audioKey).toBe('jamendo/1848357.mp3');
    const file = await temp.storage.get('audio', 'jamendo/1848357.mp3');
    expect(file).toMatchObject({ size: AUDIO_BYTES.length, contentType: 'audio/mpeg' });

    const forbidden = await Track.findOne({ where: { externalId: '1880336' } });
    expect(forbidden?.audioKey).toBeNull();
    expect(forbidden?.audioUrl).toContain('trackid=1880336');
    expect(await temp.storage.exists('audio', 'jamendo/1880336.mp3')).toBe(false);
  });

  it('ошибка скачивания не теряет трек: остаётся внешняя ссылка, битый файл не остаётся', async () => {
    const web = fakeWeb({ 0: page1() });
    web.failAudio.add('1848357');
    const report = await runImport(web, { copyAudio: true });
    expect(report.failed).toBe(0);
    expect(report.imported).toBe(5);
    expect(report.audioCopied).toBe(3);
    const track = await Track.findOne({ where: { externalId: '1848357' } });
    expect(track).toMatchObject({ audioKey: null, status: 'published' });
    expect(await temp.storage.exists('audio', 'jamendo/1848357.mp3')).toBe(false);
  });

  it('повторный запуск не скачивает файлы заново', async () => {
    const web = fakeWeb({ 0: page1() });
    await runImport(web, { copyAudio: true });
    const downloadsBefore = web.calls.filter((c) => c.includes('/download/')).length;
    const second = await runImport(web, { copyAudio: true });
    expect(second.audioCopied).toBe(0);
    expect(web.calls.filter((c) => c.includes('/download/')).length).toBe(downloadsBefore);
    // ранее скопированный audio_key сохраняется
    expect((await Track.findOne({ where: { externalId: '1848357' } }))?.audioKey).toBe(
      'jamendo/1848357.mp3',
    );
  });

  it('импорт без --copy-audio не стирает уже скопированный audio_key', async () => {
    const web = fakeWeb({ 0: page1() });
    await runImport(web, { copyAudio: true });
    await runImport(web, { copyAudio: false });
    expect((await Track.findOne({ where: { externalId: '1848357' } }))?.audioKey).toBe(
      'jamendo/1848357.mp3',
    );
  });
});

describe('importJamendo: dry-run и сбои', () => {
  it('dry-run ничего не пишет, но считает отчёт', async () => {
    const web = fakeWeb({ 0: page1(), 8: page2() });
    const dry = await runImport(web, { dryRun: true });
    expect(dry).toMatchObject({ imported: 6, updated: 0, skipped: 4 });
    expect(await Track.count()).toBe(0);
    expect(await Artist.count()).toBe(0);
    expect(web.calls.filter((c) => !c.includes('/v3.0/'))).toEqual([]);

    await runImport(web);
    const dryAgain = await runImport(web, { dryRun: true });
    expect(dryAgain).toMatchObject({ imported: 0, updated: 6 });
  });

  it('сбой одного трека не ломает остальные', async () => {
    const broken = JSON.parse(page1());
    broken.results[0].position = 99_999; // tracks.track_number SMALLINT: значение вне диапазона
    const web = fakeWeb({ 0: JSON.stringify(broken) });
    const log = vi.fn();
    const report = await runImport(web, { log });
    expect(report.failed).toBe(1);
    expect(report.imported).toBe(4);
    expect(await Track.count({ where: { externalId: '1848357' } })).toBe(0);
    // транзакция откатилась целиком: артист этого трека тоже не появился
    expect(await Artist.count({ where: { externalId: '421168' } })).toBe(1); // fankel появился через сингл 1960010
    expect(log.mock.calls.flat().join('\n')).toContain('1848357');
  });

  it('недоступность Jamendo прерывает импорт, ранее сохранённое не затрагивается', async () => {
    const web = fakeWeb({ 0: page1() });
    await runImport(web);
    const failingFetch = vi.fn(
      async () => new Response('', { status: 503 }),
    ) as unknown as typeof fetch;
    const client = new JamendoClient({
      clientId: 'TEST-KEY',
      fetch: failingFetch,
      minIntervalMs: 0,
      maxRetries: 1,
      backoffBaseMs: 1,
      sleep: async () => undefined,
    });
    await expect(
      importJamendo({ client, sequelize, storage: temp.storage, genres: ['rock'], limit: 10 }),
    ).rejects.toBeInstanceOf(JamendoError);
    expect(await Track.count()).toBe(5);
  });
});

describe('importJamendo: тексты песен (include=lyrics)', () => {
  const withLyrics = (lyrics: unknown) => {
    const body = JSON.parse(page1()) as {
      results: { id: string; lyrics?: unknown; musicinfo: { lang: string } }[];
    };
    const first = body.results.find((r) => r.id === '1848357')!;
    first.lyrics = lyrics;
    first.musicinfo.lang = 'EN';
    return JSON.stringify(body);
  };
  const lyricsRows = () =>
    sequelize.query<{ external_id: string; format: string; source: string; language: string }>(
      `SELECT t.external_id, l.format, l.source, l.language
         FROM track_lyrics l JOIN tracks t ON t.id = l.track_id ORDER BY t.external_id`,
      { type: QueryTypes.SELECT },
    );

  it('сохраняет текст как plain с source jamendo, пустой и не-строковый текст пропускает', async () => {
    await runImport(fakeWeb({ 0: withLyrics('First line\nSecond line') }));
    expect(await lyricsRows()).toEqual([
      { external_id: '1848357', format: 'plain', source: 'jamendo', language: 'en' },
    ]);

    await truncateAll(sequelize);
    await sequelize.query(
      `INSERT INTO genres (name, slug, created_at, updated_at) VALUES ('Рок','rock',now(),now())`,
    );
    await runImport(fakeWeb({ 0: withLyrics({ weird: true }) }));
    expect(await lyricsRows()).toEqual([]);
  });

  it('повторный импорт обновляет текст jamendo, но не затирает ручной', async () => {
    await runImport(fakeWeb({ 0: withLyrics('v1') }));
    await runImport(fakeWeb({ 0: withLyrics('v2') }));
    const [row] = await sequelize.query<{ raw: string }>(`SELECT raw FROM track_lyrics`, {
      type: QueryTypes.SELECT,
    });
    expect(row?.raw).toBe('v2');

    await sequelize.query(`UPDATE track_lyrics SET source = 'manual', raw = '[00:01.00]mine'`);
    await runImport(fakeWeb({ 0: withLyrics('v3') }));
    const [kept] = await sequelize.query<{ raw: string; source: string }>(
      `SELECT raw, source FROM track_lyrics`,
      { type: QueryTypes.SELECT },
    );
    expect(kept).toEqual({ raw: '[00:01.00]mine', source: 'manual' });
  });
});

describe('вспомогательные функции', () => {
  it('slugify и genreSlugFromTag', () => {
    expect(slugify('Lofi_Lopez')).toBe('lofi-lopez');
    expect(slugify('  Сергей & Co. ')).toBe('сергей-co');
    expect(genreSlugFromTag('HipHop')).toBe('hip-hop');
    expect(genreSlugFromTag('indierock')).toBe('indie');
    expect(genreSlugFromTag('Drum and Bass')).toBe('drum-and-bass');
    expect(genreSlugFromTag('!!!')).toBe('other');
  });
});
