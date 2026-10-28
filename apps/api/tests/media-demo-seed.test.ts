import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { QueryTypes } from 'sequelize';
import { signAccessToken } from '../src/lib/tokens.js';
import { buildDemoCatalog, type DemoArtist } from '../src/media/demo/catalog-data.js';
import { looksLikeMp3 } from '../src/media/demo/mp3.js';
import { removeDemoCatalog, seedDemoCatalog } from '../src/media/demo/seed.js';
import { Album, Artist, Track, sequelize } from '../src/models/index.js';
import { bearer, createDbUser, makeApp } from './setup/auth-helpers.js';
import { truncateAll } from './setup/helpers.js';
import {
  binaryParser,
  bodyBuffer,
  createTrack,
  useTempStorage,
  type TempStorage,
} from './setup/media-helpers.js';

/** Малый срез демо-каталога (по одному-два трека), чтобы тест не синтезировал все 60 треков. */
function smallCatalog(): DemoArtist[] {
  const keep = new Set(['Chrome Rain', 'Low Orbit', 'Тихая вода']);
  return buildDemoCatalog()
    .filter((artist) => ['neon-harbor', 'lunnyj-svet'].includes(artist.slug))
    .map((artist) => ({
      ...artist,
      albums: artist.albums
        .map((album) => ({ ...album, tracks: album.tracks.filter((t) => keep.has(t.title)) }))
        .filter((album) => album.tracks.length > 0),
    }));
}

const app = makeApp();
let temp: TempStorage;

beforeEach(async () => {
  await truncateAll(sequelize);
  temp = await useTempStorage();
  await sequelize.query(
    `INSERT INTO genres (name, slug, created_at, updated_at)
     SELECT initcap(s), s, now(), now() FROM unnest(ARRAY['electronic','ambient']) AS s`,
  );
});

afterEach(async () => {
  await temp.cleanup();
});

afterAll(async () => {
  await sequelize.close();
});

const seed = (extra: { regenerate?: boolean } = {}) =>
  seedDemoCatalog({ sequelize, storage: temp.storage, catalog: smallCatalog(), ...extra });

describe('сид демо-каталога', () => {
  it('создаёт опубликованные local-треки с аудио и обложками в хранилище', async () => {
    const report = await seed();
    expect(report).toMatchObject({
      artists: 2,
      albums: 3,
      tracks: 3,
      audioGenerated: 3,
      audioSkipped: 0,
      coversWritten: 3,
    });

    const tracks = await Track.findAll({
      where: { source: 'local' },
      order: [['externalId', 'ASC']],
    });
    expect(tracks).toHaveLength(3);
    for (const track of tracks) {
      expect(track).toMatchObject({ status: 'published', license: 'CC0 (demo)', source: 'local' });
      expect(track.externalId).toMatch(/^demo-t\d{3}$/);
      expect(track.attribution).toContain('CC0');
      expect(track.durationSec).toBeGreaterThanOrEqual(30);
      expect(track.audioKey).toMatch(/^demo\/demo-t\d{3}\.mp3$/);

      const file = await temp.storage.get('audio', track.audioKey!);
      expect(file.contentType).toBe('audio/mpeg');
      // CBR 128 kbps: размер соответствует длительности трека в БД
      expect(file.size / 16_000).toBeGreaterThan(track.durationSec! - 0.3);
      expect(file.size / 16_000).toBeLessThan(track.durationSec! + 0.4);
    }

    const albums = await Album.findAll({ where: { source: 'local' } });
    for (const album of albums) {
      const cover = await temp.storage.get('covers', album.coverKey!);
      expect(cover.contentType).toBe('image/svg+xml');
    }
  });

  it('жанры и гостевые артисты связаны', async () => {
    await seed();
    const genres = (await sequelize.query(
      `SELECT t.title, array_agg(g.slug ORDER BY g.slug) AS genres
         FROM tracks t JOIN track_genres tg ON tg.track_id = t.id JOIN genres g ON g.id = tg.genre_id
        GROUP BY t.title ORDER BY t.title`,
      { type: QueryTypes.SELECT },
    )) as Array<{ title: string; genres: string[] }>;
    expect(genres).toEqual([
      { title: 'Chrome Rain', genres: ['electronic'] },
      { title: 'Low Orbit', genres: ['electronic'] },
      { title: 'Тихая вода', genres: ['ambient'] },
    ]);

    const roles = (await sequelize.query(
      `SELECT a.slug, ta.role FROM track_artists ta
         JOIN tracks t ON t.id = ta.track_id JOIN artists a ON a.id = ta.artist_id
        WHERE t.title = 'Low Orbit' ORDER BY ta.role`,
      { type: QueryTypes.SELECT },
    )) as Array<{ slug: string; role: string }>;
    expect(roles).toEqual([
      { slug: 'lunnyj-svet', role: 'feat' },
      { slug: 'neon-harbor', role: 'main' },
    ]);
  });

  it('идемпотентен: второй запуск не создаёт дубликатов, аудио не пересоздаёт, play_count сохраняет', async () => {
    await seed();
    await Track.update({ playCount: 777 }, { where: { title: 'Chrome Rain' } });
    const counts = async () => [await Artist.count(), await Album.count(), await Track.count()];
    const before = await counts();

    const second = await seed();
    expect(second).toMatchObject({ tracks: 3, audioGenerated: 0, audioSkipped: 3 });
    expect(await counts()).toEqual(before);
    expect((await Track.findOne({ where: { title: 'Chrome Rain' } }))?.playCount).toBe(777);
  });

  it('тексты: сидятся идемпотентно, отдаются API, ручной текст не затирается', async () => {
    // в малом срезе тексты есть у "Chrome Rain" (построчно) и "Тихая вода" (построчно)
    const first = await seed();
    expect(first.lyrics).toBe(2);
    await seed();
    const count = () =>
      sequelize.query<{ n: number }>('SELECT count(*)::int AS n FROM track_lyrics', {
        type: QueryTypes.SELECT,
      });
    expect((await count())[0]!.n).toBe(2);

    const track = await Track.findOne({ where: { title: 'Chrome Rain' } });
    const res = await request(app).get(`/api/tracks/${track!.id}/lyrics`);
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ format: 'lrc', source: 'demo', language: 'en' });
    expect(res.body.data.lines.length).toBeGreaterThanOrEqual(8);

    await sequelize.query(
      `UPDATE track_lyrics SET source = 'manual', raw = '[00:01.00]mine' WHERE track_id = :id`,
      { replacements: { id: track!.id } },
    );
    await seed();
    const kept = await request(app).get(`/api/tracks/${track!.id}/lyrics`);
    expect(kept.body.data.lines).toEqual([{ startMs: 1000, endMs: null, text: 'mine' }]);
  });

  it('regenerate пересоздаёт аудио', async () => {
    await seed();
    const report = await seed({ regenerate: true });
    expect(report.audioGenerated).toBe(3);
  }, 120_000);

  it('в production не запускается', async () => {
    const previous = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    try {
      await expect(seed()).rejects.toThrow(/production/);
      await expect(removeDemoCatalog({ sequelize, storage: temp.storage })).rejects.toThrow(
        /production/,
      );
    } finally {
      process.env.NODE_ENV = previous;
    }
    expect(await Track.count()).toBe(0);
  });

  it('без жанров в БД - понятная ошибка, ничего не записано', async () => {
    await sequelize.query('DELETE FROM genres');
    await expect(seed()).rejects.toThrow(/нет жанров/);
    expect(await Track.count()).toBe(0);
  });

  it('remove удаляет демо-данные и файлы, чужие записи не трогает', async () => {
    await seed();
    const foreign = await createTrack({ audioKey: 'foreign/x.mp3' });
    const result = await removeDemoCatalog({
      sequelize,
      storage: temp.storage,
      catalog: smallCatalog(),
    });
    expect(result.tracks).toBe(3);
    expect(await Track.count({ where: { source: 'local' } })).toBe(1);
    expect((await Track.findOne())?.id).toBe(foreign.id);
    expect(await temp.storage.exists('audio', 'demo/demo-t001.mp3')).toBe(false);
    expect(await Album.count({ where: { externalId: 'demo-a01' } })).toBe(0);
  });

  it('засеянный трек стримится через API с Range (сквозная проверка)', async () => {
    await seed();
    const track = (await Track.findOne({ where: { title: 'Chrome Rain' } }))!;
    const user = await createDbUser();
    const access = await signAccessToken(user.id, user.role);

    const urlRes = await request(app)
      .get(`/api/tracks/${track.id}/stream-url`)
      .set(...bearer(access));
    expect(urlRes.status).toBe(200);

    const ranged = await request(app)
      .get(urlRes.body.data.url)
      .set('Range', 'bytes=0-1023')
      .buffer(true)
      .parse(binaryParser);
    expect(ranged.status).toBe(206);
    expect(ranged.headers['content-type']).toMatch(/^audio\/mpeg/);
    expect(ranged.headers['content-range']).toMatch(/^bytes 0-1023\/\d+$/);
    expect(bodyBuffer(ranged).length).toBe(1024);
    expect(looksLikeMp3(bodyBuffer(ranged))).toBe(true);

    const album = (await Album.findByPk(track.albumId!))!;
    const cover = await request(app).get(`/media/covers/${album.coverKey}`);
    expect(cover.status).toBe(200);
    expect(cover.headers['content-type']).toMatch(/^image\/svg\+xml/);
  });
});
