// QA (неделя 2, backend): единый формат ошибок { error: { code, message, details? } },
// отсутствие утечек stack trace / password_hash / внутренних деталей.
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { env } from '../../src/config/env.js';
import { RefreshToken, User, sequelize } from '../../src/models/index.js';
import { truncateAll } from '../setup/helpers.js';
import {
  PASSWORD,
  bearer,
  createDbUser,
  makeApp,
  registerAndGetSession,
  rtCookie,
} from '../setup/auth-helpers.js';

const app = makeApp();

beforeEach(async () => {
  await truncateAll(sequelize);
});

afterEach(() => {
  vi.restoreAllMocks();
});

afterAll(async () => {
  await sequelize.close();
});

const LEAK =
  /password_?hash|passwordHash|token_?hash|\$2[aby]\$|node_modules|\bat\s+\S+\s+\(|\.ts:\d+|\.js:\d+|stack|SequelizeDatabaseError|ECONN/i;

function expectErrorShape(res: request.Response, status?: number) {
  if (status !== undefined) expect(res.status).toBe(status);
  expect(res.headers['content-type']).toMatch(/application\/json/);
  expect(Object.keys(res.body)).toEqual(['error']);
  const { code, message, details } = res.body.error as {
    code: unknown;
    message: unknown;
    details?: unknown;
  };
  expect(typeof code).toBe('string');
  expect(code).toMatch(/^[A-Z_]+$/);
  expect(typeof message).toBe('string');
  expect((message as string).length).toBeGreaterThan(0);
  expect(Object.keys(res.body.error).every((k) => ['code', 'message', 'details'].includes(k))).toBe(
    true,
  );
  if (details !== undefined) {
    expect(Array.isArray(details)).toBe(true);
    for (const d of details as { field: unknown; message: unknown }[]) {
      expect(typeof d.field).toBe('string');
      expect(typeof d.message).toBe('string');
    }
  }
  expect(res.text).not.toMatch(LEAK);
}

describe('QA формат ошибок', () => {
  it('основные коды auth: тело строго { error: { code, message } } и корректные статусы', async () => {
    await createDbUser();
    const reg = await registerAndGetSession(app, { email: 'b@example.com' });
    await User.update({ blockedAt: new Date() }, { where: { email: 'b@example.com' } });

    const cases: [string, request.Test, number, string][] = [
      ['validation', request(app).post('/api/auth/register').send({}), 400, 'VALIDATION_ERROR'],
      [
        'creds',
        request(app)
          .post('/api/auth/login')
          .send({ email: 'anna@example.com', password: 'zzzzzzz1' }),
        401,
        'INVALID_CREDENTIALS',
      ],
      ['no token', request(app).get('/api/auth/me'), 401, 'UNAUTHORIZED'],
      ['refresh missing', request(app).post('/api/auth/refresh'), 401, 'REFRESH_INVALID'],
      [
        'refresh reused',
        request(app).post('/api/auth/refresh').set('Cookie', rtCookie(reg.refreshToken)),
        403,
        'ACCOUNT_BLOCKED',
      ],
      [
        'blocked me',
        request(app)
          .get('/api/auth/me')
          .set(...bearer(reg.accessToken)),
        403,
        'ACCOUNT_BLOCKED',
      ],
      [
        'email taken',
        request(app)
          .post('/api/auth/register')
          .send({ email: 'anna@example.com', password: PASSWORD, displayName: 'X' }),
        409,
        'EMAIL_TAKEN',
      ],
      [
        'username taken',
        request(app)
          .post('/api/auth/register')
          .send({ email: 'n@example.com', password: PASSWORD, displayName: 'X', username: 'anna' }),
        409,
        'USERNAME_TAKEN',
      ],
      [
        'yandex not configured',
        request(app).get('/api/auth/yandex/url'),
        503,
        'YANDEX_NOT_CONFIGURED',
      ],
      [
        'callback not configured',
        request(app).post('/api/auth/yandex/callback').send({ code: 'c', state: 's' }),
        503,
        'YANDEX_NOT_CONFIGURED',
      ],
      ['settings no token', request(app).get('/api/me/settings'), 401, 'UNAUTHORIZED'],
    ];
    const saved = { id: env.YANDEX_CLIENT_ID, secret: env.YANDEX_CLIENT_SECRET };
    env.YANDEX_CLIENT_ID = '';
    env.YANDEX_CLIENT_SECRET = '';
    try {
      for (const [title, req, status, code] of cases) {
        const res = await req;
        expectErrorShape(res, status);
        expect(res.body.error.code, title).toBe(code);
      }
    } finally {
      env.YANDEX_CLIENT_ID = saved.id;
      env.YANDEX_CLIENT_SECRET = saved.secret;
    }
  });

  it('message на русском для всех кодов auth (кириллица в сообщении)', async () => {
    const responses = await Promise.all([
      request(app).post('/api/auth/register').send({}),
      request(app).post('/api/auth/login').send({ email: 'x@example.com', password: 'zzzzzzz1' }),
      request(app).get('/api/auth/me'),
      request(app).post('/api/auth/refresh'),
      request(app).get('/api/nope'),
    ]);
    for (const res of responses) expect(res.body.error.message).toMatch(/[А-Яа-яЁё]/);
    for (const d of responses[0]!.body.error.details as { message: string }[]) {
      expect(d.message).toMatch(/[А-Яа-яЁё]/);
    }
  });

  it('несуществующие маршруты и неверные методы -> 404 NOT_FOUND в формате { error }', async () => {
    const reqs = [
      request(app).get('/api/nope'),
      request(app).post('/api/auth/nope'),
      request(app).get('/api/auth/login'),
      request(app).put('/api/auth/me'),
      request(app).delete('/api/auth/logout'),
      request(app).get('/nope'),
      request(app).get('/api/auth/yandex/callback'),
    ];
    for (const r of reqs) {
      const res = await r;
      expectErrorShape(res, 404);
      expect(res.body.error.code).toBe('NOT_FOUND');
    }
  });

  it('404 не отражает управляющие/HTML-символы пути так, чтобы это ломало JSON', async () => {
    const res = await request(app).get('/api/%3Cscript%3Ealert(1)%3C%2Fscript%3E');
    expectErrorShape(res, 404);
    expect(res.headers['content-type']).toMatch(/application\/json/);
    expect(res.headers['x-content-type-options']).toBe('nosniff');
  });

  it('URL с невалидным percent-encoding -> 4xx в формате { error }, не 500', async () => {
    for (const url of ['/api/%zz', '/api/auth/%E0%A4%A', '/api/me/settings/%']) {
      const res = await request(app).get(url);
      expect(res.status, url).toBeLessThan(500);
      expectErrorShape(res);
    }
  });

  it('очень длинный URL и большое число query-параметров не дают 500', async () => {
    const res = await request(app).get(`/api/auth/me?${'a=1&'.repeat(5000)}`);
    expect(res.status).toBeLessThan(500);
    const long = await request(app).get(`/api/${'x'.repeat(6000)}`);
    expect(long.status).toBeLessThan(500);
  });

  it('невалидный JSON / тело > 1 МБ: формат { error } с details[field=body], без текста парсера', async () => {
    const bad = await request(app)
      .post('/api/auth/login')
      .set('Content-Type', 'application/json')
      .send('{"email":');
    expectErrorShape(bad, 400);
    expect(bad.body.error.details).toEqual([expect.objectContaining({ field: 'body' })]);

    const big = await request(app)
      .post('/api/auth/login')
      .set('Content-Type', 'application/json')
      .send(JSON.stringify({ email: 'a@b.ru', password: 'x'.repeat(1_200_000) }));
    expect(big.status).toBeGreaterThanOrEqual(400);
    expect(big.status).toBeLessThan(500);
    expectErrorShape(big);
  });

  it('вложенный JSON глубиной 10 000 не приводит к 500/зависанию', async () => {
    const deep = `${'['.repeat(10_000)}${']'.repeat(10_000)}`;
    const res = await request(app)
      .post('/api/auth/login')
      .set('Content-Type', 'application/json')
      .send(deep);
    expect(res.status).toBeLessThan(500);
  });

  it('ответы об ошибках не содержат stack trace / хэшей даже при "хитрых" входных данных', async () => {
    await createDbUser();
    const payloads = [
      { email: 'anna@example.com', password: '\u0000' },
      { email: "anna@example.com' OR '1'='1", password: PASSWORD },
      { email: 'anna@example.com', password: { $gt: '' } },
      { email: 'a'.repeat(400), password: 'x' },
    ];
    for (const body of payloads) {
      const res = await request(app).post('/api/auth/login').send(body);
      expect(res.status).toBeLessThan(500);
      expect(res.text).not.toMatch(LEAK);
    }
  });

  // DEFECT-07: ошибки клиента body-parser вне семейства entity.* (415 charset, 400 encoding/gzip)
  // не распознаются errorHandler и превращаются в 500 INTERNAL
  it('DEFECT-07: неподдерживаемая кодировка тела (charset=iso-8859-1) -> 4xx, а не 500', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .set('Content-Type', 'application/json; charset=iso-8859-1')
      .send('{"email":"a@b.ru","password":"x"}');
    expect(res.status).toBeLessThan(500);
    expectErrorShape(res);
  });

  it('DEFECT-07: неподдерживаемый Content-Encoding (br) -> 4xx, а не 500', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .set('Content-Type', 'application/json')
      .set('Content-Encoding', 'br')
      .send(Buffer.from('xxxx'));
    expect(res.status).toBeLessThan(500);
  });

  it('DEFECT-07: битое gzip-тело -> 4xx, а не 500', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .set('Content-Type', 'application/json')
      .set('Content-Encoding', 'gzip')
      .send(Buffer.from('definitely not gzip'));
    expect(res.status).toBeLessThan(500);
  });

  it('500: внутренняя ошибка скрыта - { error: { code: INTERNAL } }, без текста исключения, stack и cookie', async () => {
    await createDbUser();
    vi.spyOn(RefreshToken, 'create').mockRejectedValue(
      new Error('SECRET: connection to 10.0.0.5:5432 password=hunter2 failed'),
    );
    const res = await request(app)
      .post('/api/auth/login')
      .send({ email: 'anna@example.com', password: PASSWORD });
    expect(res.status).toBe(500);
    expectErrorShape(res, 500);
    expect(res.body.error.code).toBe('INTERNAL');
    expect(res.text).not.toMatch(/SECRET|hunter2|10\.0\.0\.5/);
    expect(res.headers['set-cookie']).toBeUndefined();
  });
});

describe('QA заголовки безопасности и CORS', () => {
  it('x-powered-by отсутствует, helmet-заголовки есть', async () => {
    const res = await request(app).get('/api/auth/me');
    expect(res.headers['x-powered-by']).toBeUndefined();
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-frame-options']).toBeDefined();
  });

  it('CORS: чужой Origin никогда не отражается и не получает разрешение; WEB_ORIGIN - с credentials', async () => {
    const evil = await request(app)
      .post('/api/auth/login')
      .set('Origin', 'https://evil.example')
      .send({});
    // cors({ origin: <строка> }) отдаёт всегда один и тот же разрешённый origin; браузер чужой сайт отсечёт
    expect(evil.headers['access-control-allow-origin']).not.toBe('https://evil.example');
    expect(evil.headers['access-control-allow-origin']).not.toBe('*');

    const pre = await request(app)
      .options('/api/auth/refresh')
      .set('Origin', 'https://evil.example')
      .set('Access-Control-Request-Method', 'POST');
    expect(pre.headers['access-control-allow-origin']).not.toBe('https://evil.example');
    expect(pre.headers['access-control-allow-origin']).not.toBe('*');

    const good = await request(app).post('/api/auth/login').set('Origin', env.WEB_ORIGIN).send({});
    expect(good.headers['access-control-allow-origin']).toBe(env.WEB_ORIGIN);
    expect(good.headers['access-control-allow-credentials']).toBe('true');
  });

  it('ответы с токенами не кешируются промежуточными узлами (POST) и не содержат Set-Cookie без HttpOnly', async () => {
    const reg = await registerAndGetSession(app);
    const login = await request(app)
      .post('/api/auth/login')
      .send({ email: 'anna@example.com', password: PASSWORD });
    for (const res of [reg.res, login]) {
      const cookies = (res.headers['set-cookie'] ?? []) as string[];
      expect(cookies.length).toBeGreaterThan(0);
      for (const c of cookies) expect(c).toMatch(/HttpOnly/i);
    }
    expect(await User.count()).toBe(1);
  });
});
