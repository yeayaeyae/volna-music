import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Response } from 'supertest';
import { Artist, Like, Playlist, sequelize } from '../src/models/index.js';
import { makeApp } from './setup/auth-helpers.js';
import { makeAlbum, makeArtist, makeManyTracks, makeTrack } from './setup/catalog-factories.js';
import { truncateAll } from './setup/helpers.js';
import { client, makeSession, type TestSession } from './setup/library-helpers.js';

const app = makeApp();

let me: TestSession;
let other: TestSession;

beforeEach(async () => {
  await truncateAll(sequelize);
  me = await makeSession();
  other = await makeSession();
});

afterAll(async () => {
  await sequelize.close();
});

const as = (s?: TestSession) => client(app, s);

describe('доступ', () => {
  const calls: [string, string][] = [
    ['get', '/api/me/likes/tracks'],
    ['put', '/api/me/likes/tracks/1'],
    ['delete', '/api/me/likes/tracks/1'],
    ['post', '/api/me/likes/tracks/check'],
    ['get', '/api/me/likes/albums'],
    ['put', '/api/me/likes/artists/1'],
    ['get', '/api/me/likes/playlists'],
    ['get', '/api/me/collection'],
    ['get', '/api/me/playlists'],
    ['get', '/api/me/history'],
  ];

  it.each(calls)('%s %s без токена - 401', async (method, url) => {
    const agent = request(app) as unknown as Record<string, (u: string) => Promise<Response>>;
    const res = await agent[method]!(url);
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHORIZED');
  });
});

describe('лайки треков', () => {
  it('PUT идемпотентен (204 дважды), трек появляется в списке один раз', async () => {
    const track = await makeTrack({ title: 'Летать' });
    const first = await as(me).put(`/api/me/likes/tracks/${track.id}`);
    const second = await as(me).put(`/api/me/likes/tracks/${track.id}`);
    expect(first.status).toBe(204);
    expect(first.text).toBe('');
    expect(second.status).toBe(204);

    const list = await as(me).get('/api/me/likes/tracks');
    expect(list.status).toBe(200);
    expect(list.headers['cache-control']).toBe('private, no-store');
    expect(list.body.meta).toEqual({ page: 1, limit: 20, total: 1 });
    expect(list.body.data).toHaveLength(1);
    expect(list.body.data[0]).toMatchObject({ id: track.id, title: 'Летать' });
    expect(list.body.data[0].streamUrl).toBe(`/api/tracks/${track.id}/stream`);
  });

  it('повторный PUT не меняет время лайка', async () => {
    const track = await makeTrack();
    await as(me).put(`/api/me/likes/tracks/${track.id}`);
    const before = (await Like.findOne({ where: { userId: me.user.id } }))!.createdAt.getTime();
    await new Promise((r) => setTimeout(r, 20));
    await as(me).put(`/api/me/likes/tracks/${track.id}`);
    const after = (await Like.findOne({ where: { userId: me.user.id } }))!.createdAt.getTime();
    expect(after).toBe(before);
  });

  it('DELETE идемпотентен: снимает лайк, повтор и неизвестный id - 204', async () => {
    const track = await makeTrack();
    await as(me).put(`/api/me/likes/tracks/${track.id}`);
    expect((await as(me).delete(`/api/me/likes/tracks/${track.id}`)).status).toBe(204);
    expect((await as(me).delete(`/api/me/likes/tracks/${track.id}`)).status).toBe(204);
    expect((await as(me).delete('/api/me/likes/tracks/999999')).status).toBe(204);
    const list = await as(me).get('/api/me/likes/tracks');
    expect(list.body.meta.total).toBe(0);
    expect(list.body.data).toEqual([]);
  });

  it('лайки разных пользователей независимы', async () => {
    const track = await makeTrack();
    await as(me).put(`/api/me/likes/tracks/${track.id}`);
    const list = await as(other).get('/api/me/likes/tracks');
    expect(list.body.meta.total).toBe(0);
    await as(other).delete(`/api/me/likes/tracks/${track.id}`);
    expect((await as(me).get('/api/me/likes/tracks')).body.meta.total).toBe(1);
  });

  it('невидимый или несуществующий трек - 404 на запись', async () => {
    const draft = await makeTrack({ status: 'pending_moderation' });
    const rejected = await makeTrack({ status: 'rejected' });
    const deleted = await makeArtist();
    const orphan = await makeTrack({ artist: deleted });
    await deleted.destroy();

    for (const id of [draft.id, rejected.id, orphan.id, 999_999]) {
      const res = await as(me).put(`/api/me/likes/tracks/${id}`);
      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe('NOT_FOUND');
    }
    expect((await as(me).get('/api/me/likes/tracks')).body.meta.total).toBe(0);
  });

  it('трек, ставший невидимым, пропадает из списка, счётчика и check, но лайк не теряется', async () => {
    const visible = await makeTrack();
    const hidden = await makeTrack();
    await as(me).put(`/api/me/likes/tracks/${visible.id}`);
    await as(me).put(`/api/me/likes/tracks/${hidden.id}`);
    await hidden.update({ status: 'rejected' });

    const list = await as(me).get('/api/me/likes/tracks');
    expect(list.body.meta.total).toBe(1);
    expect(list.body.data.map((t: { id: number }) => t.id)).toEqual([visible.id]);

    const check = await as(me)
      .post('/api/me/likes/tracks/check')
      .send({ ids: [visible.id, hidden.id] });
    expect(check.body.data).toEqual({ [visible.id]: true, [hidden.id]: false });

    await hidden.update({ status: 'published' });
    expect((await as(me).get('/api/me/likes/tracks')).body.meta.total).toBe(2);
  });

  it('удаление лайка скрытого трека работает (снять можно всегда)', async () => {
    const track = await makeTrack();
    await as(me).put(`/api/me/likes/tracks/${track.id}`);
    await track.update({ status: 'rejected' });
    expect((await as(me).delete(`/api/me/likes/tracks/${track.id}`)).status).toBe(204);
    expect(await Like.count({ where: { userId: me.user.id } })).toBe(0);
  });

  it('новые лайки сверху, пагинация и total', async () => {
    const artist = await makeArtist();
    const tracks = await makeManyTracks(5, artist);
    for (const t of tracks) {
      await as(me).put(`/api/me/likes/tracks/${t.id}`);
      await new Promise((r) => setTimeout(r, 5));
    }
    const p1 = await as(me).get('/api/me/likes/tracks?limit=2');
    expect(p1.body.meta).toEqual({ page: 1, limit: 2, total: 5 });
    expect(p1.body.data.map((t: { id: number }) => t.id)).toEqual([tracks[4]!.id, tracks[3]!.id]);
    const p3 = await as(me).get('/api/me/likes/tracks?limit=2&page=3');
    expect(p3.body.data.map((t: { id: number }) => t.id)).toEqual([tracks[0]!.id]);
    const p9 = await as(me).get('/api/me/likes/tracks?limit=2&page=9');
    expect(p9.status).toBe(200);
    expect(p9.body.data).toEqual([]);
    expect(p9.body.meta.total).toBe(5);
  });

  it('валидация: плохой id, limit вне диапазона', async () => {
    expect((await as(me).put('/api/me/likes/tracks/abc')).status).toBe(400);
    expect((await as(me).put('/api/me/likes/tracks/0')).status).toBe(400);
    expect((await as(me).put('/api/me/likes/tracks/99999999999')).status).toBe(400);
    const res = await as(me).get('/api/me/likes/tracks?limit=51');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect((await as(me).get('/api/me/likes/tracks?page=0')).status).toBe(400);
  });

  it('дизлайк заменяется лайком, DELETE дизлайк не трогает', async () => {
    const track = await makeTrack();
    await Like.create({ userId: me.user.id, trackId: track.id, value: -1 });
    expect((await as(me).get('/api/me/likes/tracks')).body.meta.total).toBe(0);
    expect(
      (
        await as(me)
          .post('/api/me/likes/tracks/check')
          .send({ ids: [track.id] })
      ).body.data,
    ).toEqual({ [track.id]: false });

    await as(me).delete(`/api/me/likes/tracks/${track.id}`);
    expect((await Like.findOne({ where: { userId: me.user.id } }))!.value).toBe(-1);

    await as(me).put(`/api/me/likes/tracks/${track.id}`);
    expect((await Like.findOne({ where: { userId: me.user.id } }))!.value).toBe(1);
    expect((await as(me).get('/api/me/likes/tracks')).body.meta.total).toBe(1);
  });
});

describe('POST /me/likes/tracks/check', () => {
  it('возвращает карту id -> bool для каждого запрошенного id, дубли схлопываются', async () => {
    const [a, b] = [await makeTrack(), await makeTrack()];
    await as(me).put(`/api/me/likes/tracks/${a.id}`);
    const res = await as(me)
      .post('/api/me/likes/tracks/check')
      .send({ ids: [a.id, b.id, a.id, 424242] });
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ [a.id]: true, [b.id]: false, 424242: false });
  });

  it('до 100 id, 101 - 400', async () => {
    const ids = Array.from({ length: 100 }, (_, i) => i + 1);
    const ok = await as(me).post('/api/me/likes/tracks/check').send({ ids });
    expect(ok.status).toBe(200);
    expect(Object.keys(ok.body.data)).toHaveLength(100);

    const tooMany = await as(me)
      .post('/api/me/likes/tracks/check')
      .send({ ids: [...ids, 101] });
    expect(tooMany.status).toBe(400);
    expect(tooMany.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('валидация тела', async () => {
    for (const body of [
      {},
      { ids: [] },
      { ids: ['1'] },
      { ids: [1.5] },
      { ids: [0] },
      { ids: 5 },
    ]) {
      const res = await as(me).post('/api/me/likes/tracks/check').send(body);
      expect(res.status).toBe(400);
    }
  });
});

describe('альбомы', () => {
  it('сохранить, идемпотентно, список, снять', async () => {
    const artist = await makeArtist();
    const album = await makeAlbum(artist, { title: 'Лето' });
    await makeTrack({ artist, album });

    expect((await as(me).put(`/api/me/likes/albums/${album.id}`)).status).toBe(204);
    expect((await as(me).put(`/api/me/likes/albums/${album.id}`)).status).toBe(204);
    const list = await as(me).get('/api/me/likes/albums');
    expect(list.body.meta.total).toBe(1);
    expect(list.body.data[0]).toMatchObject({ id: album.id, title: 'Лето', trackCount: 1 });

    const check = await as(me)
      .post('/api/me/likes/albums/check')
      .send({ ids: [album.id, 777] });
    expect(check.body.data).toEqual({ [album.id]: true, 777: false });

    expect((await as(me).delete(`/api/me/likes/albums/${album.id}`)).status).toBe(204);
    expect((await as(me).delete(`/api/me/likes/albums/${album.id}`)).status).toBe(204);
    expect((await as(me).get('/api/me/likes/albums')).body.meta.total).toBe(0);
  });

  it('альбом без видимых треков и неизвестный - 404', async () => {
    const artist = await makeArtist();
    const empty = await makeAlbum(artist);
    await makeTrack({ artist, album: empty, status: 'processing' });
    expect((await as(me).put(`/api/me/likes/albums/${empty.id}`)).status).toBe(404);
    expect((await as(me).put('/api/me/likes/albums/12345')).status).toBe(404);
  });
});

describe('подписки на артистов', () => {
  it('подписаться, список, отписаться', async () => {
    const artist = await makeArtist({ name: 'Волна', slug: 'volna' });
    await makeTrack({ artist });
    expect((await as(me).put(`/api/me/likes/artists/${artist.id}`)).status).toBe(204);
    expect((await as(me).put(`/api/me/likes/artists/${artist.id}`)).status).toBe(204);
    const list = await as(me).get('/api/me/likes/artists');
    expect(list.body.data).toHaveLength(1);
    expect(list.body.data[0]).toMatchObject({ id: artist.id, slug: 'volna', trackCount: 1 });
    expect(
      (
        await as(me)
          .post('/api/me/likes/artists/check')
          .send({ ids: [artist.id] })
      ).body.data,
    ).toEqual({ [artist.id]: true });
    await as(me).delete(`/api/me/likes/artists/${artist.id}`);
    expect((await as(me).get('/api/me/likes/artists')).body.meta.total).toBe(0);
  });

  it('удалённый артист - 404 на запись и скрыт в списке', async () => {
    const artist = await makeArtist();
    await makeTrack({ artist });
    await as(me).put(`/api/me/likes/artists/${artist.id}`);
    await Artist.destroy({ where: { id: artist.id } });
    expect((await as(me).get('/api/me/likes/artists')).body.meta.total).toBe(0);
    expect((await as(me).put(`/api/me/likes/artists/${artist.id}`)).status).toBe(404);
  });

  it('артист без треков доступен для подписки', async () => {
    const artist = await makeArtist();
    expect((await as(me).put(`/api/me/likes/artists/${artist.id}`)).status).toBe(204);
    const list = await as(me).get('/api/me/likes/artists');
    expect(list.body.data[0]).toMatchObject({ id: artist.id, trackCount: 0 });
  });
});

describe('сохранённые плейлисты', () => {
  it('чужой публичный сохраняется, приватный и свой - нет', async () => {
    const pub = await Playlist.create({
      ownerId: other.user.id,
      title: 'Публичный',
      description: null,
      coverKey: null,
      isPublic: true,
    });
    const priv = await Playlist.create({
      ownerId: other.user.id,
      title: 'Приватный',
      description: null,
      coverKey: null,
      isPublic: false,
    });
    const mine = await Playlist.create({
      ownerId: me.user.id,
      title: 'Мой',
      description: null,
      coverKey: null,
      isPublic: true,
    });

    expect((await as(me).put(`/api/me/likes/playlists/${pub.id}`)).status).toBe(204);
    expect((await as(me).put(`/api/me/likes/playlists/${priv.id}`)).status).toBe(404);
    const own = await as(me).put(`/api/me/likes/playlists/${mine.id}`);
    expect(own.status).toBe(409);
    expect(own.body.error.code).toBe('CANNOT_SAVE_OWN_PLAYLIST');

    const list = await as(me).get('/api/me/likes/playlists');
    expect(list.body.data.map((p: { id: number }) => p.id)).toEqual([pub.id]);
    expect(list.body.data[0].owner.id).toBe(other.user.id);

    // владелец закрыл плейлист - из чужой коллекции он пропадает
    await pub.update({ isPublic: false });
    expect((await as(me).get('/api/me/likes/playlists')).body.meta.total).toBe(0);
  });
});

describe('GET /me/collection', () => {
  it('пустая коллекция', async () => {
    const res = await as(me).get('/api/me/collection');
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({
      tracks: { total: 0, items: [] },
      albums: { total: 0, items: [] },
      artists: { total: 0, items: [] },
      playlists: { total: 0, items: [] },
      savedPlaylists: { total: 0, items: [] },
    });
  });

  it('счётчики полные, элементов не больше 6, новые сверху', async () => {
    const artist = await makeArtist();
    const tracks = await makeManyTracks(8, artist);
    for (const t of tracks) {
      await as(me).put(`/api/me/likes/tracks/${t.id}`);
      await new Promise((r) => setTimeout(r, 3));
    }
    const album = await makeAlbum(artist);
    await makeTrack({ artist, album });
    await as(me).put(`/api/me/likes/albums/${album.id}`);
    await as(me).put(`/api/me/likes/artists/${artist.id}`);
    await as(me).post('/api/playlists').send({ title: 'Один', isPublic: false });

    const res = await as(me).get('/api/me/collection');
    const { data } = res.body;
    expect(data.tracks.total).toBe(8);
    expect(data.tracks.items).toHaveLength(6);
    expect(data.tracks.items[0].id).toBe(tracks[7]!.id);
    expect(data.albums.total).toBe(1);
    expect(data.artists.total).toBe(1);
    expect(data.artists.items[0].id).toBe(artist.id);
    expect(data.playlists.total).toBe(1);
    expect(data.playlists.items[0].title).toBe('Один');
    expect(data.savedPlaylists.total).toBe(0);
  });
});
