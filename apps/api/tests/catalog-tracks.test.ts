import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { TrackDto } from '@volna/shared';
import { sequelize } from '../src/models/index.js';
import { truncateAll } from './setup/helpers.js';
import { makeApp } from './setup/auth-helpers.js';
import {
  makeAlbum,
  makeArtist,
  makeGenre,
  makeManyTracks,
  makeTrack,
} from './setup/catalog-factories.js';

const app = makeApp();
const get = (url: string) => request(app).get(url);
const titles = (items: TrackDto[]) => items.map((t) => t.title);

beforeEach(async () => {
  await truncateAll(sequelize);
});

afterAll(async () => {
  await sequelize.close();
});

describe('US-09: GET /api/tracks - пагинация и видимость', () => {
  it('100 треков, 90 published: страница 1 из 20, meta.total = 90, остальные статусы скрыты', async () => {
    const artist = await makeArtist();
    // из каждых 10 - 9 published и 1 в другом статусе
    await makeManyTracks(100, artist, [
      'published',
      'published',
      'published',
      'published',
      'published',
      'published',
      'published',
      'published',
      'published',
      'pending_moderation',
    ]);

    const res = await get('/api/tracks?page=1&limit=20');

    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(20);
    expect(res.body.meta).toEqual({ page: 1, limit: 20, total: 90 });

    const last = await get('/api/tracks?page=5&limit=20');
    expect(last.body.data).toHaveLength(10);
    expect(last.body.meta.total).toBe(90);
  });

  it('без параметров: page = 1, limit = 20', async () => {
    await makeManyTracks(25, await makeArtist());

    const res = await get('/api/tracks');

    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(20);
    expect(res.body.meta).toEqual({ page: 1, limit: 20, total: 25 });
  });

  it('страницы не пересекаются и вместе дают весь каталог', async () => {
    await makeManyTracks(7, await makeArtist());

    const ids: number[] = [];
    for (const page of [1, 2, 3, 4]) {
      const res = await get(`/api/tracks?limit=2&page=${page}`);
      ids.push(...res.body.data.map((t: TrackDto) => t.id));
    }

    expect(ids).toHaveLength(7);
    expect(new Set(ids).size).toBe(7);
  });

  it('page за пределом данных - 200 и пустой data, total сохраняется', async () => {
    await makeManyTracks(3, await makeArtist());

    const res = await get('/api/tracks?page=50&limit=20');

    expect(res.status).toBe(200);
    expect(res.body.data).toEqual([]);
    expect(res.body.meta).toEqual({ page: 50, limit: 20, total: 3 });
  });

  it('пустой каталог: 200, пустой data, total = 0', async () => {
    const res = await get('/api/tracks');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ data: [], meta: { page: 1, limit: 20, total: 0 } });
  });

  it.each([
    ['limit=1000', 'limit'],
    ['limit=51', 'limit'],
    ['limit=0', 'limit'],
    ['limit=-5', 'limit'],
    ['limit=abc', 'limit'],
    ['limit=1.5', 'limit'],
    ['limit=1&limit=2', 'limit'],
    ['page=0', 'page'],
    ['page=-1', 'page'],
    ['page=x', 'page'],
    ['page=100001', 'page'],
    ['sort=random', 'sort'],
    ['album=abc', 'album'],
    ['album=0', 'album'],
    ['genre=', 'genre'],
  ])('невалидный параметр %s - 400 VALIDATION_ERROR с полем %s', async (query, field) => {
    const res = await get(`/api/tracks?${query}`);

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(res.body.error.details.map((d: { field: string }) => d.field)).toContain(field);
    expect(res.headers['cache-control']).toBeUndefined();
  });

  it('limit = 50 допустим, неизвестные параметры игнорируются', async () => {
    await makeManyTracks(2, await makeArtist());

    const res = await get('/api/tracks?limit=50&foo=bar');

    expect(res.status).toBe(200);
    expect(res.body.meta.limit).toBe(50);
  });

  it('треки со статусом не published не возвращаются ни списком, ни по id', async () => {
    const artist = await makeArtist();
    const visible = await makeTrack({ title: 'Виден', artist });
    const hidden = await Promise.all(
      (['processing', 'pending_moderation', 'rejected'] as const).map((status) =>
        makeTrack({ title: `Скрыт ${status}`, status, artist }),
      ),
    );

    const list = await get('/api/tracks');
    expect(titles(list.body.data)).toEqual(['Виден']);
    expect(list.body.meta.total).toBe(1);

    expect((await get(`/api/tracks/${visible.id}`)).status).toBe(200);
    for (const track of hidden) {
      const res = await get(`/api/tracks/${track.id}`);
      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe('NOT_FOUND');
    }
  });

  it('каталог публичный: без токена 200, Cache-Control: public, max-age=60', async () => {
    await makeTrack();

    const res = await get('/api/tracks');

    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('public, max-age=60');
    expect(res.headers['authorization']).toBeUndefined();
  });
});

describe('GET /api/tracks - фильтры и сортировка', () => {
  it('фильтры genre, artist, album работают по отдельности и вместе', async () => {
    const rock = await makeGenre('Рок', 'rock');
    const jazz = await makeGenre('Джаз', 'jazz');
    const a1 = await makeArtist({ slug: 'a1' });
    const a2 = await makeArtist({ slug: 'a2' });
    const album = await makeAlbum(a1);
    await makeTrack({ title: 'r1', artist: a1, genres: [rock], album });
    await makeTrack({ title: 'r2', artist: a2, genres: [rock] });
    await makeTrack({ title: 'j1', artist: a1, genres: [jazz] });
    await makeTrack({ title: 'rj', artist: a2, genres: [rock, jazz] });

    const q = async (query: string) =>
      titles((await get(`/api/tracks?${query}&sort=title`)).body.data);

    expect(await q('genre=rock')).toEqual(['r1', 'r2', 'rj']);
    expect(await q('genre=jazz')).toEqual(['j1', 'rj']);
    expect(await q('artist=a1')).toEqual(['j1', 'r1']);
    expect(await q(`album=${album.id}`)).toEqual(['r1']);
    expect(await q('genre=rock&artist=a2')).toEqual(['r2', 'rj']);
    expect(await q('genre=jazz&artist=a1')).toEqual(['j1']);
    expect(await q('genre=rock&artist=a1&album=' + album.id)).toEqual(['r1']);
    // неизвестные значения фильтров - пустой список, не ошибка
    expect(await q('genre=nope')).toEqual([]);
    expect(await q('artist=nobody')).toEqual([]);
    expect(await q('album=999999')).toEqual([]);

    const total = await get('/api/tracks?genre=rock&limit=1');
    expect(total.body.data).toHaveLength(1);
    expect(total.body.meta.total).toBe(3);
  });

  it('фильтр по артисту включает треки, где он feat', async () => {
    const main = await makeArtist({ slug: 'main' });
    const guest = await makeArtist({ slug: 'guest' });
    await makeTrack({
      title: 'Дуэт',
      artists: [{ artist: main }, { artist: guest, role: 'feat' }],
    });

    const res = await get('/api/tracks?artist=guest');

    expect(titles(res.body.data)).toEqual(['Дуэт']);
  });

  it('sort=new (по умолчанию): по дате публикации, при null - по created_at, затем id', async () => {
    const artist = await makeArtist();
    await makeTrack({ title: 'старый', artist, publishedAt: new Date('2020-01-01') });
    await makeTrack({ title: 'новый', artist, publishedAt: new Date('2021-06-01') });
    await makeTrack({ title: 'середина', artist, publishedAt: new Date('2021-01-01') });
    // без published_at: берётся created_at (сейчас) - самый свежий
    await makeTrack({ title: 'без даты', artist, publishedAt: null });

    const byDefault = await get('/api/tracks');
    const explicit = await get('/api/tracks?sort=new');

    expect(titles(byDefault.body.data)).toEqual(['без даты', 'новый', 'середина', 'старый']);
    expect(titles(explicit.body.data)).toEqual(titles(byDefault.body.data));
  });

  it('sort=popular: по play_count, при равенстве - новее (больший id) выше', async () => {
    const artist = await makeArtist();
    await makeTrack({ title: 'a', artist, playCount: 5 });
    await makeTrack({ title: 'b', artist, playCount: 100 });
    await makeTrack({ title: 'c', artist, playCount: 5 });
    await makeTrack({ title: 'd', artist, playCount: 0 });

    const res = await get('/api/tracks?sort=popular');

    expect(titles(res.body.data)).toEqual(['b', 'c', 'a', 'd']);
  });

  it('sort=title: по названию без учёта регистра', async () => {
    const artist = await makeArtist();
    for (const title of ['бета', 'Альфа', 'Гамма', 'beta']) await makeTrack({ title, artist });

    const res = await get('/api/tracks?sort=title');

    expect(titles(res.body.data)).toEqual(['beta', 'Альфа', 'бета', 'Гамма']);
  });

  it('сортировка применяется до пагинации', async () => {
    const artist = await makeArtist();
    for (const [title, playCount] of [
      ['t1', 1],
      ['t2', 4],
      ['t3', 3],
      ['t4', 2],
    ] as const) {
      await makeTrack({ title, artist, playCount });
    }

    const p1 = await get('/api/tracks?sort=popular&limit=2&page=1');
    const p2 = await get('/api/tracks?sort=popular&limit=2&page=2');

    expect(titles(p1.body.data)).toEqual(['t2', 't3']);
    expect(titles(p2.body.data)).toEqual(['t4', 't1']);
  });
});

describe('Мягко удалённые артисты', () => {
  it('треки артиста, удалённого мягко, скрыты из списка, total, фильтров и по id', async () => {
    const gone = await makeArtist({ slug: 'gone' });
    const stay = await makeArtist({ slug: 'stay' });
    const hidden = await makeTrack({ title: 'Скрытый', artist: gone });
    await makeTrack({ title: 'Остался', artist: stay });
    await gone.destroy();

    const list = await get('/api/tracks');
    expect(titles(list.body.data)).toEqual(['Остался']);
    expect(list.body.meta.total).toBe(1);
    expect((await get('/api/tracks?artist=gone')).body.data).toEqual([]);
    expect((await get(`/api/tracks/${hidden.id}`)).status).toBe(404);
  });

  it('удалённый feat-артист только пропадает из artists трека, трек остаётся', async () => {
    const main = await makeArtist({ name: 'Главный', slug: 'main' });
    const guest = await makeArtist({ name: 'Гость', slug: 'guest' });
    const track = await makeTrack({
      artists: [{ artist: main }, { artist: guest, role: 'feat' }],
    });
    await guest.destroy();

    const res = await get(`/api/tracks/${track.id}`);

    expect(res.status).toBe(200);
    expect(res.body.data.artists.map((a: { slug: string }) => a.slug)).toEqual(['main']);
  });

  it('удалён один из двух главных артистов - трек скрыт', async () => {
    const a = await makeArtist();
    const b = await makeArtist();
    const track = await makeTrack({ artists: [{ artist: a }, { artist: b }] });
    await b.destroy();

    expect((await get(`/api/tracks/${track.id}`)).status).toBe(404);
    expect((await get('/api/tracks')).body.meta.total).toBe(0);
  });
});

describe('GET /api/tracks/:id и формат TrackDto', () => {
  it('отдаёт полный TrackDto', async () => {
    const main = await makeArtist({ name: 'Волна', slug: 'volna' });
    const guest = await makeArtist({ name: 'Гость', slug: 'gost' });
    const rock = await makeGenre('Рок', 'rock');
    const indie = await makeGenre('Инди', 'indie');
    const album = await makeAlbum(main, { title: 'Лето', coverKey: 'jamendo/4.jpg' });
    const track = await makeTrack({
      title: 'Летать',
      // feat создан раньше main в списке - порядок в ответе всё равно main первым
      artists: [{ artist: guest, role: 'feat' }, { artist: main }],
      album,
      trackNumber: 3,
      genres: [rock, indie],
      durationSec: 215,
      license: 'CC BY-SA 3.0',
      attribution: 'Автор: Волна, Jamendo',
      source: 'jamendo',
      playCount: 120,
    });

    const res = await get(`/api/tracks/${track.id}`);

    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('public, max-age=60');
    expect(res.body).toEqual({
      data: {
        id: track.id,
        title: 'Летать',
        durationSec: 215,
        trackNumber: 3,
        artists: [
          { id: main.id, name: 'Волна', slug: 'volna', role: 'main' },
          { id: guest.id, name: 'Гость', slug: 'gost', role: 'feat' },
        ],
        album: {
          id: album.id,
          title: 'Лето',
          coverUrl: '/media/covers/jamendo/4.jpg',
          coverThumbUrl: '/media/covers/jamendo/4.jpg',
        },
        genres: [
          { slug: 'indie', name: 'Инди' },
          { slug: 'rock', name: 'Рок' },
        ],
        coverUrl: '/media/covers/jamendo/4.jpg',
        coverThumbUrl: '/media/covers/jamendo/4.jpg',
        license: 'CC BY-SA 3.0',
        licenseUrl: 'https://creativecommons.org/licenses/by-sa/3.0/',
        attribution: 'Автор: Волна, Jamendo',
        source: 'jamendo',
        playCount: 120,
        streamUrl: `/api/tracks/${track.id}/stream`,
      },
    });
  });

  it('трек вне альбома: нет album, trackNumber, license, attribution; coverUrl = null', async () => {
    const track = await makeTrack({ title: 'Сингл' });

    const res = await get(`/api/tracks/${track.id}`);

    expect(res.status).toBe(200);
    for (const key of ['album', 'trackNumber', 'license', 'attribution']) {
      expect(res.body.data).not.toHaveProperty(key);
    }
    expect(res.body.data.coverUrl).toBeNull();
    expect(res.body.data.genres).toEqual([]);
    expect(res.body.data.source).toBe('local');
  });

  it('альбом без обложки: coverUrl = null и у трека, и у album', async () => {
    const album = await makeAlbum(await makeArtist(), { coverKey: null });
    const track = await makeTrack({ album });

    const res = await get(`/api/tracks/${track.id}`);

    expect(res.body.data.coverUrl).toBeNull();
    expect(res.body.data.album.coverUrl).toBeNull();
  });

  it('в ответе нет служебных полей БД (audio_key, status и т. п.)', async () => {
    const track = await makeTrack();

    const res = await get(`/api/tracks/${track.id}`);

    for (const key of [
      'audioKey',
      'audio_key',
      'audioUrl',
      'audio_url',
      'originalKey',
      'status',
      'rejectReason',
    ]) {
      expect(res.body.data).not.toHaveProperty(key);
    }
  });

  it('несуществующий id - 404 NOT_FOUND', async () => {
    const res = await get('/api/tracks/999999');

    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
    expect(res.headers['cache-control']).toBeUndefined();
  });

  it.each(['abc', '0', '-1', '1e3', '0x10', '1.5', '99999999999', '007'])(
    'некорректный id %s - 400 VALIDATION_ERROR (не 500)',
    async (id) => {
      const res = await get(`/api/tracks/${id}`);

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    },
  );
});

describe('GET /api/genres/:slug/tracks', () => {
  it('возвращает только опубликованные треки жанра (12 из 12 + посторонние)', async () => {
    const rock = await makeGenre('Рок', 'rock');
    const pop = await makeGenre('Поп', 'pop');
    const artist = await makeArtist();
    for (let i = 0; i < 12; i++) await makeTrack({ title: `rock ${i}`, artist, genres: [rock] });
    await makeTrack({ title: 'pop', artist, genres: [pop] });
    await makeTrack({ title: 'rock draft', artist, genres: [rock], status: 'processing' });

    const res = await get('/api/genres/rock/tracks?limit=50');

    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(12);
    expect(res.body.data.every((t: TrackDto) => t.genres.some((g) => g.slug === 'rock'))).toBe(
      true,
    );
    expect(res.body.meta).toEqual({ page: 1, limit: 50, total: 12 });
    expect(res.headers['cache-control']).toBe('public, max-age=60');
  });

  it('пагинация и сортировка жанра', async () => {
    const rock = await makeGenre('Рок', 'rock');
    const artist = await makeArtist();
    await makeTrack({ title: 'b', artist, genres: [rock], playCount: 1 });
    await makeTrack({ title: 'a', artist, genres: [rock], playCount: 9 });
    await makeTrack({ title: 'c', artist, genres: [rock], playCount: 5 });

    const popular = await get('/api/genres/rock/tracks?sort=popular&limit=2');
    const page2 = await get('/api/genres/rock/tracks?sort=popular&limit=2&page=2');
    const byTitle = await get('/api/genres/rock/tracks?sort=title');

    expect(titles(popular.body.data)).toEqual(['a', 'c']);
    expect(titles(page2.body.data)).toEqual(['b']);
    expect(popular.body.meta.total).toBe(3);
    expect(titles(byTitle.body.data)).toEqual(['a', 'b', 'c']);
  });

  it('несуществующий slug - 404 NOT_FOUND', async () => {
    const res = await get('/api/genres/nope/tracks');

    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
  });

  it('существующий жанр без треков - 200 и пустой список', async () => {
    await makeGenre('Джаз', 'jazz');

    const res = await get('/api/genres/jazz/tracks');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ data: [], meta: { page: 1, limit: 20, total: 0 } });
  });

  it('невалидные limit/sort - 400', async () => {
    await makeGenre('Рок', 'rock');

    expect((await get('/api/genres/rock/tracks?limit=1000')).status).toBe(400);
    expect((await get('/api/genres/rock/tracks?sort=x')).status).toBe(400);
  });

  it('треки удалённого артиста в жанре скрыты', async () => {
    const rock = await makeGenre('Рок', 'rock');
    const gone = await makeArtist();
    await makeTrack({ artist: gone, genres: [rock] });
    await gone.destroy();

    const res = await get('/api/genres/rock/tracks');

    expect(res.body.data).toEqual([]);
    expect(res.body.meta.total).toBe(0);
  });
});
