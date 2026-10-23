import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { env } from '../src/config/env.js';
import { sequelize } from '../src/models/index.js';
import { truncateAll } from './setup/helpers.js';
import {
  PASSWORD,
  bearer,
  createDbUser,
  makeApp,
  registerAndGetSession,
} from './setup/auth-helpers.js';

const original = { ...env };

beforeEach(async () => {
  await truncateAll(sequelize);
  Object.assign(env, { YANDEX_CLIENT_ID: 'cid', YANDEX_CLIENT_SECRET: 'secret' });
});

afterEach(() => {
  vi.useRealTimers();
});

afterAll(async () => {
  Object.assign(env, original);
  await sequelize.close();
});

const postLogin = (app: ReturnType<typeof makeApp>, ip?: string, password = 'wrongpass1') => {
  const req = request(app).post('/api/auth/login');
  if (ip) req.set('X-Forwarded-For', ip);
  return req.send({ email: 'anna@example.com', password });
};

describe('US-07: ограничение частоты', () => {
  it('1: 11-й запрос login за окно -> 429 RATE_LIMITED, Retry-After в [1, 60], тело { error }', async () => {
    const app = makeApp({ rateLimit: { authMax: 10 } });

    for (let i = 0; i < 10; i += 1) {
      expect((await postLogin(app)).status).toBe(401);
    }
    const res = await postLogin(app);

    expect(res.status).toBe(429);
    expect(res.body).toEqual({
      error: { code: 'RATE_LIMITED', message: 'Слишком много попыток, повторите через минуту' },
    });
    const retryAfter = Number(res.headers['retry-after']);
    expect(Number.isInteger(retryAfter)).toBe(true);
    expect(retryAfter).toBeGreaterThanOrEqual(1);
    expect(retryAfter).toBeLessThanOrEqual(60);
  });

  it('лимит по умолчанию: 10 запросов в минуту на login', async () => {
    const app = makeApp({ rateLimit: { authMax: env.RATE_LIMIT_AUTH_MAX } });
    expect(env.RATE_LIMIT_AUTH_MAX).toBe(10);
    expect(env.RATE_LIMIT_REFRESH_MAX).toBe(30);
    expect(env.RATE_LIMIT_WINDOW_MS).toBe(60_000);
    for (let i = 0; i < 10; i += 1) await postLogin(app);
    expect((await postLogin(app)).status).toBe(429);
  });

  it('1: при превышении пароль не проверяется (верный пароль тоже получает 429)', async () => {
    await createDbUser();
    const app = makeApp({ rateLimit: { authMax: 2 } });
    await postLogin(app);
    await postLogin(app);
    const res = await postLogin(app, undefined, PASSWORD);
    expect(res.status).toBe(429);
    expect(res.body.data).toBeUndefined();
  });

  it('счётчик общий для login, register и yandex/callback; считаются успешные и неуспешные запросы', async () => {
    const app = makeApp({ rateLimit: { authMax: 3 } });

    // 1: успешная регистрация, 2: невалидная регистрация (400), 3: callback с неверным state
    expect(
      (
        await request(app).post('/api/auth/register').send({
          email: 'anna@example.com',
          password: PASSWORD,
          displayName: 'Аня',
        })
      ).status,
    ).toBe(201);
    expect((await request(app).post('/api/auth/register').send({})).status).toBe(400);
    expect(
      (await request(app).post('/api/auth/yandex/callback').send({ code: 'c', state: 's' })).status,
    ).toBe(400);

    expect((await postLogin(app)).status).toBe(429);
    expect((await request(app).post('/api/auth/register').send({})).status).toBe(429);
    expect(
      (await request(app).post('/api/auth/yandex/callback').send({ code: 'c', state: 's' })).status,
    ).toBe(429);
  });

  it('2: после окончания окна запросы снова обрабатываются', async () => {
    const app = makeApp({ rateLimit: { authMax: 2, windowMs: 60_000 } });
    await postLogin(app);
    await postLogin(app);
    expect((await postLogin(app)).status).toBe(429);

    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.now() + 61_000);

    expect((await postLogin(app)).status).toBe(401);
  });

  it('3: лимит считается по IP; другой IP не затронут (trust proxy)', async () => {
    const app = makeApp({ rateLimit: { authMax: 2 }, trustProxy: 1 });
    await postLogin(app, '203.0.113.1');
    await postLogin(app, '203.0.113.1');
    expect((await postLogin(app, '203.0.113.1')).status).toBe(429);

    expect((await postLogin(app, '203.0.113.2')).status).toBe(401);
  });

  it('X-Forwarded-For игнорируется без trust proxy: подмена заголовка не обходит лимит', async () => {
    const app = makeApp({ rateLimit: { authMax: 2 }, trustProxy: 0 });
    await postLogin(app, '203.0.113.1');
    await postLogin(app, '203.0.113.2');
    expect((await postLogin(app, '203.0.113.3')).status).toBe(429);
  });

  it('4: исчерпанный лимит login не влияет на GET /auth/me и другие эндпоинты', async () => {
    const app = makeApp({ rateLimit: { authMax: 1 } });
    const { accessToken } = await registerAndGetSession(app);
    expect((await postLogin(app)).status).toBe(429);

    expect(
      (
        await request(app)
          .get('/api/auth/me')
          .set(...bearer(accessToken))
      ).status,
    ).toBe(200);
    expect((await request(app).get('/api/auth/yandex/url')).status).toBe(200);
    expect((await request(app).post('/api/auth/logout')).status).toBe(200);
  });

  it('refresh: отдельный лимит 30/мин, не зависит от счётчика login', async () => {
    const app = makeApp({ rateLimit: { authMax: 1, refreshMax: 3 } });
    // исчерпываем login
    await postLogin(app);
    expect((await postLogin(app)).status).toBe(429);

    for (let i = 0; i < 3; i += 1) {
      expect((await request(app).post('/api/auth/refresh')).status).toBe(401);
    }
    const res = await request(app).post('/api/auth/refresh');
    expect(res.status).toBe(429);
    expect(res.body.error.code).toBe('RATE_LIMITED');
    expect(Number(res.headers['retry-after'])).toBeGreaterThanOrEqual(1);
  });
});
