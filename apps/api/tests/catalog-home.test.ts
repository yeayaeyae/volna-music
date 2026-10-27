import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { Artist, Genre, sequelize } from '../src/models/index.js';
import { truncateAll } from './setup/helpers.js';
import { makeApp } from './setup/auth-helpers.js';
import {
  countQueries,
  makeAlbum,
  makeArtist,
  makeGenre,
  makeTrack,
} from './setup/catalog-factories.js';

const app = makeApp();
const get = (url: string) => request(app).get(url);

beforeEach(async () => {
  await truncateAll(sequelize);
});

afterAll(async () => {
  await sequelize.close();
});

describe('GET /api/home', () => {
  it('пустой каталог: все блоки - пустые массивы', async () => {
    const res = await get('/api/home');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      data: { newTracks: [], newAlbums: [], popularTracks: [], genres: [], popularArtists: [] },
    });
  });

  it('структура, порядок блоков и лимит 12', async () => {
    const rock = await makeGenre('Рок', 'rock');
    const jazz = await makeGenre('Джаз', 'jazz');
    await makeGenre('Пустой', 'empty');
    for (let i = 1; i <= 15; i++) {
      const artist = await makeArtist({ name: `Артист ${i}` });
      const album = await makeAlbum(artist, { title: `Альбом ${i}` });
      await makeTrack({
        title: `Трек ${i}`,
        artist,
        album,
        playCount: i,
        genres: i <= 10 ? [rock] : [jazz],
        publishedAt: new Date(2021, 0, i),
      });
    }
    // непубликованное и удалённое не попадает на витрину
    await makeTrack({ title: 'Черновик', status: 'processing', playCount: 9999 });
    const gone = await makeArtist({ name: 'Удалён' });
    await makeTrack({ title: 'Скрытый хит', artist: gone, playCount: 9999 });
    await gone.destroy();

    const res = await get('/api/home');

    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('public, max-age=60');
    expect(res.body).not.toHaveProperty('meta');
    const data = res.body.data;
    expect(Object.keys(data)).toEqual([
      'newTracks',
      'newAlbums',
      'popularTracks',
      'genres',
      'popularArtists',
    ]);
    for (const key of ['newTracks', 'newAlbums', 'popularTracks', 'popularArtists']) {
      expect(data[key], key).toHaveLength(12);
    }
    // новинки: свежие публикации первыми
    expect(data.newTracks[0].title).toBe('Трек 15');
    expect(data.newTracks[11].title).toBe('Трек 4');
    // популярное: по play_count
    expect(data.popularTracks.map((t: { title: string }) => t.title).slice(0, 3)).toEqual([
      'Трек 15',
      'Трек 14',
      'Трек 13',
    ]);
    expect(data.popularArtists[0].name).toBe('Артист 15');
    // жанры: с наибольшим числом треков первыми, пустой жанр скрыт
    expect(data.genres.map((g: { slug: string }) => g.slug)).toEqual(['rock', 'jazz']);
    expect(data.genres[0]).toEqual({ id: rock.id, slug: 'rock', name: 'Рок', trackCount: 10 });
    // вложенные DTO полные
    expect(data.newTracks[0].streamUrl).toMatch(/^\/api\/tracks\/\d+\/stream$/);
    expect(data.newAlbums[0]).toMatchObject({ trackCount: 1, artist: { name: 'Артист 15' } });
    expect(data.popularArtists[0]).toMatchObject({ trackCount: 1 });
    expect(JSON.stringify(data)).not.toContain('Скрытый хит');
    expect(JSON.stringify(data)).not.toContain('Черновик');
  });
});

describe('отсутствие N+1: число SQL-запросов не зависит от размера выборки', () => {
  async function seed(tracks: number) {
    // seed вызывается повторно: общие жанры и артиста создаём один раз
    const rock =
      (await Genre.findOne({ where: { slug: 'rock' } })) ?? (await makeGenre('Рок', 'rock'));
    const pop =
      (await Genre.findOne({ where: { slug: 'pop' } })) ?? (await makeGenre('Поп', 'pop'));
    const main =
      (await Artist.findOne({ where: { slug: 'main' } })) ??
      (await makeArtist({ name: 'Главный', slug: 'main' }));
    for (let i = 0; i < tracks; i++) {
      const artist = i % 2 ? main : await makeArtist();
      const album = await makeAlbum(artist, { title: `Волна ${i}` });
      await makeTrack({
        title: `Волна ${i}`,
        artists: [{ artist }, { artist: await makeArtist(), role: 'feat' }],
        album,
        trackNumber: i + 1,
        genres: [rock, pop],
        playCount: i,
      });
    }
  }

  const endpoints = [
    '/api/tracks?limit=50',
    '/api/tracks?genre=rock&sort=popular&limit=50',
    '/api/albums?limit=50',
    '/api/artists?limit=50',
    '/api/artists/main',
    '/api/genres',
    '/api/genres/rock/tracks?limit=50',
    '/api/search?q=%D0%B2%D0%BE%D0%BB%D0%BD%D0%B0&limit=50',
    '/api/home',
  ];

  it('одинаковое число запросов для 3 и 30 треков, и оно небольшое', async () => {
    await seed(3);
    const small = new Map<string, number>();
    for (const url of endpoints) {
      const { result, queries } = await countQueries(() => get(url));
      expect(result.status, url).toBe(200);
      small.set(url, queries.length);
    }

    await seed(27);
    for (const url of endpoints) {
      const { result, queries } = await countQueries(() => get(url));
      expect(result.status, url).toBe(200);
      expect(queries.length, `${url}: число запросов не должно расти`).toBe(small.get(url));
      expect(queries.length, `${url}: запросов слишком много`).toBeLessThanOrEqual(14);
    }

    // страница с данными действительно большая (проверка, что тест что-то измеряет)
    const list = await get('/api/tracks?limit=50');
    expect(list.body.data.length).toBeGreaterThanOrEqual(30);
  });

  it('список треков: ровно 5 запросов (id, count, треки+альбом, артисты, жанры)', async () => {
    await seed(5);

    const { queries } = await countQueries(() => get('/api/tracks?limit=50'));

    expect(queries).toHaveLength(5);
    expect(queries.every((q) => /SELECT/i.test(q))).toBe(true);
  });

  it('альбом со 100 треками: число запросов то же, что с 2', async () => {
    const artist = await makeArtist();
    const album = await makeAlbum(artist);
    for (let i = 0; i < 2; i++) await makeTrack({ artist, album, trackNumber: i + 1 });
    const few = await countQueries(() => get(`/api/albums/${album.id}`));
    for (let i = 2; i < 40; i++) await makeTrack({ artist, album, trackNumber: i + 1 });

    const many = await countQueries(() => get(`/api/albums/${album.id}`));

    expect(many.result.body.data.tracks).toHaveLength(40);
    expect(many.queries.length).toBe(few.queries.length);
  });
});
