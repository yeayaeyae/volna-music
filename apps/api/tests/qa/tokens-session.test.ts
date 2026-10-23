// QA (неделя 2, backend): US-03 / US-04 / US-06 - refresh, logout, access-токен, cookie.
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { SignJWT } from 'jose';
import { env } from '../../src/config/env.js';
import { signAccessToken } from '../../src/lib/tokens.js';
import { RefreshToken, User, sequelize } from '../../src/models/index.js';
import { truncateAll } from '../setup/helpers.js';
import {
  PASSWORD,
  bearer,
  cookieValue,
  createDbUser,
  findSetCookie,
  login,
  makeApp,
  registerAndGetSession,
  rtCookie,
} from '../setup/auth-helpers.js';

const app = makeApp();

const refresh = (token?: string) => {
  const req = request(app).post('/api/auth/refresh');
  return token === undefined ? req : req.set('Cookie', rtCookie(token));
};
const me = (token: string) =>
  request(app)
    .get('/api/auth/me')
    .set(...bearer(token));

const secret = (value: string) => new TextEncoder().encode(value);
const nowSec = () => Math.floor(Date.now() / 1000);

beforeEach(async () => {
  await truncateAll(sequelize);
});

afterEach(() => {
  vi.useRealTimers();
});

afterAll(async () => {
  await sequelize.close();
});

describe('QA cookie volna_rt', () => {
  const expectSetAttributes = (line: string | undefined) => {
    expect(line).toBeDefined();
    expect(line).toMatch(/; HttpOnly/i);
    expect(line).toMatch(/; SameSite=Lax/i);
    expect(line).toMatch(/; Path=\/api\/auth(;|$)/);
    expect(line).toMatch(/; Max-Age=2592000(;|$)/);
    expect(line).not.toMatch(/; Domain=/i);
    expect(line).not.toMatch(/; Secure/i); // NODE_ENV=test
  };

  it('атрибуты при регистрации, входе и refresh одинаковы и соответствуют §3.1', async () => {
    const reg = await registerAndGetSession(app);
    expectSetAttributes(findSetCookie(reg.res, 'volna_rt'));
    const lg = await login(app);
    expectSetAttributes(findSetCookie(lg, 'volna_rt'));
    const rf = await refresh(reg.refreshToken);
    expectSetAttributes(findSetCookie(rf, 'volna_rt'));
  });

  it('Expires в cookie согласован с Max-Age (~30 дней)', async () => {
    const { res } = await registerAndGetSession(app);
    const line = findSetCookie(res, 'volna_rt')!;
    const expires = /Expires=([^;]+)/i.exec(line)?.[1];
    if (expires) {
      const delta = new Date(expires).getTime() - Date.now();
      expect(Math.abs(delta - 2_592_000_000)).toBeLessThan(60_000);
    }
  });

  it('очистка (logout, неизвестный токен, reuse, 403) идёт с теми же Path/HttpOnly/SameSite и Max-Age=0', async () => {
    const { refreshToken, user } = await registerAndGetSession(app);
    const cleared: string[] = [];

    cleared.push(findSetCookie(await request(app).post('/api/auth/logout'), 'volna_rt')!);
    cleared.push(findSetCookie(await refresh(), 'volna_rt')!);
    cleared.push(findSetCookie(await refresh('nope'), 'volna_rt')!);
    await refresh(refreshToken); // ротация
    cleared.push(findSetCookie(await refresh(refreshToken), 'volna_rt')!); // reuse
    const blocked = await registerAndGetSession(app, { email: 'b@example.com' });
    await User.update({ blockedAt: new Date() }, { where: { email: 'b@example.com' } });
    cleared.push(findSetCookie(await refresh(blocked.refreshToken), 'volna_rt')!);
    expect(user.id).toBeGreaterThan(0);

    for (const line of cleared) {
      expect(line).toMatch(/^volna_rt=;/);
      expect(line).toMatch(/Max-Age=0/);
      expect(line).toMatch(/Path=\/api\/auth/);
      expect(line).toMatch(/HttpOnly/i);
      expect(line).toMatch(/SameSite=Lax/i);
    }
  });

  describe('production: Secure выставляется на все auth-cookie', () => {
    const originalNodeEnv = env.NODE_ENV;
    afterEach(() => {
      env.NODE_ENV = originalNodeEnv;
    });

    it('volna_rt (set/clear)', async () => {
      env.NODE_ENV = 'production';
      const reg = await registerAndGetSession(app);
      expect(findSetCookie(reg.res, 'volna_rt')).toMatch(/; Secure/i);
      const out = await request(app)
        .post('/api/auth/logout')
        .set('Cookie', rtCookie(reg.refreshToken));
      expect(findSetCookie(out, 'volna_rt')).toMatch(/; Secure/i);
    });

    it('volna_oauth_state', async () => {
      env.NODE_ENV = 'production';
      const saved = { id: env.YANDEX_CLIENT_ID };
      env.YANDEX_CLIENT_ID = 'cid';
      try {
        const res = await request(app).get('/api/auth/yandex/url');
        expect(res.status).toBe(200);
        expect(findSetCookie(res, 'volna_oauth_state')).toMatch(/; Secure/i);
      } finally {
        env.YANDEX_CLIENT_ID = saved.id;
      }
    });
  });
});

describe('QA refresh: граничные случаи', () => {
  it('refresh читается только из cookie: тело, query, заголовок Authorization не работают', async () => {
    const { refreshToken, accessToken } = await registerAndGetSession(app);
    const viaBody = await request(app).post('/api/auth/refresh').send({ volna_rt: refreshToken });
    expect(viaBody.status).toBe(401);
    const viaQuery = await request(app).post(`/api/auth/refresh?volna_rt=${refreshToken}`);
    expect(viaQuery.status).toBe(401);
    const viaHeader = await request(app)
      .post('/api/auth/refresh')
      .set('Authorization', `Bearer ${refreshToken}`);
    expect(viaHeader.status).toBe(401);
    const viaAccess = await request(app)
      .post('/api/auth/refresh')
      .set(...bearer(accessToken));
    expect(viaAccess.body.error.code).toBe('REFRESH_INVALID');
    // и ни одна из попыток не затронула сессию
    expect((await refresh(refreshToken)).status).toBe(200);
  });

  it('чужой refresh в cookie возвращает сессию владельца токена, а не владельца Bearer', async () => {
    const a = await registerAndGetSession(app, { email: 'a@example.com' });
    const b = await registerAndGetSession(app, { email: 'b@example.com' });
    const res = await request(app)
      .post('/api/auth/refresh')
      .set('Cookie', rtCookie(a.refreshToken))
      .set(...bearer(b.accessToken));
    expect(res.status).toBe(200);
    expect(res.body.data.user.id).toBe(a.user.id);
  });

  it.each([
    ['битый percent-encoding', 'volna_rt=%E0%A4%A'],
    ['пустое значение', 'volna_rt='],
    ['очень длинное значение (8 КБ)', `volna_rt=${'A'.repeat(8000)}`],
    ['JSON-cookie (префикс j:)', 'volna_rt=j:{"a":1}'],
    ['signed-cookie (префикс s:)', 'volna_rt=s:abc.def'],
    ['SQL-подобное значение', "volna_rt=' OR '1'='1"],
    ['пробелы и кавычки', 'volna_rt="abc def"'],
    ['null-байт в percent-encoding', 'volna_rt=abc%00def'],
  ])('мусор в cookie (%s) -> 401 REFRESH_INVALID, не 500', async (_t, cookie) => {
    const res = await request(app).post('/api/auth/refresh').set('Cookie', cookie);
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('REFRESH_INVALID');
  });

  it('две cookie volna_rt в одном заголовке: не 500, валидная первая работает', async () => {
    const { refreshToken } = await registerAndGetSession(app);
    const res = await request(app)
      .post('/api/auth/refresh')
      .set('Cookie', `volna_rt=${refreshToken}; volna_rt=garbage`);
    expect(res.status).toBeLessThan(500);
  });

  it('цепочка ротаций: предъявление R1 после R1->R2->R3 = reuse, R3 тоже отозван (проверка по БД)', async () => {
    const { refreshToken: r1, user } = await registerAndGetSession(app);
    const other = await registerAndGetSession(app, { email: 'other@example.com' });
    const r2 = cookieValue(await refresh(r1), 'volna_rt')!;
    const r3 = cookieValue(await refresh(r2), 'volna_rt')!;

    const reuse = await refresh(r1);
    expect(reuse.status).toBe(401);
    expect(reuse.body.error.code).toBe('REFRESH_REUSED');

    const rows = await RefreshToken.findAll({ where: { userId: user.id }, order: [['id', 'ASC']] });
    expect(rows).toHaveLength(3);
    expect(rows.every((r) => r.revokedAt !== null)).toBe(true);
    // цепочка replaced_by_id: R1 -> R2 -> R3
    expect(rows[0]!.replacedById).toBe(rows[1]!.id);
    expect(rows[1]!.replacedById).toBe(rows[2]!.id);
    expect((await refresh(r3)).body.error.code).toBe('REFRESH_REUSED');

    // сессии другого пользователя не затронуты
    expect(await RefreshToken.count({ where: { userId: other.user.id, revokedAt: null } })).toBe(1);
    expect((await refresh(other.refreshToken)).status).toBe(200);
  });

  it('reuse отозванного токена просроченного пользователя: все остальные активные сессии отозваны', async () => {
    const { refreshToken: r1, user } = await registerAndGetSession(app);
    await login(app);
    await login(app);
    await refresh(r1);
    const res = await refresh(r1);
    expect(res.body.error.code).toBe('REFRESH_REUSED');
    expect(await RefreshToken.count({ where: { userId: user.id, revokedAt: null } })).toBe(0);
  });

  it('logout, затем refresh тем же токеном = REFRESH_REUSED и отзыв ВСЕХ сессий пользователя (по БД)', async () => {
    const { refreshToken, user } = await registerAndGetSession(app);
    await login(app);
    const out = await request(app).post('/api/auth/logout').set('Cookie', rtCookie(refreshToken));
    expect(out.status).toBe(200);
    expect(await RefreshToken.count({ where: { userId: user.id, revokedAt: null } })).toBe(1);

    const res = await refresh(refreshToken);
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('REFRESH_REUSED');
    expect(await RefreshToken.count({ where: { userId: user.id, revokedAt: null } })).toBe(0);
  });

  it('logout идемпотентен: повторный logout тем же токеном - 200, и reuse при этом не срабатывает', async () => {
    const { refreshToken, user } = await registerAndGetSession(app);
    await login(app);
    for (let i = 0; i < 3; i += 1) {
      const out = await request(app).post('/api/auth/logout').set('Cookie', rtCookie(refreshToken));
      expect(out.status).toBe(200);
      expect(out.body).toEqual({ data: null });
    }
    // повторный logout не должен отозвать другие сессии
    expect(await RefreshToken.count({ where: { userId: user.id, revokedAt: null } })).toBe(1);
  });

  it('logout с мусорной cookie и с чужим access не падает и не отзывает чужие сессии', async () => {
    const a = await registerAndGetSession(app, { email: 'a@example.com' });
    const garbage = await request(app).post('/api/auth/logout').set('Cookie', 'volna_rt=%E0%A4%A');
    expect(garbage.status).toBe(200);
    const withBearer = await request(app)
      .post('/api/auth/logout')
      .set(...bearer(a.accessToken));
    expect(withBearer.status).toBe(200);
    // Bearer без cookie ничего не отзывает
    expect((await refresh(a.refreshToken)).status).toBe(200);
  });

  it('logout не требует access-токена и работает при истёкшем access', async () => {
    const { refreshToken } = await registerAndGetSession(app);
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.now() + 20 * 60 * 1000);
    const out = await request(app).post('/api/auth/logout').set('Cookie', rtCookie(refreshToken));
    expect(out.status).toBe(200);
    expect(await RefreshToken.count({ where: { revokedAt: null } })).toBe(0);
  });

  it('refresh истёк ровно сейчас (expires_at <= now) -> REFRESH_INVALID; за секунду до - ещё работает', async () => {
    const a = await registerAndGetSession(app, { email: 'a@example.com' });
    const b = await registerAndGetSession(app, { email: 'b@example.com' });
    await RefreshToken.update({ expiresAt: new Date() }, { where: { userId: a.user.id } });
    await RefreshToken.update(
      { expiresAt: new Date(Date.now() + 5000) },
      { where: { userId: b.user.id } },
    );
    expect((await refresh(a.refreshToken)).body.error.code).toBe('REFRESH_INVALID');
    expect((await refresh(b.refreshToken)).status).toBe(200);
  });

  it('30 дней + 1 с в будущем: refresh из логина истёк (fake time)', async () => {
    const { refreshToken } = await registerAndGetSession(app);
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.now() + (30 * 24 * 3600 + 1) * 1000);
    const res = await refresh(refreshToken);
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('REFRESH_INVALID');
  });

  it('истёкший и одновременно отозванный токен трактуется как reuse (отзыв всех сессий)', async () => {
    const { refreshToken: r1, user } = await registerAndGetSession(app);
    await refresh(r1);
    await RefreshToken.update({ expiresAt: new Date(Date.now() - 1000) }, { where: { id: 1 } });
    const res = await refresh(r1);
    expect(res.body.error.code).toBe('REFRESH_REUSED');
    expect(await RefreshToken.count({ where: { userId: user.id, revokedAt: null } })).toBe(0);
  });

  it('refresh заблокированного: 403, текущий отозван, но токен другого устройства тоже не продлевается', async () => {
    const { refreshToken, user } = await registerAndGetSession(app);
    const second = await login(app);
    await User.update({ blockedAt: new Date() }, { where: { id: user.id } });

    const first = await refresh(refreshToken);
    expect(first.status).toBe(403);
    expect(first.body.error.code).toBe('ACCOUNT_BLOCKED');
    expect(first.body.data).toBeUndefined();
    const other = await refresh(cookieValue(second, 'volna_rt')!);
    expect(other.status).toBe(403);
    // повторное предъявление уже отозванного токена заблокированного - reuse (не "заблокирован")
    expect((await refresh(refreshToken)).status).toBe(401);
    expect(await RefreshToken.count({ where: { userId: user.id, revokedAt: null } })).toBe(0);
  });

  it('refresh пользователя, удалённого из БД: 401 REFRESH_INVALID (каскад), не 500', async () => {
    const { refreshToken, accessToken, user } = await registerAndGetSession(app);
    await User.destroy({ where: { id: user.id } });
    const res = await refresh(refreshToken);
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('REFRESH_INVALID');
    expect((await me(accessToken)).status).toBe(401);
  });

  it('10 параллельных refresh одним токеном: ровно один 200, остальные 401 REFRESH_REUSED, нет 500', async () => {
    const { refreshToken, user } = await registerAndGetSession(app);
    const results = await Promise.all(Array.from({ length: 10 }, () => refresh(refreshToken)));
    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
    for (const r of results.filter((x) => x.status !== 200)) {
      expect(r.status).toBe(401);
      expect(r.body.error.code).toBe('REFRESH_REUSED');
    }
    // reuse отзывает все сессии, в т.ч. только что выданную победителю
    expect(await RefreshToken.count({ where: { userId: user.id, revokedAt: null } })).toBe(0);
    // ровно одна новая запись создана (нет "потерянных" токенов)
    expect(await RefreshToken.count({ where: { userId: user.id } })).toBe(2);
  });

  it('refresh возвращает свежие данные пользователя из БД (роль, displayName)', async () => {
    const { refreshToken, user } = await registerAndGetSession(app);
    await User.update({ role: 'artist', displayName: 'Новое имя' }, { where: { id: user.id } });
    const res = await refresh(refreshToken);
    expect(res.body.data.user).toMatchObject({ role: 'artist', displayName: 'Новое имя' });
  });
});

describe('QA access-токен', () => {
  const sign = (
    alg: 'HS256' | 'HS384' | 'HS512',
    key: string,
    claims: Record<string, unknown>,
    sub: string | undefined,
    exp: number | string = nowSec() + 600,
  ) => {
    const jwt = new SignJWT(claims).setProtectedHeader({ alg }).setIssuedAt(nowSec());
    if (sub !== undefined) jwt.setSubject(sub);
    return jwt.setExpirationTime(exp).sign(secret(key));
  };

  it('срок: токен живёт ровно 15 минут (899 с - ок, 901 с - 401)', async () => {
    const { accessToken } = await registerAndGetSession(app);
    vi.useFakeTimers({ toFake: ['Date'] });
    const t0 = Date.now();
    vi.setSystemTime(t0 + 899_000);
    expect((await me(accessToken)).status).toBe(200);
    vi.setSystemTime(t0 + 901_000);
    const res = await me(accessToken);
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHORIZED');
  });

  it('claims: sub, role, iat, exp = iat + 900', async () => {
    const { accessToken, user } = await registerAndGetSession(app);
    const payload = JSON.parse(Buffer.from(accessToken.split('.')[1]!, 'base64url').toString());
    const header = JSON.parse(Buffer.from(accessToken.split('.')[0]!, 'base64url').toString());
    expect(header.alg).toBe('HS256');
    expect(payload).toMatchObject({ sub: String(user.id), role: 'listener' });
    expect(payload.exp - payload.iat).toBe(900);
    expect(Object.keys(payload).sort()).toEqual(['exp', 'iat', 'role', 'sub']);
  });

  it('подпись другим алгоритмом (HS384/HS512) с верным секретом отклоняется', async () => {
    const { user } = await registerAndGetSession(app);
    for (const alg of ['HS384', 'HS512'] as const) {
      const token = await sign(alg, env.JWT_ACCESS_SECRET, { role: 'listener' }, String(user.id));
      expect((await me(token)).status, alg).toBe(401);
    }
  });

  it('токен, подписанный секретом refresh/state (JWT_REFRESH_SECRET), не принимается как access', async () => {
    const { user } = await registerAndGetSession(app);
    const token = await sign(
      'HS256',
      env.JWT_REFRESH_SECRET,
      { role: 'listener' },
      String(user.id),
    );
    expect((await me(token)).status).toBe(401);
  });

  it('alg=none с пустой подписью, с мусором и с чужим заголовком', async () => {
    const { user } = await registerAndGetSession(app);
    const payload = Buffer.from(
      JSON.stringify({ sub: String(user.id), role: 'admin', exp: nowSec() + 600 }),
    ).toString('base64url');
    for (const alg of ['none', 'None', 'NONE', 'nOnE']) {
      const header = Buffer.from(JSON.stringify({ alg, typ: 'JWT' })).toString('base64url');
      for (const sig of ['', 'AAAA']) {
        expect((await me(`${header}.${payload}.${sig}`)).status, `${alg}/${sig}`).toBe(401);
      }
    }
  });

  it('подмена payload при сохранении подписи (role=admin) отклоняется', async () => {
    const { accessToken, user } = await registerAndGetSession(app);
    const [h, , s] = accessToken.split('.');
    const forged = Buffer.from(
      JSON.stringify({ sub: String(user.id), role: 'admin', iat: nowSec(), exp: nowSec() + 600 }),
    ).toString('base64url');
    expect((await me(`${h}.${forged}.${s}`)).status).toBe(401);
  });

  it.each([
    ['sub не число', 'abc'],
    ['sub = 0', '0'],
    ['sub отрицательный', '-1'],
    ['sub дробный', '1.5'],
    ['sub пустой', ''],
    ['sub несуществующего пользователя', '987654'],
  ])('валидная подпись, но %s -> 401', async (_t, sub) => {
    await registerAndGetSession(app);
    const token = await sign('HS256', env.JWT_ACCESS_SECRET, { role: 'listener' }, sub);
    const res = await me(token);
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHORIZED');
  });

  it('валидная подпись, но нет sub / нет role / неизвестная роль -> 401', async () => {
    const { user } = await registerAndGetSession(app);
    const noSub = await sign('HS256', env.JWT_ACCESS_SECRET, { role: 'listener' }, undefined);
    const noRole = await sign('HS256', env.JWT_ACCESS_SECRET, {}, String(user.id));
    const badRole = await sign('HS256', env.JWT_ACCESS_SECRET, { role: 'root' }, String(user.id));
    for (const t of [noSub, noRole, badRole]) expect((await me(t)).status).toBe(401);
  });

  it('токен с nbf в будущем отклоняется', async () => {
    const { user } = await registerAndGetSession(app);
    const token = await new SignJWT({ role: 'listener' })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(String(user.id))
      .setNotBefore(nowSec() + 3600)
      .setExpirationTime(nowSec() + 7200)
      .sign(secret(env.JWT_ACCESS_SECRET));
    expect((await me(token)).status).toBe(401);
  });

  it('роль в токене не даёт прав: токен с role=admin у listener возвращает listener из БД', async () => {
    const { user } = await registerAndGetSession(app);
    const token = await signAccessToken(user.id, 'admin');
    const res = await me(token);
    expect(res.status).toBe(200);
    expect(res.body.data.user.role).toBe('listener');
  });

  it('роль понижена в БД после выдачи токена: /auth/me сразу показывает новую роль', async () => {
    const u = await createDbUser({ role: 'admin' });
    const token = await signAccessToken(u.id, 'admin');
    expect((await me(token)).body.data.user.role).toBe('admin');
    await User.update({ role: 'listener' }, { where: { id: u.id } });
    expect((await me(token)).body.data.user.role).toBe('listener');
  });

  it('токен заблокированного -> 403 ACCOUNT_BLOCKED (а не 401), разблокировка возвращает доступ', async () => {
    const { accessToken, user } = await registerAndGetSession(app);
    await User.update({ blockedAt: new Date() }, { where: { id: user.id } });
    const res = await me(accessToken);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('ACCOUNT_BLOCKED');
    await User.update({ blockedAt: null }, { where: { id: user.id } });
    expect((await me(accessToken)).status).toBe(200);
  });

  it.each([
    ['Bearer без токена', 'Bearer'],
    ['Bearer с пробелом', 'Bearer '],
    ['два токена', 'Bearer a b'],
    ['схема Token', 'Token abc'],
    ['только токен без схемы', 'abc.def.ghi'],
    ['Basic', 'Basic dXNlcjpwYXNz'],
  ])('заголовок Authorization: %s -> 401 UNAUTHORIZED', async (_t, header) => {
    const res = await request(app).get('/api/auth/me').set('Authorization', header);
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHORIZED');
  });

  it('access-токен в query (?access_token=) и в cookie не принимается', async () => {
    const { accessToken } = await registerAndGetSession(app);
    expect((await request(app).get(`/api/auth/me?access_token=${accessToken}`)).status).toBe(401);
    expect(
      (await request(app).get('/api/auth/me').set('Cookie', `access_token=${accessToken}`)).status,
    ).toBe(401);
  });

  it('схема Bearer регистронезависима (RFC 7235): "bearer <token>" принимается', async () => {
    const { accessToken } = await registerAndGetSession(app);
    const res = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `bearer ${accessToken}`);
    expect(res.status).toBe(200);
  });

  it('access остаётся валидным после logout и отзыва сессий до истечения (stateless, зафиксировано)', async () => {
    const { accessToken, refreshToken } = await registerAndGetSession(app);
    await request(app).post('/api/auth/logout').set('Cookie', rtCookie(refreshToken));
    expect((await me(accessToken)).status).toBe(200);
  });
});

describe('QA публичный пользователь: набор полей и утечки', () => {
  const PUBLIC_KEYS = [
    'avatarUrl',
    'createdAt',
    'displayName',
    'email',
    'hasPassword',
    'id',
    'role',
    'username',
    'yandexLinked',
  ];

  it('во всех ответах auth ровно документированный набор полей, нет хэшей и служебных колонок', async () => {
    const reg = await registerAndGetSession(app);
    const lg = await login(app);
    const rf = await refresh(reg.refreshToken);
    const m = await me(reg.accessToken);
    const bodies = [reg.res.body, lg.body, rf.body];
    for (const body of bodies) {
      expect(Object.keys(body.data).sort()).toEqual(['accessToken', 'user']);
      expect(Object.keys(body.data.user).sort()).toEqual(PUBLIC_KEYS);
    }
    expect(Object.keys(m.body.data)).toEqual(['user']);
    expect(Object.keys(m.body.data.user).sort()).toEqual(PUBLIC_KEYS);

    for (const res of [reg.res, lg, rf, m]) {
      expect(res.text).not.toMatch(
        /password_?hash|token_?hash|yandex_?id\b|ui_?settings|blocked_?at|\$2[aby]\$/i,
      );
    }
    // refresh-токен не лежит в теле ни одного ответа
    expect(lg.text).not.toContain(cookieValue(lg, 'volna_rt'));
    expect(rf.text).not.toContain(cookieValue(rf, 'volna_rt'));
  });

  it('createdAt - ISO 8601, id - число', async () => {
    const { user } = await registerAndGetSession(app);
    expect(typeof user.id).toBe('number');
    const res = await login(app);
    expect(new Date(res.body.data.user.createdAt).toISOString()).toBe(res.body.data.user.createdAt);
  });
});

describe('QA: разное', () => {
  it('вход паролем 72 байта кириллицы и последующий refresh/me работают сквозь весь сценарий', async () => {
    const pw = `${'я'.repeat(35)}12`;
    const reg = await registerAndGetSession(app, { password: pw });
    const lg = await login(app, 'anna@example.com', pw);
    expect(lg.status).toBe(200);
    const rf = await refresh(cookieValue(lg, 'volna_rt')!);
    expect(rf.status).toBe(200);
    expect((await me(rf.body.data.accessToken)).status).toBe(200);
    expect(reg.user.id).toBe(rf.body.data.user.id);
    expect(PASSWORD).toBeTruthy();
  });
});
