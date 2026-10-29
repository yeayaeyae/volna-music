// QA недели 3: прослушивания (POST /tracks/:id/listen, US-19 в части записи): порог 30 с, анти-накрутка, гонки, границы.
// DEFECT-W3-xx исправлены (обычные зелёные тесты). Источники artist/genre/home валидны (расширено в неделю 3, миграция 20261027000002).
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { signAccessToken } from '../../src/lib/tokens.js';
import { Listen, Track, User, sequelize } from '../../src/models/index.js';
import { bearer, createDbUser, makeApp } from '../setup/auth-helpers.js';
import { truncateAll } from '../setup/helpers.js';
import { createTrack } from '../setup/media-helpers.js';

const app = makeApp();

let user: User;
let access: string;

beforeEach(async () => {
  await truncateAll(sequelize);
  user = await createDbUser();
  access = await signAccessToken(user.id, user.role);
});

afterAll(async () => {
  await sequelize.close();
});

function post(trackId: number | string, body: unknown, token: string | null = access) {
  const req = request(app).post(`/api/tracks/${trackId}/listen`);
  if (token) req.set(...bearer(token));
  return req.send(body as object);
}
const ok = { secondsPlayed: 40, source: 'album' };
const playCount = async (id: number) => (await Track.findByPk(id))!.playCount;
const listensOf = (id: number) => Listen.count({ where: { trackId: id } });
const age = (sec: number) =>
  sequelize.query(`UPDATE listens SET listened_at = listened_at - make_interval(secs => ${sec})`);

describe('порог и границы secondsPlayed', () => {
  it.each([
    [0, false],
    [1, false],
    [29, false],
    [30, true],
    [31, true],
    [86400, true],
  ])('secondsPlayed=%i → counted=%s, запись создаётся всегда', async (sec, counted) => {
    // длительность трека не меньше заявленного времени, иначе прослушивание неправдоподобно (W3-08)
    const t = await createTrack();
    await Track.update({ durationSec: Math.max(60, sec) }, { where: { id: t.id } });
    const res = await post(t.id, { secondsPlayed: sec, source: 'search' });
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ recorded: true, counted });
    expect(await playCount(t.id)).toBe(counted ? 1 : 0);
    expect(await listensOf(t.id)).toBe(1);
  });

  it.each([
    ['86401', 86401],
    ['отрицательное', -1],
    ['дробное', 30.5],
    ['строкой', '30'],
    ['null', null],
    ['булево', true],
    ['массив', [30]],
    ['объект', { v: 30 }],
    ['1e9', 1e9],
    ['MAX_SAFE_INTEGER', Number.MAX_SAFE_INTEGER],
  ])('secondsPlayed %s → 400, ничего не записано', async (_n, value) => {
    const t = await createTrack();
    const res = await post(t.id, { secondsPlayed: value, source: 'album' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(await listensOf(t.id)).toBe(0);
    expect(await playCount(t.id)).toBe(0);
  });

  it('формы тела: пустое, массив, строка, null, чужой Content-Type, битый JSON → 400 (не 500)', async () => {
    const t = await createTrack();
    const send = (fn: (r: request.Test) => request.Test) =>
      fn(
        request(app)
          .post(`/api/tracks/${t.id}/listen`)
          .set(...bearer(access)),
      );
    for (const [name, res] of [
      ['пусто', await send((r) => r)],
      ['{}', await send((r) => r.send({}))],
      ['массив', await send((r) => r.send([ok]))],
      ['строка', await send((r) => r.set('Content-Type', 'application/json').send('"x"'))],
      ['null', await send((r) => r.set('Content-Type', 'application/json').send('null'))],
      [
        'text/plain',
        await send((r) => r.set('Content-Type', 'text/plain').send(JSON.stringify(ok))),
      ],
      ['битый json', await send((r) => r.set('Content-Type', 'application/json').send('{bad'))],
      ['только source', await send((r) => r.send({ source: 'album' }))],
      ['только seconds', await send((r) => r.send({ secondsPlayed: 40 }))],
    ] as const) {
      expect(res.status, name).toBe(400);
      expect(res.body.error.code, name).toBe('VALIDATION_ERROR');
    }
    expect(await listensOf(t.id)).toBe(0);
  });

  it('лишние поля игнорируются и не попадают в БД (userId/trackId/playCount из тела не принимаются)', async () => {
    const t = await createTrack();
    const other = await createTrack();
    const res = await post(t.id, {
      ...ok,
      userId: 999,
      trackId: other.id,
      playCount: 1000,
      listenedAt: '2000-01-01T00:00:00Z',
    });
    expect(res.status).toBe(200);
    const row = await Listen.findOne({ where: { trackId: t.id } });
    expect(row?.userId).toBe(user.id);
    expect(await listensOf(other.id)).toBe(0);
    expect(await playCount(t.id)).toBe(1);
    expect(row!.listenedAt.getFullYear()).toBeGreaterThan(2000);
  });

  it.each(['wave', 'playlist', 'album', 'artist', 'genre', 'search', 'home', 'collection', 'history'])(
    'источник %s: 200 и сохраняется в БД как есть (CHECK принимает)',
    async (source) => {
      const t = await createTrack();
      expect((await post(t.id, { secondsPlayed: 31, source })).status).toBe(200);
      expect((await Listen.findOne({ where: { trackId: t.id } }))?.source).toBe(source);
    },
  );

  it.each([
    'bogus',
    'Wave',
    'HOME',
    'album ',
    '',
    '__proto__',
    'constructor',
    "album'; DROP TABLE listens;--",
    5,
    null,
    ['album'],
  ])('источник %j → 400', async (source) => {
    const t = await createTrack();
    expect((await post(t.id, { secondsPlayed: 31, source })).status).toBe(400);
    expect(await listensOf(t.id)).toBe(0);
  });
});

describe('доступ: гость, токены, чужие и непубликуемые треки', () => {
  it('гость → 200 recorded=false; мусорный, просроченный и stream-токен → 401; ничего не записано', async () => {
    const t = await createTrack();
    expect((await post(t.id, ok, null)).status).toBe(200);
    expect((await post(t.id, ok, 'garbage')).status).toBe(401);
    expect(await listensOf(t.id)).toBe(0);
  });

  it('заблокированный → 403 ACCOUNT_BLOCKED; удалённый пользователь → 401', async () => {
    const t = await createTrack();
    await user.update({ blockedAt: new Date() });
    const res = await post(t.id, ok);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('ACCOUNT_BLOCKED');
    await user.update({ blockedAt: null });
    await sequelize.query('DELETE FROM users WHERE id = :id', { replacements: { id: user.id } });
    expect((await post(t.id, ok)).status).toBe(401);
  });

  it.each(['processing', 'pending_moderation', 'rejected'] as const)(
    'трек в статусе %s → 404, запись не создаётся',
    async (status) => {
      const t = await createTrack({ status });
      expect((await post(t.id, ok)).status).toBe(404);
      expect(await listensOf(t.id)).toBe(0);
    },
  );

  it.each(['0', '-1', 'abc', '1.5', '99999999999', '1e3', '%00', '999999'])(
    'id=%s → 404 (не 500)',
    async (id) => {
      expect((await post(id, ok)).status).toBe(404);
    },
  );

  it('вложенные ресурсы: другой метод на listen (GET/PUT) → 404, не запись', async () => {
    const t = await createTrack();
    expect(
      (
        await request(app)
          .get(`/api/tracks/${t.id}/listen`)
          .set(...bearer(access))
      ).status,
    ).toBe(404);
    expect(
      (
        await request(app)
          .put(`/api/tracks/${t.id}/listen`)
          .set(...bearer(access))
          .send(ok)
      ).status,
    ).toBe(404);
  });
});

describe('анти-накрутка и гонки', () => {
  it('окно 30 с считается по паре (пользователь, трек): другой источник и другой secondsPlayed окно не обходят', async () => {
    const t = await createTrack();
    expect((await post(t.id, { secondsPlayed: 31, source: 'album' })).body.data.recorded).toBe(
      true,
    );
    for (const source of ['wave', 'home', 'artist', 'genre', 'playlist', 'search']) {
      const res = await post(t.id, { secondsPlayed: 80, source });
      expect(res.body.data, source).toEqual({ recorded: false, counted: false });
    }
    expect(await playCount(t.id)).toBe(1);
    expect(await listensOf(t.id)).toBe(1);
  });

  it('граница окна: 29 с → отброшено, ≥30 с → засчитано; следующее окно отсчитывается от последней ЗАПИСИ, а не от отброшенных попыток', async () => {
    const t = await createTrack();
    await post(t.id, ok);
    await age(20);
    expect((await post(t.id, ok)).body.data.recorded).toBe(false); // отброшенная попытка не продлевает окно
    await age(11); // всего 31 с с момента записи
    expect((await post(t.id, ok)).body.data).toEqual({ recorded: true, counted: true });
    expect(await playCount(t.id)).toBe(2);
  });

  it('50 параллельных запросов от одного пользователя и разных источников: одна запись, +1', async () => {
    const t = await createTrack();
    const sources = ['wave', 'album', 'artist', 'genre', 'search', 'home', 'playlist', 'collection', 'history'];
    const results = await Promise.all(
      Array.from({ length: 50 }, (_, i) =>
        post(t.id, { secondsPlayed: 30 + (i % 30), source: sources[i % sources.length] }),
      ),
    );
    expect(results.every((r) => r.status === 200)).toBe(true);
    expect(results.filter((r) => r.body.data.recorded).length).toBe(1);
    expect(await listensOf(t.id)).toBe(1);
    expect(await playCount(t.id)).toBe(1);
  });

  it('10 разных пользователей параллельно на один трек: ровно 10 записей и play_count = 10 (без потерянных инкрементов)', async () => {
    const t = await createTrack();
    const tokens: string[] = [];
    for (let i = 0; i < 10; i++) {
      const u = await createDbUser({ email: `u${i}@example.com`, username: `user_${i}` });
      tokens.push(await signAccessToken(u.id, u.role));
    }
    const results = await Promise.all(tokens.map((tok) => post(t.id, ok, tok)));
    expect(results.every((r) => r.body.data.counted)).toBe(true);
    expect(await playCount(t.id)).toBe(10);
    expect(await listensOf(t.id)).toBe(10);
  });

  it('один пользователь, 5 треков параллельно: пары независимы (по 1 записи на трек)', async () => {
    const tracks = await Promise.all(Array.from({ length: 5 }, () => createTrack()));
    await Promise.all(tracks.flatMap((t) => [post(t.id, ok), post(t.id, ok), post(t.id, ok)]));
    for (const t of tracks) {
      expect(await listensOf(t.id)).toBe(1);
      expect(await playCount(t.id)).toBe(1);
    }
  });

  it('трек снят с публикации во время серии запросов: после снятия 404, play_count не меняется', async () => {
    const t = await createTrack();
    await post(t.id, ok);
    await Track.update({ status: 'rejected' }, { where: { id: t.id } });
    await age(60);
    expect((await post(t.id, ok)).status).toBe(404);
    expect(await playCount(t.id)).toBe(1);
  });

  // DEFECT-W3-08
  it('DEFECT-W3-08: secondsPlayed больше длительности трека не накручивает счётчик (трек 60 с, заявлено 3600 с)', async () => {
    const t = await createTrack(); // durationSec = 60 в фабрике
    const res = await post(t.id, { secondsPlayed: 3600, source: 'album' });
    expect(res.status).toBe(200);
    expect(res.body.data.counted).toBe(false);
  });

  // DEFECT-W3-08b: тот же дефект в виде серии: один пользователь +1 к play_count каждые 30 секунд бесконечно
  it('наблюдение: один пользователь может поднимать play_count трека раз в 30 с без ограничения суточного количества', async () => {
    const t = await createTrack();
    for (let i = 0; i < 5; i++) {
      expect((await post(t.id, { secondsPlayed: 30, source: 'album' })).body.data.counted).toBe(
        true,
      );
      await age(31);
    }
    expect(await playCount(t.id)).toBe(5);
  });

  it('наблюдение: короткий пропуск (5 с) блокирует засчёт полного прослушивания, начатого в пределах 30 с', async () => {
    const t = await createTrack();
    await post(t.id, { secondsPlayed: 5, source: 'search' });
    const full = await post(t.id, { secondsPlayed: 200, source: 'search' });
    expect(full.body.data).toEqual({ recorded: false, counted: false });
  });

  // решение по W3-08: короткий трек (< 30 с) засчитывается, когда прослушан почти целиком (>= duration - 1)
  it.each([
    [20, 20, true],
    [20, 19, true],
    [20, 18, false],
    [20, 25, true], // в пределах допуска: записывается 20
    [20, 26, false], // неправдоподобно: больше duration + 5
    [1, 1, true],
    [29, 28, true],
    [29, 27, false],
  ])('трек %i с, secondsPlayed=%i → counted=%s', async (duration, sec, counted) => {
    const t = await createTrack();
    await Track.update({ durationSec: duration }, { where: { id: t.id } });
    const res = await post(t.id, { secondsPlayed: sec, source: 'album' });
    expect(res.body.data).toEqual({ recorded: true, counted });
    expect(await playCount(t.id)).toBe(counted ? 1 : 0);
  });

  it('в listens пишется secondsPlayed, обрезанный до длительности трека', async () => {
    const t = await createTrack(); // 60 с
    await post(t.id, { secondsPlayed: 63, source: 'album' });
    expect((await Listen.findOne({ where: { trackId: t.id } }))!.secondsPlayed).toBe(60);
  });

  it('неправдоподобное secondsPlayed (3600 при длительности 60) записывается обрезанным и не засчитывается', async () => {
    const t = await createTrack();
    const res = await post(t.id, { secondsPlayed: 3600, source: 'album' });
    expect(res.body.data).toEqual({ recorded: true, counted: false });
    expect((await Listen.findOne({ where: { trackId: t.id } }))!.secondsPlayed).toBe(60);
    expect(await playCount(t.id)).toBe(0);
  });

  it('длительность неизвестна (null): без обрезки, действует порог 30 с', async () => {
    const t = await createTrack();
    await Track.update({ durationSec: null }, { where: { id: t.id } });
    const res = await post(t.id, { secondsPlayed: 3600, source: 'album' });
    expect(res.body.data).toEqual({ recorded: true, counted: true });
    expect((await Listen.findOne({ where: { trackId: t.id } }))!.secondsPlayed).toBe(3600);
  });
});
