import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { decodeJwt } from 'jose';
import { RefreshToken, sequelize } from '../src/models/index.js';
import { truncateAll } from './setup/helpers.js';
import { PASSWORD, createDbUser, findSetCookie, login, makeApp } from './setup/auth-helpers.js';

const app = makeApp();

beforeEach(async () => {
  await truncateAll(sequelize);
});

afterAll(async () => {
  await sequelize.close();
});

describe('US-02: POST /api/auth/login', () => {
  it('1: вход без учёта регистра email, токен на 15 минут, cookie и запись refresh на 30 дней', async () => {
    const user = await createDbUser();
    const before = Date.now();

    const res = await login(app, 'Anna@Example.com', PASSWORD);

    expect(res.status).toBe(200);
    expect(res.body.data.user).toMatchObject({ id: user.id, email: 'anna@example.com' });
    const claims = decodeJwt(res.body.data.accessToken);
    expect(claims.sub).toBe(String(user.id));
    expect(claims.role).toBe('listener');
    expect(claims.exp! - claims.iat!).toBe(900);

    const cookie = findSetCookie(res, 'volna_rt')!;
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Lax/i);
    expect(cookie).toMatch(/Path=\/api\/auth/);
    expect(cookie).toMatch(/Max-Age=2592000/);

    const tokens = await RefreshToken.findAll({ where: { userId: user.id } });
    expect(tokens).toHaveLength(1);
    const expectedExpiry = before + 30 * 24 * 3600 * 1000;
    expect(Math.abs(tokens[0]!.expiresAt.getTime() - expectedExpiry)).toBeLessThan(60_000);
    expect(tokens[0]!.revokedAt).toBeNull();
  });

  it('каждый вход создаёт отдельную сессию (несколько устройств)', async () => {
    const user = await createDbUser();
    await login(app);
    await login(app);
    expect(await RefreshToken.count({ where: { userId: user.id } })).toBe(2);
  });

  it('2: неверный пароль, неизвестный email и аккаунт без пароля дают идентичный ответ', async () => {
    await createDbUser();
    await createDbUser({
      email: 'ivan@yandex.ru',
      username: 'ivan',
      password: null,
      yandexId: '1',
    });

    const wrongPassword = await login(app, 'anna@example.com', 'wrongpass1');
    const unknownEmail = await login(app, 'nobody@example.com', PASSWORD);
    const noPassword = await login(app, 'ivan@yandex.ru', PASSWORD);

    for (const res of [wrongPassword, unknownEmail, noPassword]) {
      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe('INVALID_CREDENTIALS');
      expect(findSetCookie(res, 'volna_rt')).toBeUndefined();
    }
    expect(unknownEmail.body).toEqual(wrongPassword.body);
    expect(noPassword.body).toEqual(wrongPassword.body);
    expect(wrongPassword.body.error.message).toBe('Неверный email или пароль');
    expect(await RefreshToken.count()).toBe(0);
  });

  describe('3: невалидное тело -> 400 VALIDATION_ERROR', () => {
    it.each([
      ['нет email', { password: PASSWORD }, 'email'],
      ['нет password', { email: 'anna@example.com' }, 'password'],
      ['невалидный email', { email: 'abc', password: PASSWORD }, 'email'],
      ['пустой пароль', { email: 'anna@example.com', password: '' }, 'password'],
    ])('%s', async (_title, body, field) => {
      const res = await request(app).post('/api/auth/login').send(body);
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
      expect(res.body.error.details).toEqual(
        expect.arrayContaining([expect.objectContaining({ field })]),
      );
    });

    it('формат пароля при входе не проверяется: короткий пароль -> 401, а не 400', async () => {
      await createDbUser();
      const res = await login(app, 'anna@example.com', 'x');
      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe('INVALID_CREDENTIALS');
    });
  });

  it('4: заблокированный: верный пароль -> 403 ACCOUNT_BLOCKED, неверный -> INVALID_CREDENTIALS', async () => {
    const user = await createDbUser({ blocked: true });

    const ok = await login(app);
    expect(ok.status).toBe(403);
    expect(ok.body.error.code).toBe('ACCOUNT_BLOCKED');
    expect(findSetCookie(ok, 'volna_rt')).toBeUndefined();
    expect(ok.body.data).toBeUndefined();

    const bad = await login(app, 'anna@example.com', 'wrongpass1');
    expect(bad.status).toBe(401);
    expect(bad.body.error.code).toBe('INVALID_CREDENTIALS');
    expect(await RefreshToken.count({ where: { userId: user.id } })).toBe(0);
  });
});
