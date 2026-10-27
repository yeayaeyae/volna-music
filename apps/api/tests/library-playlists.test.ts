import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { QueryTypes } from 'sequelize';
import {
  MAX_PLAYLISTS_PER_USER,
  MAX_PLAYLIST_TRACKS,
  type PlaylistDetailDto,
  type PlaylistEntryDto,
} from '@volna/shared';
import { Playlist, PlaylistTrack, sequelize } from '../src/models/index.js';
import { makeApp } from './setup/auth-helpers.js';
import { makeArtist, makeManyTracks, makeTrack } from './setup/catalog-factories.js';
import { truncateAll } from './setup/helpers.js';
import { client, makeSession, type TestSession } from './setup/library-helpers.js';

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

async function createPlaylist(s: TestSession, body: Record<string, unknown> = {}) {
  const res = await as(s)
    .post('/api/playlists')
    .send({ title: 'Для бега', isPublic: false, ...body });
  expect(res.status).toBe(201);
  return res.body.data as { id: number; title: string; isPublic: boolean };
}

async function addTrack(s: TestSession, playlistId: number, trackId: number) {
  return as(s).post(`/api/playlists/${playlistId}/tracks`).send({ trackId });
}

async function detail(s: TestSession | undefined, id: number): Promise<PlaylistDetailDto> {
  const res = await as(s).get(`/api/playlists/${id}`);
  expect(res.status).toBe(200);
  return res.body.data;
}

/** Позиции записей в БД по порядку. */
async function dbPositions(playlistId: number): Promise<number[]> {
  const rows = await sequelize.query<{ position: number }>(
    'SELECT position FROM playlist_tracks WHERE playlist_id = :playlistId ORDER BY position',
    { type: QueryTypes.SELECT, replacements: { playlistId } },
  );
  return rows.map((r) => r.position);
}

describe('POST /api/playlists', () => {
  it('создаёт плейлист (201), возвращает PlaylistDto', async () => {
    const res = await as(me)
      .post('/api/playlists')
      .send({ title: '  Для бега  ', description: '  Быстрые треки  ', isPublic: true });
    expect(res.status).toBe(201);
    expect(res.headers['cache-control']).toBe('private, no-store');
    expect(res.body.data).toMatchObject({
      title: 'Для бега',
      description: 'Быстрые треки',
      isPublic: true,
      coverUrl: null,
      trackCount: 0,
      owner: { id: me.user.id, username: 'anna', avatarUrl: null },
    });
    expect(typeof res.body.data.id).toBe('number');
    expect(new Date(res.body.data.createdAt).toString()).not.toBe('Invalid Date');
  });

  it('isPublic по умолчанию false, пустое описание = null', async () => {
    const res = await as(me).post('/api/playlists').send({ title: 'X', description: '   ' });
    expect(res.status).toBe(201);
    expect(res.body.data.isPublic).toBe(false);
    expect(res.body.data.description).toBeNull();
  });

  it('без токена - 401', async () => {
    const res = await as().post('/api/playlists').send({ title: 'X' });
    expect(res.status).toBe(401);
  });

  it.each([
    ['пустое название', { title: '' }],
    ['название из пробелов', { title: '   ' }],
    ['нет названия', {}],
    ['название не строка', { title: 5 }],
    ['101 символ', { title: 'a'.repeat(101) }],
    ['невидимые символы', { title: '​​⠀' }],
    ['управляющие символы', { title: 'a\u0000b' }],
    ['описание 501 символ', { title: 'ok', description: 'a'.repeat(501) }],
    ['NUL в описании', { title: 'ok', description: 'a\u0000b' }],
    ['isPublic не boolean', { title: 'ok', isPublic: 'yes' }],
  ])('валидация: %s - 400', async (_name, body) => {
    const res = await as(me).post('/api/playlists').send(body);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(res.body.error.details.length).toBeGreaterThan(0);
  });

  it('граничные значения принимаются: название 100, описание 500, перевод строки', async () => {
    const res = await as(me)
      .post('/api/playlists')
      .send({ title: 'я'.repeat(100), description: `${'б'.repeat(250)}\n${'в'.repeat(249)}` });
    expect(res.status).toBe(201);
    expect(res.body.data.title).toHaveLength(100);
    expect(res.body.data.description).toHaveLength(500);
  });

  it('лимит: не более 200 плейлистов на пользователя', async () => {
    await Playlist.bulkCreate(
      Array.from({ length: MAX_PLAYLISTS_PER_USER }, (_, i) => ({
        ownerId: me.user.id,
        title: `P${i}`,
        description: null,
        coverKey: null,
        isPublic: false,
      })),
    );
    const res = await as(me).post('/api/playlists').send({ title: 'лишний' });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('PLAYLIST_LIMIT');
    // у другого пользователя лимит свой
    expect((await as(other).post('/api/playlists').send({ title: 'ok' })).status).toBe(201);
  });

  it('гонка: параллельные создания на границе лимита дают ровно 200', async () => {
    await Playlist.bulkCreate(
      Array.from({ length: MAX_PLAYLISTS_PER_USER - 2 }, (_, i) => ({
        ownerId: me.user.id,
        title: `P${i}`,
        description: null,
        coverKey: null,
        isPublic: false,
      })),
    );
    const results = await Promise.all(
      Array.from({ length: 6 }, (_, i) =>
        as(me)
          .post('/api/playlists')
          .send({ title: `race ${i}` }),
      ),
    );
    expect(results.filter((r) => r.status === 201)).toHaveLength(2);
    expect(results.filter((r) => r.status === 409)).toHaveLength(4);
    expect(await Playlist.count({ where: { ownerId: me.user.id } })).toBe(MAX_PLAYLISTS_PER_USER);
  });
});

describe('GET /api/me/playlists', () => {
  it('только свои, новые сверху, с пагинацией', async () => {
    const a = await createPlaylist(me, { title: 'A' });
    const b = await createPlaylist(me, { title: 'B' });
    const c = await createPlaylist(me, { title: 'C' });
    await createPlaylist(other, { title: 'чужой' });

    const res = await as(me).get('/api/me/playlists?limit=2');
    expect(res.status).toBe(200);
    expect(res.body.meta).toEqual({ page: 1, limit: 2, total: 3 });
    expect(res.body.data.map((p: { id: number }) => p.id)).toEqual([c.id, b.id]);
    const p2 = await as(me).get('/api/me/playlists?limit=2&page=2');
    expect(p2.body.data.map((p: { id: number }) => p.id)).toEqual([a.id]);
    expect((await as(me).get('/api/me/playlists?limit=0')).status).toBe(400);
  });
});

describe('GET /api/playlists/:id (права)', () => {
  it('владелец видит свой приватный', async () => {
    const pl = await createPlaylist(me);
    const d = await detail(me, pl.id);
    expect(d).toMatchObject({ id: pl.id, title: 'Для бега', tracks: [] });
  });

  it('чужой приватный, несуществующий и приватный для гостя - одинаковый 404', async () => {
    const pl = await createPlaylist(me);
    const foreign = await as(other).get(`/api/playlists/${pl.id}`);
    const missing = await as(other).get('/api/playlists/987654');
    const guest = await as().get(`/api/playlists/${pl.id}`);
    for (const res of [foreign, missing, guest]) {
      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe('NOT_FOUND');
    }
    expect(foreign.body).toEqual(missing.body);
  });

  it('публичный открыт чужому и гостю', async () => {
    const pl = await createPlaylist(me, { isPublic: true });
    expect((await as(other).get(`/api/playlists/${pl.id}`)).status).toBe(200);
    expect((await as().get(`/api/playlists/${pl.id}`)).status).toBe(200);
  });

  it('неверный токен - 401 даже для публичного; плохой id - 400', async () => {
    const pl = await createPlaylist(me, { isPublic: true });
    const bad = await as({ user: me.user, token: 'garbage' }).get(`/api/playlists/${pl.id}`);
    expect(bad.status).toBe(401);
    expect((await as(me).get('/api/playlists/abc')).status).toBe(400);
  });
});

describe('PATCH и DELETE /api/playlists/:id', () => {
  it('владелец меняет поля частично', async () => {
    const pl = await createPlaylist(me, { description: 'старое' });
    const res = await as(me).patch(`/api/playlists/${pl.id}`).send({ title: ' Новое ' });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ title: 'Новое', description: 'старое', isPublic: false });

    const pub = await as(me)
      .patch(`/api/playlists/${pl.id}`)
      .send({ isPublic: true, description: null });
    expect(pub.body.data).toMatchObject({ title: 'Новое', description: null, isPublic: true });
  });

  it('валидация PATCH: пустое тело, плохое название', async () => {
    const pl = await createPlaylist(me);
    expect((await as(me).patch(`/api/playlists/${pl.id}`).send({})).status).toBe(400);
    expect((await as(me).patch(`/api/playlists/${pl.id}`).send({ title: '  ' })).status).toBe(400);
    expect((await as(me).patch(`/api/playlists/${pl.id}`).send({ isPublic: 1 })).status).toBe(400);
  });

  it('чужой публичный - 403, чужой приватный и несуществующий - 404, гость - 401', async () => {
    const pub = await createPlaylist(me, { isPublic: true });
    const priv = await createPlaylist(me, { isPublic: false });

    const forbidden = await as(other).patch(`/api/playlists/${pub.id}`).send({ title: 'взлом' });
    expect(forbidden.status).toBe(403);
    expect(forbidden.body.error.code).toBe('FORBIDDEN');
    expect((await as(other).patch(`/api/playlists/${priv.id}`).send({ title: 'x' })).status).toBe(
      404,
    );
    expect((await as(other).patch('/api/playlists/99999').send({ title: 'x' })).status).toBe(404);
    expect((await as().patch(`/api/playlists/${pub.id}`).send({ title: 'x' })).status).toBe(401);

    expect((await detail(me, pub.id)).title).toBe('Для бега');
  });

  it('DELETE: владелец 204 (записи уходят каскадом), чужие 403/404, повтор 404', async () => {
    const pub = await createPlaylist(me, { isPublic: true });
    const priv = await createPlaylist(me, { isPublic: false });
    const track = await makeTrack();
    await addTrack(me, pub.id, track.id);

    expect((await as(other).delete(`/api/playlists/${pub.id}`)).status).toBe(403);
    expect((await as(other).delete(`/api/playlists/${priv.id}`)).status).toBe(404);
    expect((await as().delete(`/api/playlists/${pub.id}`)).status).toBe(401);

    const del = await as(me).delete(`/api/playlists/${pub.id}`);
    expect(del.status).toBe(204);
    expect(await PlaylistTrack.count({ where: { playlistId: pub.id } })).toBe(0);
    expect((await as(me).delete(`/api/playlists/${pub.id}`)).status).toBe(404);
    expect((await as(me).get(`/api/playlists/${pub.id}`)).status).toBe(404);
  });
});

describe('треки в плейлисте', () => {
  it('добавление: 201, записи в порядке добавления, trackCount растёт', async () => {
    const pl = await createPlaylist(me);
    const [t1, t2] = [await makeTrack({ title: 'Один' }), await makeTrack({ title: 'Два' })];

    const r1 = await addTrack(me, pl.id, t1.id);
    expect(r1.status).toBe(201);
    expect(r1.body.data).toMatchObject({ track: { id: t1.id, title: 'Один' } });
    expect(typeof r1.body.data.id).toBe('number');
    await addTrack(me, pl.id, t2.id);

    const d = await detail(me, pl.id);
    expect(d.trackCount).toBe(2);
    expect(d.tracks.map((e) => e.track.id)).toEqual([t1.id, t2.id]);
    expect(await dbPositions(pl.id)).toEqual([0, 1]);
    const list = await as(me).get('/api/me/playlists');
    expect(list.body.data[0].trackCount).toBe(2);
  });

  it('повторное добавление идемпотентно: 200 и та же запись, дубля нет', async () => {
    const pl = await createPlaylist(me);
    const track = await makeTrack();
    const first = await addTrack(me, pl.id, track.id);
    const again = await addTrack(me, pl.id, track.id);
    expect(first.status).toBe(201);
    expect(again.status).toBe(200);
    expect(again.body.data.id).toBe(first.body.data.id);
    expect(await PlaylistTrack.count({ where: { playlistId: pl.id } })).toBe(1);
  });

  it('невидимый, неизвестный трек - 404; плохое тело - 400', async () => {
    const pl = await createPlaylist(me);
    const draft = await makeTrack({ status: 'pending_moderation' });
    const dead = await makeArtist();
    const orphan = await makeTrack({ artist: dead });
    await dead.destroy();

    for (const id of [draft.id, orphan.id, 424242]) {
      const res = await addTrack(me, pl.id, id);
      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe('NOT_FOUND');
    }
    for (const body of [{}, { trackId: '5' }, { trackId: 1.5 }, { trackId: 0 }]) {
      expect((await as(me).post(`/api/playlists/${pl.id}/tracks`).send(body)).status).toBe(400);
    }
    expect(await PlaylistTrack.count({ where: { playlistId: pl.id } })).toBe(0);
  });

  it('права: чужой публичный 403, чужой приватный 404, гость 401', async () => {
    const pub = await createPlaylist(me, { isPublic: true });
    const priv = await createPlaylist(me, { isPublic: false });
    const track = await makeTrack();
    expect((await addTrack(other, pub.id, track.id)).status).toBe(403);
    expect((await addTrack(other, priv.id, track.id)).status).toBe(404);
    expect(
      (await as().post(`/api/playlists/${pub.id}/tracks`).send({ trackId: track.id })).status,
    ).toBe(401);
    expect(await PlaylistTrack.count()).toBe(0);
  });

  it('скрытые треки не показываются и не считаются, после возвращения - на месте', async () => {
    const pl = await createPlaylist(me);
    const [a, b, c] = [await makeTrack(), await makeTrack(), await makeTrack()];
    for (const t of [a, b, c]) await addTrack(me, pl.id, t.id);
    await b.update({ status: 'rejected' });

    const d = await detail(me, pl.id);
    expect(d.trackCount).toBe(2);
    expect(d.tracks.map((e) => e.track.id)).toEqual([a.id, c.id]);

    await b.update({ status: 'published' });
    expect((await detail(me, pl.id)).tracks.map((e) => e.track.id)).toEqual([a.id, b.id, c.id]);
  });

  it('удаление записи: 204, позиции без дыр, повтор и чужая запись - 404', async () => {
    const pl = await createPlaylist(me);
    const other2 = await createPlaylist(me, { title: 'второй' });
    const tracks = [await makeTrack(), await makeTrack(), await makeTrack()];
    const entries: PlaylistEntryDto[] = [];
    for (const t of tracks) entries.push((await addTrack(me, pl.id, t.id)).body.data);
    const foreignEntry = (await addTrack(me, other2.id, tracks[0]!.id)).body
      .data as PlaylistEntryDto;

    const del = await as(me).delete(`/api/playlists/${pl.id}/tracks/${entries[1]!.id}`);
    expect(del.status).toBe(204);
    expect(await dbPositions(pl.id)).toEqual([0, 1]);
    expect((await detail(me, pl.id)).tracks.map((e) => e.track.id)).toEqual([
      tracks[0]!.id,
      tracks[2]!.id,
    ]);

    const again = await as(me).delete(`/api/playlists/${pl.id}/tracks/${entries[1]!.id}`);
    expect(again.status).toBe(404);
    // запись другого плейлиста через этот плейлист не удалить
    expect((await as(me).delete(`/api/playlists/${pl.id}/tracks/${foreignEntry.id}`)).status).toBe(
      404,
    );
    expect((await as(me).delete(`/api/playlists/${pl.id}/tracks/abc`)).status).toBe(400);
    expect(await PlaylistTrack.count({ where: { playlistId: other2.id } })).toBe(1);

    // после удаления трек можно добавить снова - в конец
    await addTrack(me, pl.id, tracks[1]!.id);
    expect(await dbPositions(pl.id)).toEqual([0, 1, 2]);
  });

  it('удаление записи: чужой публичный 403, чужой приватный 404', async () => {
    const pub = await createPlaylist(me, { isPublic: true });
    const track = await makeTrack();
    const entry = (await addTrack(me, pub.id, track.id)).body.data as PlaylistEntryDto;
    expect((await as(other).delete(`/api/playlists/${pub.id}/tracks/${entry.id}`)).status).toBe(
      403,
    );
    expect((await as().delete(`/api/playlists/${pub.id}/tracks/${entry.id}`)).status).toBe(401);
    expect(await PlaylistTrack.count({ where: { playlistId: pub.id } })).toBe(1);
  });

  it('лимит: не более 1000 записей', async () => {
    const pl = await createPlaylist(me);
    const artist = await makeArtist();
    const tracks = await makeManyTracks(MAX_PLAYLIST_TRACKS, artist);
    await PlaylistTrack.bulkCreate(
      tracks.map((t, i) => ({ playlistId: pl.id, trackId: t.id, position: i })),
    );
    const extra = await makeTrack();
    const res = await addTrack(me, pl.id, extra.id);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('PLAYLIST_TRACK_LIMIT');
    // повторное добавление уже имеющегося трека на лимите всё равно идемпотентно
    expect((await addTrack(me, pl.id, tracks[0]!.id)).status).toBe(200);
    expect(await PlaylistTrack.count({ where: { playlistId: pl.id } })).toBe(MAX_PLAYLIST_TRACKS);
  }, 60_000);

  it('гонка: параллельные добавления дают уникальные плотные позиции', async () => {
    const pl = await createPlaylist(me);
    const artist = await makeArtist();
    const tracks = await makeManyTracks(12, artist);
    const results = await Promise.all(tracks.map((t) => addTrack(me, pl.id, t.id)));
    expect(results.map((r) => r.status)).toEqual(tracks.map(() => 201));
    expect(await dbPositions(pl.id)).toEqual(Array.from({ length: 12 }, (_, i) => i));
  });

  it('гонка: одновременное добавление одного и того же трека создаёт одну запись', async () => {
    const pl = await createPlaylist(me);
    const track = await makeTrack();
    const results = await Promise.all(
      Array.from({ length: 5 }, () => addTrack(me, pl.id, track.id)),
    );
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    expect(results.filter((r) => r.status === 200)).toHaveLength(4);
    expect(await PlaylistTrack.count({ where: { playlistId: pl.id } })).toBe(1);
  });

  it('гонка: одновременные удаления и добавления оставляют позиции плотными', async () => {
    const pl = await createPlaylist(me);
    const artist = await makeArtist();
    const tracks = await makeManyTracks(8, artist);
    const entries: PlaylistEntryDto[] = [];
    for (const t of tracks.slice(0, 6)) entries.push((await addTrack(me, pl.id, t.id)).body.data);

    const ops = [
      ...entries.slice(0, 3).map((e) => as(me).delete(`/api/playlists/${pl.id}/tracks/${e.id}`)),
      addTrack(me, pl.id, tracks[6]!.id),
      addTrack(me, pl.id, tracks[7]!.id),
    ];
    const results = await Promise.all(ops);
    expect(results.every((r) => r.status < 300)).toBe(true);
    expect(await dbPositions(pl.id)).toEqual([0, 1, 2, 3, 4]);
  });
});

describe('PUT /api/playlists/:id/tracks/order', () => {
  async function setup(count = 3) {
    const pl = await createPlaylist(me);
    const entries: PlaylistEntryDto[] = [];
    const tracks = [];
    for (let i = 0; i < count; i++) {
      const track = await makeTrack();
      tracks.push(track);
      entries.push((await addTrack(me, pl.id, track.id)).body.data);
    }
    return { pl, entries, tracks };
  }

  const order = (s: TestSession | undefined, id: number, entryIds: unknown) =>
    as(s).put(`/api/playlists/${id}/tracks/order`).send({ entryIds });

  it('переставляет записи (204), порядок сохраняется', async () => {
    const { pl, entries, tracks } = await setup();
    const res = await order(me, pl.id, [entries[2]!.id, entries[0]!.id, entries[1]!.id]);
    expect(res.status).toBe(204);
    expect((await detail(me, pl.id)).tracks.map((e) => e.track.id)).toEqual([
      tracks[2]!.id,
      tracks[0]!.id,
      tracks[1]!.id,
    ]);
    expect(await dbPositions(pl.id)).toEqual([0, 1, 2]);
    // новый трек встаёт после переставленных
    const t = await makeTrack();
    await addTrack(me, pl.id, t.id);
    expect((await detail(me, pl.id)).tracks.at(-1)!.track.id).toBe(t.id);
  });

  it('несовпадение набора - 409 PLAYLIST_CHANGED, порядок не меняется', async () => {
    const { pl, entries, tracks } = await setup();
    const [e0, e1, e2] = entries.map((e) => e.id) as [number, number, number];
    for (const ids of [
      [e0, e1],
      [e0, e1, e2, 999999],
      [e0, e1, 999999],
    ]) {
      const res = await order(me, pl.id, ids);
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('PLAYLIST_CHANGED');
    }
    expect((await detail(me, pl.id)).tracks.map((e) => e.track.id)).toEqual(
      tracks.map((t) => t.id),
    );
  });

  it('валидация: дубли, не массив, не числа, слишком много', async () => {
    const { pl, entries } = await setup(2);
    const [e0, e1] = entries.map((e) => e.id) as [number, number];
    expect((await order(me, pl.id, [e0, e0])).status).toBe(400);
    expect((await order(me, pl.id, 'x')).status).toBe(400);
    expect((await order(me, pl.id, [String(e0), e1])).status).toBe(400);
    expect(
      (
        await order(
          me,
          pl.id,
          Array.from({ length: 1001 }, (_, i) => i + 1),
        )
      ).status,
    ).toBe(400);
    expect((await as(me).put(`/api/playlists/${pl.id}/tracks/order`).send({})).status).toBe(400);
  });

  it('права: чужой публичный 403, чужой приватный 404, гость 401', async () => {
    const { pl, entries } = await setup(2);
    const ids = entries.map((e) => e.id).reverse();
    expect((await order(other, pl.id, ids)).status).toBe(404);
    await as(me).patch(`/api/playlists/${pl.id}`).send({ isPublic: true });
    expect((await order(other, pl.id, ids)).status).toBe(403);
    expect((await order(undefined, pl.id, ids)).status).toBe(401);
  });

  it('скрытые записи не мешают и уходят в конец', async () => {
    const { pl, entries, tracks } = await setup(3);
    await tracks[1]!.update({ status: 'rejected' });
    const res = await order(me, pl.id, [entries[2]!.id, entries[0]!.id]);
    expect(res.status).toBe(204);
    expect(await dbPositions(pl.id)).toEqual([0, 1, 2]);
    await tracks[1]!.update({ status: 'published' });
    expect((await detail(me, pl.id)).tracks.map((e) => e.track.id)).toEqual([
      tracks[2]!.id,
      tracks[0]!.id,
      tracks[1]!.id,
    ]);
    // полный список (с учётом скрытого) теперь рассогласован - 409
    await tracks[1]!.update({ status: 'rejected' });
    expect((await order(me, pl.id, [entries[0]!.id, entries[1]!.id, entries[2]!.id])).status).toBe(
      409,
    );
  });

  it('пустой плейлист: пустой список допустим', async () => {
    const pl = await createPlaylist(me);
    expect((await order(me, pl.id, [])).status).toBe(204);
  });
});
