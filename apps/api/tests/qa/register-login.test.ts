// QA (неделя 2, backend): US-01 / US-02. Граничные случаи, которых нет в основных тестах.
// Тесты, помеченные it.fails + DEFECT-xx, фиксируют найденные дефекты (см. docs/qa/week2-backend.md).
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { RefreshToken, User, sequelize } from '../../src/models/index.js';
import { truncateAll } from '../setup/helpers.js';
import {
  PASSWORD,
  createDbUser,
  cookieValue,
  findSetCookie,
  login,
  makeApp,
  register,
  registerBody,
} from '../setup/auth-helpers.js';

const app = makeApp();

beforeEach(async () => {
  await truncateAll(sequelize);
});

afterAll(async () => {
  await sequelize.close();
});

/** Email заданной общей длины: локальная часть 64 символа + домен из меток по <= 63 символов. */
function emailOfLength(total: number): string {
  const local = 'l'.repeat(64);
  let budget = total - local.length - 1 - 4; // '@' и '.com'
  const labels: string[] = [];
  while (budget > 63) {
    labels.push('d'.repeat(63));
    budget -= 64;
  }
  labels.push('d'.repeat(budget));
  const email = `${local}@${labels.join('.')}.com`;
  expect(email.length).toBe(total);
  return email;
}

describe('QA US-01: нормализация и граничные значения', () => {
  it('email ровно 254 символа принимается, 255 - отклоняется', async () => {
    const ok = await register(app, { email: emailOfLength(254) });
    expect(ok.status).toBe(201);
    const tooLong = await register(app, { email: emailOfLength(255), username: 'other_one' });
    expect(tooLong.status).toBe(400);
    expect(tooLong.body.error.details).toEqual(
      expect.arrayContaining([expect.objectContaining({ field: 'email' })]),
    );
  });

  it('email с пробелами/табами/переводами строк по краям и верхним регистром нормализуется', async () => {
    const res = await register(app, { email: ' \t Anna.Test@EXAMPLE.com \n' });
    expect(res.status).toBe(201);
    expect(res.body.data.user.email).toBe('anna.test@example.com');
    expect((await User.findOne())!.email).toBe('anna.test@example.com');
  });

  it('email с пробелом внутри и несколькими @ отклоняется', async () => {
    for (const email of ['an na@example.com', 'a@@example.com', 'a@exa mple.com', '@example.com']) {
      const res = await register(app, { email });
      expect(res.status, email).toBe(400);
    }
    expect(await User.count()).toBe(0);
  });

  it('пароль: 35 кириллических букв + цифра (71 байт) и 35 + две цифры (ровно 72 байта) принимаются', async () => {
    const p71 = `${'ж'.repeat(35)}1`;
    const p72 = `${'ж'.repeat(35)}12`;
    expect(Buffer.byteLength(p71)).toBe(71);
    expect(Buffer.byteLength(p72)).toBe(72);
    expect((await register(app, { email: 'a1@example.com', password: p71 })).status).toBe(201);
    expect((await register(app, { email: 'a2@example.com', password: p72 })).status).toBe(201);
    // и вход этим же паролем работает
    expect((await login(app, 'a2@example.com', p72)).status).toBe(200);
  });

  it('пароль: 36 кириллических букв + цифра (73 байта) отклоняется с указанием поля password', async () => {
    const p73 = `${'ж'.repeat(36)}1`;
    expect(Buffer.byteLength(p73)).toBe(73);
    const res = await register(app, { password: p73 });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(res.body.error.details).toEqual(
      expect.arrayContaining([expect.objectContaining({ field: 'password' })]),
    );
    expect(await User.count()).toBe(0);
  });

  it('пароль: ровно 73 ASCII-символа отклоняется, а 72 принимается', async () => {
    expect((await register(app, { password: `a1${'x'.repeat(71)}` })).status).toBe(400);
    expect((await register(app, { password: `a1${'x'.repeat(70)}` })).status).toBe(201);
  });

  it('пароль на любом алфавите: одна буква (\\p{L}) и цифра достаточно, эмодзи и спецсимволы допустимы', async () => {
    expect((await register(app, { email: 'k@example.com', password: 'пароль12' })).status).toBe(
      201,
    );
    expect((await register(app, { email: 'e@example.com', password: 'a1!@#$%^&*()' })).status).toBe(
      201,
    );
    // только эмодзи и цифры: буквы нет
    expect((await register(app, { email: 'x@example.com', password: '😀😀😀😀1234' })).status).toBe(
      400,
    );
  });

  it('пароль с NUL-символом и непарным суррогатом не приводит к 500', async () => {
    const withNul = await register(app, { email: 'n@example.com', password: 'abcdefg1\u0000xyz' });
    expect(withNul.status).toBeLessThan(500);
    const lone = await register(app, { email: 's@example.com', password: 'abcdefg1\ud800' });
    expect(lone.status).toBeLessThan(500);
    if (lone.status === 201) {
      expect((await login(app, 's@example.com', 'abcdefg1\ud800')).status).toBe(200);
    }
  });

  it.each([
    ['кириллица', 'Иван'],
    ['символ ™', 'user™'],
    ['полноширинные латинские буквы', 'ｕｓｅｒ'],
    ['турецкая İ (lower -> i + combining dot)', 'İvan'],
    ['комбинирующий акцент', 'ábc'],
    ['нулевая ширина внутри', 'ab​cd'],
    ['перевод строки внутри', 'ab\ncd'],
    ['эмодзи', 'dj😀wave'],
    ['дефис', 'dj-wave'],
    ['точка', 'dj.wave'],
  ])('username: юникод/спецсимволы отклоняются (%s)', async (_title, username) => {
    const res = await register(app, { username });
    expect(res.status).toBe(400);
    expect(res.body.error.details).toEqual(
      expect.arrayContaining([expect.objectContaining({ field: 'username' })]),
    );
    expect(await User.count()).toBe(0);
  });

  it('username: пробелы по краям и верхний регистр нормализуются, внутри - нет', async () => {
    const res = await register(app, { username: '\t DJ_Wave \n' });
    expect(res.status).toBe(201);
    expect(res.body.data.user.username).toBe('dj_wave');
  });

  it.each([
    ['число', 123],
    ['null', null],
    ['массив', ['abc']],
    ['объект', { a: 1 }],
    ['пустая строка', ''],
  ])('username неверного типа (%s) -> 400, а не 500', async (_t, username) => {
    const res = await register(app, { username });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it.each([
    ['email числом', { email: 12345 }],
    ['email массивом', { email: ['anna@example.com'] }],
    ['email объектом', { email: { $ne: null } }],
    ['password числом', { password: 12345678 }],
    ['password массивом', { password: ['abcdef12'] }],
    ['displayName объектом', { displayName: { a: 1 } }],
    ['displayName null', { displayName: null }],
  ])('неверные типы полей (%s) -> 400 VALIDATION_ERROR', async (_t, override) => {
    const res = await register(app, override);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(await User.count()).toBe(0);
  });

  describe('форма тела запроса', () => {
    const endpoints = ['/api/auth/register', '/api/auth/login'];

    it.each(endpoints)('%s: пустое тело без Content-Type -> 400 VALIDATION_ERROR', async (url) => {
      const res = await request(app).post(url);
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    });

    it.each(endpoints)('%s: пустое тело с Content-Type JSON -> 400', async (url) => {
      const res = await request(app).post(url).set('Content-Type', 'application/json').send('');
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    });

    it.each(endpoints)('%s: массив вместо объекта -> 400', async (url) => {
      const arr = await request(app).post(url).send([registerBody()]);
      expect(arr.status).toBe(400);
      expect(arr.body.error.code).toBe('VALIDATION_ERROR');
      const empty = await request(app).post(url).send([]);
      expect(empty.status).toBe(400);
      expect(await User.count()).toBe(0);
    });

    it.each(endpoints)('%s: JSON-литералы null / число / строка -> 400', async (url) => {
      for (const raw of ['null', '123', '"abc"', 'true']) {
        const res = await request(app).post(url).set('Content-Type', 'application/json').send(raw);
        expect(res.status, raw).toBe(400);
        expect(res.body.error.code, raw).toBe('VALIDATION_ERROR');
      }
    });

    it.each(endpoints)('%s: тело не JSON (text/plain, form-urlencoded) -> 400', async (url) => {
      const plain = await request(app)
        .post(url)
        .set('Content-Type', 'text/plain')
        .send(JSON.stringify(registerBody()));
      expect(plain.status).toBe(400);
      const form = await request(app).post(url).type('form').send(registerBody());
      expect(form.status).toBe(400);
      expect(await User.count()).toBe(0);
    });

    it.each(endpoints)(
      '%s: невалидный JSON -> 400 VALIDATION_ERROR без утечки деталей парсера',
      async (url) => {
        const res = await request(app)
          .post(url)
          .set('Content-Type', 'application/json')
          .send('{"email": "a@b.ru", ');
        expect(res.status).toBe(400);
        expect(res.body.error.code).toBe('VALIDATION_ERROR');
        expect(res.text).not.toMatch(/Unexpected|position|JSON\.parse|SyntaxError/);
      },
    );
  });

  it('лишние поля (id, role, passwordHash, blockedAt, yandexId, uiSettings) не попадают в пользователя', async () => {
    const res = await register(app, {
      id: 999,
      role: 'admin',
      isAdmin: true,
      passwordHash: 'x',
      blockedAt: '2020-01-01',
      yandexId: 'ya-777',
      uiSettings: { theme: 'light' },
      avatarUrl: 'http://evil.example/a.png',
      createdAt: '2000-01-01T00:00:00Z',
    });
    expect(res.status).toBe(201);
    const stored = await User.scope('withPassword').findOne();
    expect(stored!.id).not.toBe(999);
    expect(stored!.role).toBe('listener');
    expect(stored!.yandexId).toBeNull();
    expect(stored!.blockedAt).toBeNull();
    expect(stored!.avatarUrl).toBeNull();
    expect(stored!.uiSettings).toEqual({});
    expect(stored!.passwordHash).not.toBe('x');
    expect(res.body.data.user.createdAt).not.toMatch(/^2000/);
  });

  it('refresh-токен: 256 бит, base64url, в тело ответа не попадает, у каждой регистрации свой', async () => {
    const a = await register(app, { email: 'a@example.com' });
    const b = await register(app, { email: 'b@example.com' });
    const ta = cookieValue(a, 'volna_rt')!;
    const tb = cookieValue(b, 'volna_rt')!;
    expect(ta).toMatch(/^[A-Za-z0-9_-]{43,}$/);
    expect(Buffer.from(ta, 'base64url').length).toBeGreaterThanOrEqual(32);
    expect(ta).not.toBe(tb);
    expect(a.text).not.toContain(ta);
  });

  it('неуспешная регистрация (409/400) не создаёт refresh_tokens и не ставит cookie', async () => {
    await createDbUser({ email: 'anna@example.com', username: 'anna' });
    const dup = await register(app);
    expect(dup.status).toBe(409);
    expect(findSetCookie(dup, 'volna_rt')).toBeUndefined();
    const bad = await register(app, { email: 'bad' });
    expect(findSetCookie(bad, 'volna_rt')).toBeUndefined();
    expect(await RefreshToken.count()).toBe(0);
  });

  it('гонка: 6 параллельных регистраций одного email -> ровно один 201, остальные 409 EMAIL_TAKEN, нет 500', async () => {
    const results = await Promise.all(
      Array.from({ length: 6 }, () => register(app, { email: 'race@example.com' })),
    );
    const statuses = results.map((r) => r.status).sort();
    expect(statuses).toEqual([201, 409, 409, 409, 409, 409]);
    for (const r of results.filter((x) => x.status === 409)) {
      expect(r.body.error.code).toBe('EMAIL_TAKEN');
    }
    expect(await User.count()).toBe(1);
    expect(await RefreshToken.count()).toBe(1);
  });

  it('гонка: параллельные регистрации с одной локальной частью email получают разные username', async () => {
    const results = await Promise.all(
      ['a@one.example.com', 'a@two.example.com', 'a@three.example.com', 'a@four.example.com'].map(
        (email) => register(app, { email }),
      ),
    );
    expect(results.map((r) => r.status)).toEqual([201, 201, 201, 201]);
    const names = results.map((r) => r.body.data.user.username as string);
    expect(new Set(names).size).toBe(4);
    for (const n of names) expect(n).toMatch(/^usera(_\d{4})?$/);
  });

  it('гонка: явный username занят параллельным запросом -> 409 USERNAME_TAKEN, не 500', async () => {
    const results = await Promise.all(
      Array.from({ length: 4 }, (_, i) =>
        register(app, { email: `u${i}@example.com`, username: 'same_name' }),
      ),
    );
    const statuses = results.map((r) => r.status).sort();
    expect(statuses).toEqual([201, 409, 409, 409]);
    for (const r of results.filter((x) => x.status === 409)) {
      expect(r.body.error.code).toBe('USERNAME_TAKEN');
    }
  });

  it('displayName: юникодные пробелы (NBSP, em space, ideographic space, LS) считаются пробелами', async () => {
    for (const name of ['  ', ' ', '　', ' ', ' \t\n ']) {
      const res = await register(app, { displayName: name });
      expect(res.status, JSON.stringify(name)).toBe(400);
    }
  });

  it('displayName: управляющие символы (NUL, BEL, перевод строки) отклоняются', async () => {
    for (const name of ['Аня\u0000', 'Аня\u0007', 'Ан\nя', 'Ан\tя']) {
      const res = await register(app, { displayName: name });
      expect(res.status, JSON.stringify(name)).toBe(400);
    }
  });

  it('displayName с HTML хранится как есть (экранирование - задача клиента), ответ - JSON', async () => {
    const res = await register(app, { displayName: '<img src=x onerror=alert(1)>' });
    expect(res.status).toBe(201);
    expect(res.headers['content-type']).toMatch(/application\/json/);
    expect(res.headers['x-content-type-options']).toBe('nosniff');
  });

  it('displayName из 50 эмодзи (50 символов) принимается, из 51 - нет', async () => {
    const res = await register(app, { displayName: '😀'.repeat(50) });
    expect(res.status).toBe(201);
    const over = await register(app, { email: 'b@example.com', displayName: '😀'.repeat(51) });
    expect(over.status).toBe(400);
  });

  // DEFECT-03: displayName из невидимых символов проходит проверку "только пробелы"
  it('DEFECT-03: displayName только из невидимых символов (U+200B) отклоняется', async () => {
    const res = await register(app, { displayName: '​​​' });
    expect(res.status).toBe(400);
  });
});

describe('QA US-02: вход', () => {
  it('email с пробелами по краям и в верхнем регистре при входе', async () => {
    await createDbUser();
    for (const email of [' anna@example.com ', 'ANNA@EXAMPLE.COM', '\tAnna@Example.Com\n']) {
      const res = await login(app, email);
      expect(res.status, email).toBe(200);
      expect(res.body.data.user.email).toBe('anna@example.com');
    }
  });

  it('пароль при входе не trim-ится и чувствителен к регистру', async () => {
    await register(app, { password: ' abcdef1 ' });
    expect((await login(app, 'anna@example.com', 'abcdef1')).status).toBe(401);
    expect((await login(app, 'anna@example.com', ' abcdef1 ')).status).toBe(200);
    expect((await login(app, 'anna@example.com', ' ABCDEF1 ')).status).toBe(401);
  });

  it('пустой пароль -> 400; пароль из пробелов -> 401 (формат не проверяется)', async () => {
    await createDbUser();
    expect((await login(app, 'anna@example.com', '')).status).toBe(400);
    const spaces = await login(app, 'anna@example.com', '        ');
    expect(spaces.status).toBe(401);
    expect(spaces.body.error.code).toBe('INVALID_CREDENTIALS');
  });

  it('очень длинный пароль (> 1024) -> 400, а не 500 и не долгий bcrypt', async () => {
    await createDbUser();
    const res = await login(app, 'anna@example.com', 'a1'.repeat(2000));
    expect(res.status).toBe(400);
  });

  it.each([
    ['email числом', { email: 1, password: PASSWORD }],
    ['email объектом (NoSQL-стиль)', { email: { $ne: null }, password: PASSWORD }],
    ['password объектом', { email: 'anna@example.com', password: { $ne: null } }],
    ['password массивом', { email: 'anna@example.com', password: [PASSWORD] }],
    ['email невалидный', { email: 'anna', password: PASSWORD }],
  ])('вход: неверные типы/формат (%s) -> 400 VALIDATION_ERROR без токенов', async (_t, body) => {
    await createDbUser();
    const res = await request(app).post('/api/auth/login').send(body);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(findSetCookie(res, 'volna_rt')).toBeUndefined();
  });

  it('лишние поля в теле входа игнорируются и не дают привилегий', async () => {
    await createDbUser();
    const res = await request(app)
      .post('/api/auth/login')
      .send({ email: 'anna@example.com', password: PASSWORD, role: 'admin', userId: 5 });
    expect(res.status).toBe(200);
    expect(res.body.data.user.role).toBe('listener');
  });

  it('заблокированный: верный пароль -> 403, но ни одной записи refresh и ни одной cookie', async () => {
    await createDbUser({ blocked: true });
    const res = await login(app);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('ACCOUNT_BLOCKED');
    expect(res.body.data).toBeUndefined();
    expect(findSetCookie(res, 'volna_rt')).toBeUndefined();
    expect(await RefreshToken.count()).toBe(0);
  });

  it('заблокированный аккаунт без пароля (только Яндекс) -> INVALID_CREDENTIALS, не раскрывает блокировку', async () => {
    await createDbUser({ password: null, yandexId: 'y1', blocked: true });
    const res = await login(app);
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('INVALID_CREDENTIALS');
  });

  it('ответы при неверном пароле / неизвестном email / без пароля побайтно одинаковы (кроме Date)', async () => {
    await createDbUser({ email: 'pw@example.com', username: 'pw' });
    await createDbUser({ email: 'ya@example.com', username: 'ya', password: null, yandexId: 'y1' });
    const responses = await Promise.all([
      login(app, 'pw@example.com', 'wrongpass1'),
      login(app, 'nobody@example.com', 'wrongpass1'),
      login(app, 'ya@example.com', 'wrongpass1'),
    ]);
    const texts = new Set(responses.map((r) => r.text));
    expect(texts.size).toBe(1);
    const statuses = new Set(responses.map((r) => r.status));
    expect(statuses).toEqual(new Set([401]));
    for (const r of responses) expect(findSetCookie(r, 'volna_rt')).toBeUndefined();
  });

  it('вход создаёт отдельную запись refresh на каждое устройство, user_agent сохраняется', async () => {
    const user = await createDbUser();
    await request(app)
      .post('/api/auth/login')
      .set('User-Agent', 'DeviceA/1')
      .send({ email: 'anna@example.com', password: PASSWORD });
    await request(app)
      .post('/api/auth/login')
      .set('User-Agent', 'DeviceB/1')
      .send({ email: 'anna@example.com', password: PASSWORD });
    const rows = await RefreshToken.findAll({ where: { userId: user.id }, order: [['id', 'ASC']] });
    expect(rows.map((r) => r.userAgent)).toEqual(['DeviceA/1', 'DeviceB/1']);
    expect(rows.every((r) => r.revokedAt === null)).toBe(true);
  });

  // DEFECT-02: bcrypt молча отбрасывает всё после 72-го байта, а вход не ограничивает длину пароля 72 байтами
  it('DEFECT-02: пароль ровно из 72 байт + произвольный суффикс НЕ должен проходить вход', async () => {
    const pw = `a1${'x'.repeat(70)}`;
    expect(Buffer.byteLength(pw)).toBe(72);
    expect((await register(app, { password: pw })).status).toBe(201);
    const wrong = await login(app, 'anna@example.com', `${pw}-ANY-GARBAGE`);
    expect(wrong.status).toBe(401);
  });

  it('DEFECT-02: кириллический пароль в 72 байта + суффикс НЕ должен проходить вход', async () => {
    const pw = `${'ж'.repeat(35)}12`;
    expect((await register(app, { password: pw })).status).toBe(201);
    const wrong = await login(app, 'anna@example.com', `${pw}zzz`);
    expect(wrong.status).toBe(401);
  });
});
