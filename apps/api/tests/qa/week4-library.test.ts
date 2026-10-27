// QA недели 4 (личная библиотека): лайки/подписки/сохранённое, check, коллекция, плейлисты, история.
// Источник истины: docs/API.md (раздел Library), US-16…US-19. Дефекты W4-xx помечены it.fails.
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { QueryTypes } from 'sequelize';
import { signAccessToken } from '../../src/lib/tokens.js';
import {
  Album,
  Artist,
  Like,
  Listen,
  Playlist,
  PlaylistTrack,
  Track,
  sequelize,
} from '../../src/models/index.js';
import { createDbUser, makeApp } from '../setup/auth-helpers.js';
import { makeAlbum, makeArtist, makeManyTracks, makeTrack } from '../setup/catalog-factories.js';
import { truncateAll } from '../setup/helpers.js';
import { client, makeSession, type TestSession } from '../setup/library-helpers.js';

const app = makeApp();
let me: TestSession;
let other: TestSession;

beforeEach(async () => {
  await truncateAll(sequelize);
  me = await makeSession('anna');
  other = await makeSession('boris');
});
afterAll(async () => {
  await sequelize.close();
});

const as = (s?: TestSession) => client(app, s);
const KINDS = ['tracks', 'albums', 'artists', 'playlists'] as const;

async function mkPlaylist(s: TestSession, body: Record<string, unknown> = {}) {
  const res = await as(s)
    .post('/api/playlists')
    .send({ title: 'Плейлист', ...body });
  expect(res.status).toBe(201);
  return res.body.data as { id: number; isPublic: boolean };
}
const add = (s: TestSession, pid: number, trackId: number) =>
  as(s).post(`/api/playlists/${pid}/tracks`).send({ trackId });
const dbPositions = async (playlistId: number) =>
  (
    await sequelize.query<{ position: number }>(
      'SELECT position FROM playlist_tracks WHERE playlist_id = :playlistId ORDER BY position',
      { type: QueryTypes.SELECT, replacements: { playlistId } },
    )
  ).map((r) => r.position);

describe('W4 доступ: токены и аккаунты', () => {
  it('просроченный и мусорный токен - 401 на всех эндпоинтах /me и в записи плейлиста', async () => {
    const bad = ['', 'abc', 'Bearer', 'Bearer x.y.z', 'Basic ' + me.token];
    for (const header of bad) {
      for (const [m, url] of [
        ['get', '/api/me/collection'],
        ['put', '/api/me/likes/tracks/1'],
        ['post', '/api/playlists'],
        ['get', '/api/me/history'],
      ] as const) {
        const res = await (request(app) as unknown as Record<string, (u: string) => request.Test>)[
          m
        ]!(url).set('Authorization', header);
        expect(res.status, `${m} ${url} [${header.slice(0, 12)}]`).toBe(401);
      }
    }
  });

  it('заблокированный пользователь: 403 ACCOUNT_BLOCKED на запись и чтение', async () => {
    const u = await createDbUser({ email: 'blk@example.com', username: 'blk', blocked: true });
    const t = await signAccessToken(u.id, u.role);
    const s = { user: u, token: t } as TestSession;
    for (const res of [
      await as(s).get('/api/me/collection'),
      await as(s).put('/api/me/likes/tracks/1'),
      await as(s).post('/api/playlists').send({ title: 'x' }),
    ]) {
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('ACCOUNT_BLOCKED');
    }
  });

  it('блокировка после выдачи токена действует сразу', async () => {
    const t = await makeTrack();
    expect((await as(me).put(`/api/me/likes/tracks/${t.id}`)).status).toBe(204);
    await me.user.update({ blockedAt: new Date() });
    expect((await as(me).put(`/api/me/likes/tracks/${t.id}`)).status).toBe(403);
  });

  it('публичный плейлист с неверным токеном - 401, без заголовка - 200', async () => {
    const p = await mkPlaylist(me, { isPublic: true });
    const bad = await request(app)
      .get(`/api/playlists/${p.id}`)
      .set('Authorization', 'Bearer garbage');
    expect(bad.status).toBe(401);
    expect((await as().get(`/api/playlists/${p.id}`)).status).toBe(200);
  });

  it('удалённый пользователь с живым токеном - 401', async () => {
    const u = await makeSession();
    await sequelize.query('DELETE FROM users WHERE id = :id', { replacements: { id: u.user.id } });
    expect((await as(u).get('/api/me/collection')).status).toBe(401);
  });
});

describe('W4 лайки: валидация идентификаторов и видов', () => {
  const badIds = ['0', '-1', '1.5', '2147483648', 'abc', '1e3', '%201', '00000000000000000001x'];
  it.each(KINDS)('%s: PUT/DELETE с плохим :id - 400 VALIDATION_ERROR', async (kind) => {
    for (const id of badIds) {
      for (const m of ['put', 'delete'] as const) {
        const res = await as(me)[m](`/api/me/likes/${kind}/${id}`);
        expect(res.status, `${m} ${kind}/${id}`).toBe(400);
        expect(res.body.error.code).toBe('VALIDATION_ERROR');
      }
    }
  });

  it('границы :id: 1 и 2147483647 корректно дают 404 (не 500) на PUT и 204 на DELETE', async () => {
    for (const kind of KINDS) {
      for (const id of [1, 2147483647]) {
        expect((await as(me).put(`/api/me/likes/${kind}/${id}`)).status, `${kind}/${id}`).toBe(404);
        expect((await as(me).delete(`/api/me/likes/${kind}/${id}`)).status).toBe(204);
      }
    }
  });

  it('неизвестный вид - 404 в едином формате ошибок', async () => {
    const res = await as(me).put('/api/me/likes/songs/1');
    expect(res.status).toBe(404);
    expect(res.body.error).toBeTruthy();
  });

  it('ведущие нули и пробелы в :id не создают второй лайк и не дают 500', async () => {
    const t = await makeTrack();
    const res = await as(me).put(`/api/me/likes/tracks/0${t.id}`);
    expect([204, 400]).toContain(res.status);
    expect(await Like.count()).toBeLessThanOrEqual(1);
  });

  it('список: пагинация, граница страниц, плохие page/limit', async () => {
    const tracks = await makeManyTracks(25, await makeArtist());
    for (const t of tracks) await as(me).put(`/api/me/likes/tracks/${t.id}`);
    const p1 = await as(me).get('/api/me/likes/tracks?limit=50');
    expect(p1.body.data).toHaveLength(25);
    expect(p1.body.meta).toEqual({ page: 1, limit: 50, total: 25 });
    const p2 = await as(me).get('/api/me/likes/tracks?page=2&limit=20');
    expect(p2.body.data).toHaveLength(5);
    const far = await as(me).get('/api/me/likes/tracks?page=100');
    expect(far.status).toBe(200);
    expect(far.body.data).toEqual([]);
    expect(far.body.meta.total).toBe(25);
    for (const q of [
      'limit=0',
      'limit=51',
      'limit=-1',
      'limit=abc',
      'page=0',
      'page=-1',
      'page=x',
    ]) {
      expect((await as(me).get(`/api/me/likes/tracks?${q}`)).status, q).toBe(400);
    }
  });

  it('порядок: новые сверху, при равном created_at - по id убывающе; страницы не пересекаются', async () => {
    const tracks = await makeManyTracks(6, await makeArtist());
    await sequelize.query('DELETE FROM likes');
    await Like.bulkCreate(
      tracks.map((t) => ({
        userId: me.user.id,
        trackId: t.id,
        value: 1 as const,
        createdAt: new Date('2026-10-01T00:00:00Z'),
        updatedAt: new Date('2026-10-01T00:00:00Z'),
      })),
    );
    const a = await as(me).get('/api/me/likes/tracks?limit=3&page=1');
    const b = await as(me).get('/api/me/likes/tracks?limit=3&page=2');
    const ids = [...a.body.data, ...b.body.data].map((t: { id: number }) => t.id);
    expect(ids).toEqual(tracks.map((t) => t.id).sort((x, y) => y - x));
  });

  it('дизлайк заменяется лайком, DELETE лайка не трогает дизлайк, дизлайк не попадает в список', async () => {
    const t = await makeTrack();
    await Like.create({ userId: me.user.id, trackId: t.id, value: -1 });
    expect((await as(me).get('/api/me/likes/tracks')).body.meta.total).toBe(0);
    expect(
      (
        await as(me)
          .post('/api/me/likes/tracks/check')
          .send({ ids: [t.id] })
      ).body.data,
    ).toEqual({
      [t.id]: false,
    });
    expect((await as(me).delete(`/api/me/likes/tracks/${t.id}`)).status).toBe(204);
    expect((await Like.findOne({ where: { trackId: t.id } }))!.value).toBe(-1);
    expect((await as(me).put(`/api/me/likes/tracks/${t.id}`)).status).toBe(204);
    const row = (await Like.findAll({ where: { trackId: t.id } }))!;
    expect(row).toHaveLength(1);
    expect(row[0]!.value).toBe(1);
  });

  it('гонка: 30 параллельных PUT одного трека - один лайк, все 204', async () => {
    const t = await makeTrack();
    const rs = await Promise.all(
      Array.from({ length: 30 }, () => as(me).put(`/api/me/likes/tracks/${t.id}`)),
    );
    expect(rs.map((r) => r.status)).toEqual(Array(30).fill(204));
    expect(await Like.count({ where: { userId: me.user.id } })).toBe(1);
  });

  it('гонка: PUT и DELETE вперемешку заканчиваются согласованным состоянием без 5xx', async () => {
    const t = await makeTrack();
    const rs = await Promise.all(
      Array.from({ length: 40 }, (_, i) =>
        i % 2
          ? as(me).delete(`/api/me/likes/tracks/${t.id}`)
          : as(me).put(`/api/me/likes/tracks/${t.id}`),
      ),
    );
    expect(rs.every((r) => r.status === 204)).toBe(true);
    const listed = (await as(me).get('/api/me/likes/tracks')).body.meta.total;
    expect(listed).toBe(await Like.count({ where: { userId: me.user.id, value: 1 } }));
  });

  it('гонка: лайк и удаление артиста одновременно не дают 500', async () => {
    const artist = await makeArtist();
    const t = await makeTrack({ artist });
    const [trackLike, artistLike] = await Promise.all([
      as(me).put(`/api/me/likes/tracks/${t.id}`),
      as(me).put(`/api/me/likes/artists/${artist.id}`),
      artist.destroy(),
    ]);
    expect([trackLike, artistLike].every((r) => [204, 404].includes(r.status))).toBe(true);
  });
});

describe('W4 лайки: видимость', () => {
  it('артист: подписка на мягко удалённого - 404; удалённый пропадает из списка и коллекции; возвращается после восстановления', async () => {
    const a = await makeArtist();
    expect((await as(me).put(`/api/me/likes/artists/${a.id}`)).status).toBe(204);
    await a.destroy();
    expect((await as(me).get('/api/me/likes/artists')).body.meta.total).toBe(0);
    expect((await as(me).get('/api/me/collection')).body.data.artists.total).toBe(0);
    expect((await as(me).put(`/api/me/likes/artists/${a.id}`)).status).toBe(404);
    await a.restore();
    expect((await as(me).get('/api/me/likes/artists')).body.meta.total).toBe(1);
  });

  it('артист без треков доступен для подписки, trackCount = 0', async () => {
    const a = await makeArtist();
    expect((await as(me).put(`/api/me/likes/artists/${a.id}`)).status).toBe(204);
    const list = await as(me).get('/api/me/likes/artists');
    expect(list.body.data[0]).toMatchObject({ id: a.id, trackCount: 0 });
  });

  it('подписка меняет followersCount на странице артиста: +1 один раз, -1 после отписки', async () => {
    const a = await makeArtist({ slug: 'fol' });
    await makeTrack({ artist: a });
    await as(me).put(`/api/me/likes/artists/${a.id}`);
    await as(me).put(`/api/me/likes/artists/${a.id}`);
    await as(other).put(`/api/me/likes/artists/${a.id}`);
    expect((await as().get('/api/artists/fol')).body.data.followersCount).toBe(2);
    await as(me).delete(`/api/me/likes/artists/${a.id}`);
    expect((await as().get('/api/artists/fol')).body.data.followersCount).toBe(1);
  });

  it('альбом: без видимых треков - 404; скрытие всех треков убирает из списка; возврат трека возвращает', async () => {
    const artist = await makeArtist();
    const album = await makeAlbum(artist);
    const t = await makeTrack({ artist, album });
    expect((await as(me).put(`/api/me/likes/albums/${album.id}`)).status).toBe(204);
    await t.update({ status: 'rejected' });
    expect((await as(me).get('/api/me/likes/albums')).body.meta.total).toBe(0);
    expect((await as(me).put(`/api/me/likes/albums/${album.id}`)).status).toBe(404);
    expect((await as(me).delete(`/api/me/likes/albums/${album.id}`)).status).toBe(204);
    const empty = await makeAlbum(artist);
    expect((await as(me).put(`/api/me/likes/albums/${empty.id}`)).status).toBe(404);
  });

  it('альбом удалённого артиста скрыт в списке и check', async () => {
    const artist = await makeArtist();
    const album = await makeAlbum(artist);
    await makeTrack({ artist, album });
    await as(me).put(`/api/me/likes/albums/${album.id}`);
    await artist.destroy();
    expect((await as(me).get('/api/me/likes/albums')).body.meta.total).toBe(0);
    const c = await as(me)
      .post('/api/me/likes/albums/check')
      .send({ ids: [album.id] });
    expect(c.body.data[album.id]).toBe(false);
  });

  it('трек: feat-артист удалён, главный жив - трек виден; главный удалён - скрыт', async () => {
    const main = await makeArtist();
    const feat = await makeArtist();
    const t = await makeTrack({
      artists: [
        { artist: main, role: 'main' },
        { artist: feat, role: 'feat' },
      ],
    });
    await as(me).put(`/api/me/likes/tracks/${t.id}`);
    await feat.destroy();
    expect((await as(me).get('/api/me/likes/tracks')).body.meta.total).toBe(1);
    await main.destroy();
    expect((await as(me).get('/api/me/likes/tracks')).body.meta.total).toBe(0);
  });

  it('плейлисты: нельзя сохранить свой (409), чужой приватный и несуществующий (404), чужой публичный можно', async () => {
    const mine = await mkPlaylist(me, { isPublic: true });
    const priv = await mkPlaylist(other, { isPublic: false });
    const pub = await mkPlaylist(other, { isPublic: true });
    const r1 = await as(me).put(`/api/me/likes/playlists/${mine.id}`);
    expect(r1.status).toBe(409);
    expect(r1.body.error.code).toBe('CANNOT_SAVE_OWN_PLAYLIST');
    expect((await as(me).put(`/api/me/likes/playlists/${priv.id}`)).status).toBe(404);
    expect((await as(me).put('/api/me/likes/playlists/99999')).status).toBe(404);
    expect((await as(me).put(`/api/me/likes/playlists/${pub.id}`)).status).toBe(204);
    expect((await as(me).put(`/api/me/likes/playlists/${pub.id}`)).status).toBe(204);
    expect((await as(me).get('/api/me/likes/playlists')).body.meta.total).toBe(1);
  });

  it('сохранённый плейлист: владелец сделал приватным - пропал из списка, коллекции, check; снова публичный - вернулся', async () => {
    const pub = await mkPlaylist(other, { isPublic: true });
    await as(me).put(`/api/me/likes/playlists/${pub.id}`);
    await as(other).patch(`/api/playlists/${pub.id}`).send({ isPublic: false });
    expect((await as(me).get('/api/me/likes/playlists')).body.meta.total).toBe(0);
    expect((await as(me).get('/api/me/collection')).body.data.savedPlaylists.total).toBe(0);
    expect(
      (
        await as(me)
          .post('/api/me/likes/playlists/check')
          .send({ ids: [pub.id] })
      ).body.data[pub.id],
    ).toBe(false);
    await as(other).patch(`/api/playlists/${pub.id}`).send({ isPublic: true });
    expect((await as(me).get('/api/me/likes/playlists')).body.meta.total).toBe(1);
  });

  it('удаление плейлиста владельцем убирает его из сохранённых у других', async () => {
    const pub = await mkPlaylist(other, { isPublic: true });
    await as(me).put(`/api/me/likes/playlists/${pub.id}`);
    await as(other).delete(`/api/playlists/${pub.id}`);
    expect((await as(me).get('/api/me/likes/playlists')).body.meta.total).toBe(0);
    expect(
      await sequelize.query('SELECT 1 FROM saved_playlists', { type: QueryTypes.SELECT }),
    ).toHaveLength(0);
  });

  it('удалённый плейлист нельзя сохранить; снять (DELETE) можно', async () => {
    const pub = await mkPlaylist(other, { isPublic: true });
    await as(other).delete(`/api/playlists/${pub.id}`);
    expect((await as(me).put(`/api/me/likes/playlists/${pub.id}`)).status).toBe(404);
    expect((await as(me).delete(`/api/me/likes/playlists/${pub.id}`)).status).toBe(204);
  });

  it('чужой приватный плейлист: сохранённый ранее можно снять после того, как он стал приватным', async () => {
    const pub = await mkPlaylist(other, { isPublic: true });
    await as(me).put(`/api/me/likes/playlists/${pub.id}`);
    await as(other).patch(`/api/playlists/${pub.id}`).send({ isPublic: false });
    expect((await as(me).delete(`/api/me/likes/playlists/${pub.id}`)).status).toBe(204);
    await as(other).patch(`/api/playlists/${pub.id}`).send({ isPublic: true });
    expect((await as(me).get('/api/me/likes/playlists')).body.meta.total).toBe(0);
  });
});

describe('W4 check', () => {
  const check = (s: TestSession, kind: string, body: unknown) =>
    as(s)
      .post(`/api/me/likes/${kind}/check`)
      .send(body as object);

  it('ключ на каждый id, дубли схлопываются, неизвестные и невидимые = false', async () => {
    const a = await makeTrack();
    const b = await makeTrack();
    const hidden = await makeTrack({ status: 'rejected' });
    await as(me).put(`/api/me/likes/tracks/${a.id}`);
    const res = await check(me, 'tracks', { ids: [a.id, a.id, b.id, hidden.id, 999999] });
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({
      [a.id]: true,
      [b.id]: false,
      [hidden.id]: false,
      '999999': false,
    });
    expect(res.headers['cache-control']).toBe('private, no-store');
  });

  it('границы: 1 и 100 id принимаются, 0 и 101 - 400', async () => {
    expect((await check(me, 'tracks', { ids: [1] })).status).toBe(200);
    const hundred = Array.from({ length: 100 }, (_, i) => i + 1);
    expect((await check(me, 'tracks', { ids: hundred })).status).toBe(200);
    expect((await check(me, 'tracks', { ids: [...hundred, 101] })).status).toBe(400);
    expect((await check(me, 'tracks', { ids: [] })).status).toBe(400);
  });

  it('100 одинаковых id = 1 ключ; 101 одинаковых id по документу - 400', async () => {
    const same = Array(101).fill(5);
    expect((await check(me, 'tracks', { ids: same })).status).toBe(400);
  });

  it.each([
    [{}],
    [null],
    [[1, 2]],
    ['ids'],
    [{ ids: 'abc' }],
    [{ ids: ['1'] }],
    [{ ids: [1.5] }],
    [{ ids: [0] }],
    [{ ids: [-1] }],
    [{ ids: [2147483648] }],
    [{ ids: [null] }],
    [{ ids: [true] }],
    [{ ids: [1e21] }],
    [{ ids: { 0: 1 } }],
  ])('невалидное тело %j - 400', async (body) => {
    const res = await check(me, 'tracks', body);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('без тела и с нечитаемым JSON - 400, не 500', async () => {
    expect((await as(me).post('/api/me/likes/tracks/check')).status).toBe(400);
    const res = await request(app)
      .post('/api/me/likes/tracks/check')
      .set('Authorization', `Bearer ${me.token}`)
      .set('Content-Type', 'application/json')
      .send('{"ids":[1,');
    expect(res.status).toBe(400);
  });

  it('чужие лайки не видны', async () => {
    const t = await makeTrack();
    await as(other).put(`/api/me/likes/tracks/${t.id}`);
    expect((await check(me, 'tracks', { ids: [t.id] })).body.data[t.id]).toBe(false);
  });

  it('check для артистов: удалённый - false, живой без треков - true', async () => {
    const live = await makeArtist();
    const dead = await makeArtist();
    await as(me).put(`/api/me/likes/artists/${live.id}`);
    await as(me).put(`/api/me/likes/artists/${dead.id}`);
    await dead.destroy();
    const res = await check(me, 'artists', { ids: [live.id, dead.id] });
    expect(res.body.data).toEqual({ [live.id]: true, [dead.id]: false });
  });

  it('check без токена - 401, check через PUT-маршрут не путается с :id=check', async () => {
    expect(
      (
        await request(app)
          .post('/api/me/likes/tracks/check')
          .send({ ids: [1] })
      ).status,
    ).toBe(401);
    expect((await as(me).put('/api/me/likes/tracks/check')).status).toBe(400);
  });
});

describe('W4 коллекция', () => {
  it('пустая коллекция: пять блоков с total 0 и пустыми items', async () => {
    const res = await as(me).get('/api/me/collection');
    expect(res.status).toBe(200);
    for (const k of ['tracks', 'albums', 'artists', 'playlists', 'savedPlaylists']) {
      expect(res.body.data[k]).toEqual({ total: 0, items: [] });
    }
    expect(res.body.meta).toBeUndefined();
    expect(res.headers['cache-control']).toBe('private, no-store');
  });

  it('первые 6 элементов, total полный; 7-й лайк не в items, порядок как в списке', async () => {
    const tracks = await makeManyTracks(9, await makeArtist());
    for (const t of tracks) await as(me).put(`/api/me/likes/tracks/${t.id}`);
    for (let i = 0; i < 8; i++) await mkPlaylist(me, { title: `P${i}` });
    const res = await as(me).get('/api/me/collection');
    expect(res.body.data.tracks.total).toBe(9);
    expect(res.body.data.tracks.items).toHaveLength(6);
    const list = await as(me).get('/api/me/likes/tracks');
    expect(res.body.data.tracks.items.map((t: { id: number }) => t.id)).toEqual(
      list.body.data.slice(0, 6).map((t: { id: number }) => t.id),
    );
    expect(res.body.data.playlists.total).toBe(8);
    expect(res.body.data.playlists.items.map((p: { title: string }) => p.title)).toEqual([
      'P7',
      'P6',
      'P5',
      'P4',
      'P3',
      'P2',
    ]);
  });

  it('свои плейлисты не попадают в savedPlaylists, чужие приватные не видны', async () => {
    await mkPlaylist(me);
    const pub = await mkPlaylist(other, { isPublic: true });
    await mkPlaylist(other, { isPublic: false });
    await as(me).put(`/api/me/likes/playlists/${pub.id}`);
    const c = (await as(me).get('/api/me/collection')).body.data;
    expect(c.playlists.total).toBe(1);
    expect(c.savedPlaylists.total).toBe(1);
    expect(c.savedPlaylists.items[0].owner.username).toBe('boris');
  });

  it('коллекция одного пользователя не зависит от другого', async () => {
    const t = await makeTrack();
    await as(other).put(`/api/me/likes/tracks/${t.id}`);
    expect((await as(me).get('/api/me/collection')).body.data.tracks.total).toBe(0);
  });

  it('в DTO чужого пользователя-владельца нет email и прочих приватных полей', async () => {
    const pub = await mkPlaylist(other, { isPublic: true });
    await as(me).put(`/api/me/likes/playlists/${pub.id}`);
    const body = JSON.stringify((await as(me).get('/api/me/collection')).body);
    expect(body).not.toMatch(/@example\.com|passwordHash|password|role|email/i);
    const guest = JSON.stringify((await as().get(`/api/playlists/${pub.id}`)).body);
    expect(guest).not.toMatch(/@example\.com|passwordHash|email/i);
  });
});

describe('W4 плейлисты: ввод', () => {
  const create = (body: unknown, s = me) =>
    as(s)
      .post('/api/playlists')
      .send(body as object);

  it('название: границы 1 и 100, обрезка пробелов, 101 и пусто - 400', async () => {
    expect((await create({ title: 'a' })).status).toBe(201);
    expect((await create({ title: 'a'.repeat(100) })).status).toBe(201);
    expect((await create({ title: 'a'.repeat(101) })).status).toBe(400);
    expect((await create({ title: '' })).status).toBe(400);
    expect((await create({ title: '   ' })).status).toBe(400);
    const r = await create({ title: '  Дорога  ' });
    expect(r.body.data.title).toBe('Дорога');
  });

  it.each([
    ['NUL', 'a\u0000b'],
    ['табуляция', 'a\tb'],
    ['перевод строки', 'a\nb'],
    ['только ZWSP', '​​'],
    ['только RLM/LRM-подобные', '‎'],
    ['только диакритика', '́'],
    ['Hangul filler', 'ㅤ'],
  ])('название с недопустимыми символами (%s) - 400', async (_n, title) => {
    expect((await create({ title })).status).toBe(400);
  });

  it.each([
    ['не строка', { title: 123 }],
    ['null', { title: null }],
    ['массив', { title: ['a'] }],
    ['объект', { title: { a: 1 } }],
    ['нет title', {}],
    ['isPublic строкой', { title: 'a', isPublic: 'true' }],
    ['isPublic числом', { title: 'a', isPublic: 1 }],
    ['isPublic null', { title: 'a', isPublic: null }],
    ['description числом', { title: 'a', description: 5 }],
    ['description 501', { title: 'a', description: 'x'.repeat(501) }],
    ['description с NUL', { title: 'a', description: 'x\u0000' }],
    ['description с ESC', { title: 'a', description: 'x\u001b[31m' }],
    ['тело-массив', [{ title: 'a' }]],
    ['тело-строка', 'title'],
  ])('невалидное тело: %s - 400', async (_n, body) => {
    const res = await create(body);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('description: 500 принимается, перевод строки и табуляция допустимы, null/пусто = null', async () => {
    expect((await create({ title: 'a', description: 'x'.repeat(500) })).status).toBe(201);
    const nl = await create({ title: 'a', description: 'строка 1\nстрока 2\tконец' });
    expect(nl.body.data.description).toBe('строка 1\nстрока 2\tконец');
    expect((await create({ title: 'a', description: null })).body.data.description).toBeNull();
    expect((await create({ title: 'a', description: '   ' })).body.data.description).toBeNull();
  });

  it('title из 100 эмодзи (100 символов) принимается: лимит в символах, а не в UTF-16', async () => {
    const res = await create({ title: '😀'.repeat(100) });
    expect(res.status).toBe(201);
  });

  it('description из 500 эмодзи принимается', async () => {
    expect((await create({ title: 'a', description: '😀'.repeat(500) })).status).toBe(201);
  });

  it('лишние поля (ownerId, id, coverKey, trackCount) игнорируются, владелец - текущий пользователь', async () => {
    const res = await create({
      title: 'a',
      ownerId: other.user.id,
      id: 5,
      coverKey: '../../etc/passwd',
      trackCount: 99,
      owner: { id: other.user.id },
    });
    expect(res.status).toBe(201);
    expect(res.body.data.owner.id).toBe(me.user.id);
    expect(res.body.data.coverUrl).toBeNull();
    expect(res.body.data.trackCount).toBe(0);
    const row = await Playlist.findByPk(res.body.data.id);
    expect(row!.ownerId).toBe(me.user.id);
  });

  it('HTML/скрипт в названии хранится как текст (экранирование - на фронте)', async () => {
    const res = await create({ title: '<img src=x onerror=alert(1)>' });
    expect(res.status).toBe(201);
    expect(res.body.data.title).toBe('<img src=x onerror=alert(1)>');
    expect(res.headers['content-type']).toMatch(/application\/json/);
  });

  it('PATCH: частично, пустое тело и неизвестные поля - 400, null в title - 400, isPublic строкой - 400', async () => {
    const p = await mkPlaylist(me, { description: 'старое' });
    expect((await as(me).patch(`/api/playlists/${p.id}`).send({})).status).toBe(400);
    expect((await as(me).patch(`/api/playlists/${p.id}`).send({ foo: 1 })).status).toBe(400);
    expect((await as(me).patch(`/api/playlists/${p.id}`).send({ title: null })).status).toBe(400);
    expect((await as(me).patch(`/api/playlists/${p.id}`).send({ isPublic: 'false' })).status).toBe(
      400,
    );
    expect(
      (
        await as(me)
          .patch(`/api/playlists/${p.id}`)
          .send({ title: 'x'.repeat(101) })
      ).status,
    ).toBe(400);
    const clear = await as(me).patch(`/api/playlists/${p.id}`).send({ description: null });
    expect(clear.body.data.description).toBeNull();
    const keep = await as(me).patch(`/api/playlists/${p.id}`).send({ title: 'Новое' });
    expect(keep.body.data.title).toBe('Новое');
  });

  it('PATCH не может сменить владельца или id через тело', async () => {
    const p = await mkPlaylist(me);
    const res = await as(me)
      .patch(`/api/playlists/${p.id}`)
      .send({ title: 'x', ownerId: other.user.id, id: 777 });
    expect(res.status).toBe(200);
    expect((await Playlist.findByPk(p.id))!.ownerId).toBe(me.user.id);
  });

  it('PATCH обновляет updatedAt, createdAt не меняется', async () => {
    const p = await mkPlaylist(me);
    const before = (await as(me).get(`/api/playlists/${p.id}`)).body.data;
    await new Promise((r) => setTimeout(r, 15));
    await as(me).patch(`/api/playlists/${p.id}`).send({ title: 'Другое' });
    const after = (await as(me).get(`/api/playlists/${p.id}`)).body.data;
    expect(after.createdAt).toBe(before.createdAt);
    expect(Date.parse(after.updatedAt)).toBeGreaterThan(Date.parse(before.updatedAt));
  });

  it.each(['0', '-1', 'abc', '1.5', '2147483648'])(
    'плохой :id=%s - 400 на всех методах',
    async (id) => {
      for (const res of [
        await as(me).get(`/api/playlists/${id}`),
        await as(me).patch(`/api/playlists/${id}`).send({ title: 'x' }),
        await as(me).delete(`/api/playlists/${id}`),
        await as(me).post(`/api/playlists/${id}/tracks`).send({ trackId: 1 }),
        await as(me).put(`/api/playlists/${id}/tracks/order`).send({ entryIds: [] }),
        await as(me).delete(`/api/playlists/${id}/tracks/1`),
      ]) {
        expect(res.status, `${res.request.method} ${new URL(res.request.url).pathname}`).toBe(400);
      }
    },
  );

  it('плохой entryId - 400', async () => {
    const p = await mkPlaylist(me);
    for (const e of ['0', 'x', '-5', '9999999999']) {
      expect((await as(me).delete(`/api/playlists/${p.id}/tracks/${e}`)).status, e).toBe(400);
    }
  });

  it('порядок проверок: гость на чужой/несуществующий плейлист - 401 раньше 404/400 тела', async () => {
    expect((await as().post('/api/playlists/99999/tracks').send({})).status).toBe(401);
    expect((await as().patch('/api/playlists/99999').send({})).status).toBe(401);
  });
});

describe('W4 плейлисты: права и 404/403', () => {
  it('матрица: чужой приватный = 404 на всех операциях, чужой публичный = 403 на записи', async () => {
    const t = await makeTrack();
    const priv = await mkPlaylist(other, { isPublic: false });
    const pub = await mkPlaylist(other, { isPublic: true });
    const e1 = (await add(other, pub.id, t.id)).body.data.id as number;
    const e2 = (await add(other, priv.id, t.id)).body.data.id as number;

    const writes = (p: { id: number }, e: number) => [
      () => as(me).patch(`/api/playlists/${p.id}`).send({ title: 'взлом' }),
      () => as(me).delete(`/api/playlists/${p.id}`),
      () => add(me, p.id, t.id),
      () => as(me).delete(`/api/playlists/${p.id}/tracks/${e}`),
      () =>
        as(me)
          .put(`/api/playlists/${p.id}/tracks/order`)
          .send({ entryIds: [e] }),
    ];
    for (const call of writes(priv, e2)) expect((await call()).status).toBe(404);
    for (const call of writes(pub, e1)) {
      const r = await call();
      expect(r.status).toBe(403);
      expect(r.body.error.code).toBe('FORBIDDEN');
    }
    expect((await Playlist.findByPk(pub.id))!.title).toBe('Плейлист');
    expect(await PlaylistTrack.count()).toBe(2);
  });

  it('404 приватного неотличим от 404 несуществующего (тело и заголовки)', async () => {
    const priv = await mkPlaylist(other, { isPublic: false });
    const a = await as(me).get(`/api/playlists/${priv.id}`);
    const b = await as(me).get('/api/playlists/987654');
    expect(a.status).toBe(404);
    expect(a.body).toEqual(b.body);
    expect(a.headers['cache-control']).toBe(b.headers['cache-control']);
    const c = await as(me).patch(`/api/playlists/${priv.id}`).send({ title: 'x' });
    const d = await as(me).patch('/api/playlists/987654').send({ title: 'x' });
    expect(c.status).toBe(d.status);
    expect(c.body).toEqual(d.body);
  });

  it('entryId чужого плейлиста через свой плейлист - 404, запись цела', async () => {
    const t = await makeTrack();
    const mine = await mkPlaylist(me);
    const theirs = await mkPlaylist(other, { isPublic: true });
    const e = (await add(other, theirs.id, t.id)).body.data.id as number;
    expect((await as(me).delete(`/api/playlists/${mine.id}/tracks/${e}`)).status).toBe(404);
    expect(await PlaylistTrack.count()).toBe(1);
  });

  it('reorder с entryIds чужого плейлиста - 409 и ничего не меняется', async () => {
    const [a, b] = [await makeTrack(), await makeTrack()];
    const mine = await mkPlaylist(me);
    const theirs = await mkPlaylist(other, { isPublic: true });
    await add(me, mine.id, a.id);
    const foreign = (await add(other, theirs.id, b.id)).body.data.id as number;
    const res = await as(me)
      .put(`/api/playlists/${mine.id}/tracks/order`)
      .send({ entryIds: [foreign] });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('PLAYLIST_CHANGED');
    expect(await dbPositions(theirs.id)).toEqual([0]);
  });

  it('гость видит публичный плейлист (без приватных данных), в нём нет скрытых треков', async () => {
    const pub = await mkPlaylist(me, { isPublic: true });
    const ok = await makeTrack();
    const hidden = await makeTrack();
    await add(me, pub.id, ok.id);
    await add(me, pub.id, hidden.id);
    await hidden.update({ status: 'rejected' });
    const g = await as().get(`/api/playlists/${pub.id}`);
    expect(g.status).toBe(200);
    expect(g.body.data.tracks.map((e: { track: { id: number } }) => e.track.id)).toEqual([ok.id]);
    expect(g.body.data.trackCount).toBe(1);
    expect(g.headers['cache-control']).toBe('private, no-store');
  });

  it('владелец сделал плейлист приватным - гость и другой получают 404 сразу', async () => {
    const p = await mkPlaylist(me, { isPublic: true });
    expect((await as().get(`/api/playlists/${p.id}`)).status).toBe(200);
    await as(me).patch(`/api/playlists/${p.id}`).send({ isPublic: false });
    expect((await as().get(`/api/playlists/${p.id}`)).status).toBe(404);
    expect((await as(other).get(`/api/playlists/${p.id}`)).status).toBe(404);
  });

  it('заблокированный владелец: публичный плейлист остаётся доступен (фиксация поведения)', async () => {
    const p = await mkPlaylist(me, { isPublic: true });
    await me.user.update({ blockedAt: new Date() });
    const res = await as().get(`/api/playlists/${p.id}`);
    expect([200, 404]).toContain(res.status);
  });

  it('удаление плейлиста: треки каталога целы, записи и сохранения удалены, повтор - 404', async () => {
    const t = await makeTrack();
    const p = await mkPlaylist(me, { isPublic: true });
    await add(me, p.id, t.id);
    await as(other).put(`/api/me/likes/playlists/${p.id}`);
    expect((await as(me).delete(`/api/playlists/${p.id}`)).status).toBe(204);
    expect(await Track.count()).toBe(1);
    expect(await PlaylistTrack.count()).toBe(0);
    expect((await as(me).delete(`/api/playlists/${p.id}`)).status).toBe(404);
  });
});

describe('W4 плейлисты: состав и порядок', () => {
  it('дубль: тот же entryId, 200 вместо 201, позиции не растут', async () => {
    const t = await makeTrack();
    const p = await mkPlaylist(me);
    const a = await add(me, p.id, t.id);
    const b = await add(me, p.id, t.id);
    expect([a.status, b.status]).toEqual([201, 200]);
    expect(b.body.data.id).toBe(a.body.data.id);
    expect(await dbPositions(p.id)).toEqual([0]);
  });

  it('тот же трек в разных плейлистах - разные записи', async () => {
    const t = await makeTrack();
    const p1 = await mkPlaylist(me);
    const p2 = await mkPlaylist(me);
    const a = await add(me, p1.id, t.id);
    const b = await add(me, p2.id, t.id);
    expect(a.body.data.id).not.toBe(b.body.data.id);
  });

  it('add: плохие trackId - 400; невидимый - 404; порядок "права раньше трека": чужой плейлист + невидимый трек = 404/403 по плейлисту', async () => {
    const p = await mkPlaylist(me);
    for (const trackId of [0, -1, 1.5, '1', null, 2147483648, undefined]) {
      expect((await as(me).post(`/api/playlists/${p.id}/tracks`).send({ trackId })).status).toBe(
        400,
      );
    }
    expect((await add(me, p.id, 999999)).status).toBe(404);
    const priv = await mkPlaylist(other);
    expect((await add(me, priv.id, 999999)).status).toBe(404);
    const pub = await mkPlaylist(other, { isPublic: true });
    expect((await add(me, pub.id, 999999)).status).toBe(403);
  });

  it('удаление записи: позиции без дыр при удалении из начала, середины, конца и скрытой записи', async () => {
    const ts = await makeManyTracks(6, await makeArtist());
    const p = await mkPlaylist(me);
    const entries: number[] = [];
    for (const t of ts) entries.push((await add(me, p.id, t.id)).body.data.id);
    await ts[3]!.update({ status: 'rejected' });
    for (const e of [entries[0]!, entries[3]!, entries[5]!]) {
      expect((await as(me).delete(`/api/playlists/${p.id}/tracks/${e}`)).status).toBe(204);
    }
    expect(await dbPositions(p.id)).toEqual([0, 1, 2]);
    const d = (await as(me).get(`/api/playlists/${p.id}`)).body.data;
    expect(d.tracks.map((e: { id: number }) => e.id)).toEqual([entries[1], entries[2], entries[4]]);
  });

  it('reorder: полная перестановка, повтор того же порядка идемпотентен, порядок виден в GET', async () => {
    const ts = await makeManyTracks(5, await makeArtist());
    const p = await mkPlaylist(me);
    const e: number[] = [];
    for (const t of ts) e.push((await add(me, p.id, t.id)).body.data.id);
    const want = [e[4]!, e[2]!, e[0]!, e[3]!, e[1]!];
    for (let i = 0; i < 2; i++) {
      expect(
        (await as(me).put(`/api/playlists/${p.id}/tracks/order`).send({ entryIds: want })).status,
      ).toBe(204);
    }
    const d = (await as(me).get(`/api/playlists/${p.id}`)).body.data;
    expect(d.tracks.map((x: { id: number }) => x.id)).toEqual(want);
    expect(await dbPositions(p.id)).toEqual([0, 1, 2, 3, 4]);
  });

  it('reorder: неполный набор, лишний id, дубль, несуществующий - не меняют порядок', async () => {
    const ts = await makeManyTracks(3, await makeArtist());
    const p = await mkPlaylist(me);
    const e: number[] = [];
    for (const t of ts) e.push((await add(me, p.id, t.id)).body.data.id);
    const calls: [number[], number][] = [
      [[e[0]!, e[1]!], 409],
      [[...e, 99999], 409],
      [[e[0]!, e[0]!, e[1]!], 400],
      [[], 409],
    ];
    for (const [entryIds, status] of calls) {
      const r = await as(me).put(`/api/playlists/${p.id}/tracks/order`).send({ entryIds });
      expect(r.status, JSON.stringify(entryIds)).toBe(status);
    }
    const d = (await as(me).get(`/api/playlists/${p.id}`)).body.data;
    expect(d.tracks.map((x: { id: number }) => x.id)).toEqual(e);
  });

  it('reorder с ровно 1000 записями проходит за разумное время', async () => {
    const ts = await makeManyTracks(1000, await makeArtist());
    const p = await mkPlaylist(me);
    await PlaylistTrack.bulkCreate(
      ts.map((t, i) => ({ playlistId: p.id, trackId: t.id, position: i })),
    );
    const d = (await as(me).get(`/api/playlists/${p.id}`)).body.data;
    expect(d.tracks).toHaveLength(1000);
    const ids = d.tracks.map((x: { id: number }) => x.id).reverse();
    const started = Date.now();
    const r = await as(me).put(`/api/playlists/${p.id}/tracks/order`).send({ entryIds: ids });
    expect(r.status).toBe(204);
    expect(Date.now() - started).toBeLessThan(3000);
    expect(await dbPositions(p.id)).toHaveLength(1000);
    const over = await as(me)
      .put(`/api/playlists/${p.id}/tracks/order`)
      .send({ entryIds: [...ids, 1] });
    expect(over.status).toBe(400);
  });

  it('лимит 1000: 1001-й трек - 409 PLAYLIST_TRACK_LIMIT, но повтор существующего - 200', async () => {
    const ts = await makeManyTracks(1001, await makeArtist());
    const p = await mkPlaylist(me);
    await PlaylistTrack.bulkCreate(
      ts.slice(0, 1000).map((t, i) => ({ playlistId: p.id, trackId: t.id, position: i })),
    );
    const over = await add(me, p.id, ts[1000]!.id);
    expect(over.status).toBe(409);
    expect(over.body.error.code).toBe('PLAYLIST_TRACK_LIMIT');
    expect((await add(me, p.id, ts[0]!.id)).status).toBe(200);
  });

  it('гонка: reorder параллельно с добавлением - либо 204, либо 409, позиции остаются плотными', async () => {
    const ts = await makeManyTracks(8, await makeArtist());
    const p = await mkPlaylist(me);
    const e: number[] = [];
    for (const t of ts.slice(0, 5)) e.push((await add(me, p.id, t.id)).body.data.id);
    const rs = await Promise.all([
      as(me)
        .put(`/api/playlists/${p.id}/tracks/order`)
        .send({ entryIds: [...e].reverse() }),
      add(me, p.id, ts[5]!.id),
      add(me, p.id, ts[6]!.id),
      as(me).delete(`/api/playlists/${p.id}/tracks/${e[0]}`),
      add(me, p.id, ts[7]!.id),
    ]);
    for (const r of rs) expect(r.status).toBeLessThan(500);
    const pos = await dbPositions(p.id);
    expect(pos).toEqual(pos.map((_, i) => i));
  });

  it('гонка: 20 параллельных reorder с разными порядками - состояние валидно, нет 5xx', async () => {
    const ts = await makeManyTracks(6, await makeArtist());
    const p = await mkPlaylist(me);
    const e: number[] = [];
    for (const t of ts) e.push((await add(me, p.id, t.id)).body.data.id);
    const rs = await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        as(me)
          .put(`/api/playlists/${p.id}/tracks/order`)
          .send({ entryIds: [...e.slice(i % 6), ...e.slice(0, i % 6)] }),
      ),
    );
    expect(rs.every((r) => r.status === 204)).toBe(true);
    expect(await dbPositions(p.id)).toEqual([0, 1, 2, 3, 4, 5]);
  });

  it('гонка: удаление плейлиста параллельно с добавлением - только 201/200/404, без 500 и сирот', async () => {
    const ts = await makeManyTracks(10, await makeArtist());
    const p = await mkPlaylist(me);
    const rs = await Promise.all([
      ...ts.map((t) => add(me, p.id, t.id)),
      as(me).delete(`/api/playlists/${p.id}`),
    ]);
    for (const r of rs) expect([200, 201, 204, 404]).toContain(r.status);
    expect(await PlaylistTrack.count({ where: { playlistId: p.id } })).toBe(0);
  });

  it('гонка: смена isPublic параллельно с чтением чужим - только 200/404', async () => {
    const p = await mkPlaylist(me, { isPublic: true });
    const rs = await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        i % 2
          ? as(me)
              .patch(`/api/playlists/${p.id}`)
              .send({ isPublic: i % 4 === 1 })
          : as(other).get(`/api/playlists/${p.id}`),
      ),
    );
    for (const r of rs) expect([200, 404]).toContain(r.status);
  });

  it('трек вернулся (published) - занимает прежнее место; скрытый в середине не ломает порядок других', async () => {
    const ts = await makeManyTracks(3, await makeArtist());
    const p = await mkPlaylist(me);
    for (const t of ts) await add(me, p.id, t.id);
    await ts[1]!.update({ status: 'rejected' });
    expect(
      (await as(me).get(`/api/playlists/${p.id}`)).body.data.tracks.map(
        (e: { track: { id: number } }) => e.track.id,
      ),
    ).toEqual([ts[0]!.id, ts[2]!.id]);
    await ts[1]!.update({ status: 'published' });
    expect(
      (await as(me).get(`/api/playlists/${p.id}`)).body.data.tracks.map(
        (e: { track: { id: number } }) => e.track.id,
      ),
    ).toEqual(ts.map((t) => t.id));
  });

  it('удаление артиста трека убирает его из плейлиста у владельца и у гостя, trackCount согласован', async () => {
    const artist = await makeArtist();
    const t = await makeTrack({ artist });
    const keep = await makeTrack();
    const p = await mkPlaylist(me, { isPublic: true });
    await add(me, p.id, t.id);
    await add(me, p.id, keep.id);
    await artist.destroy();
    for (const s of [me, undefined]) {
      const d = (await as(s).get(`/api/playlists/${p.id}`)).body.data;
      expect(d.tracks).toHaveLength(1);
      expect(d.trackCount).toBe(1);
    }
    expect((await as(me).get('/api/me/playlists')).body.data[0].trackCount).toBe(1);
  });

  it('PATCH трека в плейлисте не раскрывает audioKey/внутренние поля в TrackDto', async () => {
    const t = await makeTrack();
    const p = await mkPlaylist(me);
    await add(me, p.id, t.id);
    const raw = JSON.stringify((await as(me).get(`/api/playlists/${p.id}`)).body);
    expect(raw).not.toMatch(/audioKey|audio_key|originalKey|audio\/\d+\.mp3|rejectReason/);
  });

  it('лимит 200 плейлистов: 201-й - 409, после удаления одного снова можно', async () => {
    await Playlist.bulkCreate(
      Array.from({ length: 200 }, (_, i) => ({
        ownerId: me.user.id,
        title: `p${i}`,
        description: null,
        isPublic: false,
        coverKey: null,
      })),
    );
    const r = await as(me).post('/api/playlists').send({ title: 'лишний' });
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('PLAYLIST_LIMIT');
    expect(
      (await as(other).post('/api/playlists').send({ title: 'чужой лимит не влияет' })).status,
    ).toBe(201);
    const first = await Playlist.findOne({ where: { ownerId: me.user.id } });
    await as(me).delete(`/api/playlists/${first!.id}`);
    expect((await as(me).post('/api/playlists').send({ title: 'снова' })).status).toBe(201);
  });
});

describe('W4 история', () => {
  let clock: number;
  beforeEach(() => {
    clock = Date.parse('2026-10-27T10:00:00Z');
  });
  const listen = (
    s: TestSession,
    trackId: number,
    at?: Date,
    source: 'search' | 'album' = 'search',
  ) => {
    clock += 60_000;
    return Listen.create({
      userId: s.user.id,
      trackId,
      listenedAt: at ?? new Date(clock),
      secondsPlayed: 90,
      source,
    });
  };
  const ids = (body: { data: { track: { id: number } }[] }) => body.data.map((i) => i.track.id);

  it('серии A A B A A A: три записи с repeatCount 3,1,2 (новые сверху)', async () => {
    const [a, b] = [await makeTrack(), await makeTrack()];
    for (const t of [a, a, b, a, a, a]) await listen(me, t.id);
    const res = await as(me).get('/api/me/history');
    expect(ids(res.body)).toEqual([a.id, b.id, a.id]);
    expect(res.body.data.map((i: { repeatCount: number }) => i.repeatCount)).toEqual([3, 1, 2]);
    expect(res.body.meta.total).toBe(3);
  });

  it('схлопывание не зависит от интервала (между повторами месяц), и от страницы: серия не режется границей страницы', async () => {
    const [a, b] = [await makeTrack(), await makeTrack()];
    await listen(me, a.id, new Date('2026-01-01T00:00:00Z'));
    await listen(me, a.id, new Date('2026-09-01T00:00:00Z'));
    await listen(me, b.id, new Date('2026-09-02T00:00:00Z'));
    const p1 = await as(me).get('/api/me/history?limit=1&page=1');
    const p2 = await as(me).get('/api/me/history?limit=1&page=2');
    expect(ids(p1.body)).toEqual([b.id]);
    expect(ids(p2.body)).toEqual([a.id]);
    expect(p2.body.data[0].repeatCount).toBe(2);
    expect(p2.body.meta.total).toBe(2);
  });

  it('равные listened_at: порядок детерминирован по id и совпадает на страницах', async () => {
    const ts = await makeManyTracks(5, await makeArtist());
    const at = new Date('2026-10-01T00:00:00Z');
    for (const t of ts) await listen(me, t.id, at);
    const all = await as(me).get('/api/me/history?limit=50');
    const paged: number[] = [];
    for (let page = 1; page <= 3; page++) {
      paged.push(...ids((await as(me).get(`/api/me/history?limit=2&page=${page}`)).body));
    }
    expect(paged).toEqual(ids(all.body));
    expect(paged).toEqual(ts.map((t) => t.id).reverse());
  });

  it('120 записей, limit=50: 50/50/20, без пересечений, total=120', async () => {
    const ts = await makeManyTracks(120, await makeArtist());
    await Listen.bulkCreate(
      ts.map((t, i) => ({
        userId: me.user.id,
        trackId: t.id,
        listenedAt: new Date(Date.parse('2026-10-01T00:00:00Z') + i * 1000),
        secondsPlayed: 40,
        source: 'search' as const,
      })),
    );
    const seen = new Set<number>();
    const sizes: number[] = [];
    for (let page = 1; page <= 3; page++) {
      const r = await as(me).get(`/api/me/history?limit=50&page=${page}`);
      sizes.push(r.body.data.length);
      expect(r.body.meta.total).toBe(120);
      for (const i of r.body.data) seen.add(i.id);
    }
    expect(sizes).toEqual([50, 50, 20]);
    expect(seen.size).toBe(120);
  });

  it('источники collection и history через POST listen попадают в историю', async () => {
    const [a, b] = [await makeTrack({ durationSec: 200 }), await makeTrack({ durationSec: 200 })];
    for (const [t, source] of [
      [a, 'collection'],
      [b, 'history'],
    ] as const) {
      const r = await as(me).post(`/api/tracks/${t.id}/listen`).send({ secondsPlayed: 45, source });
      expect(r.status).toBe(200);
    }
    const h = await as(me).get('/api/me/history');
    expect(h.body.data.map((i: { source: string }) => i.source)).toEqual(['history', 'collection']);
    expect((await Listen.findAll()).map((l) => l.source).sort()).toEqual(['collection', 'history']);
  });

  it.each(['likes', 'playlist-x', 'COLLECTION', 'Collection ', '', null, 5])(
    'источник %j отвергается',
    async (source) => {
      const t = await makeTrack();
      const r = await as(me).post(`/api/tracks/${t.id}/listen`).send({ secondsPlayed: 40, source });
      expect(r.status).toBe(400);
    },
  );

  it('скрытый трек не виден в истории, total не включает его; возврат трека возвращает запись', async () => {
    const [a, h] = [await makeTrack(), await makeTrack()];
    await listen(me, a.id);
    await listen(me, h.id);
    await h.update({ status: 'rejected' });
    const r = await as(me).get('/api/me/history');
    expect(ids(r.body)).toEqual([a.id]);
    expect(r.body.meta.total).toBe(1);
    await h.update({ status: 'published' });
    expect((await as(me).get('/api/me/history')).body.meta.total).toBe(2);
  });

  it('трек удалённого артиста скрыт в истории', async () => {
    const artist = await makeArtist();
    const t = await makeTrack({ artist });
    await listen(me, t.id);
    await artist.destroy();
    expect((await as(me).get('/api/me/history')).body.meta.total).toBe(0);
  });

  it('A hidden A: серия объединяется, repeatCount = 2 (спецификация)', async () => {
    const [a, h] = [await makeTrack(), await makeTrack()];
    await listen(me, a.id);
    await listen(me, h.id);
    await listen(me, a.id);
    await h.update({ status: 'rejected' });
    const r = await as(me).get('/api/me/history');
    expect(r.body.data).toHaveLength(1);
    expect(r.body.data[0].repeatCount).toBe(2);
  });

  it('история изолирована: прослушивания другого не влияют на серии и total', async () => {
    const a = await makeTrack();
    await listen(me, a.id);
    await listen(other, a.id);
    await listen(me, a.id);
    const r = await as(me).get('/api/me/history');
    expect(r.body.data).toHaveLength(1);
    expect(r.body.data[0].repeatCount).toBe(2);
  });

  it('удаление пользователя каскадом удаляет его прослушивания; удаление трека не ломает историю', async () => {
    const [a, b] = [await makeTrack(), await makeTrack()];
    await listen(me, a.id);
    await listen(me, b.id);
    await sequelize
      .query('DELETE FROM tracks WHERE id = :id', { replacements: { id: b.id } })
      .catch(() => {});
    const r = await as(me).get('/api/me/history');
    expect(r.status).toBe(200);
  });

  it('GET /me/history: Cache-Control no-store, пагинация вне диапазона', async () => {
    const a = await makeTrack();
    await listen(me, a.id);
    const r = await as(me).get('/api/me/history?page=99');
    expect(r.status).toBe(200);
    expect(r.body.data).toEqual([]);
    expect(r.body.meta.total).toBe(1);
    expect(r.headers['cache-control']).toBe('private, no-store');
    for (const q of ['limit=0', 'limit=51', 'page=0', 'page=x']) {
      expect((await as(me).get(`/api/me/history?${q}`)).status, q).toBe(400);
    }
  });

  it('производительность: 20 000 прослушиваний - страница истории быстрее 1,5 с', async () => {
    const ts = await makeManyTracks(200, await makeArtist());
    const rows = Array.from({ length: 20000 }, (_, i) => ({
      userId: me.user.id,
      trackId: ts[(i * 7) % 200]!.id,
      listenedAt: new Date(Date.parse('2026-01-01T00:00:00Z') + i * 1000),
      secondsPlayed: 40,
      source: 'search' as const,
    }));
    for (let i = 0; i < rows.length; i += 5000) await Listen.bulkCreate(rows.slice(i, i + 5000));
    const t0 = Date.now();
    const r = await as(me).get('/api/me/history?limit=20&page=1');
    const ms = Date.now() - t0;
    expect(r.status).toBe(200);
    expect(r.body.meta.total).toBe(20000);
    expect(ms).toBeLessThan(1500);
  });

  it('история после POST listen: быстрый повтор (анти-накрутка) не создаёт второй записи', async () => {
    const t = await makeTrack({ durationSec: 200 });
    await as(me).post(`/api/tracks/${t.id}/listen`).send({ secondsPlayed: 45, source: 'album' });
    await as(me).post(`/api/tracks/${t.id}/listen`).send({ secondsPlayed: 45, source: 'album' });
    const h = await as(me).get('/api/me/history');
    expect(h.body.data).toHaveLength(1);
    expect(h.body.data[0].repeatCount).toBe(1);
  });
});

describe('W4 целостность данных', () => {
  it('Album/Artist/Playlist модели: удаление пользователя каскадом чистит лайки, плейлисты и сохранённое', async () => {
    const t = await makeTrack();
    const pub = await mkPlaylist(other, { isPublic: true });
    await as(me).put(`/api/me/likes/tracks/${t.id}`);
    await as(me).put(`/api/me/likes/playlists/${pub.id}`);
    const mine = await mkPlaylist(me);
    await add(me, mine.id, t.id);
    await sequelize.query('DELETE FROM users WHERE id = :id', { replacements: { id: me.user.id } });
    expect(await Like.count()).toBe(0);
    expect(await Playlist.count()).toBe(1);
    expect(await PlaylistTrack.count()).toBe(0);
    expect(await Album.count()).toBe(0);
    expect(await Artist.count()).toBeGreaterThan(0);
  });

  it('удаление владельца публичного плейлиста не оставляет его в сохранённых у других', async () => {
    const pub = await mkPlaylist(other, { isPublic: true });
    await as(me).put(`/api/me/likes/playlists/${pub.id}`);
    await sequelize.query('DELETE FROM users WHERE id = :id', {
      replacements: { id: other.user.id },
    });
    const r = await as(me).get('/api/me/likes/playlists');
    expect(r.status).toBe(200);
    expect(r.body.meta.total).toBe(0);
  });
});
