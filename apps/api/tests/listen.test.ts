import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { signAccessToken } from '../src/lib/tokens.js';
import { recordListen } from '../src/media/listen.js';
import { Listen, Track, User, sequelize } from '../src/models/index.js';
import { bearer, createDbUser, makeApp } from './setup/auth-helpers.js';
import { truncateAll } from './setup/helpers.js';
import { createTrack } from './setup/media-helpers.js';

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

const listen = (trackId: number, body: unknown, token: string | null = access) => {
  const req = request(app).post(`/api/tracks/${trackId}/listen`);
  if (token) req.set(...bearer(token));
  return req.send(body as object);
};

const playCount = async (trackId: number) => (await Track.findByPk(trackId))!.playCount;
const listensOf = (trackId: number) => Listen.count({ where: { trackId } });

/** Сдвигает все прослушивания назад во времени (имитация «прошло N секунд»). */
const ageListens = (seconds: number) =>
  sequelize.query(
    `UPDATE listens SET listened_at = listened_at - make_interval(secs => ${seconds})`,
  );

describe('POST /api/tracks/:id/listen', () => {
  it('30 секунд и больше - запись в listens и play_count + 1', async () => {
    const track = await createTrack();
    const res = await listen(track.id, { secondsPlayed: 30, source: 'album' });
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ recorded: true, counted: true });
    expect(await playCount(track.id)).toBe(1);

    const row = await Listen.findOne({ where: { trackId: track.id } });
    expect(row).toMatchObject({ userId: user.id, secondsPlayed: 30, source: 'album' });
    expect(Math.abs(row!.listenedAt.getTime() - Date.now())).toBeLessThan(10_000);
  });

  it('29 секунд - запись истории есть, play_count не растёт', async () => {
    const track = await createTrack();
    const res = await listen(track.id, { secondsPlayed: 29, source: 'search' });
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ recorded: true, counted: false });
    expect(await playCount(track.id)).toBe(0);
    expect(await listensOf(track.id)).toBe(1);
  });

  it('0 секунд допустимо, источники wave/playlist/album/artist/genre/search/home/collection/history принимаются', async () => {
    for (const source of ['wave', 'playlist', 'album', 'artist', 'genre', 'search', 'home', 'collection', 'history']) {
      const track = await createTrack();
      expect((await listen(track.id, { secondsPlayed: 0, source })).status).toBe(200);
    }
  });

  it.each(['artist', 'genre', 'home', 'collection', 'history'] as const)(
    'источник %s принимается и сохраняется как есть',
    async (source) => {
      const track = await createTrack();
      const res = await listen(track.id, { secondsPlayed: 40, source });
      expect(res.status).toBe(200);
      expect(res.body.data).toEqual({ recorded: true, counted: true });
      const row = await Listen.findOne({ where: { trackId: track.id } });
      expect(row?.source).toBe(source);
    },
  );

  it.each(['radio', 'Album', 'ARTIST', ' home', ''])(
    'неизвестный источник %j -> 400 VALIDATION_ERROR, запись не создаётся',
    async (source) => {
      const track = await createTrack();
      const res = await listen(track.id, { secondsPlayed: 40, source });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
      expect(res.body.error.details.map((d: { field: string }) => d.field)).toContain('source');
      expect(await listensOf(track.id)).toBe(0);
      expect(await playCount(track.id)).toBe(0);
    },
  );

  describe('защита от накрутки (1 раз в 30 с на пару пользователь+трек)', () => {
    it('повтор сразу после - не записывается и не считается', async () => {
      const track = await createTrack();
      await listen(track.id, { secondsPlayed: 45, source: 'album' });
      const again = await listen(track.id, { secondsPlayed: 45, source: 'album' });
      expect(again.status).toBe(200);
      expect(again.body.data).toEqual({ recorded: false, counted: false });
      expect(await playCount(track.id)).toBe(1);
      expect(await listensOf(track.id)).toBe(1);
    });

    it('после 30 секунд снова засчитывается', async () => {
      const track = await createTrack();
      await listen(track.id, { secondsPlayed: 45, source: 'album' });
      await ageListens(29);
      expect(
        (await listen(track.id, { secondsPlayed: 45, source: 'album' })).body.data.counted,
      ).toBe(false);
      await ageListens(2);
      const res = await listen(track.id, { secondsPlayed: 45, source: 'album' });
      expect(res.body.data).toEqual({ recorded: true, counted: true });
      expect(await playCount(track.id)).toBe(2);
      expect(await listensOf(track.id)).toBe(2);
    });

    it('короткое прослушивание тоже входит в окно', async () => {
      const track = await createTrack();
      await listen(track.id, { secondsPlayed: 5, source: 'wave' });
      const res = await listen(track.id, { secondsPlayed: 60, source: 'wave' });
      expect(res.body.data).toEqual({ recorded: false, counted: false });
      expect(await playCount(track.id)).toBe(0);
    });

    it('другой трек и другой пользователь не мешают друг другу', async () => {
      const a = await createTrack();
      const b = await createTrack();
      const other = await createDbUser({ email: 'bob@example.com', username: 'bob' });
      const otherAccess = await signAccessToken(other.id, other.role);

      expect((await listen(a.id, { secondsPlayed: 40, source: 'search' })).body.data.counted).toBe(
        true,
      );
      expect((await listen(b.id, { secondsPlayed: 40, source: 'search' })).body.data.counted).toBe(
        true,
      );
      expect(
        (await listen(a.id, { secondsPlayed: 40, source: 'search' }, otherAccess)).body.data
          .counted,
      ).toBe(true);
      expect(await playCount(a.id)).toBe(2);
      expect(await playCount(b.id)).toBe(1);
    });
  });

  describe('атомарность', () => {
    it('20 параллельных запросов HTTP - ровно одна запись и play_count = 1', async () => {
      const track = await createTrack();
      const results = await Promise.all(
        Array.from({ length: 20 }, () => listen(track.id, { secondsPlayed: 60, source: 'album' })),
      );
      expect(results.every((r) => r.status === 200)).toBe(true);
      expect(results.filter((r) => r.body.data.counted)).toHaveLength(1);
      expect(await playCount(track.id)).toBe(1);
      expect(await listensOf(track.id)).toBe(1);
    });

    it('параллельные recordListen разных пользователей не теряют инкременты', async () => {
      const track = await createTrack();
      const users = await Promise.all(
        Array.from({ length: 12 }, (_, i) =>
          createDbUser({ email: `u${i}@example.com`, username: `user_${i}` }),
        ),
      );
      const results = await Promise.all(
        users.map((u) =>
          recordListen({ userId: u.id, trackId: track.id, secondsPlayed: 31, source: 'wave' }),
        ),
      );
      expect(results.every((r) => r.counted)).toBe(true);
      expect(await playCount(track.id)).toBe(12);
      expect(await listensOf(track.id)).toBe(12);
    });

    it('ошибка в транзакции не оставляет ни записи, ни инкремента', async () => {
      const track = await createTrack();
      // source вне CHECK listens_source_check -> INSERT падает, транзакция откатывается
      await expect(
        recordListen({
          userId: user.id,
          trackId: track.id,
          secondsPlayed: 60,
          source: 'bogus' as never,
        }),
      ).rejects.toThrow();
      expect(await playCount(track.id)).toBe(0);
      expect(await listensOf(track.id)).toBe(0);
      // и блокировка снята: следующий корректный запрос проходит
      const ok = await recordListen({
        userId: user.id,
        trackId: track.id,
        secondsPlayed: 60,
        source: 'wave',
      });
      expect(ok.counted).toBe(true);
    });
  });

  describe('валидация и доступ', () => {
    it.each([
      [{ secondsPlayed: -1, source: 'album' }, 'secondsPlayed'],
      [{ secondsPlayed: 1.5, source: 'album' }, 'secondsPlayed'],
      [{ secondsPlayed: '30', source: 'album' }, 'secondsPlayed'],
      [{ secondsPlayed: 86_401, source: 'album' }, 'secondsPlayed'],
      [{ secondsPlayed: 30, source: 'radio' }, 'source'],
      [{ secondsPlayed: 30 }, 'source'],
      [{ source: 'album' }, 'secondsPlayed'],
      [{}, 'secondsPlayed'],
    ])('%j -> 400 VALIDATION_ERROR (поле %s)', async (body, field) => {
      const track = await createTrack();
      const res = await listen(track.id, body);
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
      expect(res.body.error.details.map((d: { field: string }) => d.field)).toContain(field);
      expect(await listensOf(track.id)).toBe(0);
    });

    it('гость - 200 recorded=false, ничего не пишется', async () => {
      const track = await createTrack();
      const res = await listen(track.id, { secondsPlayed: 40, source: 'album' }, null);
      expect(res.status).toBe(200);
      expect(res.body.data).toEqual({ recorded: false, counted: false });
      expect(await playCount(track.id)).toBe(0);
    });

    it('заблокированный пользователь - 403', async () => {
      const track = await createTrack();
      await user.update({ blockedAt: new Date() });
      expect((await listen(track.id, { secondsPlayed: 40, source: 'album' })).status).toBe(403);
    });

    it.each(['processing', 'pending_moderation', 'rejected'] as const)(
      'трек %s - 404',
      async (status) => {
        const track = await createTrack({ status });
        const res = await listen(track.id, { secondsPlayed: 40, source: 'album' });
        expect(res.status).toBe(404);
        expect(await listensOf(track.id)).toBe(0);
      },
    );

    it('несуществующий трек и некорректный id - 404', async () => {
      expect((await listen(424242, { secondsPlayed: 40, source: 'album' })).status).toBe(404);
      const res = await request(app)
        .post('/api/tracks/abc/listen')
        .set(...bearer(access))
        .send({ secondsPlayed: 40, source: 'album' });
      expect(res.status).toBe(404);
    });
  });
});
