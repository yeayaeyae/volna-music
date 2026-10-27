import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { Listen, sequelize } from '../src/models/index.js';
import type { ListenSource } from '../src/models/listen.js';
import { makeApp } from './setup/auth-helpers.js';
import { makeArtist, makeTrack } from './setup/catalog-factories.js';
import { truncateAll } from './setup/helpers.js';
import { client, makeSession, type TestSession } from './setup/library-helpers.js';

const app = makeApp();

let me: TestSession;
let other: TestSession;
let clock: number;

beforeEach(async () => {
  await truncateAll(sequelize);
  me = await makeSession();
  other = await makeSession();
  clock = Date.parse('2026-10-27T10:00:00Z');
});

afterAll(async () => {
  await sequelize.close();
});

const as = (s?: TestSession) => client(app, s);

/** Прослушивание с монотонно растущим временем. */
async function listen(
  s: TestSession,
  trackId: number,
  extra: { secondsPlayed?: number; source?: ListenSource } = {},
) {
  clock += 60_000;
  return Listen.create({
    userId: s.user.id,
    trackId,
    listenedAt: new Date(clock),
    secondsPlayed: extra.secondsPlayed ?? 100,
    source: extra.source ?? 'search',
  });
}

const trackIds = (body: { data: { track: { id: number } }[] }) => body.data.map((i) => i.track.id);

describe('GET /api/me/history', () => {
  it('без токена - 401; пустая история - пустой список', async () => {
    expect((await as().get('/api/me/history')).status).toBe(401);
    const res = await as(me).get('/api/me/history');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ data: [], meta: { page: 1, limit: 20, total: 0 } });
  });

  it('новые сверху, поля записи', async () => {
    const [a, b] = [await makeTrack({ title: 'A' }), await makeTrack({ title: 'B' })];
    await listen(me, a.id, { secondsPlayed: 30, source: 'album' });
    const last = await listen(me, b.id, { secondsPlayed: 77, source: 'wave' });

    const res = await as(me).get('/api/me/history');
    expect(res.headers['cache-control']).toBe('private, no-store');
    expect(trackIds(res.body)).toEqual([b.id, a.id]);
    expect(res.body.data[0]).toMatchObject({
      id: last.id,
      secondsPlayed: 77,
      source: 'wave',
      repeatCount: 1,
      track: { id: b.id, title: 'B', streamUrl: `/api/tracks/${b.id}/stream` },
    });
    expect(res.body.data[0].listenedAt).toBe(new Date(clock).toISOString());
    expect(res.body.meta.total).toBe(2);
  });

  it('подряд идущие прослушивания одного трека схлопываются, повтор через другой трек - нет', async () => {
    const [a, b] = [await makeTrack(), await makeTrack()];
    await listen(me, a.id);
    await listen(me, a.id);
    const lastA = await listen(me, a.id, { secondsPlayed: 5, source: 'home' });
    await listen(me, b.id);
    await listen(me, a.id);
    await listen(me, a.id);

    const res = await as(me).get('/api/me/history');
    expect(trackIds(res.body)).toEqual([a.id, b.id, a.id]);
    expect(res.body.data.map((i: { repeatCount: number }) => i.repeatCount)).toEqual([2, 1, 3]);
    expect(res.body.meta.total).toBe(3);
    // у серии берутся данные последнего прослушивания
    expect(res.body.data[2]).toMatchObject({ id: lastA.id, secondsPlayed: 5, source: 'home' });
  });

  it('скрытый трек между двумя прослушиваниями не разрывает серию и не показывается', async () => {
    const [a, hidden] = [await makeTrack(), await makeTrack()];
    await listen(me, a.id);
    await listen(me, hidden.id);
    await listen(me, a.id);
    await hidden.update({ status: 'rejected' });

    const res = await as(me).get('/api/me/history');
    expect(trackIds(res.body)).toEqual([a.id]);
    expect(res.body.data[0].repeatCount).toBe(2);
    expect(res.body.meta.total).toBe(1);
  });

  it('история изолирована по пользователям и не схлопывается между ними', async () => {
    const a = await makeTrack();
    await listen(me, a.id);
    await listen(other, a.id);
    await listen(me, a.id);

    const mine = await as(me).get('/api/me/history');
    expect(mine.body.data).toHaveLength(1);
    expect(mine.body.data[0].repeatCount).toBe(2);
    const theirs = await as(other).get('/api/me/history');
    expect(theirs.body.data).toHaveLength(1);
    expect(theirs.body.data[0].repeatCount).toBe(1);
  });

  it('пагинация считается по схлопнутым записям', async () => {
    const artist = await makeArtist();
    const tracks = [];
    for (let i = 0; i < 5; i++) tracks.push(await makeTrack({ artist }));
    for (const t of tracks) {
      await listen(me, t.id);
      await listen(me, t.id);
    }
    const p1 = await as(me).get('/api/me/history?limit=2');
    expect(p1.body.meta).toEqual({ page: 1, limit: 2, total: 5 });
    expect(trackIds(p1.body)).toEqual([tracks[4]!.id, tracks[3]!.id]);
    const p3 = await as(me).get('/api/me/history?limit=2&page=3');
    expect(trackIds(p3.body)).toEqual([tracks[0]!.id]);
    const p9 = await as(me).get('/api/me/history?limit=2&page=9');
    expect(p9.status).toBe(200);
    expect(p9.body.data).toEqual([]);
    expect(p9.body.meta.total).toBe(5);
  });

  it('валидация пагинации', async () => {
    expect((await as(me).get('/api/me/history?limit=100')).status).toBe(400);
    expect((await as(me).get('/api/me/history?page=abc')).status).toBe(400);
  });

  it('согласуется с POST /tracks/:id/listen: два быстрых прослушивания - одна запись истории', async () => {
    const track = await makeTrack({ durationSec: 200 });
    const post = () =>
      as(me).post(`/api/tracks/${track.id}/listen`).send({ secondsPlayed: 40, source: 'search' });
    expect((await post()).status).toBe(200);
    expect((await post()).status).toBe(200);
    const res = await as(me).get('/api/me/history');
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0]).toMatchObject({ secondsPlayed: 40, source: 'search' });
  });
});
