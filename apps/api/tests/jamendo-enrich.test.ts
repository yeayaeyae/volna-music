import { createRequire } from 'node:module';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryTypes } from 'sequelize';
import {
  runCatalogBackfill,
  syncAlbumThumbs,
  syncArtistAvatars,
} from '../src/integrations/jamendo-enrich.js';
import { importJamendo } from '../src/integrations/jamendo-import.js';
import { thumbImageUrl } from '../src/integrations/jamendo-files.js';
import { JamendoClient, parseJamendoImageRecord } from '../src/integrations/jamendo.js';
import { Album, Artist, sequelize } from '../src/models/index.js';
import { truncateAll } from './setup/helpers.js';
import { useTempStorage, type TempStorage } from './setup/media-helpers.js';

const require = createRequire(import.meta.url);

/** Фото артистов и превью обложек Jamendo: импорт и догон при старте. Без сети. */

const IMG = Buffer.from('fake-jpeg-bytes');

const ok = (body: unknown) =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
const page = (results: unknown[]) =>
  ok({ headers: { status: 'success', code: 0, results_count: results.length }, results });

function rawTrack(id: number, albumId: number, artistId: number) {
  return {
    id: String(id),
    name: `Трек ${id}`,
    duration: 100,
    artist_id: String(artistId),
    artist_name: `Артист ${artistId}`,
    artist_idstr: `artist_${artistId}`,
    album_id: albumId ? String(albumId) : '',
    album_name: albumId ? `Альбом ${albumId}` : '',
    album_image: albumId
      ? `https://usercontent.jamendo.com/?type=album&id=${albumId}&width=500`
      : '',
    image: `https://usercontent.jamendo.com/?type=album&id=${albumId || id}&width=500`,
    license_ccurl: 'https://creativecommons.org/licenses/by/3.0/',
    position: 1,
    releasedate: '2020-01-01',
    audio: `https://prod-1.storage.jamendo.com/?trackid=${id}&format=mp32`,
    audiodownload: '',
    audiodownload_allowed: false,
    shareurl: `https://www.jamendo.com/track/${id}`,
    musicinfo: { tags: { genres: ['rock'] }, lang: '' },
  };
}

interface Web {
  fetch: typeof fetch;
  urls: URL[];
  /** id артистов с фото */
  artistImages: Set<string>;
  failImages: boolean;
}

function fakeWeb(tracks: unknown[]): Web {
  const web: Web = {
    urls: [],
    artistImages: new Set(),
    failImages: false,
    fetch: undefined as never,
  };
  web.fetch = vi.fn(async (input: string | URL | Request) => {
    const url = new URL(String(input));
    web.urls.push(url);
    if (url.hostname === 'api.jamendo.com') {
      const ids = (url.searchParams.get('id') ?? '').split(' ').filter(Boolean);
      if (url.pathname.startsWith('/v3.0/artists')) {
        return page(
          ids.map((id) => ({
            id,
            name: `Артист ${id}`,
            image: web.artistImages.has(id)
              ? `https://usercontent.jamendo.com/?type=artist&id=${id}&width=${url.searchParams.get('imagesize')}`
              : '',
          })),
        );
      }
      if (url.pathname.startsWith('/v3.0/albums')) {
        return page(
          ids.map((id) => ({
            id,
            image: `https://usercontent.jamendo.com/?type=album&id=${id}&width=${url.searchParams.get('imagesize')}`,
          })),
        );
      }
      if (ids.length > 0) {
        // /tracks по id (синглы)
        return page(
          ids.map((id) => ({
            id,
            image: `https://usercontent.jamendo.com/?type=track&id=${id}&width=${url.searchParams.get('imagesize')}`,
          })),
        );
      }
      return Number(url.searchParams.get('offset')) === 0 ? page(tracks) : page([]);
    }
    if (url.hostname === 'usercontent.jamendo.com') {
      if (web.failImages) return new Response('boom', { status: 500 });
      return new Response(Uint8Array.from(IMG), {
        status: 200,
        headers: { 'content-type': 'image/jpeg' },
      });
    }
    return new Response('not found', { status: 404 });
  }) as unknown as typeof fetch;
  return web;
}

const newClient = (web: Web) =>
  new JamendoClient({
    clientId: 'KEY',
    fetch: web.fetch,
    minIntervalMs: 0,
    sleep: async () => undefined,
  });

let temp: TempStorage;

beforeEach(async () => {
  await truncateAll(sequelize);
  temp = await useTempStorage();
});

afterEach(async () => {
  await temp.cleanup();
});

afterAll(async () => {
  await sequelize.close();
});

const imageHits = (web: Web, type: string) =>
  web.urls.filter(
    (u) => u.hostname === 'usercontent.jamendo.com' && u.searchParams.get('type') === type,
  );

describe('thumbImageUrl / parseJamendoImageRecord', () => {
  it('меняет width и не трогает чужие хосты', () => {
    expect(thumbImageUrl('https://usercontent.jamendo.com/?type=album&id=1&width=500')).toBe(
      'https://usercontent.jamendo.com/?type=album&id=1&width=200',
    );
    expect(thumbImageUrl('https://usercontent.jamendo.com/?type=album&id=1')).toBe(
      'https://usercontent.jamendo.com/?type=album&id=1&width=200',
    );
    expect(thumbImageUrl('https://evil.example/?width=500')).toBeNull();
    expect(thumbImageUrl('https://jamendo.com.evil.example/x')).toBeNull();
    expect(thumbImageUrl('не url')).toBeNull();
    expect(thumbImageUrl('ftp://usercontent.jamendo.com/x')).toBeNull();
  });

  it('parseJamendoImageRecord: image, запасной album_image, мусор', () => {
    expect(parseJamendoImageRecord({ id: 5, image: 'u' })).toEqual({ id: '5', image: 'u' });
    expect(parseJamendoImageRecord({ id: '5', image: '', album_image: 'a' })).toEqual({
      id: '5',
      image: 'a',
    });
    expect(parseJamendoImageRecord({ image: 'x' })).toBeNull();
    expect(parseJamendoImageRecord('строка')).toBeNull();
  });
});

describe('importJamendo: фото артиста и превью обложки', () => {
  it('копирует фото артиста (у кого есть) и превью 200 px, пишет avatar_url и cover_thumb_key', async () => {
    const web = fakeWeb([rawTrack(1, 10, 100), rawTrack(2, 10, 100), rawTrack(3, 0, 200)]);
    web.artistImages.add('100'); // у артиста 200 фото нет

    const report = await importJamendo({
      client: newClient(web),
      sequelize,
      storage: temp.storage,
      popular: true,
      limit: 10,
      pageSize: 10,
      fetch: web.fetch,
    });

    expect(report).toMatchObject({
      imported: 3,
      coversCopied: 2,
      thumbsCopied: 2,
      avatarsCopied: 1,
      failed: 0,
    });
    const withPhoto = await Artist.findOne({ where: { externalId: '100' } });
    const without = await Artist.findOne({ where: { externalId: '200' } });
    expect(withPhoto!.avatarUrl).toBe('/media/covers/jamendo/artists/100.jpg');
    expect(without!.avatarUrl).toBeNull();
    expect(await temp.storage.exists('covers', 'jamendo/artists/100.jpg')).toBe(true);

    const album = await Album.findOne({ where: { externalId: '10' } });
    expect(album!.coverKey).toBe('jamendo/10.jpg');
    expect(album!.coverThumbKey).toBe('jamendo/thumb/10.jpg');
    const single = await Album.findOne({ where: { externalId: 's3' } });
    expect(single!.coverThumbKey).toBe('jamendo/thumb/s3.jpg');
    // превью запрашивается с width=200, полная обложка - с 500; фото артиста - imagesize=300
    const widths = imageHits(web, 'album').map((u) => u.searchParams.get('width'));
    expect(widths.filter((w) => w === '200')).toHaveLength(2); // альбом и сингл
    expect(widths.filter((w) => w === '500')).toHaveLength(2);
    expect(imageHits(web, 'artist')[0]!.searchParams.get('width')).toBe('300');
  });

  it('повторный импорт идемпотентен: файлы и превью повторно не качаются', async () => {
    const web = fakeWeb([rawTrack(1, 10, 100)]);
    web.artistImages.add('100');
    const run = () =>
      importJamendo({
        client: newClient(web),
        sequelize,
        storage: temp.storage,
        popular: true,
        limit: 5,
        pageSize: 5,
        fetch: web.fetch,
      });
    await run();
    const imagesAfterFirst = web.urls.filter(
      (u) => u.hostname === 'usercontent.jamendo.com',
    ).length;

    const second = await run();

    expect(second).toMatchObject({
      imported: 0,
      updated: 1,
      coversCopied: 0,
      thumbsCopied: 0,
      avatarsCopied: 0,
    });
    expect(web.urls.filter((u) => u.hostname === 'usercontent.jamendo.com')).toHaveLength(
      imagesAfterFirst,
    );
    expect(await Artist.count()).toBe(1);
  });

  it('сбой превью не отменяет трек: превью нет, остальное сохранено', async () => {
    const web = fakeWeb([rawTrack(1, 10, 100)]);
    const baseFetch = web.fetch;
    // полная обложка отдаётся, превью (width=200) падает
    web.fetch = vi.fn(async (input: string | URL | Request, init?: RequestInit) =>
      new URL(String(input)).searchParams.get('width') === '200'
        ? new Response('boom', { status: 500 })
        : baseFetch(input, init),
    ) as unknown as typeof fetch;

    const report = await importJamendo({
      client: newClient(web),
      sequelize,
      storage: temp.storage,
      popular: true,
      limit: 5,
      pageSize: 5,
      fetch: web.fetch,
    });

    expect(report).toMatchObject({ imported: 1, coversCopied: 1, thumbsCopied: 0, failed: 0 });
    expect((await Album.findOne({ where: { externalId: '10' } }))!.coverThumbKey).toBeNull();
  });
});

describe('догон для уже импортированных (старт сервера)', () => {
  async function legacyCatalog(web: Web) {
    // импорт «как раньше»: без хранилища ничего не копируется, затем кладём обложки вручную
    await importJamendo({
      client: newClient(web),
      sequelize,
      storage: null,
      popular: true,
      limit: 10,
      pageSize: 10,
      fetch: web.fetch,
    });
    await Album.update({ coverKey: 'jamendo/10.jpg' }, { where: { externalId: '10' } });
    await Album.update({ coverKey: 'jamendo/s3.jpg' }, { where: { externalId: 's3' } });
    await temp.storage.init(['covers']);
    web.urls.length = 0;
  }

  it('фото артистов: только у кого нет avatar_url; повтор ничего не запрашивает у уже готовых', async () => {
    const web = fakeWeb([rawTrack(1, 10, 100), rawTrack(3, 0, 200)]);
    web.artistImages.add('100');
    await legacyCatalog(web);

    const first = await syncArtistAvatars({
      client: newClient(web),
      sequelize,
      storage: temp.storage,
      fetch: web.fetch,
    });
    expect(first).toMatchObject({ checked: 2, copied: 1, failed: 0 });
    expect((await Artist.findOne({ where: { externalId: '100' } }))!.avatarUrl).toBe(
      '/media/covers/jamendo/artists/100.jpg',
    );

    // 100 готов и не запрашивается; у 200 фото нет, его проверка повторяется (дёшево, пачкой)
    web.urls.length = 0;
    const second = await syncArtistAvatars({
      client: newClient(web),
      sequelize,
      storage: temp.storage,
      fetch: web.fetch,
    });
    expect(second.copied).toBe(0);
    const requested = web.urls
      .filter((u) => u.pathname.startsWith('/v3.0/artists'))
      .map((u) => u.searchParams.get('id'));
    expect(requested).toEqual(['200']);
  });

  it('превью: альбомы через /albums, синглы s<id> через /tracks; идемпотентно', async () => {
    const web = fakeWeb([rawTrack(1, 10, 100), rawTrack(3, 0, 200)]);
    await legacyCatalog(web);

    const first = await syncAlbumThumbs({
      client: newClient(web),
      sequelize,
      storage: temp.storage,
      fetch: web.fetch,
    });

    expect(first).toMatchObject({ checked: 2, copied: 2, failed: 0 });
    expect((await Album.findOne({ where: { externalId: '10' } }))!.coverThumbKey).toBe(
      'jamendo/thumb/10.jpg',
    );
    expect((await Album.findOne({ where: { externalId: 's3' } }))!.coverThumbKey).toBe(
      'jamendo/thumb/s3.jpg',
    );
    const api = web.urls
      .filter((u) => u.hostname === 'api.jamendo.com')
      .map(
        (u) => u.pathname + ':' + u.searchParams.get('id') + ':' + u.searchParams.get('imagesize'),
      );
    expect(api).toEqual(['/v3.0/albums/:10:200', '/v3.0/tracks/:3:200']);

    web.urls.length = 0;
    const second = await syncAlbumThumbs({
      client: newClient(web),
      sequelize,
      storage: temp.storage,
      fetch: web.fetch,
    });
    expect(second).toEqual({ checked: 0, copied: 0, failed: 0 });
    expect(web.urls).toHaveLength(0);
  });

  it('сбой одного изображения не прерывает остальные и не ломает данные', async () => {
    const web = fakeWeb([rawTrack(1, 10, 100), rawTrack(3, 0, 200)]);
    await legacyCatalog(web);
    web.failImages = true;
    const failed = await syncAlbumThumbs({
      client: newClient(web),
      sequelize,
      storage: temp.storage,
      fetch: web.fetch,
    });
    expect(failed).toMatchObject({ copied: 0, failed: 2 });
    expect(await Album.count({ where: { coverThumbKey: null } })).toBe(2);

    web.failImages = false;
    const retried = await syncAlbumThumbs({
      client: newClient(web),
      sequelize,
      storage: temp.storage,
      fetch: web.fetch,
    });
    expect(retried.copied).toBe(2);
  });

  it('runCatalogBackfill: делает оба прохода и не бросает ошибок', async () => {
    const web = fakeWeb([rawTrack(1, 10, 100)]);
    web.artistImages.add('100');
    await legacyCatalog(web);
    const logs: string[] = [];

    await runCatalogBackfill({
      client: newClient(web),
      sequelize,
      storage: temp.storage,
      fetch: web.fetch,
      log: (m) => logs.push(m),
    });

    expect((await Artist.findOne({ where: { externalId: '100' } }))!.avatarUrl).not.toBeNull();
    expect((await Album.findOne({ where: { externalId: '10' } }))!.coverThumbKey).not.toBeNull();
    expect(logs.join('\n')).toContain('догон готов');

    // недоступный Jamendo не роняет догон
    const broken = new JamendoClient({
      clientId: 'KEY',
      fetch: (async () => {
        throw new Error('offline');
      }) as unknown as typeof fetch,
      minIntervalMs: 0,
      maxRetries: 0,
      sleep: async () => undefined,
    });
    await Album.update({ coverThumbKey: null }, { where: {} });
    await expect(
      runCatalogBackfill({ client: broken, sequelize, storage: temp.storage }),
    ).resolves.toBeUndefined();
  });

  it('миграция данных: английские названия жанров заменяются русскими, занятые имена не трогаются', async () => {
    await sequelize.query(
      `INSERT INTO genres (name, slug, created_at, updated_at)
       VALUES ('Country', 'country', now(), now()), ('Blues', 'blues', now(), now()),
              ('Vaporwave', 'vaporwave', now(), now()), ('Кантри', 'country-2', now(), now())`,
    );
    const migration = require('../migrations/20261030000001-cover-thumbs-genre-names.cjs') as {
      up: (qi: ReturnType<typeof sequelize.getQueryInterface>) => Promise<void>;
    };

    await migration.up(sequelize.getQueryInterface());
    await migration.up(sequelize.getQueryInterface()); // повторный запуск безопасен

    const rows = await sequelize.query<{ slug: string; name: string }>(
      'SELECT slug, name FROM genres ORDER BY slug',
      {
        type: QueryTypes.SELECT,
      },
    );
    const names = Object.fromEntries(rows.map((r) => [r.slug, r.name]));
    expect(names.blues).toBe('Блюз');
    expect(names.vaporwave).toBe('Vaporwave'); // неизвестный slug не меняется
    // «Кантри» уже занято другой записью: country остаётся как есть (уникальность name)
    expect(names.country).toBe('Country');
  });
});
