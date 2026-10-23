import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { RefreshToken, User, sequelize } from '../src/models/index.js';
import { truncateAll } from './setup/helpers.js';
import {
  PASSWORD,
  createDbUser,
  findSetCookie,
  makeApp,
  register,
  registerBody,
} from './setup/auth-helpers.js';

const app = makeApp();

beforeEach(async () => {
  await truncateAll(sequelize);
});

afterAll(async () => {
  await sequelize.close();
});

describe('US-01: POST /api/auth/register', () => {
  it('1: создаёт слушателя, нормализует email, генерирует username, ставит cookie', async () => {
    const res = await register(app, {
      email: 'New.User@Example.com',
      password: 'abcdef12',
      displayName: 'Аня',
    });

    expect(res.status).toBe(201);
    expect(typeof res.body.data.accessToken).toBe('string');
    expect(res.body.data.user).toMatchObject({
      email: 'new.user@example.com',
      username: 'new_user',
      displayName: 'Аня',
      role: 'listener',
      avatarUrl: null,
      hasPassword: true,
      yandexLinked: false,
    });
    expect(res.body.data.user.username).toMatch(/^[a-z0-9_]{3,30}$/);
    expect(JSON.stringify(res.body)).not.toMatch(/password_?hash|yandex_?id/i);
    expect(res.body.data.user).not.toHaveProperty('passwordHash');

    const stored = await User.scope('withPassword').findOne({
      where: { email: 'new.user@example.com' },
    });
    expect(stored?.role).toBe('listener');
    expect(stored?.passwordHash).toBeTruthy();
    expect(stored?.passwordHash).not.toBe('abcdef12');
    expect(stored?.passwordHash).toMatch(/^\$2[aby]\$/);

    const cookie = findSetCookie(res, 'volna_rt');
    expect(cookie).toBeDefined();
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Lax/i);
    expect(cookie).toMatch(/Path=\/api\/auth/);
    expect(cookie).toMatch(/Max-Age=2592000/);
    expect(cookie).not.toMatch(/Secure/i); // NODE_ENV=test
  });

  it('сохраняет сессию: refresh в БД только в виде хэша, user_agent и ip записаны', async () => {
    const res = await register(app).set('User-Agent', 'VolnaTest/1.0');
    const raw = findSetCookie(res, 'volna_rt')!.split(';')[0]!.split('=')[1]!;

    const tokens = await RefreshToken.findAll();
    expect(tokens).toHaveLength(1);
    expect(tokens[0]!.tokenHash).not.toBe(raw);
    expect(tokens[0]!.tokenHash).toMatch(/^[0-9a-f]{64}$/);
    expect(tokens[0]!.userAgent).toBe('VolnaTest/1.0');
    expect(tokens[0]!.ip).toBeTruthy();
    // 32 байта в base64url = 43 символа
    expect(raw).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it('игнорирует поле role в теле: всегда listener', async () => {
    const res = await register(app, { role: 'admin' });
    expect(res.status).toBe(201);
    expect(res.body.data.user.role).toBe('listener');
  });

  it('2: дубликат email без учёта регистра и пробелов -> 409 EMAIL_TAKEN', async () => {
    await createDbUser({ email: 'anna@example.com', username: 'anna' });

    for (const email of ['ANNA@example.com', ' anna@example.com ']) {
      const res = await register(app, { email, username: 'other_name' });
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('EMAIL_TAKEN');
    }
    expect(await User.count()).toBe(1);
  });

  describe('3: невалидные значения -> 400 VALIDATION_ERROR с указанием поля', () => {
    const cases: [string, string, unknown][] = [
      ['email', 'без @', 'abc'],
      ['email', 'без домена', 'a@b'],
      ['email', 'пустой', ''],
      ['email', 'длиннее 254', `${'a'.repeat(250)}@example.com`],
      ['password', '7 символов', 'abc1234'],
      ['password', 'нет цифры', 'abcdefgh'],
      ['password', 'нет буквы', '12345678'],
      ['password', 'длиннее 72', `a1${'x'.repeat(71)}`],
      ['displayName', 'пустое', ''],
      ['displayName', 'только пробелы', '   '],
      ['displayName', '51 символ', 'а'.repeat(51)],
      ['username', '2 символа', 'ab'],
      ['username', '31 символ', 'a'.repeat(31)],
      ['username', 'спецсимвол', 'Ivan!'],
      ['username', 'кириллица', 'иван'],
      ['username', 'пробел', 'a b'],
    ];

    it.each(cases)('%s: %s', async (field, _title, value) => {
      const res = await register(app, { [field]: value });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
      expect(res.body.error.details).toEqual(
        expect.arrayContaining([expect.objectContaining({ field, message: expect.any(String) })]),
      );
      expect(await User.count()).toBe(0);
    });

    it('отсутствующие поля тоже дают 400 с details по каждому полю', async () => {
      const res = await request(app).post('/api/auth/register').send({});
      expect(res.status).toBe(400);
      const fields = (res.body.error.details as { field: string }[]).map((d) => d.field);
      expect(fields).toEqual(expect.arrayContaining(['email', 'password', 'displayName']));
    });

    it('битый JSON -> 400 VALIDATION_ERROR', async () => {
      const res = await request(app)
        .post('/api/auth/register')
        .set('Content-Type', 'application/json')
        .send('{"email": ');
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    });

    it('пароль не trim-ится: пробелы считаются символами', async () => {
      const res = await register(app, { password: ' abcdef1 ' });
      expect(res.status).toBe(201);
    });
  });

  describe('4: граничные значения принимаются', () => {
    it('пароль ровно 8 символов', async () => {
      expect((await register(app, { password: 'abcdefg1' })).status).toBe(201);
    });

    it('пароль ровно 72 символа', async () => {
      const res = await register(app, { password: `a1${'x'.repeat(70)}` });
      expect(res.status).toBe(201);
    });

    it('displayName из 1 и из 50 символов', async () => {
      expect((await register(app, { displayName: 'А' })).status).toBe(201);
      const res = await register(app, { email: 'b@example.com', displayName: 'Б'.repeat(50) });
      expect(res.status).toBe(201);
    });

    it('username из 3 и из 30 символов, a_1', async () => {
      expect((await register(app, { username: 'abc' })).status).toBe(201);
      const long = await register(app, { email: 'b@example.com', username: 'a'.repeat(30) });
      expect(long.status).toBe(201);
      const under = await register(app, { email: 'c@example.com', username: 'a_1' });
      expect(under.status).toBe(201);
      expect(under.body.data.user.username).toBe('a_1');
    });

    it('displayName обрезается по краям, username нормализуется', async () => {
      const res = await register(app, { displayName: '  Аня  ', username: '  DJ_Wave ' });
      expect(res.status).toBe(201);
      expect(res.body.data.user.displayName).toBe('Аня');
      expect(res.body.data.user.username).toBe('dj_wave');
    });
  });

  describe('5: username', () => {
    it('явный занятый username (после нормализации) -> 409 USERNAME_TAKEN', async () => {
      await createDbUser({ email: 'dj@example.com', username: 'dj_wave' });
      const res = await register(app, { email: 'new@example.com', username: 'DJ_Wave' });
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('USERNAME_TAKEN');
      expect(await User.count()).toBe(1);
    });

    it('сгенерированная база занята -> суффикс _NNNN', async () => {
      await createDbUser({ email: 'x@example.com', username: 'new_user' });
      const res = await register(app, { email: 'new.user@example.com' });
      expect(res.status).toBe(201);
      expect(res.body.data.user.username).toMatch(/^new_user_\d{4}$/);
    });

    it('генерация: недопустимые символы -> _, короткая база дополняется', async () => {
      const b = await register(app, { email: 'john.doe+tag@example.com' });
      expect(b.body.data.user.username).toBe('john_doe_tag');

      const c = await register(app, { email: 'a@example.com' });
      expect(c.body.data.user.username).toBe('usera');
      expect(c.body.data.user.username.length).toBeGreaterThanOrEqual(3);

      const d = await register(app, { email: `${'q'.repeat(40)}@example.com` });
      expect(d.body.data.user.username).toBe('q'.repeat(25));
    });
  });

  it('пароль и хэш не попадают в ответ ни при каких условиях', async () => {
    const res = await register(app, registerBody());
    expect(res.text).not.toContain(PASSWORD);
    expect(res.text).not.toContain('$2');
  });
});
