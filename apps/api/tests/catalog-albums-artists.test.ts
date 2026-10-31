import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { AlbumDto, ArtistDto, TrackDto } from '@volna/shared';
import { Follow, sequelize } from '../src/models/index.js';
import { truncateAll } from './setup/helpers.js';
import { createDbUser, makeApp } from './setup/auth-helpers.js';
import {
  makeAlbum,
  makeArtist,
  makeGenre,
  makeManyTracks,
  makeTrack,
} from './setup/catalog-factories.js';

const app = makeApp();
const get = (url: string) => request(app).get(url);
const titles = (items: { title: string }[]) => items.map((i) => i.title);
const names = (items: { name: string }[]) => items.map((i) => i.name);

beforeEach(async () => {
  await truncateAll(sequelize);
});

afterAll(async () => {
  await sequelize.close();
});

describe('US-10: GET /api/albums/:id', () => {
  it('альбом из 10 треков (9 published): метаданные и 9 треков по номерам', async () => {
    const artist = await makeArtist({ name: 'Волна', slug: 'volna' });
    const album = await makeAlbum(artist, {
      title: 'Лето',
      coverKey: 'jamendo/covers/4.jpg',
      releaseDate: '2025-06-01',
      type: 'ep',
    });
    // создаём в перемешанном порядке; 7-й трек не опубликован
    for (const n of [5, 1, 9, 3, 10, 2, 8, 4, 6]) {
      await makeTrack({ title: `Трек ${n}`, artist, album, trackNumber: n });
    }
    await makeTrack({ title: 'Трек 7', artist, album, trackNumber: 7, status: 'rejected' });

    const res = await get(`/api/albums/${album.id}`);

    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('public, max-age=60');
    const data = res.body.data;
    expect(data).toMatchObject({
      id: album.id,
      title: 'Лето',
      releaseDate: '2025-06-01',
      type: 'ep',
      trackCount: 9,
      artist: { id: artist.id, name: 'Волна', slug: 'volna' },
    });
    expect(data.coverUrl).toBe('/media/covers/jamendo/covers/4.jpg');
    expect(data.tracks.map((t: TrackDto) => t.trackNumber)).toEqual([1, 2, 3, 4, 5, 6, 8, 9, 10]);
    expect(data.tracks).toHaveLength(9);
    // у треков альбома есть вложенные артисты и ссылка на поток
    expect(data.tracks[0].artists[0].slug).toBe('volna');
    expect(data.tracks[0].streamUrl).toBe(`/api/tracks/${data.tracks[0].id}/stream`);
  });

  it('треки без номера идут в конце по id', async () => {
    const artist = await makeArtist();
    const album = await makeAlbum(artist);
    await makeTrack({ title: 'без номера 1', artist, album, trackNumber: null });
    await makeTrack({ title: 'второй', artist, album, trackNumber: 2 });
    await makeTrack({ title: 'без номера 2', artist, album, trackNumber: null });
    await makeTrack({ title: 'первый', artist, album, trackNumber: 1 });

    const res = await get(`/api/albums/${album.id}`);

    expect(titles(res.body.data.tracks)).toEqual([
      'первый',
      'второй',
      'без номера 1',
      'без номера 2',
    ]);
  });

  it('альбом Jamendo: лицензия и атрибуция в треках', async () => {
    const artist = await makeArtist();
    const album = await makeAlbum(artist);
    await makeTrack({
      artist,
      album,
      trackNumber: 1,
      source: 'jamendo',
      license: 'CC BY 4.0',
      attribution: 'https://www.jamendo.com/track/1',
    });

    const res = await get(`/api/albums/${album.id}`);

    expect(res.body.data.tracks[0]).toMatchObject({
      source: 'jamendo',
      license: 'CC BY 4.0',
      attribution: 'https://www.jamendo.com/track/1',
    });
  });

  it('несуществующий id - 404, нечисловой - 400', async () => {
    const missing = await get('/api/albums/12345');
    expect(missing.status).toBe(404);
    expect(missing.body.error.code).toBe('NOT_FOUND');

    for (const id of ['abc', '0', '99999999999']) {
      const res = await get(`/api/albums/${id}`);
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    }
  });

  it('альбом без опубликованных треков и альбом удалённого артиста - 404', async () => {
    const artist = await makeArtist();
    const draft = await makeAlbum(artist);
    await makeTrack({ artist, album: draft, status: 'processing' });
    const empty = await makeAlbum(artist);
    const gone = await makeArtist();
    const goneAlbum = await makeAlbum(gone);
    await makeTrack({ artist: gone, album: goneAlbum });
    await gone.destroy();

    for (const album of [draft, empty, goneAlbum]) {
      expect((await get(`/api/albums/${album.id}`)).status).toBe(404);
    }
  });
});

describe('GET /api/albums', () => {
  it('показывает только альбомы с опубликованными треками, trackCount считает только их', async () => {
    const artist = await makeArtist();
    const full = await makeAlbum(artist, { title: 'Полный' });
    await makeTrack({ artist, album: full });
    await makeTrack({ artist, album: full });
    await makeTrack({ artist, album: full, status: 'pending_moderation' });
    await makeAlbum(artist, { title: 'Пустой' });
    const draft = await makeAlbum(artist, { title: 'Черновик' });
    await makeTrack({ artist, album: draft, status: 'processing' });

    const res = await get('/api/albums');

    expect(res.status).toBe(200);
    expect(titles(res.body.data)).toEqual(['Полный']);
    expect(res.body.data[0].trackCount).toBe(2);
    expect(res.body.meta).toEqual({ page: 1, limit: 20, total: 1 });
  });

  it('фильтр по артисту (slug) и скрытие альбомов удалённого артиста', async () => {
    const a1 = await makeArtist({ slug: 'a1' });
    const a2 = await makeArtist({ slug: 'a2' });
    const gone = await makeArtist({ slug: 'gone' });
    for (const [artist, title] of [
      [a1, 'A1-альбом'],
      [a2, 'A2-альбом'],
      [gone, 'Удалённый'],
    ] as const) {
      await makeTrack({ artist, album: await makeAlbum(artist, { title }) });
    }
    await gone.destroy();

    const all = await get('/api/albums?sort=title');
    const byArtist = await get('/api/albums?artist=a1');
    const byGone = await get('/api/albums?artist=gone');
    const unknown = await get('/api/albums?artist=zzz');

    expect(titles(all.body.data)).toEqual(['A1-альбом', 'A2-альбом']);
    expect(all.body.meta.total).toBe(2);
    expect(titles(byArtist.body.data)).toEqual(['A1-альбом']);
    expect(byGone.body.data).toEqual([]);
    expect(unknown.body.data).toEqual([]);
  });

  it('сортировки: new (по умолчанию), release, title; пагинация со total', async () => {
    const artist = await makeArtist();
    const specs: [string, string | null, Date][] = [
      ['Б', '2020-05-05', new Date('2024-01-01')],
      ['А', '2023-01-01', new Date('2024-03-01')],
      ['В', null, new Date('2024-02-01')],
    ];
    for (const [title, releaseDate, createdAt] of specs) {
      await makeTrack({
        artist,
        album: await makeAlbum(artist, { title, releaseDate, createdAt }),
      });
    }

    const byNew = await get('/api/albums');
    const byRelease = await get('/api/albums?sort=release');
    const byTitle = await get('/api/albums?sort=title');
    const page2 = await get('/api/albums?sort=title&limit=2&page=2');

    expect(titles(byNew.body.data)).toEqual(['А', 'В', 'Б']);
    expect(titles(byRelease.body.data)).toEqual(['А', 'Б', 'В']);
    expect(titles(byTitle.body.data)).toEqual(['А', 'Б', 'В']);
    expect(titles(page2.body.data)).toEqual(['В']);
    expect(page2.body.meta).toEqual({ page: 2, limit: 2, total: 3 });
  });

  it('AlbumDto: releaseDate - строка YYYY-MM-DD или null, coverUrl - null без обложки', async () => {
    const artist = await makeArtist({ name: 'Волна', slug: 'volna' });
    const album = await makeAlbum(artist, { title: 'X', releaseDate: '2024-02-29' });
    await makeTrack({ artist, album });

    const res = await get('/api/albums');

    expect(res.body.data[0]).toEqual({
      id: album.id,
      title: 'X',
      coverUrl: null,
      coverThumbUrl: null,
      releaseDate: '2024-02-29',
      type: 'album',
      trackCount: 1,
      artist: { id: artist.id, name: 'Волна', slug: 'volna' },
    });
  });

  it('невалидные параметры - 400', async () => {
    for (const q of ['limit=100', 'page=0', 'sort=popular', 'artist=']) {
      const res = await get(`/api/albums?${q}`);
      expect(res.status, q).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    }
  });
});

describe('GET /api/artists', () => {
  it('popular (по умолчанию): по сумме play_count видимых треков; name - по алфавиту', async () => {
    const loud = await makeArtist({ name: 'Громкий' });
    const quiet = await makeArtist({ name: 'Тихий' });
    const middle = await makeArtist({ name: 'Альфа' });
    await makeTrack({ artist: loud, playCount: 70 });
    await makeTrack({ artist: loud, playCount: 50 });
    await makeTrack({ artist: middle, playCount: 100 });
    await makeTrack({ artist: quiet, playCount: 1 });
    // непубликованный трек не добавляет популярности
    await makeTrack({ artist: quiet, playCount: 10_000, status: 'processing' });

    const popular = await get('/api/artists');
    const byName = await get('/api/artists?sort=name');

    expect(names(popular.body.data)).toEqual(['Громкий', 'Альфа', 'Тихий']);
    expect(names(byName.body.data)).toEqual(['Альфа', 'Громкий', 'Тихий']);
    expect(popular.body.meta).toEqual({ page: 1, limit: 20, total: 3 });
  });

  it('feat-участие считается: гость попадает в список и в trackCount', async () => {
    const main = await makeArtist({ name: 'Главный' });
    const guest = await makeArtist({ name: 'Гость' });
    await makeTrack({ artists: [{ artist: main }, { artist: guest, role: 'feat' }], playCount: 5 });

    const res = await get('/api/artists');

    expect(res.body.meta.total).toBe(2);
    expect(res.body.data.map((a: ArtistDto) => a.trackCount)).toEqual([1, 1]);
  });

  it('скрыты удалённые артисты и артисты без опубликованных треков', async () => {
    const visible = await makeArtist({ name: 'Виден' });
    await makeTrack({ artist: visible });
    await makeArtist({ name: 'Без треков' });
    const draft = await makeArtist({ name: 'Черновик' });
    await makeTrack({ artist: draft, status: 'pending_moderation' });
    const gone = await makeArtist({ name: 'Удалён' });
    await makeTrack({ artist: gone });
    await gone.destroy();

    const res = await get('/api/artists');

    expect(names(res.body.data)).toEqual(['Виден']);
    expect(res.body.meta.total).toBe(1);
  });

  it('ArtistDto и пагинация', async () => {
    for (let i = 1; i <= 5; i++) {
      await makeTrack({
        artist: await makeArtist({ name: `Артист ${i}`, bio: 'био', avatarUrl: 'https://x/a.jpg' }),
      });
    }

    const res = await get('/api/artists?sort=name&limit=2&page=3');

    expect(res.body.data).toHaveLength(1);
    expect(res.body.meta).toEqual({ page: 3, limit: 2, total: 5 });
    expect(res.body.data[0]).toMatchObject({
      name: 'Артист 5',
      bio: 'био',
      avatarUrl: 'https://x/a.jpg',
      trackCount: 1,
    });
    expect(Object.keys(res.body.data[0]).sort()).toEqual(
      ['avatarUrl', 'bio', 'id', 'name', 'slug', 'trackCount'].sort(),
    );
  });

  it('невалидные параметры - 400', async () => {
    expect((await get('/api/artists?sort=new')).status).toBe(400);
    expect((await get('/api/artists?limit=51')).status).toBe(400);
  });
});

describe('GET /api/artists/:slug', () => {
  it('артист с топ-10 треков по play_count, альбомами и числом подписчиков', async () => {
    const artist = await makeArtist({ name: 'Волна', slug: 'volna', bio: 'Инди' });
    const old = await makeAlbum(artist, { title: 'Старый', releaseDate: '2020-01-01' });
    const fresh = await makeAlbum(artist, { title: 'Свежий', releaseDate: '2025-01-01' });
    const undated = await makeAlbum(artist, { title: 'Без даты', releaseDate: null });
    const hiddenAlbum = await makeAlbum(artist, { title: 'Не опубликован' });
    for (let i = 1; i <= 12; i++) {
      await makeTrack({
        title: `Хит ${i}`,
        artist,
        playCount: i * 10,
        album: i % 3 === 0 ? old : i % 3 === 1 ? fresh : undated,
      });
    }
    await makeTrack({
      title: 'Черновик',
      artist,
      playCount: 99_999,
      status: 'processing',
      album: hiddenAlbum,
    });
    const other = await makeArtist({ slug: 'other' });
    await makeTrack({ title: 'Чужой хит', artist: other, playCount: 5000 });
    const f1 = await createDbUser({ email: 'f1@example.com', username: 'f1' });
    const f2 = await createDbUser({ email: 'f2@example.com', username: 'f2' });
    await Follow.bulkCreate([
      { followerId: f1.id, artistId: artist.id },
      { followerId: f2.id, artistId: artist.id },
    ]);

    const res = await get('/api/artists/volna');

    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('public, max-age=60');
    const data = res.body.data;
    expect(data).toMatchObject({
      id: artist.id,
      name: 'Волна',
      slug: 'volna',
      bio: 'Инди',
      avatarUrl: null,
      trackCount: 12,
      followersCount: 2,
    });
    expect(data.topTracks).toHaveLength(10);
    expect(titles(data.topTracks).slice(0, 3)).toEqual(['Хит 12', 'Хит 11', 'Хит 10']);
    expect(data.topTracks.map((t: TrackDto) => t.playCount)).toEqual([
      120, 110, 100, 90, 80, 70, 60, 50, 40, 30,
    ]);
    expect(titles(data.albums)).toEqual(['Свежий', 'Старый', 'Без даты']);
    expect(data.albums.map((a: AlbumDto) => a.trackCount)).toEqual([4, 4, 4]);
  });

  it('feat-треки попадают в топ артиста', async () => {
    const main = await makeArtist({ slug: 'main' });
    const guest = await makeArtist({ slug: 'guest' });
    await makeTrack({
      title: 'Дуэт',
      artists: [{ artist: main }, { artist: guest, role: 'feat' }],
      playCount: 3,
    });

    const res = await get('/api/artists/guest');

    expect(titles(res.body.data.topTracks)).toEqual(['Дуэт']);
    expect(res.body.data.trackCount).toBe(1);
  });

  it('артист без опубликованных треков: 200, пустые topTracks и albums', async () => {
    const artist = await makeArtist({ slug: 'newbie' });
    await makeTrack({ artist, status: 'processing' });

    const res = await get('/api/artists/newbie');

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      slug: 'newbie',
      trackCount: 0,
      followersCount: 0,
      topTracks: [],
      albums: [],
    });
  });

  it('несуществующий и мягко удалённый артист - 404', async () => {
    const artist = await makeArtist({ slug: 'gone' });
    await makeTrack({ artist });
    await artist.destroy();

    for (const slug of ['gone', 'nobody']) {
      const res = await get(`/api/artists/${slug}`);
      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe('NOT_FOUND');
      expect(res.headers['cache-control']).toBeUndefined();
    }
  });

  it('slug с кириллицей и пробелом ищется как есть; NUL в slug - 400', async () => {
    await makeArtist({ slug: 'мумий тролль' });

    expect((await get(`/api/artists/${encodeURIComponent('мумий тролль')}`)).status).toBe(200);
    expect((await get('/api/artists/a%00b')).status).toBe(400);
  });
});

describe('GET /api/genres', () => {
  it('жанры с количеством опубликованных видимых треков, по алфавиту; пустые скрыты', async () => {
    const rock = await makeGenre('Рок', 'rock');
    const jazz = await makeGenre('Джаз', 'jazz');
    const pop = await makeGenre('Поп', 'pop');
    await makeGenre('Пустой', 'empty');
    const artist = await makeArtist();
    for (let i = 0; i < 3; i++) await makeTrack({ artist, genres: [rock] });
    await makeTrack({ artist, genres: [rock, jazz] });
    await makeTrack({ artist, genres: [rock], status: 'rejected' });
    // жанр только с неопубликованным треком
    await makeTrack({ artist, genres: [pop], status: 'processing' });
    // жанр только с треком удалённого артиста
    const gone = await makeArtist();
    const hidden = await makeGenre('Скрытый', 'hidden');
    await makeTrack({ artist: gone, genres: [hidden] });
    await gone.destroy();

    const res = await get('/api/genres?all=1');

    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('public, max-age=60');
    expect(res.body.data).toEqual([
      { id: jazz.id, slug: 'jazz', name: 'Джаз', trackCount: 1 },
      { id: rock.id, slug: 'rock', name: 'Рок', trackCount: 4 },
    ]);
    expect(res.body.meta).toEqual({ total: 2 });

    // по умолчанию жанры, где меньше 3 видимых треков, скрыты
    const byDefault = await get('/api/genres');
    expect(byDefault.body.data).toEqual([
      { id: rock.id, slug: 'rock', name: 'Рок', trackCount: 4 },
    ]);
    expect(byDefault.body.meta).toEqual({ total: 1 });
  });

  it('пустая БД - пустой список', async () => {
    const res = await get('/api/genres');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ data: [], meta: { total: 0 } });
  });

  it('счётчик жанра согласован с total у /genres/:slug/tracks', async () => {
    const rock = await makeGenre('Рок', 'rock');
    const artist = await makeArtist();
    await makeManyTracks(5, artist);
    await makeTrack({ artist, genres: [rock] });
    await makeTrack({ artist, genres: [rock] });
    await makeTrack({ artist, genres: [rock] });

    const genres = await get('/api/genres');
    const tracks = await get('/api/genres/rock/tracks');

    expect(genres.body.data[0].trackCount).toBe(tracks.body.meta.total);
  });
});
