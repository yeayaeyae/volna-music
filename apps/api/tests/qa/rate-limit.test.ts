// QA (неделя 2, backend): US-07 - ограничение частоты.
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { env } from '../../src/config/env.js';
import { RefreshToken, sequelize } from '../../src/models/index.js';
import { truncateAll } from '../setup/helpers.js';
import {
  PASSWORD,
  bearer,
  cookieValue,
  createDbUser,
  findSetCookie,
  makeApp,
  registerAndGetSession,
  rtCookie,
} from '../setup/auth-helpers.js';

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

const loginAttempt = (app: ReturnType<typeof makeApp>, headers: Record<string, string> = {}) =>
  request(app)
    .post('/api/auth/login')
    .set(headers)
    .send({ email: 'anna@example.com', password: 'wrongpass1' });

describe('QA US-07: лимит частоты', () => {
  it('ровно 10 запросов проходят, 11-й - 429 (значения по умолчанию из env)', async () => {
    const app = makeApp({ rateLimit: { authMax: env.RATE_LIMIT_AUTH_MAX } });
    expect(env.RATE_LIMIT_AUTH_MAX).toBe(10);
    const statuses: number[] = [];
    for (let i = 0; i < 11; i += 1) statuses.push((await loginAttempt(app)).status);
    expect(statuses.slice(0, 10).every((s) => s === 401)).toBe(true);
    expect(statuses[10]).toBe(429);
  });

  it('общий счётчик: 4 login + 3 register + 3 callback = 10, затем любой из трёх -> 429', async () => {
    const app = makeApp({ rateLimit: { authMax: 10 } });
    for (let i = 0; i < 4; i += 1) await loginAttempt(app);
    for (let i = 0; i < 3; i += 1) await request(app).post('/api/auth/register').send({});
    for (let i = 0; i < 3; i += 1) {
      await request(app).post('/api/auth/yandex/callback').send({ code: 'c', state: 's' });
    }
    expect((await loginAttempt(app)).status).toBe(429);
    expect((await request(app).post('/api/auth/register').send({})).status).toBe(429);
    expect(
      (await request(app).post('/api/auth/yandex/callback').send({ code: 'c', state: 's' })).status,
    ).toBe(429);
  });

  it('успешные запросы тоже считаются: 3 успешных входа исчерпывают лимит 3', async () => {
    const app = makeApp({ rateLimit: { authMax: 3 } });
    await createDbUser();
    for (let i = 0; i < 3; i += 1) {
      const ok = await request(app)
        .post('/api/auth/login')
        .send({ email: 'anna@example.com', password: PASSWORD });
      expect(ok.status).toBe(200);
    }
    const blocked = await request(app)
      .post('/api/auth/login')
      .send({ email: 'anna@example.com', password: PASSWORD });
    expect(blocked.status).toBe(429);
    // 429 не выдаёт токенов и cookie, не создаёт сессию
    expect(findSetCookie(blocked, 'volna_rt')).toBeUndefined();
    expect(await RefreshToken.count()).toBe(3);
  });

  it('429: формат тела, Retry-After - целое число секунд, нет лишних полей', async () => {
    const app = makeApp({ rateLimit: { authMax: 1 } });
    await loginAttempt(app);
    const res = await loginAttempt(app);
    expect(res.status).toBe(429);
    expect(res.body).toEqual({
      error: { code: 'RATE_LIMITED', message: 'Слишком много попыток, повторите через минуту' },
    });
    expect(res.headers['retry-after']).toMatch(/^\d+$/);
    expect(res.headers['content-type']).toMatch(/application\/json/);
  });

  it('Retry-After убывает вместе с окном (фиксированное окно 60 с): через 45 с <= 15', async () => {
    const app = makeApp({ rateLimit: { authMax: 1, windowMs: 60_000 } });
    await loginAttempt(app);
    const first = await loginAttempt(app);
    expect(Number(first.headers['retry-after'])).toBeGreaterThanOrEqual(58);
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.now() + 45_000);
    const later = await loginAttempt(app);
    expect(later.status).toBe(429);
    const ra = Number(later.headers['retry-after']);
    expect(ra).toBeGreaterThanOrEqual(1);
    expect(ra).toBeLessThanOrEqual(16);
  });

  it('точная граница окна: на 59-й секунде ещё 429, на 61-й - снова обрабатывается', async () => {
    const app = makeApp({ rateLimit: { authMax: 1, windowMs: 60_000 } });
    await loginAttempt(app);
    vi.useFakeTimers({ toFake: ['Date'] });
    const t0 = Date.now();
    vi.setSystemTime(t0 + 59_000);
    expect((await loginAttempt(app)).status).toBe(429);
    vi.setSystemTime(t0 + 61_000);
    expect((await loginAttempt(app)).status).toBe(401);
  });

  it('параллельная пачка из 20 запросов при лимите 5: ровно 5 обработано, 15 получили 429', async () => {
    const app = makeApp({ rateLimit: { authMax: 5 } });
    const results = await Promise.all(Array.from({ length: 20 }, () => loginAttempt(app)));
    expect(results.filter((r) => r.status === 401)).toHaveLength(5);
    expect(results.filter((r) => r.status === 429)).toHaveLength(15);
  });

  it('при 429 пароль не проверяется: ни одна запись/побочный эффект, даже для верного пароля', async () => {
    const app = makeApp({ rateLimit: { authMax: 1 } });
    await createDbUser();
    await loginAttempt(app);
    const res = await request(app)
      .post('/api/auth/login')
      .send({ email: 'anna@example.com', password: PASSWORD });
    expect(res.status).toBe(429);
    expect(await RefreshToken.count()).toBe(0);
  });

  it('ключ - IP, а не email: разные email с одного IP делят счётчик; один email с разных IP - нет', async () => {
    const app = makeApp({ rateLimit: { authMax: 2 }, trustProxy: 1 });
    const attempt = (email: string, ip: string) =>
      request(app)
        .post('/api/auth/login')
        .set('X-Forwarded-For', ip)
        .send({ email, password: 'wrongpass1' });
    await attempt('a@example.com', '198.51.100.1');
    await attempt('b@example.com', '198.51.100.1');
    expect((await attempt('c@example.com', '198.51.100.1')).status).toBe(429);
    expect((await attempt('a@example.com', '198.51.100.2')).status).toBe(401);
  });

  it('trust proxy = 1: подмена левой части X-Forwarded-For не обходит лимит (берётся адрес, добавленный прокси)', async () => {
    const app = makeApp({ rateLimit: { authMax: 2 }, trustProxy: 1 });
    await loginAttempt(app, { 'X-Forwarded-For': '1.1.1.1, 203.0.113.9' });
    await loginAttempt(app, { 'X-Forwarded-For': '2.2.2.2, 203.0.113.9' });
    const res = await loginAttempt(app, { 'X-Forwarded-For': '3.3.3.3, 203.0.113.9' });
    expect(res.status).toBe(429);
  });

  it('без trust proxy: любые заголовки X-Forwarded-For / X-Real-IP / Forwarded не влияют на ключ', async () => {
    const app = makeApp({ rateLimit: { authMax: 2 }, trustProxy: 0 });
    await loginAttempt(app, { 'X-Forwarded-For': '1.1.1.1' });
    await loginAttempt(app, { 'X-Real-IP': '2.2.2.2' });
    const res = await loginAttempt(app, { Forwarded: 'for=3.3.3.3' });
    expect(res.status).toBe(429);
  });

  it('refresh: успешные ротации тоже считаются; 429 не очищает cookie и не расходует токен', async () => {
    const app = makeApp({ rateLimit: { authMax: 100, refreshMax: 2 } });
    const reg = await registerAndGetSession(app);
    let token = reg.refreshToken;
    for (let i = 0; i < 2; i += 1) {
      const ok = await request(app).post('/api/auth/refresh').set('Cookie', rtCookie(token));
      expect(ok.status).toBe(200);
      token = cookieValue(ok, 'volna_rt')!;
    }
    const limited = await request(app).post('/api/auth/refresh').set('Cookie', rtCookie(token));
    expect(limited.status).toBe(429);
    expect(limited.body.error.code).toBe('RATE_LIMITED');
    expect(Number(limited.headers['retry-after'])).toBeGreaterThanOrEqual(1);
    // клиента не разлогиниваем из-за лимита: cookie не очищается
    expect(findSetCookie(limited, 'volna_rt')).toBeUndefined();
    // а токен не потрачен - после окна его можно использовать
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.now() + 61_000);
    const after = await request(app).post('/api/auth/refresh').set('Cookie', rtCookie(token));
    expect(after.status).toBe(200);
  });

  it('refresh и login не влияют на счётчики друг друга в обе стороны', async () => {
    const app = makeApp({ rateLimit: { authMax: 2, refreshMax: 2 } });
    await request(app).post('/api/auth/refresh');
    await request(app).post('/api/auth/refresh');
    expect((await request(app).post('/api/auth/refresh')).status).toBe(429);
    expect((await loginAttempt(app)).status).toBe(401);
    expect((await loginAttempt(app)).status).toBe(401);
    expect((await loginAttempt(app)).status).toBe(429);
  });

  it('лимит не касается logout, GET /auth/me, GET /yandex/url, /me/settings, /health', async () => {
    const app = makeApp({ rateLimit: { authMax: 1, refreshMax: 1 } });
    const { accessToken } = await registerAndGetSession(app);
    expect((await loginAttempt(app)).status).toBe(429);
    for (let i = 0; i < 15; i += 1) {
      expect(
        (
          await request(app)
            .get('/api/auth/me')
            .set(...bearer(accessToken))
        ).status,
      ).toBe(200);
      expect(
        (
          await request(app)
            .get('/api/me/settings')
            .set(...bearer(accessToken))
        ).status,
      ).toBe(200);
      expect((await request(app).post('/api/auth/logout')).status).toBe(200);
      expect((await request(app).get('/api/auth/yandex/url')).status).toBe(200);
    }
  });

  it('GET на /login, /register (не POST) не расходует лимит', async () => {
    const app = makeApp({ rateLimit: { authMax: 1 } });
    await request(app).get('/api/auth/login');
    await request(app).get('/api/auth/register');
    await request(app).options('/api/auth/login');
    expect((await loginAttempt(app)).status).toBe(401);
  });

  // DEFECT-01: express.json() подключён глобально ДО лимитера, поэтому запросы с битым JSON
  // отвечают 400 и вообще не считаются. API.md: "Считаются все запросы ...; проверка выполняется
  // до разбора тела".
  it('DEFECT-01: запросы с битым JSON считаются в лимит', async () => {
    const app = makeApp({ rateLimit: { authMax: 2 } });
    const broken = () =>
      request(app).post('/api/auth/login').set('Content-Type', 'application/json').send('{bad');
    expect((await broken()).status).toBe(400);
    expect((await broken()).status).toBe(400);
    expect((await broken()).status).toBe(429);
  });

  it('DEFECT-01: лимит проверяется до разбора тела: 429 приходит даже на слишком большое тело', async () => {
    const app = makeApp({ rateLimit: { authMax: 1 } });
    await loginAttempt(app);
    // 429 приходит до чтения тела, сервер закрывает соединение: клиент видит 429 либо ECONNRESET/EPIPE (тайминг)
    const outcome = await request(app)
      .post('/api/auth/login')
      .set('Content-Type', 'application/json')
      .send(JSON.stringify({ email: 'a@b.ru', password: 'x'.repeat(2 * 1024 * 1024) }))
      .then(
        (res) => ({ status: res.status }),
        (err: NodeJS.ErrnoException) => ({ code: err.code }),
      );
    if ('status' in outcome) expect(outcome.status).toBe(429);
    else expect(['ECONNRESET', 'EPIPE']).toContain(outcome.code);
  });
});
