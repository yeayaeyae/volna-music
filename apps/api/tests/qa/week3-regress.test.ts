// QA недели 3: проверка закрытия недельных дефектов недели 2 (DEFECT-08) независимыми вариантами + здоровье API.
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { sequelize } from '../../src/models/index.js';
import { makeApp, register } from '../setup/auth-helpers.js';
import { truncateAll } from '../setup/helpers.js';

const app = makeApp();

beforeEach(async () => {
  await truncateAll(sequelize);
});

afterAll(async () => {
  await sequelize.close();
});

describe('DEFECT-08 (недели 2): имя из невидимых символов категории M', () => {
  const INVISIBLE = [
    '\uFE0F',
    '\uFE00',
    '\uFE0F\uFE0F\uFE0F',
    '\u034F',
    '\u200D',
    '\u{E0100}',
    '\u{E01EF}',
    '\u0301\u0301',
    '\u20E3',
    '\u200D\uFE0F',
    '\u180E',
    '\u{E0020}',
    '\u2800\u2800',
    '\u3164',
    '\uFFA0',
    '\u00AD',
    '\u061C',
    '\u202E',
    ' \u200B \u200B ',
  ];
  it.each(INVISIBLE.map((s) => [JSON.stringify(s), s]))(
    'displayName %s → 400',
    async (_n, name) => {
      const res = await register(app, { displayName: name });
      expect(res.status).toBe(400);
      expect(res.body.error.details[0].field).toBe('displayName');
    },
  );

  const VISIBLE = [
    '❤️',
    'é',
    'e\u0301',
    'Ёж',
    '👨‍👩‍👧',
    '日本',
    'ا',
    'ज़',
    'A\u200B',
    'a\uFE0F',
    '1',
    '٠',
  ];
  it.each(VISIBLE.map((s, i) => [JSON.stringify(s), s, i]))(
    'displayName %s принимается',
    async (_n, name, i) => {
      const res = await register(app, { displayName: name, email: `v${i}@example.com` });
      expect(res.status, JSON.stringify(res.body)).toBe(201);
    },
  );
});

describe('health', () => {
  it('GET /api/health: БД и хранилище, без утечек путей и секретов', async () => {
    const res = await request(app).get('/api/health');
    expect([200, 503]).toContain(res.status);
    const text = JSON.stringify(res.body);
    expect(text).not.toMatch(/postgres:\/\/|password|secret|C:\\|\/tmp\//i);
    expect(res.body.data).toMatchObject({ db: 'up' });
  });
});
