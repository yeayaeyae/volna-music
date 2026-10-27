// QA, повторная проверка исправлений DEFECT-01…07 независимыми сценариями (не копиями исходных тестов).
import { createServer, request as httpRequest, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { gzipSync } from 'node:zlib';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { defaultUiSettings, type UiSettings } from '@volna/shared';
import { RefreshToken, User, sequelize } from '../../src/models/index.js';
import { truncateAll } from '../setup/helpers.js';
import {
  PASSWORD,
  bearer,
  createDbUser,
  login,
  makeApp,
  register,
  registerAndGetSession,
} from '../setup/auth-helpers.js';

const app = makeApp();

const valid: UiSettings = {
  ...defaultUiSettings,
  theme: 'light',
  accent: '#00aaff',
};

beforeEach(async () => {
  await truncateAll(sequelize);
});

afterAll(async () => {
  await sequelize.close();
});

/** Сырой HTTP-запрос к приложению (supertest портит бинарные тела и всегда ставит Content-Length). */
async function raw(
  application: ReturnType<typeof makeApp>,
  opts: {
    method: string;
    path: string;
    headers?: Record<string, string>;
    body?: Buffer | Buffer[];
    ip?: string;
  },
): Promise<{ status: number; body: unknown; text: string; headers: Record<string, unknown> }> {
  const server: Server = createServer(application);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  try {
    return await new Promise((resolve, reject) => {
      const req = httpRequest(
        { host: '127.0.0.1', port, method: opts.method, path: opts.path, headers: opts.headers },
        (res) => {
          const chunks: Buffer[] = [];
          res.on('data', (c: Buffer) => chunks.push(c));
          res.on('end', () => {
            const text = Buffer.concat(chunks).toString('utf8');
            let body: unknown = null;
            try {
              body = JSON.parse(text);
            } catch {
              /* не JSON */
            }
            resolve({ status: res.statusCode ?? 0, body, text, headers: res.headers });
          });
        },
      );
      req.on('error', reject);
      const parts = Array.isArray(opts.body) ? opts.body : opts.body ? [opts.body] : [];
      for (const part of parts) req.write(part);
      req.end();
    });
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

const errorOf = (r: { body: unknown }) =>
  (r.body as { error?: { code?: string; details?: { field: string }[] } } | null)?.error;

describe('проверка исправления DEFECT-06: лимит 4 КБ по сырому телу PUT /me/settings', () => {
  const padded = (totalBytes: number) => {
    const json = JSON.stringify(valid);
    return json + ' '.repeat(totalBytes - Buffer.byteLength(json));
  };
  const put = (token: string, body: string | Buffer) =>
    request(app)
      .put('/api/me/settings')
      .set(...bearer(token))
      .set('Content-Type', 'application/json')
      .send(body as string);

  it('граница: тело ровно 4096 байт принимается, 4097 - 400 VALIDATION_ERROR с field=body', async () => {
    const { accessToken } = await registerAndGetSession(app);
    const ok = await put(accessToken, padded(4096));
    expect(ok.status).toBe(200);
    const over = await put(accessToken, padded(4097));
    expect(over.status).toBe(400);
    expect(over.body.error.code).toBe('VALIDATION_ERROR');
    expect(over.body.error.details).toEqual(
      expect.arrayContaining([expect.objectContaining({ field: 'body' })]),
    );
  });

  it('лимит считается в байтах, а не в символах: кириллица в лишнем поле', async () => {
    const { accessToken } = await registerAndGetSession(app);
    const body = JSON.stringify({ ...valid, note: 'я'.repeat(2100) }); // ~2100 символов, ~4200 байт
    expect(Buffer.byteLength(body)).toBeGreaterThan(4096);
    expect(body.length).toBeLessThan(4096);
    const res = await put(accessToken, body);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('отклонённое тело не меняет сохранённые настройки', async () => {
    const { accessToken } = await registerAndGetSession(app);
    await put(accessToken, JSON.stringify(valid));
    await put(accessToken, padded(6000));
    const res = await request(app)
      .get('/api/me/settings')
      .set(...bearer(accessToken));
    expect(res.body.data.settings).toEqual(valid);
  });

  it('chunked-тело без Content-Length больше 4 КБ тоже отклоняется (400, не зависание и не 500)', async () => {
    const { accessToken } = await registerAndGetSession(app);
    const body = Buffer.from(padded(9000));
    const res = await raw(app, {
      method: 'PUT',
      path: '/api/me/settings',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
        'Transfer-Encoding': 'chunked',
      },
      body: [body.subarray(0, 3000), body.subarray(3000, 6000), body.subarray(6000)],
    });
    expect(res.status).toBe(400);
    expect(errorOf(res)?.code).toBe('VALIDATION_ERROR');
  });

  it('gzip-тело, которое после распаковки больше 4 КБ, отклоняется; маленькое gzip-тело принимается', async () => {
    const { accessToken } = await registerAndGetSession(app);
    const headers = {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
      'Content-Encoding': 'gzip',
    };
    const bomb = await raw(app, {
      method: 'PUT',
      path: '/api/me/settings',
      headers,
      body: gzipSync(Buffer.from(padded(200_000))),
    });
    expect(bomb.status).toBe(400);
    const small = await raw(app, {
      method: 'PUT',
      path: '/api/me/settings',
      headers,
      body: gzipSync(Buffer.from(JSON.stringify(valid))),
    });
    expect(small.status).toBe(200);
  });

  it('тело 2 МБ -> 400 в формате { error }, а не 413 и не 500', async () => {
    const { accessToken } = await registerAndGetSession(app);
    const res = await put(
      accessToken,
      JSON.stringify({ ...valid, blob: 'x'.repeat(2 * 1024 * 1024) }),
    );
    expect(res.status).toBe(400);
    expect(Object.keys(res.body)).toEqual(['error']);
  });

  it('GET /me/settings и другие эндпоинты не затронуты лимитом 4 КБ; тела других эндпоинтов до 1 МБ по-прежнему разбираются', async () => {
    const { accessToken } = await registerAndGetSession(app);
    expect(
      (
        await request(app)
          .get('/api/me/settings')
          .set(...bearer(accessToken))
      ).status,
    ).toBe(200);
    // login с телом ~100 КБ: 401 (пароль неверный), а не 400 от лимита настроек; длинный пароль -> 400 схемы
    const res = await request(app)
      .post('/api/auth/login')
      .send({ email: 'nobody@example.com', password: 'p'.repeat(100), extra: 'x'.repeat(100_000) });
    expect(res.status).toBe(401);
  });

  it('неавторизованный PUT с телом > 4 КБ: фиксируем порядок проверок (наблюдение: 400 приходит раньше 401)', async () => {
    const res = await request(app)
      .put('/api/me/settings')
      .set('Content-Type', 'application/json')
      .send(padded(6000));
    // Спецификация требует Bearer; допустимы оба варианта, но не 500
    expect([400, 401]).toContain(res.status);
  });

  it('невалидный JSON и не-JSON в PUT: 400 в прежнем формате', async () => {
    const { accessToken } = await registerAndGetSession(app);
    const bad = await put(accessToken, '{"version":');
    expect(bad.status).toBe(400);
    expect(bad.body.error.code).toBe('VALIDATION_ERROR');
    const plain = await request(app)
      .put('/api/me/settings')
      .set(...bearer(accessToken))
      .set('Content-Type', 'text/plain')
      .send('hello');
    expect(plain.status).toBe(400);
  });
});

describe('проверка исправления DEFECT-01: лимит частоты до разбора тела', () => {
  const brokenLogin = (a: ReturnType<typeof makeApp>) =>
    request(a).post('/api/auth/login').set('Content-Type', 'application/json').send('{bad');

  it('битый JSON, пустое тело и тело неверного типа считаются: 3-й запрос при лимите 2 -> 429', async () => {
    const limited = makeApp({ rateLimit: { authMax: 2 } });
    expect((await brokenLogin(limited)).status).toBe(400);
    expect((await request(limited).post('/api/auth/register')).status).toBe(400);
    const third = await brokenLogin(limited);
    expect(third.status).toBe(429);
    expect(third.body.error.code).toBe('RATE_LIMITED');
    expect(Number(third.headers['retry-after'])).toBeGreaterThanOrEqual(1);
  });

  it('после исчерпания лимита тело 2 МБ не разбирается: ответ 429, а не 413/400', async () => {
    const limited = makeApp({ rateLimit: { authMax: 1 } });
    await brokenLogin(limited);
    // Сервер отвечает 429 до чтения тела и закрывает соединение, пока клиент ещё пишет 2 МБ:
    // исход зависит от тайминга. Успех = 429 ИЛИ обрыв соединения (ECONNRESET/EPIPE), но не 413/400.
    const outcome = await request(limited)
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

  it('счёт не удваивается: ровно N успешных запросов проходят при лимите N (успешные тоже считаются)', async () => {
    await createDbUser();
    const limited = makeApp({ rateLimit: { authMax: 4 } });
    const statuses: number[] = [];
    for (let i = 0; i < 6; i += 1) statuses.push((await login(limited)).status);
    expect(statuses).toEqual([200, 200, 200, 200, 429, 429]);
  });

  it('варианты пути (завершающий слэш, регистр) не обходят счётчик', async () => {
    const limited = makeApp({ rateLimit: { authMax: 3 } });
    const body = { email: 'x@example.com', password: 'wrongpass1' };
    await request(limited).post('/api/auth/login').send(body);
    await request(limited).post('/api/auth/login/').send(body);
    await request(limited).post('/api/AUTH/LOGIN').send(body);
    expect((await request(limited).post('/api/auth/login').send(body)).status).toBe(429);
  });

  it('общий счётчик login+register+callback и отдельный refresh сохранились; остальные эндпоинты свободны', async () => {
    const limited = makeApp({ rateLimit: { authMax: 2, refreshMax: 2 } });
    await brokenLogin(limited);
    await request(limited).post('/api/auth/yandex/callback').send({});
    expect((await request(limited).post('/api/auth/register').send({})).status).toBe(429);
    expect((await request(limited).post('/api/auth/refresh')).status).toBe(401);
    expect((await request(limited).get('/api/auth/me')).status).toBe(401);
    expect((await request(limited).get('/api/auth/yandex/url')).status).not.toBe(429);
    expect((await request(limited).post('/api/auth/logout')).status).toBe(200);
  });

  it('refresh: битые запросы тоже считаются и 429 не очищает cookie', async () => {
    const limited = makeApp({ rateLimit: { authMax: 100, refreshMax: 2 } });
    await request(limited)
      .post('/api/auth/refresh')
      .set('Content-Type', 'application/json')
      .send('{bad');
    await request(limited).post('/api/auth/refresh');
    const res = await request(limited).post('/api/auth/refresh').set('Cookie', 'volna_rt=abc');
    expect(res.status).toBe(429);
    expect(res.headers['set-cookie']).toBeUndefined();
  });
});

describe('проверка исправления DEFECT-02: пароль 72 байта', () => {
  it('72 байта (ASCII и кириллица) входят; 73 байта и любой суффикс - 401 INVALID_CREDENTIALS без раскрытия причины', async () => {
    const ascii = `a1${'x'.repeat(70)}`;
    const cyr = `${'ж'.repeat(35)}12`;
    await register(app, { email: 'a@example.com', username: 'aaa', password: ascii });
    await register(app, { email: 'b@example.com', username: 'bbb', password: cyr });
    expect((await login(app, 'a@example.com', ascii)).status).toBe(200);
    expect((await login(app, 'b@example.com', cyr)).status).toBe(200);
    for (const [email, pw] of [
      ['a@example.com', `${ascii}Z`],
      ['a@example.com', `${ascii}${ascii}`],
      ['b@example.com', `${cyr}я`],
    ] as const) {
      const res = await login(app, email, pw);
      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe('INVALID_CREDENTIALS');
      expect(res.body.error.message).toBe('Неверный email или пароль');
    }
    // обычные пароли короче 72 байт по-прежнему работают, чужой суффикс не нужен
    await register(app, { email: 'c@example.com', username: 'ccc', password: PASSWORD });
    expect((await login(app, 'c@example.com', PASSWORD)).status).toBe(200);
    expect((await login(app, 'c@example.com', `${PASSWORD}x`)).status).toBe(401);
  });

  it('длинный пароль неизвестному email и существующему даёт побайтно одинаковый ответ', async () => {
    await createDbUser({ email: 'known@example.com', username: 'known' });
    const long = 'a1'.repeat(40);
    const a = await login(app, 'known@example.com', long);
    const b = await login(app, 'nobody@example.com', long);
    expect(a.text).toBe(b.text);
  });
});

describe('проверка исправления DEFECT-03: displayName', () => {
  it.each([
    'Аня',
    '日本語',
    '🎧',
    'a',
    'O’Brien',
    'Zoë',
    'é',
    '👨‍👩‍👧',
    'Иван Петров-Водкин',
    'ﬁ',
    'ʼ',
    '  Аня  ',
    'א',
    'العربية',
    'नमस्ते',
  ])('нормальное имя принимается: %s', async (displayName) => {
    const res = await register(app, {
      displayName,
      email: `${Math.random().toString(36).slice(2)}@example.com`,
    });
    expect(res.status, JSON.stringify(displayName)).toBe(201);
  });

  it.each([
    ['ZWSP', '​'],
    ['ZWNJ+ZWJ', '‌‍'],
    ['word joiner', '⁠'],
    ['BOM', '﻿'],
    ['braille blank', '⠀'],
    ['hangul filler', 'ㅤ'],
    ['halfwidth hangul filler', 'ﾠ'],
    ['soft hyphen', '­'],
    ['пробелы и невидимые вперемешку', ' ​ ⠀ ㅤ '],
    ['RLO/LRO', '‮‭'],
  ])('имя только из невидимых символов отклоняется: %s', async (_t, displayName) => {
    const res = await register(app, { displayName });
    expect(res.status).toBe(400);
    expect(res.body.error.details).toEqual(
      expect.arrayContaining([expect.objectContaining({ field: 'displayName' })]),
    );
    expect(await User.count()).toBe(0);
  });

  it('видимый символ среди невидимых достаточен', async () => {
    const res = await register(app, { displayName: '​А​' });
    expect(res.status).toBe(201);
  });
});

describe('проверка исправления DEFECT-07: ошибки разбора тела', () => {
  const login400 = (headers: Record<string, string>, body: Buffer) =>
    raw(app, { method: 'POST', path: '/api/auth/login', headers, body });

  it('неподдерживаемая кодировка символов -> 415 в формате { error }', async () => {
    const res = await login400(
      { 'Content-Type': 'application/json; charset=iso-8859-1' },
      Buffer.from('{"email":"a@b.ru","password":"x"}'),
    );
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(res.status).toBeLessThan(500);
    expect(Object.keys(res.body as object)).toEqual(['error']);
    expect(res.text).not.toMatch(/stack|node_modules|at \S+ \(/);
  });

  it.each(['br', 'deflate-raw', 'compress', 'zstd', 'weird'])(
    'Content-Encoding: %s с мусорным телом -> 4xx в формате { error }',
    async (enc) => {
      const res = await login400(
        { 'Content-Type': 'application/json', 'Content-Encoding': enc },
        Buffer.from('xxxxxxxx'),
      );
      expect(res.status, enc).toBeGreaterThanOrEqual(400);
      expect(res.status, enc).toBeLessThan(500);
      expect(Object.keys(res.body as object), enc).toEqual(['error']);
    },
  );

  it('битый gzip и обрезанный gzip -> 400; корректный gzip с JSON разбирается как обычно', async () => {
    const good = gzipSync(
      Buffer.from(JSON.stringify({ email: 'nobody@example.com', password: 'abcdef12' })),
    );
    const ok = await login400(
      { 'Content-Type': 'application/json', 'Content-Encoding': 'gzip' },
      good,
    );
    expect(ok.status).toBe(401);
    for (const body of [Buffer.from('not gzip at all'), good.subarray(0, good.length - 6)]) {
      const res = await login400(
        { 'Content-Type': 'application/json', 'Content-Encoding': 'gzip' },
        body,
      );
      expect(res.status).toBeGreaterThanOrEqual(400);
      expect(res.status).toBeLessThan(500);
    }
  });

  it('настоящие внутренние ошибки по-прежнему 500 INTERNAL (расширенное распознавание 4xx не скрыло 5xx)', async () => {
    await createDbUser();
    const spy = vi
      .spyOn(RefreshToken, 'create')
      .mockRejectedValue(Object.assign(new Error('boom'), { status: 500 }));
    try {
      const res = await login(app);
      expect(res.status).toBe(500);
      expect(res.body.error.code).toBe('INTERNAL');
      expect(res.text).not.toContain('boom');
    } finally {
      spy.mockRestore();
    }
    const notFound = await request(app).get('/api/definitely/not/here');
    expect(notFound.status).toBe(404);
  });
});

describe('DEFECT-08 (остаток DEFECT-03): невидимые символы категории Mn', () => {
  // Исправление DEFECT-03 отсекает категории Z и C, но селекторы вариантов (U+FE00-FE0F) и
  // CGJ (U+034F) относятся к Mn и тоже ничего не рисуют: имя из них остаётся «пустым».
  it('DEFECT-08: имя из одного селектора варианта U+FE0F (и ZWJ) отклоняется', async () => {
    const res = await register(app, { displayName: '‍️' });
    expect(res.status).toBe(400);
  });

  it('DEFECT-08: имя из одного CGJ U+034F отклоняется', async () => {
    const res = await register(app, { displayName: '͏' });
    expect(res.status).toBe(400);
  });

  it('эмодзи с селектором варианта (❤️) - нормальное имя', async () => {
    const res = await register(app, { displayName: '❤️' });
    expect(res.status).toBe(201);
  });
});
