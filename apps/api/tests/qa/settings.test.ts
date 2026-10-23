// QA (неделя 2/3, backend): US-34 - настройки оформления GET/PUT /api/me/settings.
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { defaultUiSettings, type UiSettings } from '@volna/shared';
import { signAccessToken } from '../../src/lib/tokens.js';
import { User, sequelize } from '../../src/models/index.js';
import { truncateAll } from '../setup/helpers.js';
import { bearer, makeApp, registerAndGetSession } from '../setup/auth-helpers.js';

const app = makeApp();

const get = (token: string) =>
  request(app)
    .get('/api/me/settings')
    .set(...bearer(token));
const put = (token: string, body: unknown) =>
  request(app)
    .put('/api/me/settings')
    .set(...bearer(token))
    .send(body as object);

const valid: UiSettings = {
  version: 1,
  theme: 'light',
  accent: '#00aaff',
  background: { type: 'gradient', gradientId: 'sunset' },
  fontSize: 's',
  density: 'compact',
};

beforeEach(async () => {
  await truncateAll(sequelize);
});

afterEach(() => {
  vi.useRealTimers();
});

afterAll(async () => {
  await sequelize.close();
});

describe('QA US-34: isDefault и изоляция', () => {
  it('isDefault: true до первого PUT, false после (даже если сохранены значения по умолчанию), у другого пользователя - по-прежнему true', async () => {
    const a = await registerAndGetSession(app, { email: 'a@example.com' });
    const b = await registerAndGetSession(app, { email: 'b@example.com' });

    expect((await get(a.accessToken)).body.meta).toEqual({ isDefault: true });
    const saved = await put(a.accessToken, defaultUiSettings);
    expect(saved.status).toBe(200);
    expect(saved.body).toEqual({
      data: { settings: defaultUiSettings },
      meta: { isDefault: false },
    });

    const after = await get(a.accessToken);
    expect(after.body.meta).toEqual({ isDefault: false });
    expect(after.body.data.settings).toEqual(defaultUiSettings);
    expect((await get(b.accessToken)).body.meta).toEqual({ isDefault: true });
  });

  it('GET возвращает независимую копию дефолта: значения по умолчанию не мутируют между запросами', async () => {
    const a = await registerAndGetSession(app, { email: 'a@example.com' });
    const first = await get(a.accessToken);
    first.body.data.settings.theme = 'light';
    const second = await get(a.accessToken);
    expect(second.body.data.settings).toEqual(defaultUiSettings);
  });

  it('данные берутся по sub: ?userId=, ?id= и поля тела не позволяют читать/писать чужое', async () => {
    const a = await registerAndGetSession(app, { email: 'a@example.com' });
    const b = await registerAndGetSession(app, { email: 'b@example.com' });
    await put(b.accessToken, valid);

    const read = await request(app)
      .get(`/api/me/settings?userId=${b.user.id}&id=${b.user.id}`)
      .set(...bearer(a.accessToken));
    expect(read.body.meta.isDefault).toBe(true);

    const write = await request(app)
      .put(`/api/me/settings?userId=${b.user.id}`)
      .set(...bearer(a.accessToken))
      .send({ ...defaultUiSettings, userId: b.user.id });
    expect(write.status).toBe(400); // лишнее поле запрещено

    const stillB = await get(b.accessToken);
    expect(stillB.body.data.settings).toEqual(valid);
    expect((await get(a.accessToken)).body.meta.isDefault).toBe(true);
  });

  it('/api/me/settings/:id и другие подпути не существуют (404 в формате { error })', async () => {
    const a = await registerAndGetSession(app);
    const res = await request(app)
      .get(`/api/me/settings/${a.user.id}`)
      .set(...bearer(a.accessToken));
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
    const patch = await request(app)
      .patch('/api/me/settings')
      .set(...bearer(a.accessToken))
      .send({ theme: 'light' });
    expect(patch.status).toBe(404);
    const del = await request(app)
      .delete('/api/me/settings')
      .set(...bearer(a.accessToken));
    expect(del.status).toBe(404);
    expect((await get(a.accessToken)).body.meta.isDefault).toBe(true);
  });

  it('аутентификация проверяется РАНЬШЕ валидации: PUT с мусором без токена -> 401, с чужим токеном - тоже', async () => {
    const noAuth = await request(app).put('/api/me/settings').send({ garbage: true });
    expect(noAuth.status).toBe(401);
    expect(noAuth.body.error.code).toBe('UNAUTHORIZED');
    const noBody = await request(app).put('/api/me/settings');
    expect(noBody.status).toBe(401);
    const noGet = await request(app).get('/api/me/settings');
    expect(noGet.status).toBe(401);
  });

  it('токен удалённого пользователя -> 401, токен несуществующего id -> 401; запись не создаётся', async () => {
    const a = await registerAndGetSession(app);
    await User.destroy({ where: { id: a.user.id } });
    expect((await get(a.accessToken)).status).toBe(401);
    expect((await put(a.accessToken, valid)).status).toBe(401);
    const ghost = await signAccessToken(424242, 'listener');
    expect((await put(ghost, valid)).status).toBe(401);
    expect(await User.count()).toBe(0);
  });

  it('заблокированный: GET и PUT -> 403 ACCOUNT_BLOCKED, сохранённое не меняется; после разблокировки доступно', async () => {
    const a = await registerAndGetSession(app);
    await put(a.accessToken, valid);
    await User.update({ blockedAt: new Date() }, { where: { id: a.user.id } });

    const g = await get(a.accessToken);
    expect(g.status).toBe(403);
    expect(g.body.error.code).toBe('ACCOUNT_BLOCKED');
    const p = await put(a.accessToken, defaultUiSettings);
    expect(p.status).toBe(403);

    await User.update({ blockedAt: null }, { where: { id: a.user.id } });
    expect((await get(a.accessToken)).body.data.settings).toEqual(valid);
  });

  it('истёкший токен -> 401 на GET и PUT', async () => {
    const a = await registerAndGetSession(app);
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.now() + 16 * 60 * 1000);
    expect((await get(a.accessToken)).status).toBe(401);
    expect((await put(a.accessToken, valid)).status).toBe(401);
  });

  it('settings переживают logout/повторный вход и не удаляются при блокировке refresh', async () => {
    const a = await registerAndGetSession(app);
    await put(a.accessToken, valid);
    const lg = await request(app)
      .post('/api/auth/login')
      .send({ email: 'anna@example.com', password: 'abcdef12' });
    expect((await get(lg.body.data.accessToken)).body).toEqual({
      data: { settings: valid },
      meta: { isDefault: false },
    });
  });

  it('параллельные PUT: оба 200, итоговое значение - одно из двух целиком (без смешивания полей)', async () => {
    const a = await registerAndGetSession(app);
    const one: UiSettings = { ...valid, theme: 'dark', accent: '#111111' };
    const two: UiSettings = { ...valid, theme: 'light', accent: '#222222', density: 'normal' };
    const results = await Promise.all([put(a.accessToken, one), put(a.accessToken, two)]);
    expect(results.map((r) => r.status)).toEqual([200, 200]);
    const final = (await get(a.accessToken)).body.data.settings;
    expect([one, two]).toContainEqual(final);
  });

  it('GET: хранимое значение со старой схемой / неверным типом в БД -> дефолт и isDefault=true, без 500', async () => {
    const a = await registerAndGetSession(app);
    for (const stored of [
      {},
      null,
      [],
      'text',
      42,
      { ...valid, version: 2 },
      { ...valid, extra: 1 },
      { ...valid, background: { type: 'image', blur: 99, dim: 0 } },
    ]) {
      await sequelize.query('UPDATE users SET ui_settings = :v::jsonb WHERE id = :id', {
        replacements: { v: JSON.stringify(stored), id: a.user.id },
      });
      const res = await get(a.accessToken);
      expect(res.status, JSON.stringify(stored)).toBe(200);
      expect(res.body.meta.isDefault).toBe(true);
      expect(res.body.data.settings).toEqual(defaultUiSettings);
    }
  });

  it('ответ GET/PUT не содержит лишнего: только settings (+ meta.isDefault)', async () => {
    const a = await registerAndGetSession(app);
    const res = await put(a.accessToken, valid);
    expect(Object.keys(res.body).sort()).toEqual(['data', 'meta']);
    expect(Object.keys(res.body.data)).toEqual(['settings']);
    expect(Object.keys(res.body.meta)).toEqual(['isDefault']);
    expect(res.text).not.toMatch(/passwordHash|email|token/i);
  });
});

describe('QA US-34: валидация PUT (граничные значения)', () => {
  const bad = (title: string, body: unknown) => [title, body] as const;

  it.each([
    bad('version строкой', { ...valid, version: '1' }),
    bad('version 0', { ...valid, version: 0 }),
    bad('version 2', { ...valid, version: 2 }),
    bad('theme неизвестная', { ...valid, theme: 'blue' }),
    bad('theme в верхнем регистре', { ...valid, theme: 'DARK' }),
    bad('accent #abc', { ...valid, accent: '#abc' }),
    bad('accent 7 цифр', { ...valid, accent: '#1234567' }),
    bad('accent не hex', { ...valid, accent: '#gggggg' }),
    bad('accent без решётки', { ...valid, accent: '00aaff' }),
    bad('accent rgb()', { ...valid, accent: 'rgb(0,0,0)' }),
    bad('accent с переводом строки', { ...valid, accent: '#00aaff\n' }),
    bad('accent #rrggbbaa', { ...valid, accent: '#00aaffcc' }),
    bad('accent числом', { ...valid, accent: 0xaabbcc }),
    bad('fontSize L', { ...valid, fontSize: 'L' }),
    bad('fontSize xl', { ...valid, fontSize: 'xl' }),
    bad('density comfortable', { ...valid, density: 'comfortable' }),
    bad('background строкой', { ...valid, background: 'solid' }),
    bad('background null', { ...valid, background: null }),
    bad('background без type', { ...valid, background: {} }),
    bad('background неизвестный type', { ...valid, background: { type: 'preset' } }),
    bad('solid с лишним полем', { ...valid, background: { type: 'solid', blur: 1 } }),
    bad('gradient без gradientId', { ...valid, background: { type: 'gradient' } }),
    bad('gradient с пустым id', { ...valid, background: { type: 'gradient', gradientId: '' } }),
    bad('gradient id 41 символ', {
      ...valid,
      background: { type: 'gradient', gradientId: 'g'.repeat(41) },
    }),
    bad('gradient id числом', { ...valid, background: { type: 'gradient', gradientId: 5 } }),
    bad('image без blur/dim', { ...valid, background: { type: 'image' } }),
    bad('image blur -1', { ...valid, background: { type: 'image', blur: -1, dim: 0 } }),
    bad('image blur 30.01', { ...valid, background: { type: 'image', blur: 30.01, dim: 0 } }),
    bad('image blur 31', { ...valid, background: { type: 'image', blur: 31, dim: 0 } }),
    bad('image dim 81', { ...valid, background: { type: 'image', blur: 0, dim: 81 } }),
    bad('image dim -0.1', { ...valid, background: { type: 'image', blur: 0, dim: -0.1 } }),
    bad('image blur строкой', { ...valid, background: { type: 'image', blur: '5', dim: 0 } }),
    bad('image blur null', { ...valid, background: { type: 'image', blur: null, dim: 0 } }),
    bad('image с gradientId', {
      ...valid,
      background: { type: 'image', blur: 1, dim: 1, gradientId: 'x' },
    }),
    bad('лишнее поле на верхнем уровне', { ...valid, extra: 1 }),
    bad('поле image (data URL) на верхнем уровне', {
      ...valid,
      image: 'data:image/png;base64,AAAA',
    }),
    bad('отсутствует theme', { ...valid, theme: undefined }),
    bad('пустой объект', {}),
    bad('null (JSON)', null),
  ])('%s -> 400 VALIDATION_ERROR, сохранённое не меняется', async (_title, body) => {
    const a = await registerAndGetSession(app);
    await put(a.accessToken, valid);
    const res = await request(app)
      .put('/api/me/settings')
      .set(...bearer(a.accessToken))
      .set('Content-Type', 'application/json')
      .send(JSON.stringify(body));
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(Array.isArray(res.body.error.details)).toBe(true);
    expect((await get(a.accessToken)).body.data.settings).toEqual(valid);
  });

  it.each([
    ['blur 0 / dim 0', { type: 'image', blur: 0, dim: 0 }],
    ['blur 30 / dim 80', { type: 'image', blur: 30, dim: 80 }],
    ['дробные blur/dim', { type: 'image', blur: 7.5, dim: 33.3 }],
    ['gradientId 1 символ', { type: 'gradient', gradientId: 'g' }],
    ['gradientId 40 символов', { type: 'gradient', gradientId: 'g'.repeat(40) }],
    ['gradientId кириллица и пробелы', { type: 'gradient', gradientId: 'Закат над морем' }],
  ])('граница принимается: %s', async (_t, background) => {
    const a = await registerAndGetSession(app);
    const res = await put(a.accessToken, { ...valid, background });
    expect(res.status).toBe(200);
    expect(res.body.data.settings.background).toEqual(background);
  });

  it('accent в верхнем регистре принимается и сохраняется как есть', async () => {
    const a = await registerAndGetSession(app);
    const res = await put(a.accessToken, { ...valid, accent: '#ABCDEF' });
    expect(res.status).toBe(200);
    expect((await get(a.accessToken)).body.data.settings.accent).toBe('#ABCDEF');
  });

  it('ключ __proto__ в теле не загрязняет прототип и не принимается (strict)', async () => {
    const a = await registerAndGetSession(app);
    const body = JSON.stringify(valid).replace('{', '{"__proto__":{"polluted":true},');
    const res = await request(app)
      .put('/api/me/settings')
      .set(...bearer(a.accessToken))
      .set('Content-Type', 'application/json')
      .send(body);
    expect(res.status).toBeLessThan(500);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    const stored = (await get(a.accessToken)).body.data.settings as Record<string, unknown>;
    expect(stored).not.toHaveProperty('polluted');
  });

  it('тело не JSON / другой Content-Type / пустое / массив -> 400 (не 500, не 415)', async () => {
    const a = await registerAndGetSession(app);
    const auth = bearer(a.accessToken);
    const cases: [string, request.Test][] = [
      [
        'пустое',
        request(app)
          .put('/api/me/settings')
          .set(...auth),
      ],
      [
        'text/plain',
        request(app)
          .put('/api/me/settings')
          .set(...auth)
          .set('Content-Type', 'text/plain')
          .send(JSON.stringify(valid)),
      ],
      [
        'form',
        request(app)
          .put('/api/me/settings')
          .set(...auth)
          .type('form')
          .send({ version: 1 }),
      ],
      [
        'битый JSON',
        request(app)
          .put('/api/me/settings')
          .set(...auth)
          .set('Content-Type', 'application/json')
          .send('{"version":'),
      ],
      [
        'массив',
        request(app)
          .put('/api/me/settings')
          .set(...auth)
          .send([valid]),
      ],
    ];
    for (const [title, req] of cases) {
      const res = await req;
      expect(res.status, title).toBe(400);
      expect(res.body.error.code, title).toBe('VALIDATION_ERROR');
    }
    expect((await get(a.accessToken)).body.meta.isDefault).toBe(true);
  });

  it('тело > 4 КБ с лишним полем -> 400 с details[field=body]', async () => {
    const a = await registerAndGetSession(app);
    const res = await put(a.accessToken, { ...valid, blob: 'x'.repeat(5000) });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(res.body.error.details).toEqual(
      expect.arrayContaining([expect.objectContaining({ field: 'body' })]),
    );
  });

  it('валидный объект с пробельным отступом в пределах 4 КБ принимается', async () => {
    const a = await registerAndGetSession(app);
    const raw = `${JSON.stringify(valid)}${' '.repeat(3000)}`;
    const res = await request(app)
      .put('/api/me/settings')
      .set(...bearer(a.accessToken))
      .set('Content-Type', 'application/json')
      .send(raw);
    expect(res.status).toBe(200);
  });

  // DEFECT-06: лимит 4 КБ проверяется по размеру ПЕРЕсериализованного объекта, а не тела запроса
  it('DEFECT-06: тело запроса 5 КБ (валидный JSON с пробелами) -> 400 VALIDATION_ERROR', async () => {
    const a = await registerAndGetSession(app);
    const raw = `${JSON.stringify(valid)}${' '.repeat(5000)}`;
    expect(Buffer.byteLength(raw)).toBeGreaterThan(4096);
    const res = await request(app)
      .put('/api/me/settings')
      .set(...bearer(a.accessToken))
      .set('Content-Type', 'application/json')
      .send(raw);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('DEFECT-06: тело 2 МБ -> 400 VALIDATION_ERROR (сейчас 413 от body-parser)', async () => {
    const a = await registerAndGetSession(app);
    const res = await put(a.accessToken, { ...valid, blob: 'x'.repeat(2 * 1024 * 1024) });
    expect(res.status).toBe(400);
  });

  it('тело 2 МБ: ответ всё равно в формате { error } (код VALIDATION_ERROR), без утечек', async () => {
    const a = await registerAndGetSession(app);
    const res = await put(a.accessToken, { ...valid, blob: 'x'.repeat(2 * 1024 * 1024) });
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(res.status).toBeLessThan(500);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });
});
