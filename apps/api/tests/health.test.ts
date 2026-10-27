import { beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';

const checks = vi.hoisted(() => ({ db: vi.fn(), storage: vi.fn() }));
vi.mock('../src/db/sequelize.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/db/sequelize.js')>()),
  checkDb: checks.db,
}));
vi.mock('../src/media/storage.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/media/storage.js')>()),
  checkStorage: checks.storage,
}));

const { createApp } = await import('../src/app.js');

describe('GET /api/health', () => {
  beforeEach(() => {
    checks.db.mockResolvedValue(true);
    checks.storage.mockResolvedValue(true);
  });

  it('возвращает ok, когда БД и хранилище доступны', async () => {
    const res = await request(createApp()).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ status: 'ok', db: 'up', storage: 'up' });
  });

  it('возвращает 503, когда БД недоступна', async () => {
    checks.db.mockResolvedValue(false);
    const res = await request(createApp()).get('/api/health');
    expect(res.status).toBe(503);
    expect(res.body.data).toMatchObject({ status: 'degraded', db: 'down', storage: 'up' });
  });
});

describe('неизвестный маршрут', () => {
  it('отдаёт 404 в едином формате ошибки', async () => {
    const res = await request(createApp()).get('/api/nope');
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
  });
});
