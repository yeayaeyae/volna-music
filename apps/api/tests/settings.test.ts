import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { SignJWT } from 'jose';
import { defaultUiSettings, uiSettingsSchema, type UiSettings } from '@volna/shared';
import { User, sequelize } from '../src/models/index.js';
import { truncateAll } from './setup/helpers.js';
import { bearer, makeApp, registerAndGetSession } from './setup/auth-helpers.js';

const app = makeApp();

const custom: UiSettings = {
  version: 1,
  theme: 'light',
  accent: '#00AAFF',
  background: { type: 'image', blur: 12, dim: 40 },
  fontSize: 'l',
  density: 'compact',
};

const getSettings = (token: string) =>
  request(app)
    .get('/api/me/settings')
    .set(...bearer(token));
const putSettings = (token: string, body: unknown) =>
  request(app)
    .put('/api/me/settings')
    .set(...bearer(token))
    .send(body as object);

beforeEach(async () => {
  await truncateAll(sequelize);
});

afterAll(async () => {
  await sequelize.close();
});

describe('US-34: GET/PUT /api/me/settings', () => {
  it('GET без сохранённых настроек возвращает значения по умолчанию', async () => {
    const { accessToken } = await registerAndGetSession(app);

    const res = await getSettings(accessToken);

    expect(res.status).toBe(200);
    expect(res.body.data.settings).toEqual(defaultUiSettings);
    expect(res.body.data.settings).toEqual({
      version: 1,
      theme: 'dark',
      accent: '#7c5cff',
      background: { type: 'solid' },
      fontSize: 'm',
      density: 'normal',
    });
    expect(res.body.meta).toEqual({ isDefault: true });
  });

  it('PUT сохраняет настройки целиком и возвращает сохранённое; GET отдаёт то же', async () => {
    const { accessToken, user } = await registerAndGetSession(app);

    const put = await putSettings(accessToken, custom);
    expect(put.status).toBe(200);
    expect(put.body.data.settings).toEqual(custom);
    expect(put.body.meta).toEqual({ isDefault: false });

    const get = await getSettings(accessToken);
    expect(get.body.data.settings).toEqual(custom);
    expect(get.body.meta).toEqual({ isDefault: false });

    const stored = await User.findByPk(user.id);
    expect(stored?.uiSettings).toEqual(custom);
  });

  it('PUT - полная замена, а не слияние', async () => {
    const { accessToken } = await registerAndGetSession(app);
    await putSettings(accessToken, custom);
    const next = { ...defaultUiSettings, theme: 'system' as const };
    const res = await putSettings(accessToken, next);
    expect(res.body.data.settings).toEqual(next);
    expect((await getSettings(accessToken)).body.data.settings).toEqual(next);
  });

  it('градиент и сплошной фон принимаются', async () => {
    const { accessToken } = await registerAndGetSession(app);
    const gradient = {
      ...defaultUiSettings,
      background: { type: 'gradient', gradientId: 'sunset' },
    };
    expect((await putSettings(accessToken, gradient)).status).toBe(200);
    const edge = { ...defaultUiSettings, background: { type: 'image', blur: 30, dim: 80 } };
    expect((await putSettings(accessToken, edge)).status).toBe(200);
    const zero = { ...defaultUiSettings, background: { type: 'image', blur: 0, dim: 0 } };
    expect((await putSettings(accessToken, zero)).status).toBe(200);
  });

  describe('невалидные данные -> 400 VALIDATION_ERROR, сохранённое не меняется', () => {
    const bad: [string, unknown][] = [
      ['theme: "blue"', { ...defaultUiSettings, theme: 'blue' }],
      ['accent: "red"', { ...defaultUiSettings, accent: 'red' }],
      ['accent без #', { ...defaultUiSettings, accent: '7c5cff' }],
      ['accent из 3 цифр', { ...defaultUiSettings, accent: '#fff' }],
      ['blur: 99', { ...defaultUiSettings, background: { type: 'image', blur: 99, dim: 10 } }],
      ['blur: 31', { ...defaultUiSettings, background: { type: 'image', blur: 31, dim: 10 } }],
      ['dim: 81', { ...defaultUiSettings, background: { type: 'image', blur: 5, dim: 81 } }],
      ['blur: -1', { ...defaultUiSettings, background: { type: 'image', blur: -1, dim: 0 } }],
      [
        'gradientId пустой',
        { ...defaultUiSettings, background: { type: 'gradient', gradientId: '' } },
      ],
      [
        'gradientId 41 символ',
        { ...defaultUiSettings, background: { type: 'gradient', gradientId: 'g'.repeat(41) } },
      ],
      ['gradient без gradientId', { ...defaultUiSettings, background: { type: 'gradient' } }],
      ['неизвестный type фона', { ...defaultUiSettings, background: { type: 'video' } }],
      ['лишнее поле в корне', { ...defaultUiSettings, extra: 1 }],
      [
        'лишнее поле в background',
        { ...defaultUiSettings, background: { type: 'solid', blur: 1 } },
      ],
      ['fontSize: "xl"', { ...defaultUiSettings, fontSize: 'xl' }],
      ['density: "comfortable"', { ...defaultUiSettings, density: 'comfortable' }],
      ['version: 2', { ...defaultUiSettings, version: 2 }],
      ['нет version', { ...defaultUiSettings, version: undefined }],
      ['пустое тело', {}],
    ];

    it.each(bad)('%s', async (_title, body) => {
      const { accessToken, user } = await registerAndGetSession(app);
      await putSettings(accessToken, custom);

      const res = await putSettings(accessToken, body);

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
      expect(Array.isArray(res.body.error.details)).toBe(true);
      expect(res.body.error.details.length).toBeGreaterThan(0);
      const stored = await User.findByPk(user.id);
      expect(stored?.uiSettings).toEqual(custom);
    });

    it('тело больше 4 КБ', async () => {
      const { accessToken, user } = await registerAndGetSession(app);
      const res = await putSettings(accessToken, {
        ...defaultUiSettings,
        padding: 'x'.repeat(5000),
      });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
      expect((await User.findByPk(user.id))?.uiSettings).toEqual({});
    });

    it('массив вместо объекта и невалидный JSON', async () => {
      const { accessToken } = await registerAndGetSession(app);
      expect((await putSettings(accessToken, [])).status).toBe(400);
      const broken = await request(app)
        .put('/api/me/settings')
        .set(...bearer(accessToken))
        .set('Content-Type', 'application/json')
        .send('{oops');
      expect(broken.status).toBe(400);
      expect(broken.body.error.code).toBe('VALIDATION_ERROR');
    });

    it('details содержат путь к полю', async () => {
      const { accessToken } = await registerAndGetSession(app);
      const res = await putSettings(accessToken, {
        ...defaultUiSettings,
        background: { type: 'image', blur: 99, dim: 10 },
      });
      expect(res.body.error.details).toEqual(
        expect.arrayContaining([expect.objectContaining({ field: 'background.blur' })]),
      );
    });
  });

  it('без токена, с мусором и просроченным токеном -> 401 UNAUTHORIZED', async () => {
    for (const method of ['get', 'put'] as const) {
      const none = await request(app)[method]('/api/me/settings').send(defaultUiSettings);
      expect(none.status).toBe(401);
      expect(none.body.error.code).toBe('UNAUTHORIZED');

      const junk = await request(app)
        [method]('/api/me/settings')
        .set(...bearer('junk'))
        .send(defaultUiSettings);
      expect(junk.status).toBe(401);
    }

    const { user } = await registerAndGetSession(app);
    const expired = await new SignJWT({ role: 'listener' })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(String(user.id))
      .setIssuedAt(Math.floor(Date.now() / 1000) - 3600)
      .setExpirationTime(Math.floor(Date.now() / 1000) - 60)
      .sign(new TextEncoder().encode('change-me-access'));
    expect((await getSettings(expired)).status).toBe(401);
    expect((await putSettings(expired, defaultUiSettings)).status).toBe(401);
  });

  it('невалидный PUT без токена не меняет данные (сначала 401, не 400)', async () => {
    const res = await request(app).put('/api/me/settings').send({ theme: 'blue' });
    expect(res.status).toBe(401);
  });

  it('настройки изолированы между пользователями, данные берутся по sub токена', async () => {
    const a = await registerAndGetSession(app, { email: 'a@example.com' });
    const b = await registerAndGetSession(app, { email: 'b@example.com' });

    await putSettings(a.accessToken, custom);

    expect((await getSettings(b.accessToken)).body.data.settings).toEqual(defaultUiSettings);
    expect((await getSettings(a.accessToken)).body.data.settings).toEqual(custom);

    // параметры запроса не влияют на владельца настроек
    const spoof = await request(app)
      .get(`/api/me/settings?userId=${a.user.id}`)
      .set(...bearer(b.accessToken));
    expect(spoof.body.data.settings).toEqual(defaultUiSettings);
  });

  it('заблокированный пользователь получает 403 ACCOUNT_BLOCKED', async () => {
    const { accessToken, user } = await registerAndGetSession(app);
    await User.update({ blockedAt: new Date() }, { where: { id: user.id } });
    const res = await getSettings(accessToken);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('ACCOUNT_BLOCKED');
  });

  it('устаревшее/повреждённое значение в БД заменяется значением по умолчанию', async () => {
    const { accessToken, user } = await registerAndGetSession(app);
    await User.update({ uiSettings: { theme: 'neon' } }, { where: { id: user.id } });
    const res = await getSettings(accessToken);
    expect(res.status).toBe(200);
    expect(res.body.data.settings).toEqual(defaultUiSettings);
    expect(res.body.meta.isDefault).toBe(true);
  });
});

describe('uiSettingsSchema (packages/shared)', () => {
  it('значение по умолчанию валидно', () => {
    expect(uiSettingsSchema.safeParse(defaultUiSettings).success).toBe(true);
  });
});
