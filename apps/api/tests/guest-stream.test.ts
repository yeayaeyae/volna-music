import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { signAccessToken } from '../src/lib/tokens.js';
import { sequelize } from '../src/models/index.js';
import { bearer, createDbUser, makeApp } from './setup/auth-helpers.js';
import { truncateAll } from './setup/helpers.js';
import {
  binaryParser,
  createTrack,
  fakeAudio,
  useTempStorage,
  type TempStorage,
} from './setup/media-helpers.js';

const app = makeApp();
let temp: TempStorage;

beforeEach(async () => {
  await truncateAll(sequelize);
  temp = await useTempStorage();
  await temp.storage.put('audio', 'demo/t1.mp3', fakeAudio(3000), 'audio/mpeg');
});
afterEach(async () => {
  await temp.cleanup();
});
afterAll(async () => {
  await sequelize.close();
});

describe('гостевое прослушивание', () => {
  it('гость получает stream-url и стрим работает по токену', async () => {
    const track = await createTrack();
    const res = await request(app).get(`/api/tracks/${track.id}/stream-url`);
    expect(res.status).toBe(200);
    const stream = await request(app)
      .get(res.body.data.url as string)
      .buffer(true)
      .parse(binaryParser);
    expect(stream.status).toBe(200);
    expect(stream.headers['accept-ranges']).toBe('bytes');
  });

  it('невалидный Bearer по-прежнему 401, невидимый трек 404', async () => {
    const track = await createTrack({ status: 'rejected' });
    expect((await request(app).get(`/api/tracks/${track.id}/stream-url`)).status).toBe(404);
    const ok = await createTrack();
    const bad = await request(app)
      .get(`/api/tracks/${ok.id}/stream-url`)
      .set('Authorization', 'Bearer nope');
    expect(bad.status).toBe(401);
  });

  it('listen гостя: 200 recorded=false, ничего не пишется', async () => {
    const track = await createTrack();
    const res = await request(app)
      .post(`/api/tracks/${track.id}/listen`)
      .send({ secondsPlayed: 60, source: 'home' });
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ recorded: false, counted: false });
    const [rows] = await sequelize.query(`SELECT count(*)::int AS n FROM listens`);
    expect((rows as Array<{ n: number }>)[0]!.n).toBe(0);
    await track.reload();
    expect(track.playCount).toBe(0);
  });

  it('лимит гостя по IP: сверх лимита 429, авторизованные не ограничены', async () => {
    const limited = makeApp({ rateLimit: { guestStreamMax: 2 } });
    const track = await createTrack();
    const url = `/api/tracks/${track.id}/stream-url`;
    expect((await request(limited).get(url)).status).toBe(200);
    expect((await request(limited).get(url)).status).toBe(200);
    const third = await request(limited).get(url);
    expect(third.status).toBe(429);
    expect(third.body.error.code).toBe('RATE_LIMITED');

    const user = await createDbUser();
    const access = await signAccessToken(user.id, user.role);
    for (let i = 0; i < 4; i++) {
      expect((await request(limited).get(url).set(...bearer(access))).status).toBe(200);
    }
  });
});
