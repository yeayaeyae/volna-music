import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import { SignJWT } from 'jose';
import { RefreshToken, User, sequelize } from '../src/models/index.js';
import { signAccessToken } from '../src/lib/tokens.js';
import { errorHandler } from '../src/middleware/errors.js';
import { requireRole } from '../src/middleware/auth.js';
import { truncateAll } from './setup/helpers.js';
import {
  bearer,
  cookieValue,
  createDbUser,
  findSetCookie,
  login,
  makeApp,
  registerAndGetSession,
  rtCookie,
} from './setup/auth-helpers.js';

const app = makeApp();

const refresh = (token?: string) => {
  const req = request(app).post('/api/auth/refresh');
  return token === undefined ? req : req.set('Cookie', rtCookie(token));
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

describe('US-03: POST /api/auth/refresh', () => {
  it('1: ротация - новый токен, старый отозван и связан replaced_by_id, срок отсчитывается заново', async () => {
    const { refreshToken: r1 } = await registerAndGetSession(app);

    const res = await refresh(r1);

    expect(res.status).toBe(200);
    expect(typeof res.body.data.accessToken).toBe('string');
    expect(res.body.data.user.email).toBe('anna@example.com');
    const r2 = cookieValue(res, 'volna_rt')!;
    expect(r2).toBeTruthy();
    expect(r2).not.toBe(r1);
    expect(findSetCookie(res, 'volna_rt')).toMatch(/Max-Age=2592000/);

    const rows = await RefreshToken.findAll({ order: [['id', 'ASC']] });
    expect(rows).toHaveLength(2);
    expect(rows[0]!.revokedAt).not.toBeNull();
    expect(rows[0]!.replacedById).toBe(rows[1]!.id);
    expect(rows[1]!.revokedAt).toBeNull();
    const expected = Date.now() + 30 * 24 * 3600 * 1000;
    expect(Math.abs(rows[1]!.expiresAt.getTime() - expected)).toBeLessThan(60_000);

    // новый токен работает
    expect((await refresh(r2)).status).toBe(200);
  });

  it('новый refresh сохраняет user_agent и ip', async () => {
    const { refreshToken } = await registerAndGetSession(app);
    await refresh(refreshToken).set('User-Agent', 'Second/2.0');
    const last = await RefreshToken.findOne({ order: [['id', 'DESC']] });
    expect(last!.userAgent).toBe('Second/2.0');
    expect(last!.ip).toBeTruthy();
  });

  it('2: повторное предъявление ротированного токена -> REFRESH_REUSED, отзыв всех сессий, очистка cookie', async () => {
    const { refreshToken: r1, user } = await registerAndGetSession(app);
    // вторая сессия того же пользователя (другое устройство)
    const other = await login(app);
    const otherToken = cookieValue(other, 'volna_rt')!;

    const rotated = await refresh(r1);
    const r2 = cookieValue(rotated, 'volna_rt')!;

    const reuse = await refresh(r1);
    expect(reuse.status).toBe(401);
    expect(reuse.body.error.code).toBe('REFRESH_REUSED');
    expect(findSetCookie(reuse, 'volna_rt')).toMatch(/Max-Age=0/);
    expect(cookieValue(reuse, 'volna_rt')).toBe('');

    const active = await RefreshToken.count({ where: { userId: user.id, revokedAt: null } });
    expect(active).toBe(0);

    expect((await refresh(r2)).status).toBe(401);
    const otherAfter = await refresh(otherToken);
    expect(otherAfter.status).toBe(401);
    expect(otherAfter.body.error.code).toBe('REFRESH_REUSED');
  });

  it('3: нет cookie, неизвестный или истёкший токен -> REFRESH_INVALID, чужие сессии не затрагиваются', async () => {
    const { refreshToken, user } = await registerAndGetSession(app);

    const noCookie = await refresh();
    expect(noCookie.status).toBe(401);
    expect(noCookie.body.error.code).toBe('REFRESH_INVALID');
    expect(findSetCookie(noCookie, 'volna_rt')).toMatch(/Max-Age=0/);

    const unknown = await refresh('unknown-token-value');
    expect(unknown.status).toBe(401);
    expect(unknown.body.error.code).toBe('REFRESH_INVALID');

    // истёкший (но не отозванный) токен
    const expiredSession = await login(app);
    const expiredToken = cookieValue(expiredSession, 'volna_rt')!;
    // состарить только вторую сессию, первая (refreshToken) остаётся живой
    const rows = await RefreshToken.findAll({ where: { userId: user.id }, order: [['id', 'ASC']] });
    await RefreshToken.update(
      { expiresAt: new Date(Date.now() - 1000) },
      { where: { id: rows[1]!.id } },
    );
    const expired = await refresh(expiredToken);
    expect(expired.status).toBe(401);
    expect(expired.body.error.code).toBe('REFRESH_INVALID');

    // отзыв всех сессий не выполнялся
    expect((await refresh(refreshToken)).status).toBe(200);
  });

  it('4: заблокированный после выдачи токена -> 403 ACCOUNT_BLOCKED, текущий refresh отозван', async () => {
    const { refreshToken, user } = await registerAndGetSession(app);
    await User.update({ blockedAt: new Date() }, { where: { id: user.id } });

    const res = await refresh(refreshToken);

    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('ACCOUNT_BLOCKED');
    expect(await RefreshToken.count({ where: { userId: user.id, revokedAt: null } })).toBe(0);
  });

  it('параллельные refresh одним токеном: победитель один, второй расценивается как reuse', async () => {
    const { refreshToken } = await registerAndGetSession(app);
    const [a, b] = await Promise.all([refresh(refreshToken), refresh(refreshToken)]);
    const statuses = [a.status, b.status].sort();
    expect(statuses[0]).toBe(200);
    expect(statuses[1]).toBe(401);
  });
});

describe('US-04: POST /api/auth/logout', () => {
  it('1: отзывает текущий refresh и очищает cookie с теми же атрибутами', async () => {
    const { refreshToken, user } = await registerAndGetSession(app);

    const res = await request(app).post('/api/auth/logout').set('Cookie', rtCookie(refreshToken));

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ data: null });
    const cookie = findSetCookie(res, 'volna_rt')!;
    expect(cookie).toMatch(/^volna_rt=;/);
    expect(cookie).toMatch(/Max-Age=0/);
    expect(cookie).toMatch(/Path=\/api\/auth/);
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Lax/i);
    expect(await RefreshToken.count({ where: { userId: user.id, revokedAt: null } })).toBe(0);
  });

  it('2: после logout старый refresh = reuse; logout не трогает другие устройства', async () => {
    const first = await registerAndGetSession(app);
    const second = await login(app);
    const secondToken = cookieValue(second, 'volna_rt')!;

    await request(app).post('/api/auth/logout').set('Cookie', rtCookie(first.refreshToken));
    // другая сессия по-прежнему жива
    expect(await RefreshToken.count({ where: { revokedAt: null } })).toBe(1);

    const reuse = await refresh(first.refreshToken);
    expect(reuse.status).toBe(401);
    expect(reuse.body.error.code).toBe('REFRESH_REUSED');
    // а теперь отозваны все
    expect((await refresh(secondToken)).status).toBe(401);
  });

  it('3: без cookie, с неизвестным или истёкшим токеном - всё равно 200 и очистка cookie', async () => {
    const noCookie = await request(app).post('/api/auth/logout');
    expect(noCookie.status).toBe(200);
    expect(findSetCookie(noCookie, 'volna_rt')).toMatch(/Max-Age=0/);

    const unknown = await request(app).post('/api/auth/logout').set('Cookie', rtCookie('nope'));
    expect(unknown.status).toBe(200);
    expect(findSetCookie(unknown, 'volna_rt')).toMatch(/Max-Age=0/);

    const { refreshToken } = await registerAndGetSession(app);
    await RefreshToken.update({ expiresAt: new Date(Date.now() - 1000) }, { where: {} });
    const expired = await request(app)
      .post('/api/auth/logout')
      .set('Cookie', rtCookie(refreshToken));
    expect(expired.status).toBe(200);

    // идемпотентность
    const again = await request(app).post('/api/auth/logout').set('Cookie', rtCookie(refreshToken));
    expect(again.status).toBe(200);
  });

  it('4: access остаётся валидным до истечения (stateless), но refresh после выхода уже не работает', async () => {
    const { refreshToken, accessToken } = await registerAndGetSession(app);
    await request(app).post('/api/auth/logout').set('Cookie', rtCookie(refreshToken));
    expect((await refresh(refreshToken)).status).toBe(401);
    // без нового входа клиент теряет доступ, как только отбросит access из памяти
    expect((await request(app).get('/api/auth/me')).status).toBe(401);
    expect(
      (
        await request(app)
          .get('/api/auth/me')
          .set(...bearer(accessToken))
      ).status,
    ).toBe(200);
  });
});

describe('US-06: GET /api/auth/me', () => {
  it('1: возвращает публичного пользователя без секретов', async () => {
    const { accessToken, user } = await registerAndGetSession(app);

    const res = await request(app)
      .get('/api/auth/me')
      .set(...bearer(accessToken));

    expect(res.status).toBe(200);
    expect(res.body.data.user).toEqual({
      id: user.id,
      email: 'anna@example.com',
      username: 'anna',
      displayName: 'Аня',
      avatarUrl: null,
      role: 'listener',
      hasPassword: true,
      yandexLinked: false,
      createdAt: expect.any(String),
    });
    expect(res.text).not.toMatch(/password_?hash|yandex_?id/i);
  });

  describe('2: невалидный токен -> 401 UNAUTHORIZED', () => {
    const expectUnauthorized = (res: request.Response) => {
      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe('UNAUTHORIZED');
    };

    it('нет заголовка', async () => {
      expectUnauthorized(await request(app).get('/api/auth/me'));
    });

    it('схема не Bearer', async () => {
      const { accessToken } = await registerAndGetSession(app);
      expectUnauthorized(
        await request(app).get('/api/auth/me').set('Authorization', `Basic ${accessToken}`),
      );
    });

    it('мусор вместо токена', async () => {
      expectUnauthorized(
        await request(app)
          .get('/api/auth/me')
          .set(...bearer('abc.def.ghi')),
      );
    });

    it('неверная подпись', async () => {
      const { accessToken } = await registerAndGetSession(app);
      const [h, p] = accessToken.split('.');
      expectUnauthorized(
        await request(app)
          .get('/api/auth/me')
          .set(...bearer(`${h}.${p}.AAAA`)),
      );
      const forged = await new SignJWT({ role: 'admin' })
        .setProtectedHeader({ alg: 'HS256' })
        .setSubject('1')
        .setExpirationTime('15m')
        .sign(new TextEncoder().encode('another-secret'));
      expectUnauthorized(
        await request(app)
          .get('/api/auth/me')
          .set(...bearer(forged)),
      );
    });

    it('alg=none', async () => {
      const header = Buffer.from('{"alg":"none","typ":"JWT"}').toString('base64url');
      const payload = Buffer.from(
        `{"sub":"1","role":"admin","exp":${Math.floor(Date.now() / 1000) + 600}}`,
      ).toString('base64url');
      expectUnauthorized(
        await request(app)
          .get('/api/auth/me')
          .set(...bearer(`${header}.${payload}.`)),
      );
    });

    it('срок действия истёк', async () => {
      const { accessToken } = await registerAndGetSession(app);
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(Date.now() + 16 * 60 * 1000);
      expectUnauthorized(
        await request(app)
          .get('/api/auth/me')
          .set(...bearer(accessToken)),
      );
    });

    it('refresh-токен не принимается как access', async () => {
      const { refreshToken } = await registerAndGetSession(app);
      expectUnauthorized(
        await request(app)
          .get('/api/auth/me')
          .set(...bearer(refreshToken)),
      );
    });
  });

  it('3: пользователь удалён -> 401, заблокирован -> 403, роль читается из БД', async () => {
    const a = await registerAndGetSession(app, { email: 'a@example.com' });
    const b = await registerAndGetSession(app, { email: 'b@example.com' });
    const c = await registerAndGetSession(app, { email: 'c@example.com' });

    await User.destroy({ where: { id: a.user.id } });
    const deleted = await request(app)
      .get('/api/auth/me')
      .set(...bearer(a.accessToken));
    expect(deleted.status).toBe(401);

    await User.update({ blockedAt: new Date() }, { where: { id: b.user.id } });
    const blocked = await request(app)
      .get('/api/auth/me')
      .set(...bearer(b.accessToken));
    expect(blocked.status).toBe(403);
    expect(blocked.body.error.code).toBe('ACCOUNT_BLOCKED');

    // смена роли видна сразу, не дожидаясь нового access
    await User.update({ role: 'artist' }, { where: { id: c.user.id } });
    const role = await request(app)
      .get('/api/auth/me')
      .set(...bearer(c.accessToken));
    expect(role.body.data.user.role).toBe('artist');
  });
});

describe('US-08: requireAuth / requireRole', () => {
  function roleApp() {
    const a = express();
    a.get('/artist-only', ...requireRole('artist', 'admin'), (_req, res) => {
      res.json({ data: 'ok' });
    });
    a.get('/admin-only', ...requireRole('admin'), (_req, res) => {
      res.json({ data: 'ok' });
    });
    a.use(errorHandler);
    return a;
  }

  it('без токена -> 401, чужая роль -> 403 FORBIDDEN, подходящая -> 200', async () => {
    const listener = await createDbUser({ email: 'l@example.com', username: 'l' });
    const artist = await createDbUser({ email: 'ar@example.com', username: 'ar', role: 'artist' });
    const admin = await createDbUser({ email: 'ad@example.com', username: 'ad', role: 'admin' });
    const tokenOf = (u: User) => signAccessToken(u.id, u.role);
    const a = roleApp();

    expect((await request(a).get('/admin-only')).body.error.code).toBe('UNAUTHORIZED');

    const forbidden = await request(a)
      .get('/admin-only')
      .set(...bearer(await tokenOf(listener)));
    expect(forbidden.status).toBe(403);
    expect(forbidden.body.error.code).toBe('FORBIDDEN');

    expect(
      (
        await request(a)
          .get('/admin-only')
          .set(...bearer(await tokenOf(artist)))
      ).status,
    ).toBe(403);
    expect(
      (
        await request(a)
          .get('/artist-only')
          .set(...bearer(await tokenOf(artist)))
      ).status,
    ).toBe(200);
    expect(
      (
        await request(a)
          .get('/admin-only')
          .set(...bearer(await tokenOf(admin)))
      ).status,
    ).toBe(200);
  });

  it('роль берётся из БД, а не из claims токена', async () => {
    const user = await createDbUser({ role: 'listener' });
    // токен утверждает admin, в БД - listener
    const token = await signAccessToken(user.id, 'admin');
    const res = await request(roleApp())
      .get('/admin-only')
      .set(...bearer(token));
    expect(res.status).toBe(403);
  });

  it('заблокированный получает 403 ACCOUNT_BLOCKED на защищённом эндпоинте', async () => {
    const user = await createDbUser({ role: 'admin', blocked: true });
    const token = await signAccessToken(user.id, 'admin');
    const res = await request(roleApp())
      .get('/admin-only')
      .set(...bearer(token));
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('ACCOUNT_BLOCKED');
  });
});
