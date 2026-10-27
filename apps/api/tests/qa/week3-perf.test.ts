// QA недели 3: производительность поиска и каталога на 5 000 треков. Цифры фиксируются в выводе (console.log + файл
// W3_PERF_OUT, если задан); порог 300 мс - ориентир, не критерий: жёсткая проверка только на «не катастрофу» (3 с).
import { writeFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import {
  Album,
  Artist,
  Genre,
  Track,
  TrackArtist,
  TrackGenre,
  sequelize,
} from '../../src/models/index.js';
import { makeApp } from '../setup/auth-helpers.js';
import { truncateAll } from '../setup/helpers.js';

const app = makeApp();
const TRACKS = 5000;

const WORDS_RU = [
  'Летать',
  'Любовь',
  'Ночь',
  'Город',
  'Дорога',
  'Песня',
  'Небо',
  'Море',
  'Ветер',
  'Огонь',
  'Звезда',
  'Тишина',
  'Дождь',
  'Весна',
  'Зима',
  'Сердце',
  'Мечта',
  'Время',
  'Рассвет',
  'Танец',
  'Волна',
  'Эхо',
  'Свет',
  'Тень',
  'Сон',
  'Путь',
  'Река',
  'Лес',
  'Горы',
  'Осень',
];
const WORDS_EN = [
  'Fly',
  'Love',
  'Night',
  'City',
  'Road',
  'Song',
  'Sky',
  'Sea',
  'Wind',
  'Fire',
  'Star',
  'Silence',
  'Rain',
  'Spring',
  'Winter',
  'Heart',
  'Dream',
  'Time',
  'Dawn',
  'Dance',
  'Wave',
  'Echo',
  'Light',
  'Shadow',
  'Sleep',
  'Path',
  'River',
  'Forest',
  'Mountains',
  'Autumn',
];

let seed = 42;
const rnd = (n: number) => {
  seed = (seed * 1664525 + 1013904223) % 4294967296;
  return seed % n;
};

const results: Record<string, { median: number; max: number; runs: number }> = {};

async function measure(name: string, url: string, runs = 7): Promise<void> {
  const times: number[] = [];
  for (let i = 0; i < runs; i++) {
    const t0 = performance.now();
    const res = await request(app).get(url);
    times.push(performance.now() - t0);
    expect(res.status, url).toBe(200);
  }
  times.sort((a, b) => a - b);
  results[name] = {
    median: Math.round(times[Math.floor(times.length / 2)]!),
    max: Math.round(times[times.length - 1]!),
    runs,
  };
}

beforeAll(async () => {
  await truncateAll(sequelize);
  const genres = await Genre.bulkCreate(
    ['rock', 'pop', 'jazz', 'electronic', 'folk', 'metal', 'classical', 'hip-hop'].map((slug) => ({
      name: slug,
      slug,
    })),
    { returning: true },
  );
  const artists = await Artist.bulkCreate(
    Array.from({ length: 500 }, (_, i) => ({
      userId: null,
      name:
        i % 2
          ? `${WORDS_RU[i % 30]} ${WORDS_RU[(i * 7) % 30]} ${i}`
          : `${WORDS_EN[i % 30]} ${WORDS_EN[(i * 7) % 30]} ${i}`,
      slug: `artist-${i}`,
      bio: null,
      avatarUrl: null,
      externalId: null,
    })),
    { returning: true },
  );
  const albums = await Album.bulkCreate(
    Array.from({ length: 1000 }, (_, i) => ({
      artistId: artists[i % 500]!.id,
      title: `${WORDS_RU[rnd(30)]} ${WORDS_EN[rnd(30)]} ${i}`,
      coverKey: null,
      releaseDate: '2024-01-01',
      type: 'album' as const,
      externalId: null,
    })),
    { returning: true },
  );
  const tracks = await Track.bulkCreate(
    Array.from({ length: TRACKS }, (_, i) => ({
      albumId: albums[i % 1000]!.id,
      title:
        i % 3 === 0
          ? `${WORDS_EN[rnd(30)]} ${WORDS_EN[rnd(30)]} ${i}`
          : `${WORDS_RU[rnd(30)]} ${WORDS_RU[rnd(30)]} ${i}`,
      durationSec: 120 + rnd(200),
      trackNumber: (i % 10) + 1,
      audioKey: `audio/${i}.mp3`,
      originalKey: null,
      status: i % 20 === 0 ? ('rejected' as const) : ('published' as const),
      rejectReason: null,
      source: 'local' as const,
      externalId: null,
      license: null,
      attribution: null,
      playCount: rnd(10000),
      publishedAt: new Date(Date.now() - rnd(1e9)),
    })),
    { returning: true },
  );
  await TrackArtist.bulkCreate(
    tracks.map((t, i) => ({
      trackId: t.id,
      artistId: artists[i % 500]!.id,
      role: 'main' as const,
    })),
  );
  await TrackGenre.bulkCreate(
    tracks.map((t, i) => ({ trackId: t.id, genreId: genres[i % genres.length]!.id })),
  );
  await sequelize.query('ANALYZE');
}, 120_000);

afterAll(async () => {
  const report = JSON.stringify({ tracks: TRACKS, results }, null, 2);
  console.log(`[W3 PERF] ${report}`);
  if (process.env.W3_PERF_OUT) writeFileSync(process.env.W3_PERF_OUT, report);
  await sequelize.close();
});

describe(`производительность на ${TRACKS} треках`, () => {
  const q = encodeURIComponent;
  const cases: [string, string][] = [
    ['search: точное слово (рус)', `/api/search?q=${q('Летать')}`],
    ['search: префикс «лет»', `/api/search?q=${q('лет')}`],
    ['search: опечатка «летат»', `/api/search?q=${q('летат')}`],
    ['search: два слова', `/api/search?q=${q('любовь ночь')}`],
    ['search: латиница', `/api/search?q=${q('Night')}`],
    ['search: транслит «найт»', `/api/search?q=${q('найт')}`],
    ['search: 2 символа «ле»', `/api/search?q=${q('ле')}`],
    ['search: без результатов', `/api/search?q=${q('щщщщщщщщ')}`],
    ['search: 100 символов', `/api/search?q=${q('любовь '.repeat(16).slice(0, 100))}`],
    ['search: только треки, limit=50', `/api/search?q=${q('песня')}&type=track&limit=50`],
    ['tracks: new, стр.1', '/api/tracks?sort=new'],
    ['tracks: popular, глубокая страница 200', '/api/tracks?sort=popular&limit=20&page=200'],
    ['tracks: title, limit=50', '/api/tracks?sort=title&limit=50'],
    ['tracks: фильтр жанра', '/api/tracks?genre=rock'],
    ['genres/:slug/tracks', '/api/genres/rock/tracks'],
    ['artists: popular', '/api/artists?sort=popular'],
    ['albums: new', '/api/albums'],
    ['artists/:slug', '/api/artists/artist-3'],
    ['albums/:id', '/api/albums/10'],
    ['genres', '/api/genres'],
    ['home', '/api/home'],
  ];

  it.each(cases)('%s', async (name, url) => {
    await measure(name, url);
    const r = results[name]!;
    // ориентир 300 мс: превышение - наблюдение; провал только при катастрофе
    expect(r.median, `${name}: медиана ${r.median} мс`).toBeLessThan(3000);
  });

  it('параллельная нагрузка: 20 одновременных поисков отвечают за разумное время и без ошибок', async () => {
    const t0 = performance.now();
    const res = await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        request(app).get(`/api/search?q=${q(WORDS_RU[i % 30]!)}`),
      ),
    );
    const total = Math.round(performance.now() - t0);
    results['search: 20 параллельных (суммарно)'] = { median: total, max: total, runs: 1 };
    expect(res.every((r) => r.status === 200)).toBe(true);
    expect(total).toBeLessThan(15_000);
  });
});

describe('план поиска и масштабирование (информативно)', () => {
  it('EXPLAIN: используется ли GIN-индекс в предикате поиска по трекам', async () => {
    const [rows] = await sequelize.query(
      `EXPLAIN SELECT t.id FROM tracks t
        WHERE t.search_vector @@ websearch_to_tsquery('russian', 'летать')
           OR word_similarity('летать', t.title) >= 0.3`,
    );
    const plan = (rows as { 'QUERY PLAN': string }[]).map((r) => r['QUERY PLAN']).join('\n');
    console.log(`[W3 PERF] plan:\n${plan}`);
    results['plan: seq scan'] = {
      median: /Seq Scan on tracks/.test(plan) ? 1 : 0,
      max: 0,
      runs: 1,
    };
    expect(plan.length).toBeGreaterThan(0);
  });

  // Только при W3_PERF_BIG=1: добавляет ещё 45 000 треков (итого 50 000) и повторяет несколько запросов.
  it.runIf(process.env.W3_PERF_BIG === '1')(
    '50 000 треков: поиск и каталог',
    async () => {
      const artists = await Artist.findAll({ limit: 500, attributes: ['id'] });
      const extra = 45_000;
      const batch = 5000;
      for (let off = 0; off < extra; off += batch) {
        const tracks = await Track.bulkCreate(
          Array.from({ length: batch }, (_, i) => ({
            albumId: null,
            title: `${WORDS_RU[rnd(30)]} ${WORDS_RU[rnd(30)]} ${WORDS_EN[rnd(30)]} ${off + i}`,
            durationSec: 120,
            trackNumber: null,
            audioKey: `audio/big-${off + i}.mp3`,
            originalKey: null,
            status: 'published' as const,
            rejectReason: null,
            source: 'local' as const,
            externalId: null,
            license: null,
            attribution: null,
            playCount: rnd(10000),
            publishedAt: new Date(Date.now() - rnd(1e9)),
          })),
          { returning: true },
        );
        await TrackArtist.bulkCreate(
          tracks.map((t, i) => ({
            trackId: t.id,
            artistId: artists[i % artists.length]!.id,
            role: 'main' as const,
          })),
        );
      }
      await sequelize.query('ANALYZE');
      for (const [name, url] of [
        ['50k search: точное слово', `/api/search?q=${encodeURIComponent('Летать')}`],
        ['50k search: опечатка', `/api/search?q=${encodeURIComponent('летат')}`],
        ['50k search: только треки', `/api/search?q=${encodeURIComponent('песня')}&type=track`],
        ['50k tracks: popular стр.1', '/api/tracks?sort=popular'],
        ['50k tracks: new, стр.1000', '/api/tracks?sort=new&page=1000'],
        ['50k home', '/api/home'],
      ] as const) {
        await measure(name, url, 5);
      }
      expect(true).toBe(true);
    },
    600_000,
  );
});
