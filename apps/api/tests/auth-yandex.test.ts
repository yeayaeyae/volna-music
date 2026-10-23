import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { env } from '../src/config/env.js';
import { HttpError } from '../src/middleware/errors.js';
import { RefreshToken, User, sequelize } from '../src/models/index.js';
import { truncateAll } from './setup/helpers.js';
import {
  PASSWORD,
  bearer,
  cookieValue,
  createDbUser,
  findSetCookie,
  login,
  makeApp,
  registerAndGetSession,
} from './setup/auth-helpers.js';

const yandex = vi.hoisted(() => ({ exchange: vi.fn(), profile: vi.fn() }));
vi.mock('../src/integrations/yandex.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/integrations/yandex.js')>()),
  exchangeCodeForToken: yandex.exchange,
  fetchYandexProfile: yandex.profile,
}));

const app = makeApp();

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

/** Шаг 1 потока: получить state и cookie. */
async function startFlow() {
  const res = await request(app).get('/api/auth/yandex/url');
  expect(res.status).toBe(200);
  const state = new URL(res.body.data.url as string).searchParams.get('state')!;
  return { state, res };
}

function callback(body: Record<string, unknown> | undefined, cookieState?: string) {
  const req = request(app).post('/api/auth/yandex/callback');
  if (cookieState !== undefined) req.set('Cookie', `volna_oauth_state=${cookieState}`);
  return req.send(body ?? {});
}

/** Полный успешный поток с заданным профилем. */
async function signInViaYandex(profile = profileOf()) {
  yandex.profile.mockResolvedValue(profile);
  const { state } = await startFlow();
  return callback({ code: 'good-code', state }, state);
}

const original = { ...env };

beforeEach(async () => {
  await truncateAll(sequelize);
  Object.assign(env, {
    YANDEX_CLIENT_ID: 'test-client-id',
    YANDEX_CLIENT_SECRET: 'test-client-secret',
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

describe('US-05.1: GET /api/auth/yandex/url', () => {
  it('отдаёт ссылку на авторизацию и ставит cookie volna_oauth_state', async () => {
    const res = await request(app).get('/api/auth/yandex/url');

    expect(res.status).toBe(200);
    const url = new URL(res.body.data.url as string);
    expect(`${url.origin}${url.pathname}`).toBe('https://oauth.yandex.ru/authorize');
    expect(url.searchParams.get('response_type')).toBe('code');
    expect(url.searchParams.get('client_id')).toBe('test-client-id');
    expect(url.searchParams.get('redirect_uri')).toBe('http://localhost:5173/auth/yandex/callback');
    expect(url.searchParams.get('scope')).toBe('login:email login:info login:avatar');
    const state = url.searchParams.get('state')!;
    expect(state.length).toBeGreaterThan(16);

    const cookie = findSetCookie(res, 'volna_oauth_state')!;
    expect(cookie.split(';')[0]).toBe(`volna_oauth_state=${state}`);
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Lax/i);
    expect(cookie).toMatch(/Path=\/api\/auth/);
    expect(cookie).toMatch(/Max-Age=600/);
  });

  it('два вызова дают разные state', async () => {
    const a = await startFlow();
    const b = await startFlow();
    expect(a.state).not.toBe(b.state);
  });

  it('YANDEX_CLIENT_ID пуст -> 503 YANDEX_NOT_CONFIGURED', async () => {
    env.YANDEX_CLIENT_ID = '';
    const res = await request(app).get('/api/auth/yandex/url');
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('YANDEX_NOT_CONFIGURED');
    expect(findSetCookie(res, 'volna_oauth_state')).toBeUndefined();
  });
});

describe('US-05: POST /api/auth/yandex/callback', () => {
  it('2: новый пользователь создаётся по правилу п.3 и сразу авторизован', async () => {
    const res = await signInViaYandex();

    expect(res.status).toBe(200);
    expect(res.body.data.user).toMatchObject({
      email: 'ivan@yandex.ru',
      username: 'ivan_petrov',
      displayName: 'Иван Петров',
      role: 'listener',
      hasPassword: false,
      yandexLinked: true,
      avatarUrl: 'https://avatars.yandex.net/get-yapic/0/0-0/islands-200',
    });
    expect(typeof res.body.data.accessToken).toBe('string');
    expect(findSetCookie(res, 'volna_rt')).toMatch(/Max-Age=2592000/);
    // cookie state очищена
    expect(findSetCookie(res, 'volna_oauth_state')).toMatch(/Max-Age=0/);
    expect(cookieValue(res, 'volna_oauth_state')).toBe('');

    const stored = await User.scope('withPassword').findOne({ where: { yandexId: '123' } });
    expect(stored?.passwordHash).toBeNull();
    expect(stored?.role).toBe('listener');
    expect(yandex.exchange).toHaveBeenCalledWith('good-code');
    expect(yandex.profile).toHaveBeenCalledWith('yandex-access-token');

    // токен рабочий
    const me = await request(app)
      .get('/api/auth/me')
      .set(...bearer(res.body.data.accessToken));
    expect(me.status).toBe(200);
  });

  it('новый пользователь без email и без аватара: email = null, avatarUrl = null', async () => {
    const res = await signInViaYandex(
      profileOf({ defaultEmail: null, isAvatarEmpty: true, realName: null, login: 'noemail' }),
    );
    expect(res.status).toBe(200);
    expect(res.body.data.user).toMatchObject({
      email: null,
      avatarUrl: null,
      displayName: 'ivan', // real_name нет -> display_name
      username: 'noemail',
    });
  });

  it('displayName: real_name -> display_name -> login, обрезается до 50', async () => {
    const res = await signInViaYandex(
      profileOf({ realName: null, displayName: null, login: 'x'.repeat(60), defaultEmail: null }),
    );
    expect(res.body.data.user.displayName).toBe('x'.repeat(50));
    expect(res.body.data.user.username).toBe('x'.repeat(25));
  });

  it('username при коллизии получает суффикс _NNNN', async () => {
    await createDbUser({ email: 'other@example.com', username: 'ivan_petrov' });
    const res = await signInViaYandex();
    expect(res.status).toBe(200);
    expect(res.body.data.user.username).toMatch(/^ivan_petrov_\d{4}$/);
  });

  it('3: повторный вход - новый пользователь не создаётся, username и displayName не меняются', async () => {
    const first = await signInViaYandex();
    const second = await signInViaYandex(
      profileOf({ login: 'renamed', realName: 'Другое Имя', displayName: 'other' }),
    );

    expect(second.status).toBe(200);
    expect(await User.count()).toBe(1);
    expect(second.body.data.user.id).toBe(first.body.data.user.id);
    expect(second.body.data.user.username).toBe('ivan_petrov');
    expect(second.body.data.user.displayName).toBe('Иван Петров');
    expect(await RefreshToken.count()).toBe(2);
  });

  it('4: привязка по email: yandex_id в существующую запись, пароль сброшен, все refresh отозваны', async () => {
    const { user, refreshToken, accessToken } = await registerAndGetSession(app, {
      email: 'ivan@yandex.ru',
      username: 'ivan_pw',
    });
    const secondDevice = await login(app, 'ivan@yandex.ru', PASSWORD);
    expect(secondDevice.status).toBe(200);

    // Яндекс вернул email в другом регистре
    const res = await signInViaYandex(profileOf({ defaultEmail: 'Ivan@Yandex.RU' }));

    expect(res.status).toBe(200);
    expect(await User.count()).toBe(1);
    expect(res.body.data.user).toMatchObject({
      id: user.id,
      username: 'ivan_pw',
      hasPassword: false,
      yandexLinked: true,
    });

    const stored = await User.scope('withPassword').findByPk(user.id);
    expect(stored?.yandexId).toBe('123');
    expect(stored?.passwordHash).toBeNull();

    // все прежние сессии отозваны, активна только новая
    const active = await RefreshToken.findAll({ where: { userId: user.id, revokedAt: null } });
    expect(active).toHaveLength(1);
    expect(await RefreshToken.count({ where: { userId: user.id } })).toBe(3);
    const oldRefresh = await request(app)
      .post('/api/auth/refresh')
      .set('Cookie', `volna_rt=${refreshToken}`);
    expect(oldRefresh.status).toBe(401);

    // старый пароль больше не работает
    const old = await login(app, 'ivan@yandex.ru', PASSWORD);
    expect(old.status).toBe(401);
    expect(old.body.error.code).toBe('INVALID_CREDENTIALS');

    // старый access по-прежнему валиден до истечения (stateless), но сессию продлить нельзя
    expect(accessToken).toBeTruthy();
  });

  it('4: у аккаунта уже другой yandex_id -> 409 ACCOUNT_CONFLICT, ничего не меняется', async () => {
    const existing = await createDbUser({
      email: 'ivan@yandex.ru',
      username: 'ivan_pw',
      yandexId: '999',
    });
    const res = await signInViaYandex();

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('ACCOUNT_CONFLICT');
    expect(findSetCookie(res, 'volna_rt')).toBeUndefined();
    const stored = await User.scope('withPassword').findByPk(existing.id);
    expect(stored?.yandexId).toBe('999');
    expect(stored?.passwordHash).not.toBeNull();
    expect(await User.count()).toBe(1);
    expect(await RefreshToken.count()).toBe(0);
  });

  describe('5: ошибки', () => {
    const noUserNoSession = async () => {
      expect(await User.count()).toBe(0);
      expect(await RefreshToken.count()).toBe(0);
    };

    it('state не передан в теле или code не передан -> 400 VALIDATION_ERROR', async () => {
      const { state } = await startFlow();
      const noState = await callback({ code: 'c' }, state);
      expect(noState.status).toBe(400);
      expect(noState.body.error.code).toBe('VALIDATION_ERROR');
      expect(noState.body.error.details).toEqual(
        expect.arrayContaining([expect.objectContaining({ field: 'state' })]),
      );

      const noCode = await callback({ state }, state);
      expect(noCode.status).toBe(400);
      expect(noCode.body.error.code).toBe('VALIDATION_ERROR');
      await noUserNoSession();
      expect(yandex.exchange).not.toHaveBeenCalled();
    });

    it('нет cookie со state -> 400 INVALID_STATE', async () => {
      const { state } = await startFlow();
      const res = await callback({ code: 'c', state });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('INVALID_STATE');
      expect(yandex.exchange).not.toHaveBeenCalled();
      await noUserNoSession();
    });

    it('state не совпал с cookie (другой браузер) -> 400 INVALID_STATE', async () => {
      const a = await startFlow();
      const b = await startFlow();
      const res = await callback({ code: 'c', state: a.state }, b.state);
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('INVALID_STATE');
      await noUserNoSession();
    });

    it('подделанный state -> 400 INVALID_STATE', async () => {
      const res = await callback({ code: 'c', state: 'forged-state' }, 'forged-state');
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('INVALID_STATE');
      const { state } = await startFlow();
      const tampered = `${state.slice(0, -3)}abc`;
      const res2 = await callback({ code: 'c', state: tampered }, tampered);
      expect(res2.body.error.code).toBe('INVALID_STATE');
      await noUserNoSession();
    });

    it('state старше 10 минут -> 400 INVALID_STATE', async () => {
      const { state } = await startFlow();
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(Date.now() + 10 * 60 * 1000 + 5_000);
      const res = await callback({ code: 'c', state }, state);
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('INVALID_STATE');
      await noUserNoSession();
    });

    it('state одноразовый: повторное использование -> 400 INVALID_STATE', async () => {
      const { state } = await startFlow();
      yandex.profile.mockResolvedValue(profileOf());
      const first = await callback({ code: 'c', state }, state);
      expect(first.status).toBe(200);
      const second = await callback({ code: 'c', state }, state);
      expect(second.status).toBe(400);
      expect(second.body.error.code).toBe('INVALID_STATE');
      expect(await RefreshToken.count()).toBe(1);
    });

    it('Яндекс отклонил code (invalid_grant) -> 400 YANDEX_AUTH_FAILED', async () => {
      yandex.exchange.mockRejectedValue(
        new HttpError(400, 'YANDEX_AUTH_FAILED', 'Не удалось войти через Яндекс, попробуйте снова'),
      );
      const { state } = await startFlow();
      const res = await callback({ code: 'bad', state }, state);
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('YANDEX_AUTH_FAILED');
      expect(findSetCookie(res, 'volna_rt')).toBeUndefined();
      await noUserNoSession();
    });

    it('Яндекс недоступен -> 502 YANDEX_UNAVAILABLE', async () => {
      yandex.exchange.mockRejectedValue(
        new HttpError(502, 'YANDEX_UNAVAILABLE', 'Яндекс сейчас недоступен'),
      );
      const { state } = await startFlow();
      const res = await callback({ code: 'c', state }, state);
      expect(res.status).toBe(502);
      expect(res.body.error.code).toBe('YANDEX_UNAVAILABLE');
      await noUserNoSession();
    });

    it('ошибка получения профиля -> 502, пользователь не создаётся', async () => {
      yandex.profile.mockRejectedValue(
        new HttpError(502, 'YANDEX_UNAVAILABLE', 'Яндекс сейчас недоступен'),
      );
      const { state } = await startFlow();
      const res = await callback({ code: 'c', state }, state);
      expect(res.status).toBe(502);
      await noUserNoSession();
    });

    it('заблокированный пользователь -> 403 ACCOUNT_BLOCKED, сессия не выдаётся', async () => {
      await createDbUser({
        email: 'ivan@yandex.ru',
        username: 'ivan_pw',
        yandexId: '123',
        blocked: true,
      });
      const res = await signInViaYandex();
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('ACCOUNT_BLOCKED');
      expect(await RefreshToken.count()).toBe(0);
    });

    it('заблокированный пользователь с тем же email: привязка не выполняется', async () => {
      const blocked = await createDbUser({
        email: 'ivan@yandex.ru',
        username: 'ivan_pw',
        blocked: true,
      });
      const res = await signInViaYandex();
      expect(res.status).toBe(403);
      const stored = await User.scope('withPassword').findByPk(blocked.id);
      expect(stored?.yandexId).toBeNull();
      expect(stored?.passwordHash).not.toBeNull();
    });

    it('YANDEX_CLIENT_ID не задан -> 503 на callback', async () => {
      env.YANDEX_CLIENT_ID = '';
      const res = await callback({ code: 'c', state: 'whatever' }, 'whatever');
      expect(res.status).toBe(503);
      expect(res.body.error.code).toBe('YANDEX_NOT_CONFIGURED');
    });
  });
});
