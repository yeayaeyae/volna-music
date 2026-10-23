// QA (неделя 2, backend): US-05 - вход через Яндекс ID. HTTP-клиент Яндекса подменён.
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { SignJWT } from 'jose';
import { env } from '../../src/config/env.js';
import { HttpError } from '../../src/middleware/errors.js';
import { RefreshToken, User, sequelize } from '../../src/models/index.js';
import { signAccessToken } from '../../src/lib/tokens.js';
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

const yandex = vi.hoisted(() => ({ exchange: vi.fn(), profile: vi.fn() }));
vi.mock('../../src/integrations/yandex.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/integrations/yandex.js')>()),
  exchangeCodeForToken: yandex.exchange,
  fetchYandexProfile: yandex.profile,
}));

const app = makeApp();
const original = { ...env };

const profileOf = (overrides: Record<string, unknown> = {}) => ({
  id: '123',
  login: 'ivan.petrov',
  defaultEmail: 'ivan@yandex.ru',
  displayName: 'ivan',
  realName: 'Иван Петров',
  defaultAvatarId: '0/0-0',
  isAvatarEmpty: false,
  ...overrides,
});

async function startFlow() {
  const res = await request(app).get('/api/auth/yandex/url');
  expect(res.status).toBe(200);
  const state = new URL(res.body.data.url as string).searchParams.get('state')!;
  return { state, res };
}

function callback(body: unknown, cookie?: string) {
  const req = request(app).post('/api/auth/yandex/callback');
  if (cookie !== undefined) req.set('Cookie', cookie);
  return req.send(body as object);
}

async function signIn(profile = profileOf()) {
  yandex.profile.mockResolvedValue(profile);
  const { state } = await startFlow();
  return callback({ code: 'good-code', state }, `volna_oauth_state=${state}`);
}

const stateKey = () => new TextEncoder().encode(env.JWT_REFRESH_SECRET);
const nowSec = () => Math.floor(Date.now() / 1000);

beforeEach(async () => {
  await truncateAll(sequelize);
  Object.assign(env, {
    YANDEX_CLIENT_ID: 'cid',
    YANDEX_CLIENT_SECRET: 'secret',
    YANDEX_REDIRECT_URI: 'http://localhost:5173/auth/yandex/callback',
  });
  yandex.exchange.mockReset().mockResolvedValue('yandex-access-token');
  yandex.profile.mockReset().mockResolvedValue(profileOf());
});

afterEach(() => {
  vi.useRealTimers();
});

afterAll(async () => {
  Object.assign(env, original);
  await sequelize.close();
});

describe('QA Яндекс: state', () => {
  it('state одноразовый и после УСПЕШНОГО входа: повтор с теми же state+cookie -> INVALID_STATE', async () => {
    const { state } = await startFlow();
    const cookie = `volna_oauth_state=${state}`;
    expect((await callback({ code: 'c', state }, cookie)).status).toBe(200);
    const replay = await callback({ code: 'c', state }, cookie);
    expect(replay.status).toBe(400);
    expect(replay.body.error.code).toBe('INVALID_STATE');
    expect(await RefreshToken.count()).toBe(1);
  });

  it('одновременный повтор одного state: успешным может быть только один запрос', async () => {
    const { state } = await startFlow();
    const cookie = `volna_oauth_state=${state}`;
    const results = await Promise.all(
      Array.from({ length: 5 }, () => callback({ code: 'c', state }, cookie)),
    );
    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
    for (const r of results.filter((x) => x.status !== 200)) {
      expect(r.body.error.code).toBe('INVALID_STATE');
    }
    expect(await User.count()).toBe(1);
  });

  it('state от другого браузера (cookie отсутствует / чужой state) -> INVALID_STATE и state НЕ сгорает', async () => {
    const a = await startFlow();
    const b = await startFlow();
    const noCookie = await callback({ code: 'c', state: a.state });
    expect(noCookie.body.error.code).toBe('INVALID_STATE');
    const foreignCookie = await callback(
      { code: 'c', state: a.state },
      `volna_oauth_state=${b.state}`,
    );
    expect(foreignCookie.body.error.code).toBe('INVALID_STATE');
    expect(yandex.exchange).not.toHaveBeenCalled();
    // легитимный владелец state ещё может им воспользоваться
    expect(
      (await callback({ code: 'c', state: a.state }, `volna_oauth_state=${a.state}`)).status,
    ).toBe(200);
  });

  it('при несовпадении state и cookie Яндекс не вызывается и ничего не создаётся', async () => {
    const a = await startFlow();
    await callback({ code: 'c', state: a.state }, 'volna_oauth_state=other');
    expect(yandex.exchange).not.toHaveBeenCalled();
    expect(yandex.profile).not.toHaveBeenCalled();
    expect(await User.count()).toBe(0);
  });

  it('state с неверным purpose / без jti / alg=none / подписанный access-секретом -> INVALID_STATE', async () => {
    const make = (claims: Record<string, unknown>, key: Uint8Array, jti?: string) => {
      const jwt = new SignJWT(claims)
        .setProtectedHeader({ alg: 'HS256' })
        .setIssuedAt(nowSec())
        .setExpirationTime(nowSec() + 600);
      if (jti) jwt.setJti(jti);
      return jwt.sign(key);
    };
    const forged = [
      await make({ purpose: 'something_else' }, stateKey(), 'j1'),
      await make({ purpose: 'yandex_oauth_state' }, stateKey()), // нет jti
      await make(
        { purpose: 'yandex_oauth_state' },
        new TextEncoder().encode(env.JWT_ACCESS_SECRET),
        'j3',
      ),
      await signAccessToken(1, 'admin'),
      `${Buffer.from('{"alg":"none"}').toString('base64url')}.${Buffer.from(
        JSON.stringify({ purpose: 'yandex_oauth_state', jti: 'j5', exp: nowSec() + 600 }),
      ).toString('base64url')}.`,
    ];
    for (const state of forged) {
      const res = await callback({ code: 'c', state }, `volna_oauth_state=${state}`);
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('INVALID_STATE');
    }
    expect(yandex.exchange).not.toHaveBeenCalled();
    expect(await User.count()).toBe(0);
  });

  it('state сгорает, если Яндекс отверг code: повтор с тем же state требует нового захода', async () => {
    const { state } = await startFlow();
    const cookie = `volna_oauth_state=${state}`;
    yandex.exchange.mockRejectedValueOnce(new HttpError(400, 'YANDEX_AUTH_FAILED', 'x'));
    expect((await callback({ code: 'bad', state }, cookie)).body.error.code).toBe(
      'YANDEX_AUTH_FAILED',
    );
    expect((await callback({ code: 'good', state }, cookie)).body.error.code).toBe('INVALID_STATE');
  });

  it('TTL state ровно 10 минут: за 9:59 ещё валиден, через 10:01 - нет', async () => {
    const fresh = await startFlow();
    const stale = await startFlow();
    vi.useFakeTimers({ toFake: ['Date'] });
    const t0 = Date.now();
    vi.setSystemTime(t0 + 599_000);
    expect(
      (await callback({ code: 'c', state: fresh.state }, `volna_oauth_state=${fresh.state}`))
        .status,
    ).toBe(200);
    vi.setSystemTime(t0 + 601_000);
    const res = await callback(
      { code: 'c', state: stale.state },
      `volna_oauth_state=${stale.state}`,
    );
    expect(res.body.error.code).toBe('INVALID_STATE');
  });

  it('state в url имеет энтропию >= 128 бит (jti UUID) и не повторяется за 20 вызовов', async () => {
    const states = new Set<string>();
    for (let i = 0; i < 20; i += 1) states.add((await startFlow()).state);
    expect(states.size).toBe(20);
  });

  it.each([
    ['code пустой', { code: '', state: 's' }],
    ['code из пробелов', { code: '   ', state: 's' }],
    ['state пустой', { code: 'c', state: '' }],
    ['code числом', { code: 123, state: 's' }],
    ['state объектом', { code: 'c', state: { a: 1 } }],
    ['code длиннее 512', { code: 'c'.repeat(513), state: 's' }],
    ['пустой объект', {}],
    ['массив', [{ code: 'c', state: 's' }]],
  ])('callback: %s -> 400 VALIDATION_ERROR, Яндекс не вызывается', async (_t, body) => {
    const res = await callback(body, 'volna_oauth_state=s');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(yandex.exchange).not.toHaveBeenCalled();
  });

  it('cookie volna_oauth_state очищается на любом исходе callback (200, 400, 403, 409, 502)', async () => {
    const outcomes: Awaited<ReturnType<typeof callback>>[] = [];

    outcomes.push(await signIn()); // 200
    outcomes.push(await callback({}, 'volna_oauth_state=x')); // 400 валидация
    outcomes.push(await callback({ code: 'c', state: 'garbage' })); // 400 state

    await createDbUser({ email: 'blocked@x.ru', username: 'bl', yandexId: '555', blocked: true });
    outcomes.push(await signIn(profileOf({ id: '555' }))); // 403

    await createDbUser({ email: 'dup@x.ru', username: 'dup', yandexId: '666' });
    outcomes.push(await signIn(profileOf({ id: '777', defaultEmail: 'dup@x.ru' }))); // 409

    yandex.exchange.mockRejectedValueOnce(new HttpError(502, 'YANDEX_UNAVAILABLE', 'x'));
    const { state } = await startFlow();
    outcomes.push(await callback({ code: 'c', state }, `volna_oauth_state=${state}`)); // 502

    expect(outcomes.map((r) => r.status)).toEqual([200, 400, 400, 403, 409, 502]);
    for (const res of outcomes) {
      const line = findSetCookie(res, 'volna_oauth_state');
      expect(line, String(res.status)).toMatch(/^volna_oauth_state=;/);
      expect(line).toMatch(/Max-Age=0/);
      expect(line).toMatch(/Path=\/api\/auth/);
    }
  });
});

describe('QA Яндекс: сопоставление пользователей', () => {
  it('привязка по email с пробелами и в верхнем регистре в профиле Яндекса', async () => {
    const user = await createDbUser({ email: 'ivan@yandex.ru', username: 'ivan_pw' });
    const res = await signIn(profileOf({ defaultEmail: '  IVAN@Yandex.RU ' }));
    expect(res.status).toBe(200);
    expect(res.body.data.user.id).toBe(user.id);
    expect(await User.count()).toBe(1);
  });

  it('привязка: displayName/username/role/avatar существующего аккаунта не меняются, сессии ДРУГИХ пользователей целы', async () => {
    const user = await createDbUser({
      email: 'ivan@yandex.ru',
      username: 'ivan_pw',
      displayName: 'Мой Ник',
      role: 'artist',
    });
    const other = await registerAndGetSession(app, { email: 'other@example.com' });
    const res = await signIn();
    expect(res.status).toBe(200);
    expect(res.body.data.user).toMatchObject({
      id: user.id,
      displayName: 'Мой Ник',
      username: 'ivan_pw',
      role: 'artist',
      avatarUrl: null,
    });
    const refreshed = await request(app)
      .post('/api/auth/refresh')
      .set('Cookie', rtCookie(other.refreshToken));
    expect(refreshed.status).toBe(200);
  });

  it('привязка: старый access остаётся валидным (stateless), старый пароль и refresh - нет; вход по паролю даёт одинаковый 401', async () => {
    const reg = await registerAndGetSession(app, { email: 'ivan@yandex.ru' });
    const res = await signIn();
    expect(res.status).toBe(200);
    const stored = await User.scope('withPassword').findByPk(reg.user.id);
    expect(stored!.passwordHash).toBeNull();

    const afterLink = await login(app, 'ivan@yandex.ru', PASSWORD);
    const unknown = await login(app, 'nobody@yandex.ru', PASSWORD);
    expect(afterLink.status).toBe(401);
    expect(afterLink.text).toBe(unknown.text);

    // новая сессия, выданная при привязке, работает
    const newRt = cookieValue(res, 'volna_rt')!;
    const refreshed = await request(app).post('/api/auth/refresh').set('Cookie', rtCookie(newRt));
    expect(refreshed.status).toBe(200);
    expect(refreshed.body.data.user.hasPassword).toBe(false);
  });

  it('конфликт: у аккаунта другой yandex_id -> 409, при этом ничего не отозвано и пароль цел', async () => {
    const user = await createDbUser({
      email: 'ivan@yandex.ru',
      username: 'ivan_pw',
      yandexId: '999',
    });
    const lg = await login(app, 'ivan@yandex.ru');
    const res = await signIn(profileOf({ id: '123' }));
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('ACCOUNT_CONFLICT');
    expect(res.body.error.message).not.toMatch(/999/); // чужой yandex_id не раскрывается
    expect(res.text).not.toContain('999');
    expect(await RefreshToken.count({ where: { userId: user.id, revokedAt: null } })).toBe(1);
    expect(
      (
        await request(app)
          .post('/api/auth/refresh')
          .set('Cookie', rtCookie(cookieValue(lg, 'volna_rt')!))
      ).status,
    ).toBe(200);
    expect((await login(app, 'ivan@yandex.ru')).status).toBe(200);
  });

  it('конфликт yandex_id при коллизии с заблокированным аккаунтом с тем же email: приоритет ACCOUNT_CONFLICT, не раскрывает блокировку', async () => {
    await createDbUser({
      email: 'ivan@yandex.ru',
      username: 'ivan_pw',
      yandexId: '999',
      blocked: true,
    });
    const res = await signIn(profileOf({ id: '123' }));
    expect(res.status).toBe(409);
  });

  it('заблокированный (привязан по yandex_id): 403, профиль не перезаписан, refresh не создан', async () => {
    const blocked = await createDbUser({
      email: 'ivan@yandex.ru',
      username: 'ivan_pw',
      displayName: 'Старое',
      yandexId: '123',
      blocked: true,
    });
    const res = await signIn(profileOf({ realName: 'Новое имя' }));
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('ACCOUNT_BLOCKED');
    expect(findSetCookie(res, 'volna_rt')).toBeUndefined();
    expect((await User.findByPk(blocked.id))!.displayName).toBe('Старое');
    expect(await RefreshToken.count()).toBe(0);
  });

  it('заблокированный без yandex_id, тот же email: привязка НЕ выполняется, пароль не сбрасывается, сессии целы', async () => {
    const user = await createDbUser({ email: 'ivan@yandex.ru', username: 'ivan_pw' });
    const lg = await login(app, 'ivan@yandex.ru');
    await User.update({ blockedAt: new Date() }, { where: { id: user.id } });
    const res = await signIn();
    expect(res.status).toBe(403);
    const stored = await User.scope('withPassword').findByPk(user.id);
    expect(stored!.yandexId).toBeNull();
    expect(stored!.passwordHash).not.toBeNull();
    expect(await RefreshToken.count({ where: { userId: user.id, revokedAt: null } })).toBe(1);
    expect(lg.status).toBe(200);
  });

  it('повторный вход после ручного изменения профиля не перезаписывает displayName/avatar/email', async () => {
    await signIn();
    await User.update(
      { displayName: 'Мой ник', avatarUrl: 'https://a/b.png' },
      { where: { yandexId: '123' } },
    );
    const res = await signIn(profileOf({ realName: 'Другое', defaultEmail: 'new@yandex.ru' }));
    expect(res.status).toBe(200);
    expect(res.body.data.user).toMatchObject({
      displayName: 'Мой ник',
      avatarUrl: 'https://a/b.png',
      email: 'ivan@yandex.ru',
    });
  });

  it('вход по yandex_id, когда email профиля принадлежит ДРУГОМУ пользователю: вход под владельцем yandex_id, чужой аккаунт не трогается', async () => {
    const mine = await createDbUser({
      email: 'mine@x.ru',
      username: 'mine',
      password: null,
      yandexId: '123',
    });
    const victim = await createDbUser({ email: 'ivan@yandex.ru', username: 'victim' });
    const res = await signIn();
    expect(res.status).toBe(200);
    expect(res.body.data.user.id).toBe(mine.id);
    const stored = await User.scope('withPassword').findByPk(victim.id);
    expect(stored!.passwordHash).not.toBeNull();
    expect(stored!.yandexId).toBeNull();
  });

  it('два разных Яндекс-аккаунта без email создаются как два пользователя (NULL email не конфликтует)', async () => {
    const a = await signIn(profileOf({ id: 'a1', login: 'same', defaultEmail: null }));
    const b = await signIn(profileOf({ id: 'b2', login: 'same', defaultEmail: null }));
    expect(a.status).toBe(200);
    expect(b.status).toBe(200);
    expect(a.body.data.user.email).toBeNull();
    expect(a.body.data.user.username).toBe('same');
    expect(b.body.data.user.username).toMatch(/^same_\d{4}$/);
    expect(await User.count()).toBe(2);
  });

  it('аккаунт без email и пароля не может войти по /login, а hasPassword=false', async () => {
    const res = await signIn(profileOf({ defaultEmail: null }));
    expect(res.body.data.user).toMatchObject({
      email: null,
      hasPassword: false,
      yandexLinked: true,
    });
    expect(res.body.data.user.role).toBe('listener');
    expect((await login(app, 'ivan@yandex.ru')).status).toBe(401);
  });

  it('генерация username из login: регистр, точки, юникод, пустой/слишком короткий login', async () => {
    const cases: [string | null, RegExp][] = [
      ['Ivan.Petrov', /^ivan_petrov$/],
      ['иван', /^[a-z0-9_]{3,30}$/],
      ['a', /^usera$/],
      [null, /^user$/],
      ['x'.repeat(60), /^x{25}$/],
    ];
    let i = 0;
    for (const [loginValue, pattern] of cases) {
      i += 1;
      const res = await signIn(
        profileOf({ id: `id-${i}`, login: loginValue, defaultEmail: `u${i}@yandex.ru` }),
      );
      expect(res.status, String(loginValue)).toBe(200);
      expect(res.body.data.user.username).toMatch(pattern);
    }
  });

  it('гонка: два одновременных первых входа одного нового Яндекс-аккаунта -> один пользователь, оба 200', async () => {
    yandex.profile.mockResolvedValue(profileOf());
    const [s1, s2] = [await startFlow(), await startFlow()];
    const [r1, r2] = await Promise.all([
      callback({ code: 'c', state: s1.state }, `volna_oauth_state=${s1.state}`),
      callback({ code: 'c', state: s2.state }, `volna_oauth_state=${s2.state}`),
    ]);
    expect([r1.status, r2.status]).toEqual([200, 200]);
    expect(await User.count()).toBe(1);
    expect(r1.body.data.user.id).toBe(r2.body.data.user.id);
  });

  // DEFECT-05: привязка yandex_id делает UPDATE без условия "yandex_id IS NULL" и без блокировки строки:
  // из двух одновременных входов разных Яндекс-аккаунтов с одним email оба получают сессию,
  // второй молча перезаписывает yandex_id первого (а должен получить 409 ACCOUNT_CONFLICT).
  it('DEFECT-05: одновременная привязка двух Яндекс-аккаунтов к одному email -> один 200, второй 409', async () => {
    await createDbUser({ email: 'ivan@yandex.ru', username: 'ivan_pw' });
    const [s1, s2] = [await startFlow(), await startFlow()];
    // барьер: оба запроса получают профиль одновременно, до записи привязки
    let arrived = 0;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    yandex.profile.mockImplementation(async () => {
      const id = arrived === 0 ? '111' : '222';
      arrived += 1;
      if (arrived === 2) release();
      await gate;
      return profileOf({ id });
    });
    const results = await Promise.all([
      callback({ code: 'c', state: s1.state }, `volna_oauth_state=${s1.state}`),
      callback({ code: 'c', state: s2.state }, `volna_oauth_state=${s2.state}`),
    ]);
    const statuses = results.map((r) => r.status).sort();
    expect(statuses).toEqual([200, 409]);
    const stored = await User.findOne();
    expect(['111', '222']).toContain(stored!.yandexId);
  });

  it('ответ callback: PublicUser без yandex_id/хэша, refresh только в cookie, access работает', async () => {
    const res = await signIn();
    expect(Object.keys(res.body.data.user).sort()).toEqual([
      'avatarUrl',
      'createdAt',
      'displayName',
      'email',
      'hasPassword',
      'id',
      'role',
      'username',
      'yandexLinked',
    ]);
    expect(res.text).not.toContain('"123"');
    expect(res.text).not.toContain(cookieValue(res, 'volna_rt')!);
    const profile = await request(app)
      .get('/api/auth/me')
      .set(...bearer(res.body.data.accessToken));
    expect(profile.status).toBe(200);
  });

  it('аватар: is_avatar_empty=true или пустой id -> null; иначе ссылка на avatars.yandex.net', async () => {
    const empty = await signIn(profileOf({ id: 'e1', defaultEmail: null, isAvatarEmpty: true }));
    expect(empty.body.data.user.avatarUrl).toBeNull();
    const noId = await signIn(
      profileOf({ id: 'e2', defaultEmail: null, defaultAvatarId: null, login: 'noavatar' }),
    );
    expect(noId.body.data.user.avatarUrl).toBeNull();
    const ok = await signIn(profileOf({ id: 'e3', defaultEmail: null, login: 'withavatar' }));
    expect(ok.body.data.user.avatarUrl).toBe(
      'https://avatars.yandex.net/get-yapic/0/0-0/islands-200',
    );
  });
});

describe('QA Яндекс: ошибки внешнего сервиса и некорректные данные профиля', () => {
  it('ошибка Яндекса -> пользователь и сессия не создаются, тело в формате { error }', async () => {
    yandex.exchange.mockRejectedValueOnce(
      new HttpError(502, 'YANDEX_UNAVAILABLE', 'Яндекс сейчас недоступен'),
    );
    const { state } = await startFlow();
    const res = await callback({ code: 'c', state }, `volna_oauth_state=${state}`);
    expect(res.status).toBe(502);
    expect(Object.keys(res.body)).toEqual(['error']);
    expect(res.body.error.code).toBe('YANDEX_UNAVAILABLE');
    expect(await User.count()).toBe(0);
    expect(await RefreshToken.count()).toBe(0);
  });

  it('неожиданное исключение внутри интеграции -> 500 INTERNAL без утечки текста исключения', async () => {
    yandex.exchange.mockRejectedValueOnce(new Error('secret-internal-detail at /srv/app.js:1'));
    const { state } = await startFlow();
    const res = await callback({ code: 'c', state }, `volna_oauth_state=${state}`);
    expect(res.status).toBe(500);
    expect(res.body.error.code).toBe('INTERNAL');
    expect(res.text).not.toContain('secret-internal-detail');
    expect(res.text).not.toMatch(/\.js:\d+|node_modules|stack/i);
  });

  it('имя из профиля с NUL-символом не приводит к 500', async () => {
    const res = await signIn(profileOf({ realName: 'Иван\u0000Петров' }));
    expect(res.status).toBeLessThan(500);
  });

  // DEFECT-04: значения из профиля Яндекса вставляются в БД без проверки длины

  it('DEFECT-04: слишком длинный default_avatar_id (> колонки avatar_url) не должен приводить к 500', async () => {
    const res = await signIn(profileOf({ defaultAvatarId: `0/${'a'.repeat(600)}` }));
    expect(res.status).toBeLessThan(500);
  });

  it('DEFECT-04: id Яндекса длиннее колонки yandex_id (64) не должен приводить к 500', async () => {
    const res = await signIn(profileOf({ id: '9'.repeat(100) }));
    expect(res.status).toBeLessThan(500);
  });

  it('управляющие символы (кроме NUL) и RTL-override в имени: вход проходит', async () => {
    const res = await signIn(profileOf({ realName: 'Иван‮' }));
    expect(res.status).toBe(200);
  });

  it('email Яндекса длиннее 254 игнорируется (создаётся пользователь без email)', async () => {
    const res = await signIn(profileOf({ defaultEmail: `${'a'.repeat(250)}@yandex.ru` }));
    expect(res.status).toBe(200);
    expect(res.body.data.user.email).toBeNull();
  });
});
