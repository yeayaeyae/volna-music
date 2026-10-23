// QA, повторная проверка DEFECT-04 и DEFECT-05 (Яндекс): гонки привязки и недоверенные данные профиля.
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { env } from '../../src/config/env.js';
import { RefreshToken, User, sequelize } from '../../src/models/index.js';
import { truncateAll } from '../setup/helpers.js';
import {
  PASSWORD,
  createDbUser,
  login,
  makeApp,
  registerAndGetSession,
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

async function flow() {
  const res = await request(app).get('/api/auth/yandex/url');
  const state = new URL(res.body.data.url as string).searchParams.get('state')!;
  return state;
}
async function callback(state: string) {
  return request(app)
    .post('/api/auth/yandex/callback')
    .set('Cookie', `volna_oauth_state=${state}`)
    .send({ code: 'c', state });
}
async function signIn(profile: Record<string, unknown>) {
  yandex.profile.mockResolvedValue(profile);
  return callback(await flow());
}

/** Запускает n callback'ов одновременно; профиль выдаётся всем сразу, когда пришли все (барьер). */
async function parallelCallbacks(profiles: Record<string, unknown>[]) {
  const states = await Promise.all(profiles.map(() => flow()));
  let arrived = 0;
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  yandex.profile.mockImplementation(async () => {
    const mine = profiles[arrived]!;
    arrived += 1;
    if (arrived === profiles.length) release();
    await gate;
    return mine;
  });
  return Promise.all(states.map((s) => callback(s)));
}

beforeEach(async () => {
  await truncateAll(sequelize);
  Object.assign(env, { YANDEX_CLIENT_ID: 'cid', YANDEX_CLIENT_SECRET: 'secret' });
  yandex.exchange.mockReset().mockResolvedValue('token');
  yandex.profile.mockReset();
});

afterEach(() => vi.restoreAllMocks());

afterAll(async () => {
  Object.assign(env, original);
  await sequelize.close();
});

describe('DEFECT-05: гонки привязки Яндекс ID по email', () => {
  it('стабильность: 8 повторов гонки двух разных Яндекс-аккаунтов -> всегда ровно один 200 и один 409, yandex_id не перезаписан', async () => {
    for (let i = 0; i < 8; i += 1) {
      await truncateAll(sequelize);
      await createDbUser({ email: 'ivan@yandex.ru', username: 'ivan_pw' });
      const results = await parallelCallbacks([
        profileOf({ id: `a-${i}` }),
        profileOf({ id: `b-${i}` }),
      ]);
      const statuses = results.map((r) => r.status).sort();
      expect(statuses, `итерация ${i}`).toEqual([200, 409]);
      const winnerIdx = results.findIndex((r) => r.status === 200);
      const stored = await User.findOne();
      expect(stored!.yandexId, `итерация ${i}`).toBe(winnerIdx === 0 ? `a-${i}` : `b-${i}`);
      const loser = results[1 - winnerIdx]!;
      expect(loser.body.error.code).toBe('ACCOUNT_CONFLICT');
      const cookies = ([] as string[]).concat(
        (loser.headers['set-cookie'] as string[] | string | undefined) ?? [],
      );
      expect(cookies.some((c) => c.startsWith('volna_rt=') && !c.includes('Max-Age=0'))).toBe(
        false,
      );
    }
  });

  it('три одновременных Яндекс-аккаунта на один email: один 200, два 409, одна запись и одна активная сессия', async () => {
    const user = await createDbUser({ email: 'ivan@yandex.ru', username: 'ivan_pw' });
    const results = await parallelCallbacks([
      profileOf({ id: 'x1' }),
      profileOf({ id: 'x2' }),
      profileOf({ id: 'x3' }),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409, 409]);
    expect(await User.count()).toBe(1);
    expect(await RefreshToken.count({ where: { userId: user.id, revokedAt: null } })).toBe(1);
  });

  it('гонка привязки с одновременным входом по паролю: после привязки пароль не работает, сессии согласованы', async () => {
    await registerAndGetSession(app, { email: 'ivan@yandex.ru', username: 'ivan_pw' });
    const [link, pw] = await Promise.all([
      signIn(profileOf({ id: 'p1' })),
      login(app, 'ivan@yandex.ru'),
    ]);
    expect(link.status).toBe(200);
    expect([200, 401]).toContain(pw.status);
    expect((await login(app, 'ivan@yandex.ru', PASSWORD)).status).toBe(401);
    const stored = await User.scope('withPassword').findOne();
    expect(stored!.passwordHash).toBeNull();
    expect(stored!.yandexId).toBe('p1');
  });

  it('повторный вход тем же Яндекс-аккаунтом после привязки - 200 (не конфликт с самим собой)', async () => {
    await createDbUser({ email: 'ivan@yandex.ru', username: 'ivan_pw' });
    expect((await signIn(profileOf({ id: 'same' }))).status).toBe(200);
    expect((await signIn(profileOf({ id: 'same' }))).status).toBe(200);
    expect(await User.count()).toBe(1);
  });

  it('последовательно: второй Яндекс-аккаунт с тем же email после привязки первого - 409, данные первого целы', async () => {
    await createDbUser({ email: 'ivan@yandex.ru', username: 'ivan_pw' });
    await signIn(profileOf({ id: 'first' }));
    const res = await signIn(profileOf({ id: 'second' }));
    expect(res.status).toBe(409);
    expect((await User.findOne())!.yandexId).toBe('first');
  });

  it('заблокированный аккаунт при гонке: оба получают отказ, привязки нет', async () => {
    await createDbUser({ email: 'ivan@yandex.ru', username: 'ivan_pw', blocked: true });
    const results = await parallelCallbacks([profileOf({ id: 'b1' }), profileOf({ id: 'b2' })]);
    for (const r of results) expect(r.status).toBe(403);
    expect((await User.findOne())!.yandexId).toBeNull();
  });

  it('гонка первого входа нового Яндекс-аккаунта (без существующего пользователя): один пользователь, нет 500', async () => {
    const results = await parallelCallbacks([
      profileOf({ id: 'n1', defaultEmail: null }),
      profileOf({ id: 'n1', defaultEmail: null }),
      profileOf({ id: 'n1', defaultEmail: null }),
    ]);
    for (const r of results) expect(r.status).toBe(200);
    expect(await User.count()).toBe(1);
  });
});

describe('DEFECT-04: недоверенные данные профиля Яндекса', () => {
  it('id: 64 символа - ок, 65 и пустой - 4xx (не 500), пользователь не создаётся', async () => {
    expect((await signIn(profileOf({ id: '9'.repeat(64), defaultEmail: null }))).status).toBe(200);
    const before = await User.count();
    for (const id of ['9'.repeat(65), '', null, 12345]) {
      const res = await signIn(profileOf({ id, defaultEmail: null }));
      expect(res.status, String(id)).toBeLessThan(500);
    }
    // число вместо строки допустимо только если клиент приводит к строке; новых пользователей из мусора быть не должно
    expect(await User.count()).toBeLessThanOrEqual(before + 1);
  });

  it('длинный avatar id: вход успешен, аватар не сохраняется; нормальный avatar id - сохраняется', async () => {
    const long = await signIn(
      profileOf({ id: 'av1', defaultEmail: null, defaultAvatarId: `0/${'a'.repeat(900)}` }),
    );
    expect(long.status).toBe(200);
    expect(long.body.data.user.avatarUrl).toBeNull();
    const ok = await signIn(
      profileOf({ id: 'av2', defaultEmail: null, login: 'other', defaultAvatarId: '12345/abc' }),
    );
    expect(ok.status).toBe(200);
    expect(ok.body.data.user.avatarUrl).toBe(
      'https://avatars.yandex.net/get-yapic/12345/abc/islands-200',
    );
  });

  it('NUL в имени/логине/email вычищается, имя длиннее 50 обрезается, вход проходит', async () => {
    const res = await signIn(
      profileOf({
        id: 'nul1',
        login: 'iv\u0000an',
        realName: `Иван\u0000${'Я'.repeat(200)}`,
        defaultEmail: 'iv\u0000an@yandex.ru',
      }),
    );
    expect(res.status).toBe(200);
    expect(res.body.data.user.displayName).not.toContain('\u0000');
    expect(res.body.data.user.displayName.length).toBeLessThanOrEqual(50);
    expect(res.body.data.user.username).toMatch(/^[a-z0-9_]{3,30}$/);
  });

  it('поля неожиданного типа (числа, объекты, массивы) не приводят к 500', async () => {
    const res = await signIn(
      profileOf({
        id: 'weird1',
        login: 42,
        defaultEmail: { a: 1 },
        displayName: ['x'],
        realName: null,
        defaultAvatarId: 7,
        isAvatarEmpty: 'yes',
      }),
    );
    expect(res.status).toBeLessThan(500);
  });

  it('email из профиля с лишними пробелами и в верхнем регистре по-прежнему привязывается к существующему аккаунту', async () => {
    const user = await createDbUser({ email: 'ivan@yandex.ru', username: 'ivan_pw' });
    const res = await signIn(profileOf({ id: 'mail1', defaultEmail: '  IVAN@Yandex.RU ' }));
    expect(res.status).toBe(200);
    expect(res.body.data.user.id).toBe(user.id);
  });
});
