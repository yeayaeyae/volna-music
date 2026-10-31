// QA недели 3: каталог и поиск. Независимые проверки граничных случаев (US-09, US-10, US-11, US-23, API.md «Catalog и Search»).
// DEFECT-W3-xx: найденные дефекты исправлены, тесты-маркеры снаружи it.fails (обычные зелёные тесты).
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { AlbumDto, ArtistDto, TrackDto } from '@volna/shared';
import { Track, TrackArtist, sequelize } from '../../src/models/index.js';
import { makeApp } from '../setup/auth-helpers.js';
import {
  makeAlbum,
  makeArtist,
  makeGenre,
  makeManyTracks,
  makeTrack,
} from '../setup/catalog-factories.js';
import { truncateAll } from '../setup/helpers.js';

const app = makeApp();
const get = (url: string) => request(app).get(url);
const ids = (items: { id: number }[]) => items.map((i) => i.id);

beforeEach(async () => {
  await truncateAll(sequelize);
});

afterAll(async () => {
  await sequelize.close();
});

describe('видимость: обходные пути', () => {
  it('трек, у которого есть только feat-артист (нет main), нигде не виден', async () => {
    const guest = await makeArtist({ slug: 'guest-only' });
    const t = await makeTrack({ artists: [{ artist: guest, role: 'feat' }], title: 'Сирота' });

    expect((await get('/api/tracks')).body.meta.total).toBe(0);
    expect((await get(`/api/tracks/${t.id}`)).status).toBe(404);
    expect((await get('/api/search?q=Сирота&type=track')).body.data.tracks).toEqual([]);
    expect((await get('/api/artists')).body.data).toEqual([]);
  });

  it('мягко удалённый артист: страница, фильтр треков, альбомы, поиск и жанры скрыты согласованно', async () => {
    const rock = await makeGenre('Рок', 'rock');
    const gone = await makeArtist({ name: 'Удалённый', slug: 'gone' });
    const alive = await makeArtist({ name: 'Живой', slug: 'alive' });
    const album = await makeAlbum(gone, { title: 'Альбом удалённого' });
    await makeTrack({ artist: gone, album, genres: [rock], title: 'Трек удалённого' });
    await makeTrack({ artist: alive, genres: [rock], title: 'Трек живого' });
    await gone.destroy();

    expect((await get('/api/artists/gone')).status).toBe(404);
    expect((await get('/api/tracks?artist=gone')).body.data).toEqual([]);
    expect((await get('/api/albums?artist=gone')).body.data).toEqual([]);
    expect((await get(`/api/albums/${album.id}`)).status).toBe(404);
    expect((await get('/api/search?q=удалённого')).body.data).toEqual({
      tracks: [],
      albums: [],
      artists: [],
    });
    const genres = (await get('/api/genres?all=1')).body;
    expect(genres.data).toHaveLength(1);
    expect(genres.data[0].trackCount).toBe(1);
    const rockTracks = (await get('/api/genres/rock/tracks')).body;
    expect(rockTracks.meta.total).toBe(1);
    expect(rockTracks.data[0].title).toBe('Трек живого');
    const home = (await get('/api/home')).body.data;
    expect(home.newAlbums).toEqual([]);
    expect(ids(home.popularArtists)).toHaveLength(1);
  });

  it('альбом, у которого все треки сняты/не опубликованы, - 404 по id и нет в списках, даже с обложкой и датой', async () => {
    const a = await makeArtist();
    const album = await makeAlbum(a, {
      title: 'Пустой',
      coverKey: 'demo/x.svg',
      releaseDate: '2025-01-01',
    });
    await makeTrack({ artist: a, album, status: 'pending_moderation' });
    await makeTrack({ artist: a, album, status: 'rejected' });
    await makeTrack({ artist: a, album, status: 'processing' });

    expect((await get(`/api/albums/${album.id}`)).status).toBe(404);
    expect((await get('/api/albums')).body.data).toEqual([]);
    expect((await get('/api/search?q=Пустой&type=album')).body.data.albums).toEqual([]);
  });

  it('GET /albums/:id отдаёт trackCount и tracks только по видимым трекам (3 из 5)', async () => {
    const a = await makeArtist();
    const album = await makeAlbum(a);
    await makeTrack({ artist: a, album, trackNumber: 2 });
    await makeTrack({ artist: a, album, trackNumber: 1 });
    await makeTrack({ artist: a, album, trackNumber: 3 });
    await makeTrack({ artist: a, album, status: 'rejected', trackNumber: 4 });
    await makeTrack({ artist: a, album, status: 'processing', trackNumber: 5 });

    const res = await get(`/api/albums/${album.id}`);
    expect(res.body.data.trackCount).toBe(3);
    expect(res.body.data.tracks.map((t: TrackDto) => t.trackNumber)).toEqual([1, 2, 3]);
  });

  // DEFECT-W3-01
  it('DEFECT-W3-01: ссылки TrackDto.album/coverUrl не ведут на скрытый альбом (альбом удалённого артиста, трек живого)', async () => {
    const gone = await makeArtist({ slug: 'compil-gone' });
    const alive = await makeArtist({ slug: 'compil-alive' });
    const compilation = await makeAlbum(gone, { title: 'Сборник', coverKey: 'demo/c.svg' });
    const t = await makeTrack({ artist: alive, album: compilation });
    await gone.destroy();

    expect((await get(`/api/albums/${compilation.id}`)).status).toBe(404);
    const dto = (await get(`/api/tracks/${t.id}`)).body.data as TrackDto;
    // ожидается: трек остаётся видимым, но не ссылается на недоступную страницу альбома
    expect(dto.album).toBeUndefined();
  });

  it('жанр без видимых треков скрыт в /genres, но /genres/:slug/tracks даёт 200 и пустой список', async () => {
    const g = await makeGenre('Джаз', 'jazz');
    await makeTrack({ genres: [g], status: 'rejected' });
    expect((await get('/api/genres')).body.data).toEqual([]);
    const res = await get('/api/genres/jazz/tracks');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ data: [], meta: { page: 1, limit: 20, total: 0 } });
  });

  it('popular-артисты: play_count скрытых треков в сумму не входит', async () => {
    const a = await makeArtist({ name: 'А-скрытый-хит', slug: 'a' });
    const b = await makeArtist({ name: 'Б-видимый', slug: 'b' });
    await makeTrack({ artist: a, playCount: 5 });
    await makeTrack({ artist: a, playCount: 100000, status: 'rejected' });
    await makeTrack({ artist: b, playCount: 10 });

    const res = await get('/api/artists?sort=popular');
    expect(res.body.data.map((x: ArtistDto) => x.slug)).toEqual(['b', 'a']);
    expect(res.body.data.map((x: ArtistDto) => x.trackCount)).toEqual([1, 1]);
  });
});

describe('пагинация на границах', () => {
  it('55 треков: limit=50 → 50 + 5 на второй странице, total везде 55; limit=51 и page=100001 → 400', async () => {
    await makeManyTracks(55, await makeArtist());

    const p1 = await get('/api/tracks?limit=50&page=1');
    const p2 = await get('/api/tracks?limit=50&page=2');
    const p3 = await get('/api/tracks?limit=50&page=3');
    expect([p1.body.data.length, p2.body.data.length, p3.body.data.length]).toEqual([50, 5, 0]);
    expect([p1, p2, p3].map((r) => r.body.meta.total)).toEqual([55, 55, 55]);
    expect(new Set([...ids(p1.body.data), ...ids(p2.body.data)]).size).toBe(55);

    expect((await get('/api/tracks?limit=51')).status).toBe(400);
    expect((await get('/api/tracks?page=100000')).status).toBe(200);
    expect((await get('/api/tracks?page=100001')).status).toBe(400);
  });

  it('последняя неполная страница и ровное деление: 40 треков по 20 → страница 3 пуста', async () => {
    await makeManyTracks(40, await makeArtist());
    expect((await get('/api/tracks?limit=20&page=2')).body.data).toHaveLength(20);
    const third = await get('/api/tracks?limit=20&page=3');
    expect(third.status).toBe(200);
    expect(third.body).toEqual({ data: [], meta: { page: 3, limit: 20, total: 40 } });
  });

  it.each([
    'limit=0',
    'limit=-1',
    'limit=',
    'limit=%20',
    'limit=NaN',
    'limit=Infinity',
    'page=0',
    'page=1.5',
  ])('мусор %s → 400, без Cache-Control', async (q) => {
    const res = await get(`/api/tracks?${q}`);
    expect(res.status).toBe(400);
    expect(res.headers['cache-control']).toBeUndefined();
  });

  // DEFECT-W3-02
  it('DEFECT-W3-02: нечисловые limit/page (0x10, 1e1, +5) отклоняются, а не приводятся молча', async () => {
    await makeManyTracks(3, await makeArtist());
    for (const q of ['limit=0x10', 'limit=1e1', 'limit=+5', 'page=0x1', 'limit=5.']) {
      const res = await get(`/api/tracks?${q}`);
      expect(res.status, q).toBe(400);
    }
  });

  it('вложенные/массивные ключи (limit[a]=1, page[]=1, sort[]=new) трактуются как неизвестные параметры: 200 и значения по умолчанию', async () => {
    await makeManyTracks(3, await makeArtist());
    for (const q of [
      'limit[a]=1',
      'page[]=1',
      'sort[]=new',
      'genre[]=a',
      'artist[x]=y',
      'album[]=1',
    ]) {
      const res = await get(`/api/tracks?${q}`);
      expect(res.status, q).toBe(200);
      expect(res.body.meta, q).toEqual({ page: 1, limit: 20, total: 3 });
    }
  });

  it('тот же набор страниц у /artists, /albums, /genres/:slug/tracks: границы limit и page', async () => {
    const g = await makeGenre('Поп', 'pop');
    for (let i = 0; i < 3; i++) {
      const a = await makeArtist();
      const al = await makeAlbum(a);
      await makeTrack({ artist: a, album: al, genres: [g] });
    }
    for (const base of ['/api/artists', '/api/albums', '/api/genres/pop/tracks']) {
      expect((await get(`${base}?limit=50`)).status, base).toBe(200);
      expect((await get(`${base}?limit=51`)).status, base).toBe(400);
      const far = await get(`${base}?page=99999&limit=2`);
      expect(far.status, base).toBe(200);
      expect(far.body.data).toEqual([]);
      expect(far.body.meta).toEqual({ page: 99999, limit: 2, total: 3 });
    }
  });
});

describe('сортировки стабильны при равных ключах (нет дублей и пропусков между страницами)', () => {
  /** Обходит все страницы с маленьким limit и возвращает id в порядке выдачи. */
  async function walk(url: string, limit = 7): Promise<number[]> {
    const out: number[] = [];
    for (let page = 1; page < 50; page++) {
      const res = await get(`${url}${url.includes('?') ? '&' : '?'}limit=${limit}&page=${page}`);
      expect(res.status).toBe(200);
      if (res.body.data.length === 0) break;
      out.push(...ids(res.body.data));
    }
    return out;
  }

  it('треки: одинаковые play_count, published_at и названия (разный регистр) - все 60 ровно по разу', async () => {
    const artist = await makeArtist();
    const same = new Date('2026-01-01T00:00:00Z');
    const created = [];
    for (let i = 0; i < 60; i++) {
      created.push(
        await makeTrack({
          artist,
          title: i % 2 === 0 ? 'Одинаковое' : 'ОДИНАКОВОЕ',
          playCount: 7,
          publishedAt: same,
        }),
      );
    }
    const all = created.map((t) => t.id);

    for (const sort of ['new', 'popular', 'title']) {
      const walked = await walk(`/api/tracks?sort=${sort}`);
      expect(walked.length, sort).toBe(60);
      expect(new Set(walked).size, sort).toBe(60);
      expect(
        [...walked].sort((x, y) => x - y),
        sort,
      ).toEqual([...all].sort((x, y) => x - y));
      // порядок не зависит от размера страницы
      expect(await walk(`/api/tracks?sort=${sort}`, 13), sort).toEqual(walked);
      expect(await walk(`/api/tracks?sort=${sort}`, 50), sort).toEqual(walked);
    }
    expect(await walk('/api/tracks?sort=popular')).toEqual([...all].sort((x, y) => y - x));
    expect(await walk('/api/tracks?sort=title')).toEqual([...all].sort((x, y) => x - y));
  });

  it('треки sort=new: published_at = null у части треков (берётся created_at), без дублей', async () => {
    const artist = await makeArtist();
    for (let i = 0; i < 25; i++) {
      await makeTrack({ artist, publishedAt: i % 3 === 0 ? null : new Date(2026, 0, 1 + (i % 4)) });
    }
    const walked = await walk('/api/tracks?sort=new', 4);
    expect(new Set(walked).size).toBe(25);
    expect(walked).toHaveLength(25);
  });

  it('альбомы: одинаковые created_at/release_date/названия', async () => {
    const created = new Date('2026-02-02T00:00:00Z');
    const made: number[] = [];
    for (let i = 0; i < 30; i++) {
      const a = await makeArtist();
      const al = await makeAlbum(a, {
        title: i % 2 ? 'Same' : 'SAME',
        releaseDate: i % 5 === 0 ? null : '2025-05-05',
        createdAt: created,
      });
      await makeTrack({ artist: a, album: al });
      made.push(al.id);
    }
    for (const sort of ['new', 'release', 'title']) {
      const walked = await walk(`/api/albums?sort=${sort}`, 4);
      expect(walked.length, sort).toBe(30);
      expect(new Set(walked).size, sort).toBe(30);
      expect(await walk(`/api/albums?sort=${sort}`, 11), sort).toEqual(walked);
    }
  });

  it('артисты: одинаковая популярность и одинаковые имена', async () => {
    const made: number[] = [];
    for (let i = 0; i < 30; i++) {
      const a = await makeArtist({ name: i % 2 ? 'Дубль' : 'ДУБЛЬ' });
      await makeTrack({ artist: a, playCount: 3 });
      made.push(a.id);
    }
    for (const sort of ['popular', 'name']) {
      const walked = await walk(`/api/artists?sort=${sort}`, 4);
      expect(walked.length, sort).toBe(30);
      expect(new Set(walked).size, sort).toBe(30);
      expect(await walk(`/api/artists?sort=${sort}`, 9), sort).toEqual(walked);
    }
  });

  it('жанр: sort=popular при равных play_count - стабильно по id', async () => {
    const g = await makeGenre('Рок', 'rock');
    const artist = await makeArtist();
    for (let i = 0; i < 18; i++) await makeTrack({ artist, genres: [g], playCount: 1 });
    const a = await walk('/api/genres/rock/tracks?sort=popular', 5);
    expect(new Set(a).size).toBe(18);
    expect(a).toEqual([...a].sort((x, y) => y - x));
  });

  it('новый трек, появившийся между запросами страниц, не создаёт дублей (оффсетная пагинация: допустим сдвиг, но не повтор внутри страницы)', async () => {
    const artist = await makeArtist();
    for (let i = 0; i < 10; i++) await makeTrack({ artist, playCount: i });
    const p1 = await get('/api/tracks?sort=popular&limit=5&page=1');
    expect(p1.status).toBe(200);
    await makeTrack({ artist, playCount: 100 });
    const p2 = await get('/api/tracks?sort=popular&limit=5&page=2');
    expect(new Set(ids(p2.body.data)).size).toBe(5);
    expect(p2.body.meta.total).toBe(11);
  });
});

describe('total и согласованность счётчиков', () => {
  it('/artists: total = число видимых артистов, items на всех страницах = total (feat, скрытые, удалённые)', async () => {
    const main = await makeArtist();
    const feat = await makeArtist();
    await makeTrack({ artists: [{ artist: main }, { artist: feat, role: 'feat' }] });
    const hiddenOnly = await makeArtist();
    await makeTrack({ artist: hiddenOnly, status: 'rejected' });
    const deleted = await makeArtist();
    await makeTrack({ artist: deleted });
    await deleted.destroy();
    for (let i = 0; i < 4; i++) await makeTrack({ artist: await makeArtist() });

    const first = await get('/api/artists?limit=2');
    const total = first.body.meta.total as number;
    let counted = 0;
    for (let p = 1; p <= Math.ceil(total / 2) + 1; p++) {
      counted += (await get(`/api/artists?limit=2&page=${p}`)).body.data.length;
    }
    expect(total).toBe(6);
    expect(counted).toBe(total);
  });

  it('GET /genres: trackCount каждого жанра = total у /genres/:slug/tracks', async () => {
    const [g1, g2] = [await makeGenre('Рок', 'rock'), await makeGenre('Поп', 'pop')];
    const a = await makeArtist();
    await makeTrack({ artist: a, genres: [g1, g2] });
    await makeTrack({ artist: a, genres: [g1] });
    await makeTrack({ artist: a, genres: [g2], status: 'rejected' });
    const deleted = await makeArtist();
    await makeTrack({ artist: deleted, genres: [g1] });
    await deleted.destroy();

    for (const g of (await get('/api/genres')).body.data as {
      slug: string;
      trackCount: number;
    }[]) {
      const res = await get(`/api/genres/${g.slug}/tracks`);
      expect(res.body.meta.total, g.slug).toBe(g.trackCount);
    }
  });

  it('home совпадает с первыми 12 элементами соответствующих списков', async () => {
    for (let i = 0; i < 15; i++) {
      const a = await makeArtist();
      const al = await makeAlbum(a);
      await makeTrack({ artist: a, album: al, playCount: i });
    }
    const home = (await get('/api/home')).body.data;
    expect(ids(home.newTracks)).toEqual(
      ids((await get('/api/tracks?sort=new&limit=12')).body.data),
    );
    expect(ids(home.popularTracks)).toEqual(
      ids((await get('/api/tracks?sort=popular&limit=12')).body.data),
    );
    expect(ids(home.newAlbums)).toEqual(
      ids((await get('/api/albums?sort=new&limit=12')).body.data),
    );
    expect(ids(home.popularArtists)).toEqual(
      ids((await get('/api/artists?sort=popular&limit=12')).body.data),
    );
    expect(home.newTracks).toHaveLength(12);
  });

  it('статус трека изменился после выдачи: следующий запрос уже не показывает его (кэша на сервере нет)', async () => {
    const t = await makeTrack({ title: 'Исчезающий' });
    expect((await get(`/api/tracks/${t.id}`)).status).toBe(200);
    await Track.update({ status: 'rejected' }, { where: { id: t.id } });
    expect((await get(`/api/tracks/${t.id}`)).status).toBe(404);
    expect((await get('/api/tracks')).body.meta.total).toBe(0);
  });
});

describe('Cache-Control', () => {
  it('успешные GET публичных ресурсов: public, max-age=60', async () => {
    const a = await makeArtist({ slug: 'cc' });
    const al = await makeAlbum(a);
    const g = await makeGenre('Рок', 'rock');
    const t = await makeTrack({ artist: a, album: al, genres: [g] });
    for (const url of [
      '/api/home',
      '/api/tracks',
      `/api/tracks/${t.id}`,
      '/api/albums',
      `/api/albums/${al.id}`,
      '/api/artists',
      '/api/artists/cc',
      '/api/genres',
      '/api/genres/rock/tracks',
      '/api/search?q=трек',
    ]) {
      const res = await get(url);
      expect(res.status, url).toBe(200);
      expect(res.headers['cache-control'], url).toBe('public, max-age=60');
    }
  });

  it('ошибки (400, 404, неизвестный маршрут, 404 пустого slug) не отдаются с Cache-Control', async () => {
    for (const [url, status] of [
      ['/api/tracks?limit=999', 400],
      ['/api/tracks/abc', 400],
      ['/api/tracks/99999', 404],
      ['/api/albums/99999', 404],
      ['/api/artists/nope', 404],
      ['/api/genres/nope/tracks', 404],
      ['/api/search?q=', 400],
      ['/api/search', 400],
      ['/api/search?q=a&type=playlist', 400],
      ['/api/nope', 404],
    ] as const) {
      const res = await get(url);
      expect(res.status, url).toBe(status);
      expect(res.headers['cache-control'], url).toBeUndefined();
      expect(res.body.error.code, url).toMatch(/^(VALIDATION_ERROR|NOT_FOUND)$/);
    }
  });

  it('условный GET по ETag даёт 304 с тем же Cache-Control', async () => {
    await makeTrack();
    const first = await get('/api/tracks');
    const etag = first.headers['etag'];
    expect(etag).toBeTruthy();
    const second = await get('/api/tracks').set('If-None-Match', etag as string);
    expect(second.status).toBe(304);
    expect(second.headers['cache-control']).toBe('public, max-age=60');
  });

  it('ошибка в ответе на запрос с Authorization тоже без кэша; успешный ответ не зависит от пользователя', async () => {
    const res = await get('/api/albums/777').set('Authorization', 'Bearer x');
    expect(res.status).toBe(404);
    expect(res.headers['cache-control']).toBeUndefined();
  });
});

describe('инъекции и спецсимволы в q и slug', () => {
  const NASTY = [
    "'; DROP TABLE tracks; --",
    "' OR '1'='1",
    '%',
    '%%',
    '_',
    '\\',
    '\\\\',
    '\\%',
    '"',
    "'",
    '`',
    '$1',
    '$$',
    '${7*7}',
    ':q',
    ':qAlt',
    ':limit',
    '?',
    '&type=track',
    '*',
    '()',
    '[]{}',
    '<script>alert(1)</script>',
    '../../etc/passwd',
    '‮',
    '​​',
    '😀',
    '👨‍👩‍👧‍👦',
    'ё',
    'İstanbul',
    'ß',
    '́',
    '�',
    '漢字',
    'عربى',
    'a'.repeat(100),
    'ж'.repeat(100),
    '-',
    '- -',
    '!!!',
    '"',
    'a or b',
    '-слово',
    '"кавычки',
    '<->',
    'a:*',
    '|&!',
    '\n',
    '\t',
    ' ',
  ];

  it.each(NASTY.map((q) => [JSON.stringify(q), q]))(
    'GET /search?q=%s - 200 или 400, но не 500; формат JSON',
    async (_label, q) => {
      await makeTrack({ title: 'Обычный трек' });
      const res = await get(`/api/search?q=${encodeURIComponent(q)}`);
      expect([200, 400], `status ${res.status}`).toContain(res.status);
      if (res.status === 200) {
        expect(res.body.data).toEqual(
          expect.objectContaining({ tracks: expect.any(Array), albums: expect.any(Array) }),
        );
      } else {
        expect(res.body.error.code).toBe('VALIDATION_ERROR');
      }
    },
  );

  it('SQL-метасимволы не расширяют выборку: %, _, \\ не работают как шаблоны, таблица цела', async () => {
    await makeTrack({ title: 'Альфа' });
    await makeTrack({ title: 'Бета' });
    await makeTrack({ title: '100% любви' });
    for (const q of ['%', '%%', '_', '__', '\\', "' OR 1=1 --"]) {
      const res = await get(`/api/search?q=${encodeURIComponent(q)}&type=track`);
      expect(res.status, q).toBe(200);
      const titles = (res.body.data.tracks as TrackDto[]).map((t) => t.title);
      expect(titles, q).not.toContain('Альфа');
      expect(titles, q).not.toContain('Бета');
    }
    expect((await get('/api/tracks')).body.meta.total).toBe(3);
  });

  it('q с именованным плейсхолдером (:limit, :qAlt, :threshold) используется как текст, а не подставляется', async () => {
    await makeTrack({ title: 'Просто трек' });
    for (const q of [':limit', ':qAlt', ':threshold', ':q', '::int', ':1']) {
      const res = await get(`/api/search?q=${encodeURIComponent(q)}`);
      expect(res.status, q).toBe(200);
      expect(res.body.meta.q).toBe(q);
    }
  });

  it('точный запрос по названию с пунктуацией находит именно этот трек первым', async () => {
    const titles = [
      'AC/DC',
      'Би-2',
      'C++',
      "Rock'n'Roll",
      '25/17',
      'Ты - моя',
      '(Remix) 2025',
      'Что-то?',
      'Ё-моё',
      'Мумий Тролль',
      'P!nk',
      't.A.T.u.',
      '#1 Hit',
      'Привет, мир!',
      'A&B',
      'Rock & Roll',
      'Don’t Stop',
    ];
    const made = new Map<string, number>();
    for (const title of titles) made.set(title, (await makeTrack({ title })).id);
    for (const title of titles) {
      const res = await get(`/api/search?q=${encodeURIComponent(title)}&type=track`);
      expect(res.status, title).toBe(200);
      const found = ids(res.body.data.tracks as TrackDto[]);
      expect(
        found[0],
        `точное название «${title}» должно быть первым, получено ${found.join(',')}`,
      ).toBe(made.get(title));
    }
  });

  it('ё и е: «елка» находит «Ёлка», «ёлка» находит «Елка»', async () => {
    const a = await makeTrack({ title: 'Ёлка' });
    const b = await makeTrack({ title: 'Березка' });
    const r1 = await get('/api/search?q=елка&type=track');
    expect(ids(r1.body.data.tracks)).toContain(a.id);
    const r2 = await get('/api/search?q=берёзка&type=track');
    expect(ids(r2.body.data.tracks)).toContain(b.id);
  });

  it('slug: SQL-метасимволы, юникод и эмодзи → 404 (не 500), длинный → 400', async () => {
    await makeArtist({ slug: 'real' });
    for (const slug of [
      "x'; DROP TABLE artists;--",
      '%25',
      '%27',
      '_',
      '%5C',
      '😀',
      'артист',
      'REAL',
      '..',
      '%2e%2e',
      'a%2Fb',
    ]) {
      const res = await get(`/api/artists/${slug}`);
      expect([400, 404], `${slug} → ${res.status}`).toContain(res.status);
      const g = await get(`/api/genres/${slug}/tracks`);
      expect([400, 404], `genre ${slug} → ${g.status}`).toContain(g.status);
    }
    expect((await get(`/api/artists/${'a'.repeat(256)}`)).status).toBe(400);
    expect((await get(`/api/artists/${'a'.repeat(255)}`)).status).toBe(404);
    expect((await get('/api/artists/real')).status).toBe(200);
    expect((await get('/api/artists/%00')).status).toBe(400);
  });

  it('фильтры списков (genre, artist) с метасимволами возвращают пустой список без ошибок', async () => {
    await makeTrack();
    for (const v of ["'", '%', '_', '\\', '😀', "x' OR '1'='1"]) {
      for (const p of ['genre', 'artist']) {
        const res = await get(`/api/tracks?${p}=${encodeURIComponent(v)}`);
        expect(res.status, `${p}=${v}`).toBe(200);
        expect(res.body.data, `${p}=${v}`).toEqual([]);
      }
    }
  });

  it('невалидный UTF-8 и битое процент-кодирование не дают 500 и не ломают формат ошибки', async () => {
    for (const url of [
      '/api/search?q=%FF%FE',
      '/api/search?q=%E0%A4%A',
      '/api/tracks?genre=%C0%AF',
      '/api/artists/%E0%A4%A',
      '/api/genres/%FF/tracks',
      '/api/tracks/%',
    ]) {
      const res = await get(url);
      expect(res.status, url).toBeLessThan(500);
      expect(res.body.error?.code ?? res.body.data, url).toBeTruthy();
    }
  });

  it('q: лимит 100 считается в символах, а не в UTF-16 (100 эмодзи → 200, 101 → 400)', async () => {
    await makeTrack({ title: 'Что угодно' });
    expect((await get(`/api/search?q=${encodeURIComponent('😀'.repeat(100))}`)).status).toBe(200);
    expect((await get(`/api/search?q=${encodeURIComponent('😀'.repeat(101))}`)).status).toBe(400);
  });

  // DEFECT-W3-03
  it('DEFECT-W3-03: сообщение об ошибке в URL-параметре не называет тело запроса («Не удалось обработать тело запроса»)', async () => {
    const res = await get('/api/artists/%E0%A4%A');
    expect(res.status).toBe(400);
    expect(res.body.error.message).not.toMatch(/тел[оа] запроса/i);
  });
});

describe('прочие граничные случаи каталога', () => {
  it('артист без треков открывается (200) с пустыми topTracks и albums; в списках его нет', async () => {
    await makeArtist({ slug: 'empty' });
    const res = await get('/api/artists/empty');
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      topTracks: [],
      albums: [],
      trackCount: 0,
      followersCount: 0,
    });
    expect((await get('/api/artists')).body.data).toEqual([]);
  });

  it('artist страница: topTracks ≤ 10 по playCount, albums только видимые, release по убыванию', async () => {
    const a = await makeArtist({ slug: 'top' });
    for (let i = 0; i < 14; i++) await makeTrack({ artist: a, playCount: i });
    const al1 = await makeAlbum(a, { releaseDate: '2020-01-01' });
    const al2 = await makeAlbum(a, { releaseDate: '2024-01-01' });
    const hidden = await makeAlbum(a, { releaseDate: '2026-01-01' });
    await makeTrack({ artist: a, album: al1 });
    await makeTrack({ artist: a, album: al2 });
    await makeTrack({ artist: a, album: hidden, status: 'rejected' });
    const res = await get('/api/artists/top');
    expect(res.body.data.topTracks).toHaveLength(10);
    const counts = res.body.data.topTracks.map((t: TrackDto) => t.playCount);
    expect(counts).toEqual([...counts].sort((x: number, y: number) => y - x));
    expect(ids(res.body.data.albums as AlbumDto[])).toEqual([al2.id, al1.id]);
    expect(res.body.data.trackCount).toBe(16);
  });

  it('трек с удалённым вручную track_artists-ссылкой на несуществующего артиста не роняет список', async () => {
    const t = await makeTrack();
    await TrackArtist.destroy({ where: { trackId: t.id } });
    const res = await get('/api/tracks');
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual([]);
  });

  it('очень длинный запрос (URL ~12 КБ) не приводит к 500', async () => {
    const res = await get(`/api/search?q=${'a'.repeat(12000)}`);
    expect([400, 414, 431]).toContain(res.status);
  });

  it('search: limit и type на границах', async () => {
    for (let i = 0; i < 12; i++) await makeTrack({ title: `Волна ${i}` });
    const lim50 = await get('/api/search?q=Волна&type=track&limit=50');
    expect(lim50.body.data.tracks).toHaveLength(12);
    expect((await get('/api/search?q=Волна&limit=51')).status).toBe(400);
    expect((await get('/api/search?q=Волна&limit=0')).status).toBe(400);
    expect((await get('/api/search?q=Волна&type=')).status).toBe(400);
    expect((await get('/api/search?q=Волна&type=track,')).status).toBe(400);
    expect((await get('/api/search?q=Волна&type=Track')).status).toBe(400);
    expect((await get('/api/search?q=Волна&type=track,album,artist,track')).status).toBe(200);
  });
});
