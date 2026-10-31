import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { SearchResultDto } from '@volna/shared';
import { sequelize } from '../src/models/index.js';
import { truncateAll } from './setup/helpers.js';
import { makeApp } from './setup/auth-helpers.js';
import { makeAlbum, makeArtist, makeTrack } from './setup/catalog-factories.js';

const app = makeApp();

function search(q: string, extra = '') {
  return request(app).get(`/api/search?q=${encodeURIComponent(q)}${extra}`);
}
const titles = (items: { title: string }[] = []) => items.map((i) => i.title);
const names = (items: { name: string }[] = []) => items.map((i) => i.name);

beforeEach(async () => {
  await truncateAll(sequelize);
});

afterAll(async () => {
  await sequelize.close();
});

describe('US-11: поиск - полнотекстовый (русская морфология)', () => {
  it('«песни» находит «Песня о любви» (разные формы слова)', async () => {
    await makeTrack({ title: 'Песня о любви' });
    await makeTrack({ title: 'Совсем другое' });

    const res = await search('песни', '&type=track');

    expect(res.status).toBe(200);
    expect(titles(res.body.data.tracks)).toEqual(['Песня о любви']);
  });

  it('обратная форма: «песня» находит «Песни ночи»; «летаю» находит «Летать»-однокоренные формы слова', async () => {
    await makeTrack({ title: 'Песни ночи' });
    await makeTrack({ title: 'Они летали' });

    expect(titles((await search('песня', '&type=track')).body.data.tracks)).toEqual(['Песни ночи']);
    expect(titles((await search('летал', '&type=track')).body.data.tracks)).toEqual(['Они летали']);
  });

  it('регистр запроса и названия не важен', async () => {
    await makeTrack({ title: 'ЛЕТАТЬ' });

    for (const q of ['летать', 'ЛЕТАТЬ', 'ЛеТаТь']) {
      expect(titles((await search(q, '&type=track')).body.data.tracks), q).toEqual(['ЛЕТАТЬ']);
    }
  });

  it('несколько слов: порядок слов не важен, находится трек, где есть слова запроса', async () => {
    await makeTrack({ title: 'Синяя птица над городом' });
    await makeTrack({ title: 'Красная птица' });

    const res = await search('городом птица', '&type=track');

    expect(titles(res.body.data.tracks)[0]).toBe('Синяя птица над городом');
  });
});

describe('US-11: поиск - триграммы (префиксы и опечатки)', () => {
  it('префикс «лета» (с обрезанным окончанием) находит трек «Летать»', async () => {
    const artist = await makeArtist({ name: 'Волна' });
    await makeTrack({ title: 'Летать', artist });
    await makeTrack({ title: 'Дождь', artist });

    const res = await search('лета', '&type=track');

    expect(titles(res.body.data.tracks)).toEqual(['Летать']);
  });

  it('опечатка в 1 символ: «летат» и «лктать» находят «Летать»', async () => {
    await makeTrack({ title: 'Летать' });

    for (const q of ['летат', 'лктать', 'летаьт']) {
      expect(titles((await search(q, '&type=track')).body.data.tracks), q).toEqual(['Летать']);
    }
  });

  it('«моцарт» (любой регистр) находит артиста «Моцарт»; опечатка «моцрат» - тоже', async () => {
    await makeTrack({ artist: await makeArtist({ name: 'Моцарт', slug: 'mozart' }) });
    await makeTrack({ artist: await makeArtist({ name: 'Бах', slug: 'bach' }) });

    for (const q of ['моцарт', 'МОЦАРТ', 'моцрат', 'моцар']) {
      const res = await search(q, '&type=artist');
      expect(names(res.body.data.artists), q).toEqual(['Моцарт']);
    }
  });

  it('транслитерация: «нирвана» (кириллица) находит артиста «Nirvana» и альбом Nevermind-артиста', async () => {
    const nirvana = await makeArtist({ name: 'Nirvana', slug: 'nirvana' });
    const album = await makeAlbum(nirvana, { title: 'Nirvana Unplugged' });
    await makeTrack({ artist: nirvana, album });
    await makeTrack({ artist: await makeArtist({ name: 'Кино', slug: 'kino' }) });

    const res = await search('нирвана', '&type=artist,album');

    expect(names(res.body.data.artists)).toEqual(['Nirvana']);
    expect(titles(res.body.data.albums)).toEqual(['Nirvana Unplugged']);
    // латиницей - тоже
    expect(names((await search('nirvana', '&type=artist')).body.data.artists)).toEqual(['Nirvana']);
    // и «кино» (кириллица) находит себя
    expect(names((await search('кино', '&type=artist')).body.data.artists)).toEqual(['Кино']);
  });

  it('НЕ поддерживается: латинский запрос не находит кириллическое имя (обратной транслитерации нет)', async () => {
    await makeTrack({ artist: await makeArtist({ name: 'Нирвана', slug: 'nirvana-ru' }) });

    const res = await search('nirvana', '&type=artist');

    expect(res.status).toBe(200);
    expect(res.body.data.artists).toEqual([]);
  });

  it('НЕ поддерживается: неверная раскладка клавиатуры («ьщгфкн»)', async () => {
    await makeTrack({ artist: await makeArtist({ name: 'Моцарт' }) });

    const res = await search('vjwfhn', '&type=artist');

    expect(res.body.data.artists).toEqual([]);
  });

  it('короткие запросы: 1-2 символа работают как префикс слова, а не как «окончание»', async () => {
    await makeTrack({ title: 'Летать' });
    await makeTrack({ title: 'Поле' });
    await makeTrack({ title: 'Ночь' });

    expect(titles((await search('л', '&type=track')).body.data.tracks)).toEqual(['Летать']);
    expect(titles((await search('ле', '&type=track')).body.data.tracks)).toEqual(['Летать']);
  });

  it('слишком непохожие слова не находятся', async () => {
    await makeTrack({ title: 'Летать' });
    await makeTrack({ artist: await makeArtist({ name: 'Моцарт' }) });

    const res = await search('xyzzy');

    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ tracks: [], albums: [], artists: [] });
  });
});

describe('US-11: параметр type и формат ответа', () => {
  async function seed() {
    const artist = await makeArtist({ name: 'Волна', slug: 'volna' });
    const album = await makeAlbum(artist, { title: 'Волна' });
    const track = await makeTrack({ title: 'Волна', artist, album });
    return { artist, album, track };
  }

  it('без type - три группы в порядке tracks, albums, artists', async () => {
    const { artist, album, track } = await seed();

    const res = await search('волна');

    expect(res.status).toBe(200);
    expect(Object.keys(res.body.data)).toEqual(['tracks', 'albums', 'artists']);
    expect(res.body.data.tracks[0].id).toBe(track.id);
    expect(res.body.data.albums[0].id).toBe(album.id);
    expect(res.body.data.artists[0].id).toBe(artist.id);
    expect(res.body.meta).toEqual({ q: 'волна', limit: 10 });
    expect(res.headers['cache-control']).toBe('public, max-age=60');
  });

  it('type=track,artist - только эти группы', async () => {
    await seed();

    const res = await search('волна', '&type=track,artist');

    expect(Object.keys(res.body.data)).toEqual(['tracks', 'artists']);
  });

  it('type=album, дубли и повторяющийся параметр', async () => {
    await seed();

    expect(Object.keys((await search('волна', '&type=album')).body.data)).toEqual(['albums']);
    expect(Object.keys((await search('волна', '&type=album,album')).body.data)).toEqual(['albums']);
    expect(Object.keys((await search('волна', '&type=artist&type=track')).body.data)).toEqual([
      'tracks',
      'artists',
    ]);
  });

  it.each(['playlist', 'tracks', 'TRACK', '', 'track,', 'track,playlist', 'all'])(
    'неизвестный/пустой type=%j - 400 VALIDATION_ERROR',
    async (type) => {
      const res = await search('волна', `&type=${encodeURIComponent(type)}`);

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
      expect(res.body.error.details[0].field).toMatch(/^type/);
    },
  );

  it('DTO в поиске те же, что в каталоге (TrackDto, AlbumDto, ArtistDto)', async () => {
    const { track } = await seed();

    const res = await search('волна');
    const found = res.body.data as SearchResultDto;

    expect(found.tracks?.[0]).toMatchObject({
      id: track.id,
      streamUrl: `/api/tracks/${track.id}/stream`,
      artists: [{ slug: 'volna', role: 'main' }],
    });
    expect(found.albums?.[0]).toMatchObject({ trackCount: 1, artist: { slug: 'volna' } });
    expect(found.artists?.[0]).toMatchObject({ slug: 'volna', trackCount: 1 });
  });

  it('limit ограничивает каждую группу; по умолчанию 10', async () => {
    const artist = await makeArtist({ name: 'Остров' });
    for (let i = 0; i < 12; i++) await makeTrack({ title: `Остров ${i}`, artist });

    const byDefault = await search('остров', '&type=track');
    const limited = await search('остров', '&type=track&limit=3');
    const max = await search('остров', '&type=track&limit=50');

    expect(byDefault.body.data.tracks).toHaveLength(10);
    expect(limited.body.data.tracks).toHaveLength(3);
    expect(limited.body.meta.limit).toBe(3);
    expect(max.body.data.tracks).toHaveLength(12);
  });

  it.each(['limit=0', 'limit=51', 'limit=abc', 'limit=-1'])('невалидный %s - 400', async (q) => {
    const res = await search('волна', `&${q}`);

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });
});

describe('US-11: валидация q', () => {
  it.each([
    ['отсутствует', '/api/search'],
    ['пустой', '/api/search?q='],
    ['только пробелы', '/api/search?q=%20%20%20'],
    ['пробелы и табуляция', '/api/search?q=%20%09%20'],
    ['101 символ', `/api/search?q=${'а'.repeat(101)}`],
    ['NUL-символ', '/api/search?q=%00'],
    ['NUL внутри слова', '/api/search?q=ab%00cd'],
    ['повторяющийся q', '/api/search?q=a&q=b'],
  ])('q %s - 400 VALIDATION_ERROR', async (_name, url) => {
    const res = await request(app).get(url);

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(res.body.error.details.map((d: { field: string }) => d.field)).toContain('q');
    expect(res.headers['cache-control']).toBeUndefined();
  });

  it('q из 100 символов допустим; q обрезается по краям (trim) и это видно в meta.q', async () => {
    expect((await search('а'.repeat(100))).status).toBe(200);

    const res = await search('   песня   ');
    expect(res.status).toBe(200);
    expect(res.body.meta.q).toBe('песня');
  });

  it('q из 1 символа допустим', async () => {
    const res = await search('а');

    expect(res.status).toBe(200);
  });

  it('служебные символы SQL и tsquery не ломают запрос и не дают 500', async () => {
    await makeTrack({ title: "Rock 'n' Roll" });

    for (const q of [
      "'; DROP TABLE tracks; --",
      '%',
      '_',
      '\\',
      '"',
      '""',
      '-',
      '&|!()<>:*',
      'a:b',
      ':q',
      '{{x}}',
      '😀',
      "rock 'n' roll",
    ]) {
      const res = await search(q);
      expect(res.status, q).toBe(200);
    }
    const res = await search("rock 'n' roll", '&type=track');
    expect(titles(res.body.data.tracks)).toEqual(["Rock 'n' Roll"]);
  });
});

describe('US-11: видимость в поиске', () => {
  it('неопубликованные треки и их альбомы/артисты не возвращаются', async () => {
    const draftArtist = await makeArtist({ name: 'Секретный', slug: 'secret' });
    const draftAlbum = await makeAlbum(draftArtist, { title: 'Секретный альбом' });
    for (const status of ['processing', 'pending_moderation', 'rejected'] as const) {
      await makeTrack({
        title: `Секретный ${status}`,
        status,
        artist: draftArtist,
        album: draftAlbum,
      });
    }
    await makeTrack({ title: 'Секретный открытый' });

    const res = await search('секретный');

    expect(titles(res.body.data.tracks)).toEqual(['Секретный открытый']);
    expect(res.body.data.albums).toEqual([]);
    expect(res.body.data.artists).toEqual([]);
  });

  it('мягко удалённый артист: сам, его альбомы и треки не находятся', async () => {
    const gone = await makeArtist({ name: 'Призрак', slug: 'ghost' });
    const album = await makeAlbum(gone, { title: 'Призрак альбом' });
    await makeTrack({ title: 'Призрак трек', artist: gone, album });
    const alive = await makeArtist({ name: 'Призрачный', slug: 'ghostly' });
    await makeTrack({ title: 'Другой', artist: alive });
    await gone.destroy();

    const res = await search('призрак');

    // трек живого артиста «Призрачный» находится по имени артиста; треки удалённого - нет
    expect(titles(res.body.data.tracks)).toEqual(['Другой']);
    expect(titles(res.body.data.albums)).toEqual([]);
    expect(names(res.body.data.artists)).toEqual(['Призрачный']);
  });

  it('артист без опубликованных треков в поиске не показывается', async () => {
    await makeArtist({ name: 'Одинокий' });

    const res = await search('одинокий', '&type=artist');

    expect(res.body.data.artists).toEqual([]);
  });

  it('запрос без результатов - 200 с пустыми группами', async () => {
    const res = await search('ничего такого нет');

    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ tracks: [], albums: [], artists: [] });
  });
});

describe('US-11: ранжирование', () => {
  it('точное название > начало названия > совпадение внутри > нечёткое', async () => {
    const artist = await makeArtist();
    await makeTrack({ title: 'Любовь', artist });
    await makeTrack({ title: 'Любовь без границ', artist });
    await makeTrack({ title: 'Первая любовь', artist });
    await makeTrack({ title: 'Любови', artist }); // опечатка/форма

    const res = await search('любовь', '&type=track');

    const found = titles(res.body.data.tracks);
    expect(found[0]).toBe('Любовь');
    expect(found.indexOf('Любовь без границ')).toBeLessThan(found.indexOf('Первая любовь'));
    expect(found).toHaveLength(4);
  });

  it('при равной релевантности выше трек с большим play_count', async () => {
    const artist = await makeArtist();
    await makeTrack({ title: 'Дорога', artist, playCount: 1 });
    await makeTrack({ title: 'Дорога', artist, playCount: 50 });
    await makeTrack({ title: 'Дорога', artist, playCount: 10 });

    const res = await search('дорога', '&type=track');

    expect(res.body.data.tracks.map((t: { playCount: number }) => t.playCount)).toEqual([
      50, 10, 1,
    ]);
  });

  it('точное совпадение артиста выше нечёткого', async () => {
    await makeTrack({ artist: await makeArtist({ name: 'Волна 2' }) });
    await makeTrack({ artist: await makeArtist({ name: 'Волна' }) });
    await makeTrack({ artist: await makeArtist({ name: 'Волны' }) });

    const res = await search('волна', '&type=artist');

    expect(names(res.body.data.artists)[0]).toBe('Волна');
    expect(res.body.data.artists).toHaveLength(3);
  });
});
