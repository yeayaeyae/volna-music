import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { GENRE_MIN_TRACKS } from '@volna/shared';
import { createApp } from '../src/app.js';
import { env } from '../src/config/env.js';
import {
  DEFAULT_DESCRIPTION,
  createSeoRenderer,
  escapeHtml,
  renderSeo,
  truncate,
} from '../src/seo.js';
import { Playlist, sequelize } from '../src/models/index.js';
import { makeApp } from './setup/auth-helpers.js';
import { makeAlbum, makeArtist, makeGenre, makeTrack } from './setup/catalog-factories.js';
import { truncateAll } from './setup/helpers.js';
import { makeSession } from './setup/library-helpers.js';

/** Серверная часть аудита UX: конфиг, жанры, фото артистов, превью обложек, SEO. */

const app = makeApp();
const get = (url: string) => request(app).get(url);

beforeEach(async () => {
  await truncateAll(sequelize);
});

afterEach(() => {
  env.YANDEX_CLIENT_ID = '';
  env.YANDEX_CLIENT_SECRET = '';
  env.SPOTIFY_CLIENT_ID = '';
  env.SPOTIFY_CLIENT_SECRET = '';
});

afterAll(async () => {
  await sequelize.close();
});

describe('GET /api/config', () => {
  it('по умолчанию всё выключено; публичный; кэш 5 минут', async () => {
    const res = await get('/api/config');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ data: { yandexEnabled: false, spotifyImportEnabled: false } });
    expect(res.headers['cache-control']).toBe('public, max-age=300');
  });

  it('флаги включаются ключами и не раскрывают секреты', async () => {
    env.YANDEX_CLIENT_ID = 'yid';
    env.YANDEX_CLIENT_SECRET = 'ysecret';
    env.SPOTIFY_CLIENT_ID = 'sid';
    env.SPOTIFY_CLIENT_SECRET = 'ssecret';
    const res = await get('/api/config');
    expect(res.body.data).toEqual({ yandexEnabled: true, spotifyImportEnabled: true });
    expect(res.text).not.toMatch(/secret|yid|sid/);
  });

  it('только id без секрета - вход выключен', async () => {
    env.YANDEX_CLIENT_ID = 'yid';
    expect((await get('/api/config')).body.data.yandexEnabled).toBe(false);
  });
});

describe('жанры: русские названия и порог', () => {
  it('названия берутся из справочника, даже если в БД английские', async () => {
    const country = await makeGenre('Country', 'country');
    const rock = await makeGenre('rock', 'rock');
    const custom = await makeGenre('Vaporwave', 'vaporwave');
    const artist = await makeArtist();
    for (let i = 0; i < GENRE_MIN_TRACKS; i++) {
      await makeTrack({ artist, genres: [country, rock, custom] });
    }

    const res = await get('/api/genres');
    const names = Object.fromEntries(
      res.body.data.map((g: { slug: string; name: string }) => [g.slug, g.name]),
    );
    expect(names).toEqual({ country: 'Кантри', rock: 'Рок', vaporwave: 'Vaporwave' });
    // по алфавиту русских названий
    expect(res.body.data.map((g: { name: string }) => g.name)).toEqual(
      ['Кантри', 'Рок', 'Vaporwave'].sort((a, b) =>
        a.toLowerCase().localeCompare(b.toLowerCase(), 'ru'),
      ),
    );

    const track = (await get('/api/tracks')).body.data[0];
    expect(track.genres.map((g: { name: string }) => g.name)).toEqual(
      ['Кантри', 'Рок', 'Vaporwave'].sort((a, b) =>
        a.toLowerCase().localeCompare(b.toLowerCase(), 'ru'),
      ),
    );
  });

  it('жанры с числом треков меньше порога скрыты в списке и на главной, ?all=1 показывает все', async () => {
    const big = await makeGenre('Рок', 'rock');
    const small = await makeGenre('Блюз', 'blues');
    const artist = await makeArtist();
    for (let i = 0; i < GENRE_MIN_TRACKS; i++) await makeTrack({ artist, genres: [big] });
    await makeTrack({ artist, genres: [small] });
    await makeTrack({ artist, genres: [small] });

    const byDefault = await get('/api/genres');
    expect(byDefault.body.data.map((g: { slug: string }) => g.slug)).toEqual(['rock']);
    expect(byDefault.body.meta).toEqual({ total: 1 });

    const all = await get('/api/genres?all=1');
    expect(all.body.data.map((g: { slug: string }) => g.slug).sort()).toEqual(['blues', 'rock']);
    expect((await get('/api/genres?all=true')).body.meta.total).toBe(2);

    const home = (await get('/api/home')).body.data;
    expect(home.genres.map((g: { slug: string }) => g.slug)).toEqual(['rock']);

    // страница скрытого жанра по slug открывается
    expect((await get('/api/genres/blues/tracks')).body.meta.total).toBe(2);
  });

  it('?all с неверным значением - 400', async () => {
    const res = await get('/api/genres?all=maybe');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });
});

describe('фото артиста и превью обложки в DTO', () => {
  it('avatarUrl: своё фото, иначе обложка последнего видимого альбома, иначе null', async () => {
    const withPhoto = await makeArtist({
      name: 'С фото',
      slug: 'photo',
      avatarUrl: '/media/covers/jamendo/artists/1.jpg',
    });
    const noPhoto = await makeArtist({ name: 'Без фото', slug: 'nophoto' });
    const bare = await makeArtist({ name: 'Совсем без', slug: 'bare' });
    const oldAlbum = await makeAlbum(noPhoto, {
      title: 'Старый',
      coverKey: 'jamendo/old.jpg',
      releaseDate: '2019-01-01',
    });
    const newAlbum = await makeAlbum(noPhoto, {
      title: 'Новый',
      coverKey: 'jamendo/new.jpg',
      releaseDate: '2024-01-01',
    });
    const noCover = await makeAlbum(noPhoto, {
      title: 'Без обложки',
      coverKey: null,
      releaseDate: '2025-01-01',
    });
    const hiddenAlbum = await makeAlbum(noPhoto, {
      title: 'Скрытый',
      coverKey: 'jamendo/hidden.jpg',
      releaseDate: '2026-01-01',
    });
    await makeTrack({ artist: withPhoto });
    await makeTrack({ artist: noPhoto, album: oldAlbum });
    await makeTrack({ artist: noPhoto, album: newAlbum });
    await makeTrack({ artist: noPhoto, album: noCover });
    await makeTrack({ artist: noPhoto, album: hiddenAlbum, status: 'processing' });
    await makeTrack({ artist: bare });

    const list = (await get('/api/artists?sort=name')).body.data as Array<{
      slug: string;
      avatarUrl: string | null;
    }>;
    const bySlug = Object.fromEntries(list.map((a) => [a.slug, a.avatarUrl]));
    expect(bySlug).toEqual({
      photo: '/media/covers/jamendo/artists/1.jpg',
      nophoto: '/media/covers/jamendo/new.jpg',
      bare: null,
    });
    const page = (await get('/api/artists/nophoto')).body.data;
    expect(page.avatarUrl).toBe('/media/covers/jamendo/new.jpg');
  });

  it('coverThumbUrl: превью, иначе полная обложка, иначе null (трек, альбом, список альбомов)', async () => {
    const artist = await makeArtist();
    const withThumb = await makeAlbum(artist, { title: 'С превью', coverKey: 'jamendo/1.jpg' });
    await sequelize.query(
      `UPDATE albums SET cover_thumb_key = 'jamendo/thumb/1.jpg' WHERE id = :id`,
      {
        replacements: { id: withThumb.id },
      },
    );
    const noThumb = await makeAlbum(artist, { title: 'Без превью', coverKey: 'jamendo/2.jpg' });
    const noCover = await makeAlbum(artist, { title: 'Без всего', coverKey: null });
    const t1 = await makeTrack({ artist, album: withThumb });
    const t2 = await makeTrack({ artist, album: noThumb });
    const t3 = await makeTrack({ artist, album: noCover });

    const track1 = (await get(`/api/tracks/${t1.id}`)).body.data;
    expect(track1.coverUrl).toBe('/media/covers/jamendo/1.jpg');
    expect(track1.coverThumbUrl).toBe('/media/covers/jamendo/thumb/1.jpg');
    expect(track1.album.coverThumbUrl).toBe('/media/covers/jamendo/thumb/1.jpg');
    const track2 = (await get(`/api/tracks/${t2.id}`)).body.data;
    expect(track2.coverThumbUrl).toBe('/media/covers/jamendo/2.jpg');
    const track3 = (await get(`/api/tracks/${t3.id}`)).body.data;
    expect(track3.coverUrl).toBeNull();
    expect(track3.coverThumbUrl).toBeNull();

    const albums = (await get('/api/albums')).body.data as Array<{
      title: string;
      coverUrl: string | null;
      coverThumbUrl: string | null;
    }>;
    const thumbs = Object.fromEntries(albums.map((a) => [a.title, a.coverThumbUrl]));
    expect(thumbs).toEqual({
      'С превью': '/media/covers/jamendo/thumb/1.jpg',
      'Без превью': '/media/covers/jamendo/2.jpg',
      'Без всего': null,
    });
    const detail = (await get(`/api/albums/${withThumb.id}`)).body.data;
    expect(detail.coverThumbUrl).toBe('/media/covers/jamendo/thumb/1.jpg');
    expect(detail.tracks[0].coverThumbUrl).toBe('/media/covers/jamendo/thumb/1.jpg');
  });
});

// ------------------------------------------------------------------ SEO

describe('seo: чистые функции', () => {
  it('escapeHtml экранирует & < > " \'', () => {
    expect(escapeHtml(`<script>"a" & 'b'</script>`)).toBe(
      '&lt;script&gt;&quot;a&quot; &amp; &#39;b&#39;&lt;/script&gt;',
    );
  });

  it('truncate обрезает по слову и добавляет многоточие', () => {
    expect(truncate('короткий текст', 50)).toBe('короткий текст');
    const out = truncate('слово '.repeat(60), 40);
    expect([...out].length).toBeLessThanOrEqual(40);
    expect(out.endsWith('…')).toBe(true);
  });

  it('renderSeo заменяет title и теги шаблона, не дублирует и экранирует', () => {
    const template = `<!doctype html><html><head>
    <meta charset="UTF-8" />
    <title>Volna</title>
    <meta name="description" content="старое" />
    <meta property="og:title" content="старое" />
    <meta name="twitter:card" content="старое" />
    <link rel="canonical" href="https://old.example/" />
    <meta name="theme-color" content="#0f0f14" />
    </head><body><div id="root"></div></body></html>`;
    const html = renderSeo(
      template,
      {
        title: 'A "B" <i>',
        description: 'Описание & <b>',
        path: '/artist/x',
        imagePath: '/media/covers/a.jpg',
        type: 'profile',
      },
      'https://volna.example/',
    )!;
    expect(html.match(/<title>/g)).toHaveLength(1);
    expect(html).toContain('<title>A &quot;B&quot; &lt;i&gt;</title>');
    expect(html).toContain('content="Описание &amp; &lt;b&gt;"');
    expect(html).toContain('<link rel="canonical" href="https://volna.example/artist/x" />');
    expect(html).toContain(
      '<meta property="og:image" content="https://volna.example/media/covers/a.jpg" />',
    );
    expect(html).toContain('<meta name="twitter:card" content="summary" />');
    expect(html).not.toContain('старое');
    expect(html).not.toContain('old.example');
    expect(html).toContain('<meta name="theme-color"'); // чужие теги остаются
    expect(html).not.toContain('<i>');
    expect(html.match(/name="description"/g)).toHaveLength(1);
  });

  it('renderSeo для картинки по умолчанию: og-image.png 1200x630, summary_large_image', () => {
    const html = renderSeo(
      '<html><head></head></html>',
      { title: 'T', description: 'D', path: '/', type: 'website' },
      'https://v.example',
    )!;
    expect(html).toContain('content="https://v.example/og-image.png"');
    expect(html).toContain('og:image:width" content="1200"');
    expect(html).toContain('summary_large_image');
    expect(
      renderSeo(
        '<html></html>',
        { title: 'T', description: 'D', path: '/', type: 'website' },
        'https://v.example',
      ),
    ).toBeNull();
  });

  it('кэш рендерера: 5 минут, ошибки не кэшируются', async () => {
    let now = 1_000;
    const resolve = vi.fn(async () => ({
      title: 'T',
      description: 'D',
      path: '/',
      type: 'website' as const,
    }));
    const renderer = createSeoRenderer({
      template: '<html><head></head></html>',
      origin: 'https://v.example',
      now: () => now,
      resolve,
    });
    await renderer.render('/');
    await renderer.render('/');
    expect(resolve).toHaveBeenCalledTimes(1);
    now += 5 * 60 * 1000 + 1;
    await renderer.render('/');
    expect(resolve).toHaveBeenCalledTimes(2);

    const failing = vi.fn(async () => {
      throw new Error('db down');
    });
    const broken = createSeoRenderer({
      template: '<html><head></head></html>',
      origin: 'https://v.example',
      resolve: failing,
    });
    expect(await broken.render('/')).toBeNull();
    expect(await broken.render('/')).toBeNull();
    expect(failing).toHaveBeenCalledTimes(2);
  });
});

describe('seo: SERVE_WEB', () => {
  let dist: string;
  const INDEX = `<!doctype html><html><head><meta charset="UTF-8" /><title>Volna</title>
<script>document.documentElement.dataset.x='1';</script></head>
<body><div id="root"></div></body></html>`;

  beforeAll(() => {
    dist = mkdtempSync(path.join(os.tmpdir(), 'volna-seo-'));
    mkdirSync(path.join(dist, 'assets'));
    writeFileSync(path.join(dist, 'index.html'), INDEX);
  });
  afterAll(() => rmSync(dist, { recursive: true, force: true }));

  const web = () => createApp({ serveWeb: true, webDistDir: dist, rateLimit: { importMax: 1000 } });
  const og = (html: string, prop: string) =>
    new RegExp(`<meta (?:property|name)="${prop}" content="([^"]*)"`).exec(html)?.[1];

  it('/ - значения по умолчанию', async () => {
    const res = await request(web()).get('/');
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-cache');
    expect(res.text).toContain('<div id="root">');
    expect(res.text).toContain('<title>Volna — слушайте музыку онлайн</title>');
    expect(og(res.text, 'description')).toBe(DEFAULT_DESCRIPTION);
    expect(og(res.text, 'og:image')).toBe(`${env.WEB_ORIGIN}/og-image.png`);
    expect(og(res.text, 'og:title')).toContain('Volna');
    expect(og(res.text, 'twitter:card')).toBe('summary_large_image');
  });

  it('/artist/:slug - имя, описание, фото; опасные символы экранированы', async () => {
    const artist = await makeArtist({
      name: 'Band <script>alert(1)</script> "Q"',
      slug: 'band',
      bio: 'Инди-группа & друзья. <b>жирный</b>',
      avatarUrl: '/media/covers/jamendo/artists/9.jpg',
    });
    await makeTrack({ artist });
    const res = await request(web()).get('/artist/band');
    expect(res.status).toBe(200);
    expect(res.text).not.toContain('<script>alert(1)</script>');
    expect(res.text).toContain('&lt;script&gt;alert(1)&lt;/script&gt; &quot;Q&quot;');
    expect(og(res.text, 'description')).toBe('Инди-группа &amp; друзья. &lt;b&gt;жирный&lt;/b&gt;');
    expect(og(res.text, 'og:image')).toBe(`${env.WEB_ORIGIN}/media/covers/jamendo/artists/9.jpg`);
    expect(og(res.text, 'og:url')).toBe(`${env.WEB_ORIGIN}/artist/band`);
    // инлайн-скрипт шаблона на месте (CSP считает его хэш по исходному index.html)
    expect(res.text).toContain("document.documentElement.dataset.x='1';");
  });

  it('/album/:id - название, артист, обложка', async () => {
    const artist = await makeArtist({ name: 'Волна', slug: 'volna' });
    const album = await makeAlbum(artist, { title: 'Лето', coverKey: 'jamendo/4.jpg' });
    await makeTrack({ artist, album });
    await makeTrack({ artist, album });
    const res = await request(web()).get(`/album/${album.id}`);
    expect(og(res.text, 'og:title')).toBe('Лето — Волна');
    expect(og(res.text, 'description')).toContain('2 трека');
    expect(og(res.text, 'og:image')).toBe(`${env.WEB_ORIGIN}/media/covers/jamendo/4.jpg`);
  });

  it('/playlist/:id - только публичные', async () => {
    const owner = await makeSession('owner');
    const track = await makeTrack();
    const pub = await Playlist.create({
      ownerId: owner.user.id,
      title: 'Публичный микс',
      description: null,
      coverKey: null,
      isPublic: true,
    });
    const priv = await Playlist.create({
      ownerId: owner.user.id,
      title: 'Секретный микс',
      description: null,
      coverKey: null,
      isPublic: false,
    });
    void track;

    const open = await request(web()).get(`/playlist/${pub.id}`);
    expect(open.text).toContain('Публичный микс — плейлист на Volna');
    const closed = await request(web()).get(`/playlist/${priv.id}`);
    expect(closed.status).toBe(200);
    expect(closed.text).not.toContain('Секретный микс');
    expect(closed.text).toContain('<title>Volna</title>');
    const missing = await request(web()).get('/playlist/999999');
    expect(missing.status).toBe(200);
    expect(missing.text).toContain('<title>Volna</title>');
  });

  it('/genre/:slug - русское название', async () => {
    await makeGenre('Country', 'country');
    const res = await request(web()).get('/genre/country');
    expect(og(res.text, 'og:title')).toBe('Кантри — музыка на Volna');
  });

  it('неизвестные объекты, плохие id и прочие пути - обычный index.html', async () => {
    for (const url of [
      '/artist/nobody',
      '/album/abc',
      '/album/0',
      '/genre/nope',
      '/search',
      '/collection',
    ]) {
      const res = await request(web()).get(url);
      expect(res.status, url).toBe(200);
      expect(res.text, url).toContain('<title>Volna</title>');
      expect(res.text, url).toContain('<div id="root">');
    }
  });

  it('при ошибке БД отдаётся обычный index.html', async () => {
    const artist = await makeArtist({ slug: 'dbdown' });
    await makeTrack({ artist });
    const spy = vi.spyOn(sequelize, 'query').mockRejectedValue(new Error('db down'));
    try {
      const res = await request(web()).get('/artist/dbdown');
      expect(res.status).toBe(200);
      expect(res.text).toContain('<title>Volna</title>');
    } finally {
      spy.mockRestore();
    }
  });

  it('результат кэшируется на 5 минут: повторный запрос не ходит в БД', async () => {
    const artist = await makeArtist({ name: 'Кэш', slug: 'cached' });
    await makeTrack({ artist });
    const server = web();
    const first = await request(server).get('/artist/cached');
    expect(first.text).toContain('Кэш — слушать на Volna');
    await artist.update({ name: 'Новое имя' });
    const second = await request(server).get('/artist/cached');
    expect(second.text).toContain('Кэш — слушать на Volna');
  });

  it('API и ассеты не затрагиваются', async () => {
    const res = await request(web()).get('/api/config');
    expect(res.headers['content-type']).toMatch(/json/);
    expect((await request(web()).get('/api/nope')).status).toBe(404);
  });
});
